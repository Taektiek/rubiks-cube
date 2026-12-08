import * as THREE from 'three';
import { Axis, FaceColor, MoveCheckResult, PuzzleMove, StickerInfo } from './types';

/**
 * Exact Oskar van Deventer Mixup Cube cut-plane constant:
 * c = sqrt(2) - 1 ≈ 0.41421356237
 *
 * Outer rows occupy [c, 1] and [-1, -c] (width 2 - sqrt(2) ≈ 0.5858)
 * Middle row occupies [-c, c] (width 2*(sqrt(2) - 1) ≈ 0.8284)
 * Ratio middle : outer = sqrt(2) : 1
 */
export const MIXUP_C = Math.SQRT2 - 1;
export const MIXUP_OUTER_W = 1 - MIXUP_C; // 2 - sqrt(2)
export const MIXUP_MID_W = 2 * MIXUP_C;   // 2*(sqrt(2) - 1)

const CUT_EPS = 0.012;

export type MixupPieceKind = 'corner' | 'edge' | 'center';

export interface MixupPiece {
  id: number;
  kind: MixupPieceKind;
  /** Exact world rotation around cube origin (0,0,0) */
  quat: THREE.Quaternion;
  /** Exact convex hull vertices in solved world coordinates (for exact cut-plane legality checks) */
  localVertices: THREE.Vector3[];
  /** Bounding box bounds in solved coordinates (for geometry creation) */
  solvedBox?: { min: [number, number, number]; max: [number, number, number] };
  /** For center pyramid: outward cardinal direction in solved coordinates */
  solvedCenterNormal?: [number, number, number];
  stickers: StickerInfo[];
}

const AXIS_VEC: Record<Axis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

const SNAP_TARGETS = [
  0,
  1,
  -1,
  Math.SQRT1_2,
  -Math.SQRT1_2,
  0.5,
  -0.5,
];

function snapValue(v: number): number {
  for (const t of SNAP_TARGETS) {
    if (Math.abs(v - t) < 1e-4) return t;
  }
  return v;
}

/**
 * Cleanly orthonormalize and snap a rotation quaternion to eliminate floating-point drift.
 */
function snapQuaternion(q: THREE.Quaternion): void {
  q.normalize();
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
  const e = m.elements;
  for (let i = 0; i < 16; i++) {
    if (i === 3 || i === 7 || i === 11 || i === 12 || i === 13 || i === 14) {
      e[i] = 0;
    } else if (i === 15) {
      e[i] = 1;
    } else {
      e[i] = snapValue(e[i]);
    }
  }
  // Re-orthonormalize columns via Gram-Schmidt so Matrix4 is exact SO(3)
  const c0 = new THREE.Vector3(e[0], e[1], e[2]).normalize();
  const c1 = new THREE.Vector3(e[4], e[5], e[6]);
  c1.addScaledVector(c0, -c1.dot(c0)).normalize();
  const c2 = new THREE.Vector3().crossVectors(c0, c1).normalize();
  m.makeBasis(c0, c1, c2);
  q.setFromRotationMatrix(m).normalize();
}

export function formatMixupNotation(axis: Axis, layer: number, steps45: number): string {
  const norm = ((steps45 % 8) + 8) % 8;
  if (norm === 0) return '';

  // Convert to signed steps in [-3..4]
  const signed = norm > 4 ? norm - 8 : norm;

  // Determine canonical label and clockwise sign
  let base = '';
  let cwSign = -1; // looking from +axis, clockwise is negative rotation

  if (axis === 'x') {
    if (layer === 2) {
      base = 'R';
      cwSign = -1;
    } else if (layer === 0) {
      base = 'L';
      cwSign = 1;
    } else {
      base = 'M';
      cwSign = 1; // M follows L
    }
  } else if (axis === 'y') {
    if (layer === 2) {
      base = 'U';
      cwSign = -1;
    } else if (layer === 0) {
      base = 'D';
      cwSign = 1;
    } else {
      base = 'E';
      cwSign = 1; // E follows D
    }
  } else {
    if (layer === 2) {
      base = 'F';
      cwSign = -1;
    } else if (layer === 0) {
      base = 'B';
      cwSign = 1;
    } else {
      base = 'S';
      cwSign = -1; // S follows F
    }
  }

  const cwRelative = signed * cwSign; // positive = clockwise
  const absSteps = Math.abs(cwRelative);
  const prime = cwRelative < 0 ? "'" : '';

  if (absSteps === 4) return `${base}2`;
  if (absSteps === 2) return `${base}${prime}`;
  if (absSteps === 1) return `${base}+${prime === "'" ? '(-45°)' : '45°'}`.replace('+(', '').replace(')', '').replace('+45°', '45°');
  if (absSteps === 3) return `${base}${prime === "'" ? "-135°" : "135°"}`;
  return `${base}${signed * 45}°`;
}

/**
 * Compact, clean Mixup move notation:
 * R, R', R2, E+, E-', E, E', E2 (where '+' means 45° half-slice turn!)
 */
export function formatMixupShortNotation(axis: Axis, layer: number, steps45: number): string {
  const norm = ((steps45 % 8) + 8) % 8;
  if (norm === 0) return '';
  const signed = norm > 4 ? norm - 8 : norm;

  let base = '';
  let cwSign = -1;
  if (axis === 'x') {
    if (layer === 2) { base = 'R'; cwSign = -1; }
    else if (layer === 0) { base = 'L'; cwSign = 1; }
    else { base = 'M'; cwSign = 1; }
  } else if (axis === 'y') {
    if (layer === 2) { base = 'U'; cwSign = -1; }
    else if (layer === 0) { base = 'D'; cwSign = 1; }
    else { base = 'E'; cwSign = 1; }
  } else {
    if (layer === 2) { base = 'F'; cwSign = -1; }
    else if (layer === 0) { base = 'B'; cwSign = 1; }
    else { base = 'S'; cwSign = -1; }
  }

  const rel = signed * cwSign;
  const abs = Math.abs(rel);
  const prime = rel < 0 ? "'" : '';
  if (abs === 4) return `${base}2`;
  if (abs === 2) return `${base}${prime}`;
  if (abs === 1) return `${base}45${prime}`;
  return `${base}${abs * 45}${prime}`;
}

function boxVertices(min: [number, number, number], max: [number, number, number]): THREE.Vector3[] {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  return [
    new THREE.Vector3(x0, y0, z0),
    new THREE.Vector3(x1, y0, z0),
    new THREE.Vector3(x0, y1, z0),
    new THREE.Vector3(x1, y1, z0),
    new THREE.Vector3(x0, y0, z1),
    new THREE.Vector3(x1, y0, z1),
    new THREE.Vector3(x0, y1, z1),
    new THREE.Vector3(x1, y1, z1),
  ];
}

function makeStickersForBox(
  min: [number, number, number],
  max: [number, number, number],
  inset = 0.085,
): StickerInfo[] {
  const stickers: StickerInfo[] = [];
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const wx = max[0] - min[0];
  const wy = max[1] - min[1];
  const wz = max[2] - min[2];

  const eps = 1e-4;
  if (Math.abs(max[1] - 1) < eps) {
    stickers.push({
      color: 'W',
      localNormal: [0, 1, 0],
      localCenter: [cx, 1, cz],
      localTangentU: [1, 0, 0],
      localTangentV: [0, 0, -1],
      width: wx - inset,
      height: wz - inset,
    });
  }
  if (Math.abs(min[1] + 1) < eps) {
    stickers.push({
      color: 'Y',
      localNormal: [0, -1, 0],
      localCenter: [cx, -1, cz],
      localTangentU: [1, 0, 0],
      localTangentV: [0, 0, 1],
      width: wx - inset,
      height: wz - inset,
    });
  }
  if (Math.abs(max[2] - 1) < eps) {
    stickers.push({
      color: 'G',
      localNormal: [0, 0, 1],
      localCenter: [cx, cy, 1],
      localTangentU: [1, 0, 0],
      localTangentV: [0, 1, 0],
      width: wx - inset,
      height: wy - inset,
    });
  }
  if (Math.abs(min[2] + 1) < eps) {
    stickers.push({
      color: 'B',
      localNormal: [0, 0, -1],
      localCenter: [cx, cy, -1],
      localTangentU: [-1, 0, 0],
      localTangentV: [0, 1, 0],
      width: wx - inset,
      height: wy - inset,
    });
  }
  if (Math.abs(max[0] - 1) < eps) {
    stickers.push({
      color: 'R',
      localNormal: [1, 0, 0],
      localCenter: [1, cy, cz],
      localTangentU: [0, 0, -1],
      localTangentV: [0, 1, 0],
      width: wz - inset,
      height: wy - inset,
    });
  }
  if (Math.abs(min[0] + 1) < eps) {
    stickers.push({
      color: 'O',
      localNormal: [-1, 0, 0],
      localCenter: [-1, cy, cz],
      localTangentU: [0, 0, 1],
      localTangentV: [0, 1, 0],
      width: wz - inset,
      height: wy - inset,
    });
  }

  return stickers;
}

export interface MixupStatus {
  isShapeshifted: boolean;
  /** Number of pieces currently sitting at a 45° diagonal / swapped state */
  tiltedPieces: number;
  /** Whether any outer layer is currently bandaged (blocked) */
  hasBandagedLayer: boolean;
}

export class MixupEngine {
  readonly pieces: MixupPiece[] = [];
  private readonly tmpVec = new THREE.Vector3();

  constructor() {
    this.reset();
  }

  reset(): void {
    this.pieces.length = 0;
    const c = MIXUP_C;
    let id = 0;

    // 1. 8 Corners: [±c..±1]^3
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const min: [number, number, number] = [
            sx < 0 ? -1 : c,
            sy < 0 ? -1 : c,
            sz < 0 ? -1 : c,
          ];
          const max: [number, number, number] = [
            sx < 0 ? -c : 1,
            sy < 0 ? -c : 1,
            sz < 0 ? -c : 1,
          ];
          this.pieces.push({
            id: id++,
            kind: 'corner',
            quat: new THREE.Quaternion(),
            localVertices: boxVertices(min, max),
            solvedBox: { min, max },
            stickers: makeStickersForBox(min, max, 0.095),
          });
        }
      }
    }

    // 2. 12 Edges: one axis [-c, c], two axes [c, 1] or [-1, -c]
    // Edges along X (ridge along X, in M-slice): (0, ±Y, ±Z)
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const min: [number, number, number] = [-c, sy < 0 ? -1 : c, sz < 0 ? -1 : c];
        const max: [number, number, number] = [c, sy < 0 ? -c : 1, sz < 0 ? -c : 1];
        this.pieces.push({
          id: id++,
          kind: 'edge',
          quat: new THREE.Quaternion(),
          localVertices: boxVertices(min, max),
          solvedBox: { min, max },
          stickers: makeStickersForBox(min, max, 0.095),
        });
      }
    }
    // Edges along Y (ridge along Y, in E-slice): (±X, 0, ±Z)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const min: [number, number, number] = [sx < 0 ? -1 : c, -c, sz < 0 ? -1 : c];
        const max: [number, number, number] = [sx < 0 ? -c : 1, c, sz < 0 ? -c : 1];
        this.pieces.push({
          id: id++,
          kind: 'edge',
          quat: new THREE.Quaternion(),
          localVertices: boxVertices(min, max),
          solvedBox: { min, max },
          stickers: makeStickersForBox(min, max, 0.095),
        });
      }
    }
    // Edges along Z (ridge along Z, in S-slice): (±X, ±Y, 0)
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const min: [number, number, number] = [sx < 0 ? -1 : c, sy < 0 ? -1 : c, -c];
        const max: [number, number, number] = [sx < 0 ? -c : 1, sy < 0 ? -c : 1, c];
        this.pieces.push({
          id: id++,
          kind: 'edge',
          quat: new THREE.Quaternion(),
          localVertices: boxVertices(min, max),
          solvedBox: { min, max },
          stickers: makeStickersForBox(min, max, 0.095),
        });
      }
    }

    // 3. 6 Centers: exact square pyramids!
    // Base on outer face (±1) spanning [-c, c] x [-c, c], apex at ±(1 - c) along normal!
    const centerSpecs: {
      normal: [number, number, number];
      u: [number, number, number];
      v: [number, number, number];
      color: FaceColor;
    }[] = [
      { normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], color: 'W' },
      { normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], color: 'Y' },
      { normal: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], color: 'G' },
      { normal: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], color: 'B' },
      { normal: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], color: 'R' },
      { normal: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], color: 'O' },
    ];

    const apexDist = 1 - c; // 2 - sqrt(2) ≈ 0.5858
    const centerStickerSize = MIXUP_MID_W - 0.11;

    for (const spec of centerSpecs) {
      const n = new THREE.Vector3(...spec.normal);
      const u = new THREE.Vector3(...spec.u);
      const v = new THREE.Vector3(...spec.v);

      const verts: THREE.Vector3[] = [
        // Apex
        n.clone().multiplyScalar(apexDist),
        // 4 Base corners on outer face
        n.clone().addScaledVector(u, -c).addScaledVector(v, -c),
        n.clone().addScaledVector(u, c).addScaledVector(v, -c),
        n.clone().addScaledVector(u, c).addScaledVector(v, c),
        n.clone().addScaledVector(u, -c).addScaledVector(v, c),
      ];

      this.pieces.push({
        id: id++,
        kind: 'center',
        quat: new THREE.Quaternion(),
        localVertices: verts,
        solvedCenterNormal: spec.normal,
        stickers: [
          {
            color: spec.color,
            localNormal: spec.normal,
            localCenter: spec.normal,
            localTangentU: spec.u,
            localTangentV: spec.v,
            width: centerStickerSize,
            height: centerStickerSize,
          },
        ],
      });
    }
  }

  private getPieceAxisRange(piece: MixupPiece, axis: Axis): [number, number] {
    let min = Infinity;
    let max = -Infinity;
    for (const lv of piece.localVertices) {
      this.tmpVec.copy(lv).applyQuaternion(piece.quat);
      const val = axis === 'x' ? this.tmpVec.x : axis === 'y' ? this.tmpVec.y : this.tmpVec.z;
      if (val < min) min = val;
      if (val > max) max = val;
    }
    return [min, max];
  }

  /**
   * Determine which layer (0 = -outer, 1 = middle, 2 = +outer) a piece belongs to along `axis`.
   * Returns -1 if the piece currently straddles a cut plane along `axis`.
   */
  getPieceLayer(pieceId: number, axis: Axis): number {
    const piece = this.pieces[pieceId];
    if (!piece) return -1;
    const [min, max] = this.getPieceAxisRange(piece, axis);
    const c = MIXUP_C;
    if (min >= c - CUT_EPS) return 2;
    if (max <= -c + CUT_EPS) return 0;
    if (min >= -c - CUT_EPS && max <= c + CUT_EPS) return 1;
    return -1;
  }

  /**
   * Exact geometric cut-plane straddling check!
   * Guarantees mathematically that no two pieces can ever clip or interpenetrate.
   */
  checkMove(axis: Axis, layer: number): MoveCheckResult {
    const c = MIXUP_C;
    const pieceIds: number[] = [];
    const blockingIds: number[] = [];

    for (const p of this.pieces) {
      const [min, max] = this.getPieceAxisRange(p, axis);

      if (layer === 2) {
        // Cut plane at +c
        if (min < c - CUT_EPS && max > c + CUT_EPS) {
          blockingIds.push(p.id);
        } else if (min >= c - CUT_EPS) {
          pieceIds.push(p.id);
        }
      } else if (layer === 0) {
        // Cut plane at -c
        if (min < -c - CUT_EPS && max > -c + CUT_EPS) {
          blockingIds.push(p.id);
        } else if (max <= -c + CUT_EPS) {
          pieceIds.push(p.id);
        }
      } else {
        // Middle slice: cut planes at -c and +c
        const straddlesPos = min < c - CUT_EPS && max > c + CUT_EPS;
        const straddlesNeg = min < -c - CUT_EPS && max > -c + CUT_EPS;
        if (straddlesPos || straddlesNeg) {
          blockingIds.push(p.id);
        } else if (min >= -c - CUT_EPS && max <= c + CUT_EPS) {
          pieceIds.push(p.id);
        }
      }
    }

    return {
      allowed: blockingIds.length === 0 && pieceIds.length > 0,
      pieceIds,
      blockingIds,
      stepAngleRad: layer === 1 ? Math.PI / 4 : Math.PI / 2,
    };
  }

  /**
   * Apply a move in 45° steps.
   * Outer layers (0, 2) require even steps45 (multiples of 90°).
   * Middle slices (1) allow any integer steps45 (multiples of 45°).
   */
  applyMove(axis: Axis, layer: number, steps45: number): PuzzleMove | null {
    const check = this.checkMove(axis, layer);
    if (!check.allowed) return null;

    if (layer !== 1 && Math.abs(steps45) % 2 !== 0) {
      // Snap outer layer to nearest multiple of 2 steps (90°)
      steps45 = Math.round(steps45 / 2) * 2;
    }

    const norm = ((steps45 % 8) + 8) % 8;
    const notation = formatMixupShortNotation(axis, layer, norm);
    if (norm === 0) {
      return { axis, layer, steps: 0, notation };
    }

    const angle = norm * (Math.PI / 4);
    const deltaQuat = new THREE.Quaternion().setFromAxisAngle(AXIS_VEC[axis], angle);

    for (const id of check.pieceIds) {
      const p = this.pieces[id];
      p.quat.premultiply(deltaQuat);
      snapQuaternion(p.quat);
    }

    const signed = norm > 4 ? norm - 8 : norm;
    return { axis, layer, steps: signed, notation };
  }

  getStatus(): MixupStatus {
    let tiltedPieces = 0;
    const v = new THREE.Vector3();

    for (const p of this.pieces) {
      if (p.kind === 'corner') continue;
      const s = p.stickers[0];
      v.set(...s.localNormal).applyQuaternion(p.quat);
      const maxAxis = Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
      if (maxAxis < 0.98) {
        tiltedPieces++;
      }
    }

    let hasBandagedLayer = false;
    const axes: Axis[] = ['x', 'y', 'z'];
    for (const axis of axes) {
      for (const layer of [0, 1, 2]) {
        if (!this.checkMove(axis, layer).allowed) {
          hasBandagedLayer = true;
          break;
        }
      }
      if (hasBandagedLayer) break;
    }

    return {
      isShapeshifted: tiltedPieces > 0,
      tiltedPieces,
      hasBandagedLayer,
    };
  }

  isSolved(): boolean {
    const faceColors = new Map<string, FaceColor>();
    const faceCounts = new Map<string, number>();
    const v = new THREE.Vector3();

    for (const p of this.pieces) {
      for (const s of p.stickers) {
        v.set(...s.localNormal).applyQuaternion(p.quat);
        const ax = Math.abs(v.x);
        const ay = Math.abs(v.y);
        const az = Math.abs(v.z);
        const maxComp = Math.max(ax, ay, az);
        // Every sticker must face a cardinal direction (no 45° shapeshifted pieces!)
        if (maxComp < 0.985) return false;

        let key: string;
        if (ax >= ay && ax >= az) key = v.x > 0 ? '+x' : '-x';
        else if (ay >= ax && ay >= az) key = v.y > 0 ? '+y' : '-y';
        else key = v.z > 0 ? '+z' : '-z';

        const existing = faceColors.get(key);
        if (existing === undefined) {
          faceColors.set(key, s.color);
          faceCounts.set(key, 1);
        } else if (existing !== s.color) {
          return false;
        } else {
          faceCounts.set(key, (faceCounts.get(key) ?? 0) + 1);
        }
      }
    }

    if (faceColors.size !== 6) return false;
    for (const count of faceCounts.values()) {
      if (count !== 9) return false;
    }
    return true;
  }

  clone(): MixupEngine {
    const copy = new MixupEngine();
    for (let i = 0; i < this.pieces.length; i++) {
      copy.pieces[i].quat.copy(this.pieces[i].quat);
    }
    return copy;
  }

  /**
   * 3-Phase Oskar's Mixup Cube Scrambler:
   *   Phase 1 (Cubic):        Pure 90°/180° turns to thoroughly mix corners & edges first.
   *   Phase 2 (Center/Edge):  Structured middle-slice ±45° -> outer 90° -> realign ∓45° bursts
   *                           interleaved with orthogonal 90° turns to scatter centers & edges across all 6 faces.
   *   Phase 3 (Shapeshift):   Deep 45° middle-slice + outer-face jumbling finale.
   */
  generateScramble(): PuzzleMove[] {
    const sim = this.clone();
    const axes: Axis[] = ['x', 'y', 'z'];
    const moves: PuzzleMove[] = [];
    let lastAxis: Axis | null = null;
    let lastLayer = -1;

    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
    const pushIfLegal = (axis: Axis, layer: number, steps45: number, phaseLabel: string): boolean => {
      const res = sim.applyMove(axis, layer, steps45);
      if (!res) return false;
      moves.push({ ...res, phaseLabel });
      lastAxis = axis;
      lastLayer = layer;
      return true;
    };

    // Phase 1: Pure cubic 90°/180° scramble (12 moves)
    for (let i = 0; i < 12; i++) {
      const pool: { axis: Axis; layer: number }[] = [];
      for (const axis of axes) {
        for (const layer of [0, 1, 2]) {
          if (axis === lastAxis && layer === lastLayer) continue;
          if (sim.checkMove(axis, layer).allowed) pool.push({ axis, layer });
        }
      }
      if (pool.length === 0) break;
      const diffAxis = pool.filter((p) => p.axis !== lastAxis);
      const chosen = pick(diffAxis.length > 0 && Math.random() < 0.8 ? diffAxis : pool);
      pushIfLegal(chosen.axis, chosen.layer, pick([-2, 2, 4]), 'Phase 1/3 · Cubic');
    }

    // Phase 2: Structured center/edge orbit-mixing cycles (5 cycles ≈ 20 moves)
    for (let c = 0; c < 5; c++) {
      const midAxes = axes.filter((a) => a !== lastAxis && sim.checkMove(a, 1).allowed);
      const mAxis = pick(midAxes.length > 0 ? midAxes : axes.filter((a) => sim.checkMove(a, 1).allowed));
      if (!mAxis) break;
      const halfDir = pick([-1, 1] as const);
      if (!pushIfLegal(mAxis, 1, halfDir, 'Phase 2/3 · Mixing')) continue;

      // Turn 1 or 2 perpendicular outer layers by 90°/180° to swap centers into edge slots!
      const perpOuters = axes
        .filter((a) => a !== mAxis)
        .flatMap((a) => [0, 2].map((l) => ({ axis: a, layer: l })))
        .filter((fl) => sim.checkMove(fl.axis, fl.layer).allowed);

      if (perpOuters.length > 0) {
        const b = pick(perpOuters);
        pushIfLegal(b.axis, b.layer, pick([-2, 2, 4]), 'Phase 2/3 · Mixing');
        if (Math.random() < 0.5) {
          const opp = b.layer === 2 ? 0 : 2;
          if (sim.checkMove(b.axis, opp).allowed) {
            pushIfLegal(b.axis, opp, pick([-2, 2]), 'Phase 2/3 · Mixing');
          }
        }
      }

      // Return middle slice to realign & scatter via an orthogonal outer turn
      if (sim.checkMove(mAxis, 1).allowed) {
        pushIfLegal(mAxis, 1, Math.random() < 0.6 ? -halfDir : halfDir, 'Phase 2/3 · Mixing');
      }
      const scatter = axes
        .filter((a) => a !== lastAxis)
        .flatMap((a) => [0, 2].map((l) => ({ axis: a, layer: l })))
        .filter((fl) => sim.checkMove(fl.axis, fl.layer).allowed);
      if (scatter.length > 0) {
        const s = pick(scatter);
        pushIfLegal(s.axis, s.layer, pick([-2, 2, 4]), 'Phase 2/3 · Mixing');
      }
    }

    // Phase 3: Heavy shapeshifting finale (10 moves)
    for (let i = 0; i < 10; i++) {
      const candidates: { axis: Axis; layer: number; steps: number; weight: number }[] = [];
      for (const axis of axes) {
        for (const layer of [0, 1, 2]) {
          if (axis === lastAxis && layer === lastLayer) continue;
          if (!sim.checkMove(axis, layer).allowed) continue;
          const stepPool = layer === 1 ? [-1, 1, -2, 2] : [-2, 2, 4];
          for (const steps of stepPool) {
            const probe = sim.clone();
            if (!probe.applyMove(axis, layer, steps)) continue;
            const st = probe.getStatus();
            const isHalf = layer === 1 && Math.abs(steps) === 1;
            const weight = (isHalf ? 3.2 : 1.3) * (1 + st.tiltedPieces * 0.12);
            candidates.push({ axis, layer, steps, weight });
          }
        }
      }
      if (candidates.length === 0) break;
      const totalW = candidates.reduce((s, c) => s + c.weight, 0);
      let r = Math.random() * totalW;
      let chosen = candidates[0];
      for (const c of candidates) {
        r -= c.weight;
        if (r <= 0) {
          chosen = c;
          break;
        }
      }
      pushIfLegal(chosen.axis, chosen.layer, chosen.steps, 'Phase 3/3 · Shapeshift');
    }

    return moves;
  }
}
