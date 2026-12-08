import * as THREE from 'three';
import { Axis, FaceColor, MoveCheckResult, PuzzleMove } from './types';

/**
 * Exact DaYan Bagua Cube cut-plane constant:
 * d = 1 / sqrt(2) ≈ 0.7071067811865476
 *
 * All 6 outer faces (U, D, L, R, F, B) cut at ±d and can rotate in 45° increments.
 * Intersecting the 6 orthogonal cut planes (±d) with the 12 diagonal 45° cut planes
 * yields 110 visible pieces:
 *   - 6 octagonal centers
 *   - 8 corners
 *   - 24 center-corner triangles (4 per face)
 *   - 24 wing-kites (2 per edge, 2-colored)
 *   - 48 half-triangles (4 per edge, 1-colored)
 * Total: 25 stickers per face (150 stickers total).
 */
export const BAGUA_D = Math.SQRT1_2;

const CUT_EPS = 0.012;

export type BaguaPieceKind = 'corner' | 'octagon' | 'center-tri' | 'kite' | 'half-tri';

export interface BaguaStickerFace {
  color: FaceColor;
  /** Outward cardinal normal in solved coordinates */
  localNormal: [number, number, number];
  /** Ordered CCW polygon vertices in solved world coordinates (lying on ±1 face) */
  polygon: [number, number, number][];
}

export interface BaguaPiece {
  id: number;
  kind: BaguaPieceKind;
  /** Exact world rotation around cube origin (0, 0, 0) */
  quat: THREE.Quaternion;
  /** Exact convex polyhedron faces (CCW outward) in solved world coordinates */
  polyFaces: [number, number, number][][];
  /** Deduplicated convex hull vertices in solved world coordinates (for cut-plane checks) */
  localVertices: THREE.Vector3[];
  /** Outer cube faces that receive colored stickers */
  stickers: BaguaStickerFace[];
}

export interface BaguaStatus {
  isShapeshifted: boolean;
  tiltedPieces: number;
  hasBandagedLayer: boolean;
}

type Vec3 = [number, number, number];
type Plane = { nx: number; ny: number; nz: number; c: number }; // keep n·p <= c

const AXIS_VEC: Record<Axis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

const SNAP_TARGETS = [0, 1, -1, Math.SQRT1_2, -Math.SQRT1_2, 0.5, -0.5];

function snapValue(v: number): number {
  for (const t of SNAP_TARGETS) {
    if (Math.abs(v - t) < 1e-4) return t;
  }
  return v;
}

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
  const c0 = new THREE.Vector3(e[0], e[1], e[2]).normalize();
  const c1 = new THREE.Vector3(e[4], e[5], e[6]);
  c1.addScaledVector(c0, -c1.dot(c0)).normalize();
  const c2 = new THREE.Vector3().crossVectors(c0, c1).normalize();
  m.makeBasis(c0, c1, c2);
  q.setFromRotationMatrix(m).normalize();
}

export function formatBaguaNotation(axis: Axis, layer: number, steps45: number): string {
  const norm = ((steps45 % 8) + 8) % 8;
  if (norm === 0) return '';
  const signed = norm > 4 ? norm - 8 : norm;

  let base = '';
  let cwSign = -1;
  if (axis === 'x') {
    base = layer === 2 ? 'R' : 'L';
    cwSign = layer === 2 ? -1 : 1;
  } else if (axis === 'y') {
    base = layer === 2 ? 'U' : 'D';
    cwSign = layer === 2 ? -1 : 1;
  } else {
    base = layer === 2 ? 'F' : 'B';
    cwSign = layer === 2 ? -1 : 1;
  }

  const rel = signed * cwSign;
  const abs = Math.abs(rel);
  const prime = rel < 0 ? "'" : '';
  if (abs === 4) return `${base}2`;
  if (abs === 2) return `${base}${prime}`;
  if (abs === 1) return `${base}45${prime}`;
  return `${base}${abs * 45}${prime}`;
}

/**
 * Exact Sutherland-Hodgman 3D convex polyhedron clipping by half-space n·p <= c.
 * Preserves CCW outward face winding for all kept & cap faces.
 */
function clipPolyhedron(faces: Vec3[][], plane: Plane): Vec3[][] {
  const EPS = 1e-7;
  const dist = (p: Vec3) => plane.nx * p[0] + plane.ny * p[1] + plane.nz * p[2] - plane.c;
  const newFaces: Vec3[][] = [];
  const cutEdges: [Vec3, Vec3][] = [];

  for (const poly of faces) {
    const out: Vec3[] = [];
    const n = poly.length;
    let enterPt: Vec3 | null = null;
    let exitPt: Vec3 | null = null;

    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const da = dist(a);
      const db = dist(b);
      const aIn = da <= EPS;
      const bIn = db <= EPS;

      if (aIn) out.push(a);
      if (aIn !== bIn) {
        const t = da / (da - db);
        const inter: Vec3 = [
          a[0] + t * (b[0] - a[0]),
          a[1] + t * (b[1] - a[1]),
          a[2] + t * (b[2] - a[2]),
        ];
        out.push(inter);
        if (aIn && !bIn) exitPt = inter;
        else enterPt = inter;
      }
    }

    const cleaned: Vec3[] = [];
    for (const p of out) {
      const prev = cleaned[cleaned.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) > 1e-6) {
        cleaned.push(p);
      }
    }
    if (cleaned.length > 1) {
      const f0 = cleaned[0];
      const fl = cleaned[cleaned.length - 1];
      if (Math.hypot(f0[0] - fl[0], f0[1] - fl[1], f0[2] - fl[2]) < 1e-6) {
        cleaned.pop();
      }
    }

    if (cleaned.length >= 3) {
      newFaces.push(cleaned);
    }
    if (
      enterPt &&
      exitPt &&
      Math.hypot(enterPt[0] - exitPt[0], enterPt[1] - exitPt[1], enterPt[2] - exitPt[2]) > 1e-6
    ) {
      cutEdges.push([exitPt, enterPt]);
    }
  }

  if (cutEdges.length >= 3) {
    const pts: Vec3[] = [];
    for (const [p] of cutEdges) {
      if (!pts.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-5)) {
        pts.push(p);
      }
    }
    if (pts.length >= 3) {
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      const cz = pts.reduce((s, p) => s + p[2], 0) / pts.length;
      const nVec: Vec3 = [plane.nx, plane.ny, plane.nz];
      const ref: Vec3 = Math.abs(nVec[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      // u = normalize(ref × n)
      const ux = ref[1] * nVec[2] - ref[2] * nVec[1];
      const uy = ref[2] * nVec[0] - ref[0] * nVec[2];
      const uz = ref[0] * nVec[1] - ref[1] * nVec[0];
      const ul = Math.hypot(ux, uy, uz);
      const u: Vec3 = [ux / ul, uy / ul, uz / ul];
      // v = n × u (so u × v = +n, meaning ascending atan2(v, u) is CCW looking from +n!)
      const v: Vec3 = [
        nVec[1] * u[2] - nVec[2] * u[1],
        nVec[2] * u[0] - nVec[0] * u[2],
        nVec[0] * u[1] - nVec[1] * u[0],
      ];
      pts.sort((a, b) => {
        const ax = (a[0] - cx) * u[0] + (a[1] - cy) * u[1] + (a[2] - cz) * u[2];
        const ay = (a[0] - cx) * v[0] + (a[1] - cy) * v[1] + (a[2] - cz) * v[2];
        const bx = (b[0] - cx) * u[0] + (b[1] - cy) * u[1] + (b[2] - cz) * u[2];
        const by = (b[0] - cx) * v[0] + (b[1] - cy) * v[1] + (b[2] - cz) * v[2];
        return Math.atan2(ay, ax) - Math.atan2(by, bx);
      });
      newFaces.push(pts);
    }
  }

  return newFaces;
}

function makeBoxFaces(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
): Vec3[][] {
  // All 6 faces ordered strictly CCW when viewed from outside
  return [
    [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], // +X
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], // -X
    [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], // +Y
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], // -Y
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], // +Z
    [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], // -Z
  ];
}

function polyVolume(faces: Vec3[][]): number {
  let vol = 0;
  for (const f of faces) {
    const a = f[0];
    for (let i = 1; i < f.length - 1; i++) {
      const b = f[i];
      const c = f[i + 1];
      vol +=
        (a[0] * (b[1] * c[2] - b[2] * c[1]) +
          a[1] * (b[2] * c[0] - b[0] * c[2]) +
          a[2] * (b[0] * c[1] - b[1] * c[0])) /
        6;
    }
  }
  return Math.abs(vol);
}

function uniqueVertices(faces: Vec3[][]): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (const f of faces) {
    for (const p of f) {
      if (!pts.some((q) => Math.hypot(p[0] - q.x, p[1] - q.y, p[2] - q.z) < 1e-5)) {
        pts.push(new THREE.Vector3(p[0], p[1], p[2]));
      }
    }
  }
  return pts;
}

function extractOuterStickers(faces: Vec3[][]): BaguaStickerFace[] {
  const stickers: BaguaStickerFace[] = [];
  const eps = 1e-4;
  const specs: {
    axisIdx: 0 | 1 | 2;
    targetVal: number;
    normal: [number, number, number];
    color: FaceColor;
  }[] = [
    { axisIdx: 1, targetVal: 1, normal: [0, 1, 0], color: 'W' },
    { axisIdx: 1, targetVal: -1, normal: [0, -1, 0], color: 'Y' },
    { axisIdx: 2, targetVal: 1, normal: [0, 0, 1], color: 'G' },
    { axisIdx: 2, targetVal: -1, normal: [0, 0, -1], color: 'B' },
    { axisIdx: 0, targetVal: 1, normal: [1, 0, 0], color: 'R' },
    { axisIdx: 0, targetVal: -1, normal: [-1, 0, 0], color: 'O' },
  ];

  for (const f of faces) {
    for (const spec of specs) {
      if (f.every((pt) => Math.abs(pt[spec.axisIdx] - spec.targetVal) < eps)) {
        stickers.push({
          color: spec.color,
          localNormal: spec.normal,
          polygon: f.map((pt) => [pt[0], pt[1], pt[2]] as Vec3),
        });
        break;
      }
    }
  }
  return stickers;
}

export class BaguaEngine {
  readonly pieces: BaguaPiece[] = [];
  private readonly tmpVec = new THREE.Vector3();

  constructor() {
    this.reset();
  }

  reset(): void {
    this.pieces.length = 0;
    const d = BAGUA_D;
    let id = 0;

    const addPiece = (kind: BaguaPieceKind, polyFaces: Vec3[][]) => {
      const stickers = extractOuterStickers(polyFaces);
      if (stickers.length === 0) return;
      this.pieces.push({
        id: id++,
        kind,
        quat: new THREE.Quaternion(),
        polyFaces,
        localVertices: uniqueVertices(polyFaces),
        stickers,
      });
    };

    // 1. 8 Corners: [±d, ±1]^3
    for (const sx of [-1, 1] as const) {
      for (const sy of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          const box = makeBoxFaces(
            sx < 0 ? -1 : d,
            sx < 0 ? -d : 1,
            sy < 0 ? -1 : d,
            sy < 0 ? -d : 1,
            sz < 0 ? -1 : d,
            sz < 0 ? -d : 1,
          );
          addPiece('corner', box);
        }
      }
    }

    // 2. 6 Face-Center Slabs -> 1 Regular Octagon + 4 Center-Corner Triangles each
    const buildCenterSlab = (axis: Axis, sign: 1 | -1) => {
      const x0 = axis === 'x' ? (sign > 0 ? d : -1) : -d;
      const x1 = axis === 'x' ? (sign > 0 ? 1 : -d) : d;
      const y0 = axis === 'y' ? (sign > 0 ? d : -1) : -d;
      const y1 = axis === 'y' ? (sign > 0 ? 1 : -d) : d;
      const z0 = axis === 'z' ? (sign > 0 ? d : -1) : -d;
      const z1 = axis === 'z' ? (sign > 0 ? 1 : -d) : d;
      const slab = makeBoxFaces(x0, x1, y0, y1, z0, z1);

      const diagPlanes: Plane[] = [];
      if (axis === 'y') {
        for (const s1 of [-1, 1]) {
          for (const s2 of [-1, 1]) {
            diagPlanes.push({ nx: s1 * Math.SQRT1_2, ny: 0, nz: s2 * Math.SQRT1_2, c: d });
          }
        }
      } else if (axis === 'x') {
        for (const s1 of [-1, 1]) {
          for (const s2 of [-1, 1]) {
            diagPlanes.push({ nx: 0, ny: s1 * Math.SQRT1_2, nz: s2 * Math.SQRT1_2, c: d });
          }
        }
      } else {
        for (const s1 of [-1, 1]) {
          for (const s2 of [-1, 1]) {
            diagPlanes.push({ nx: s1 * Math.SQRT1_2, ny: s2 * Math.SQRT1_2, nz: 0, c: d });
          }
        }
      }

      let oct = slab;
      for (const p of diagPlanes) oct = clipPolyhedron(oct, p);
      if (polyVolume(oct) > 1e-6) addPiece('octagon', oct);

      for (const p of diagPlanes) {
        const tri = clipPolyhedron(slab, { nx: -p.nx, ny: -p.ny, nz: -p.nz, c: -p.c });
        if (polyVolume(tri) > 1e-6) addPiece('center-tri', tri);
      }
    };

    buildCenterSlab('x', 1);
    buildCenterSlab('x', -1);
    buildCenterSlab('y', 1);
    buildCenterSlab('y', -1);
    buildCenterSlab('z', 1);
    buildCenterSlab('z', -1);

    // 3. 12 Edge Prisms -> 2 Wing-Kites + 4 Half-Triangles each (6 visible pieces per edge)
    const buildEdgePrism = (fixedA: Axis, sA: 1 | -1, fixedB: Axis, sB: 1 | -1) => {
      const freeAxis = (['x', 'y', 'z'] as Axis[]).find((a) => a !== fixedA && a !== fixedB)!;
      const b: Record<Axis, [number, number]> = { x: [-d, d], y: [-d, d], z: [-d, d] };
      b[fixedA] = sA > 0 ? [d, 1] : [-1, -d];
      b[fixedB] = sB > 0 ? [d, 1] : [-1, -d];
      const prism = makeBoxFaces(b.x[0], b.x[1], b.y[0], b.y[1], b.z[0], b.z[1]);

      const mkPlane = (a: Axis, sa: number, fb: Axis, sb: number): Plane => {
        const p: Plane = { nx: 0, ny: 0, nz: 0, c: d };
        p[a === 'x' ? 'nx' : a === 'y' ? 'ny' : 'nz'] = sa * Math.SQRT1_2;
        p[fb === 'x' ? 'nx' : fb === 'y' ? 'ny' : 'nz'] = sb * Math.SQRT1_2;
        return p;
      };

      const planes = [
        mkPlane(fixedA, sA, freeAxis, 1),
        mkPlane(fixedA, sA, freeAxis, -1),
        mkPlane(fixedB, sB, freeAxis, 1),
        mkPlane(fixedB, sB, freeAxis, -1),
      ];

      for (let mask = 0; mask < 16; mask++) {
        let poly = prism;
        for (let i = 0; i < 4; i++) {
          const sign = mask & (1 << i) ? 1 : -1;
          const pl = planes[i];
          poly = clipPolyhedron(poly, {
            nx: pl.nx * sign,
            ny: pl.ny * sign,
            nz: pl.nz * sign,
            c: pl.c * sign,
          });
          if (poly.length === 0) break;
        }
        if (polyVolume(poly) > 1e-6) {
          const stickers = extractOuterStickers(poly);
          if (stickers.length > 0) {
            const kind: BaguaPieceKind = stickers.length >= 2 ? 'kite' : 'half-tri';
            addPiece(kind, poly);
          }
        }
      }
    };

    for (const sx of [-1, 1] as const) {
      for (const sy of [-1, 1] as const) buildEdgePrism('x', sx, 'y', sy);
    }
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) buildEdgePrism('x', sx, 'z', sz);
    }
    for (const sy of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) buildEdgePrism('y', sy, 'z', sz);
    }
  }

  private getPieceAxisRange(piece: BaguaPiece, axis: Axis): [number, number] {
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
   * Bagua Cube only turns outer faces: layer 0 (-axis <= -d) and layer 2 (+axis >= +d).
   * Returns -1 if piece is in the middle band or straddling a cut plane along `axis`.
   */
  getPieceLayer(pieceId: number, axis: Axis): number {
    const piece = this.pieces[pieceId];
    if (!piece) return -1;
    const [min, max] = this.getPieceAxisRange(piece, axis);
    if (min >= BAGUA_D - CUT_EPS) return 2;
    if (max <= -BAGUA_D + CUT_EPS) return 0;
    return -1;
  }

  /**
   * Exact geometric cut-plane straddling check for outer faces (layer 0 or layer 2).
   * Every outer face can rotate in 45° steps!
   */
  checkMove(axis: Axis, layer: number): MoveCheckResult {
    if (layer !== 0 && layer !== 2) {
      return { allowed: false, pieceIds: [], blockingIds: [], stepAngleRad: Math.PI / 4 };
    }

    const pieceIds: number[] = [];
    const blockingIds: number[] = [];

    for (const p of this.pieces) {
      const [min, max] = this.getPieceAxisRange(p, axis);
      if (layer === 2) {
        if (min < BAGUA_D - CUT_EPS && max > BAGUA_D + CUT_EPS) {
          blockingIds.push(p.id);
        } else if (min >= BAGUA_D - CUT_EPS) {
          pieceIds.push(p.id);
        }
      } else {
        if (min < -BAGUA_D - CUT_EPS && max > -BAGUA_D + CUT_EPS) {
          blockingIds.push(p.id);
        } else if (max <= -BAGUA_D + CUT_EPS) {
          pieceIds.push(p.id);
        }
      }
    }

    return {
      allowed: blockingIds.length === 0 && pieceIds.length > 0,
      pieceIds,
      blockingIds,
      stepAngleRad: Math.PI / 4,
    };
  }

  applyMove(axis: Axis, layer: number, steps45: number): PuzzleMove | null {
    const check = this.checkMove(axis, layer);
    if (!check.allowed) return null;

    const norm = ((steps45 % 8) + 8) % 8;
    const notation = formatBaguaNotation(axis, layer, norm);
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

  getStatus(): BaguaStatus {
    let tiltedPieces = 0;
    const v = new THREE.Vector3();

    for (const p of this.pieces) {
      let pieceTilted = false;
      for (const s of p.stickers) {
        v.set(...s.localNormal).applyQuaternion(p.quat);
        const maxAxis = Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
        if (maxAxis < 0.98) {
          pieceTilted = true;
          break;
        }
      }
      if (!pieceTilted && p.kind === 'octagon') {
        // Check if octagon itself is rotated 45° in-plane
        v.set(1, 0, 0).applyQuaternion(p.quat);
        if (Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) < 0.98) {
          pieceTilted = true;
        }
      }
      if (pieceTilted) tiltedPieces++;
    }

    let hasBandagedLayer = false;
    const axes: Axis[] = ['x', 'y', 'z'];
    for (const axis of axes) {
      for (const layer of [0, 2]) {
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
      // Ensure octagonal centers are aligned to the cubic grid (not left at 45°)
      if (p.kind === 'octagon') {
        v.set(1, 0, 0).applyQuaternion(p.quat);
        if (Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) < 0.985) {
          return false;
        }
      }
      for (const s of p.stickers) {
        v.set(...s.localNormal).applyQuaternion(p.quat);
        const ax = Math.abs(v.x);
        const ay = Math.abs(v.y);
        const az = Math.abs(v.z);
        if (Math.max(ax, ay, az) < 0.985) return false;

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
      if (count !== 25) return false;
    }
    return true;
  }

  clone(): BaguaEngine {
    const copy = new BaguaEngine();
    for (let i = 0; i < this.pieces.length; i++) {
      copy.pieces[i].quat.copy(this.pieces[i].quat);
    }
    return copy;
  }

  /**
   * 3-Phase DaYan Bagua Cube Scrambler:
   *   Phase 1 (Cubic 3×3):      Pure 90°/180° turns across all 6 faces to thoroughly
   *                             permute all corners and edge assemblies while unbandaged.
   *   Phase 2 (Edge/Center Split): Structured 45° -> 90° -> -45° jumble bursts interleaved
   *                             with 90° turns to shatter kites, half-triangles, and
   *                             center-corner triangles across every face without locking up.
   *   Phase 3 (Heavy Jumbling): Aggressive multi-axis 45° shapeshifting moves that maximize
   *                             tilted/protruding pieces and deep bandaging at the end.
   */
  generateScramble(): PuzzleMove[] {
    const sim = this.clone();
    const axes: Axis[] = ['x', 'y', 'z'];
    const moves: PuzzleMove[] = [];
    let lastAxis: Axis | null = null;
    let lastLayer = -1;

    const pushIfLegal = (
      axis: Axis,
      layer: number,
      steps: number,
      phaseLabel: string,
    ): boolean => {
      const applied = sim.applyMove(axis, layer, steps);
      if (!applied) return false;
      moves.push({ ...applied, phaseLabel });
      lastAxis = axis;
      lastLayer = layer;
      return true;
    };

    const pickRandom = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

    // ------------------------------------------------------------------
    // PHASE 1: Pure Cubic 3×3 Scramble (14 moves of 90°/180°)
    // Guarantees all 8 corners and 12 edges are thoroughly mixed first.
    // ------------------------------------------------------------------
    const phase1Label = 'Phase 1/3 · Cubic';
    for (let i = 0; i < 14; i++) {
      const candidates: { axis: Axis; layer: number }[] = [];
      for (const axis of axes) {
        for (const layer of [0, 2]) {
          if (axis === lastAxis && layer === lastLayer) continue;
          if (!sim.checkMove(axis, layer).allowed) continue;
          candidates.push({ axis, layer });
        }
      }
      if (candidates.length === 0) break;

      // Prefer switching axes so moves don't stay on opposite faces
      const diffAxis = candidates.filter((c) => c.axis !== lastAxis);
      const pool = diffAxis.length > 0 && Math.random() < 0.78 ? diffAxis : candidates;
      const chosen = pickRandom(pool);
      const steps = pickRandom([-2, 2, 4]);
      pushIfLegal(chosen.axis, chosen.layer, steps, phase1Label);
    }

    // ------------------------------------------------------------------
    // PHASE 2: Controlled Edge & Center-Triangle Splitting (~22 moves)
    // Repeatedly performs: Face A ±45° -> perpendicular Face B 90°/180°
    // -> Face A back ∓45° -> 1–2 orthogonal 90° mixing turns on other axes.
    // ------------------------------------------------------------------
    const phase2Label = 'Phase 2/3 · Splitting';
    const splitCycles = 6;
    for (let cycle = 0; cycle < splitCycles; cycle++) {
      // Pick a face A that allows ±45° AND leaves perpendicular faces open
      const faceCandidates: { axis: Axis; layer: number; halfDir: 1 | -1 }[] = [];
      for (const axis of axes) {
        for (const layer of [0, 2]) {
          if (axis === lastAxis && layer === lastLayer) continue;
          if (!sim.checkMove(axis, layer).allowed) continue;
          for (const halfDir of [-1, 1] as const) {
            const probe = sim.clone();
            if (!probe.applyMove(axis, layer, halfDir)) continue;
            // Check perpendicular faces are open
            const perpOpen = axes
              .filter((a) => a !== axis)
              .flatMap((a) => [0, 2].map((l) => ({ axis: a, layer: l })))
              .filter((fl) => probe.checkMove(fl.axis, fl.layer).allowed);
            if (perpOpen.length >= 2) {
              faceCandidates.push({ axis, layer, halfDir });
            }
          }
        }
      }

      if (faceCandidates.length === 0) break;

      // Bias toward different axis from previous cycle to split all 6 faces evenly
      const diffFace = faceCandidates.filter((c) => c.axis !== lastAxis);
      const chosenA = pickRandom(diffFace.length > 0 ? diffFace : faceCandidates);

      // Step 2a: Half-turn face A by ±45°
      if (!pushIfLegal(chosenA.axis, chosenA.layer, chosenA.halfDir, phase2Label)) continue;

      // Step 2b: Turn 1 (or 2 opposite) perpendicular faces by ±90°/180° to swap split pieces!
      const perpCandidates = axes
        .filter((a) => a !== chosenA.axis)
        .flatMap((a) => [0, 2].map((l) => ({ axis: a, layer: l })))
        .filter((fl) => sim.checkMove(fl.axis, fl.layer).allowed);

      if (perpCandidates.length > 0) {
        const chosenB = pickRandom(perpCandidates);
        const stepsB = pickRandom([-2, 2, -2, 2, 4]);
        pushIfLegal(chosenB.axis, chosenB.layer, stepsB, phase2Label);

        // Sometimes also turn the opposite face of B by 90° for double-sided splitting
        if (Math.random() < 0.45) {
          const oppLayer = chosenB.layer === 2 ? 0 : 2;
          if (sim.checkMove(chosenB.axis, oppLayer).allowed) {
            pushIfLegal(chosenB.axis, oppLayer, pickRandom([-2, 2]), phase2Label);
          }
        }
      }

      // Step 2c: Re-align face A by returning ∓45° (or continuing +45° to 90°) if legal
      const returnSteps = Math.random() < 0.65 ? -chosenA.halfDir : chosenA.halfDir;
      if (sim.checkMove(chosenA.axis, chosenA.layer).allowed) {
        pushIfLegal(chosenA.axis, chosenA.layer, returnSteps, phase2Label);
      }

      // Step 2d: Mix with 1–2 orthogonal 90° turns on other faces to scatter split pieces globally
      const mixCount = Math.random() < 0.5 ? 2 : 1;
      for (let m = 0; m < mixCount; m++) {
        const mixFaces = axes
          .flatMap((a) => [0, 2].map((l) => ({ axis: a, layer: l })))
          .filter(
            (fl) =>
              !(fl.axis === lastAxis && fl.layer === lastLayer) &&
              sim.checkMove(fl.axis, fl.layer).allowed,
          );
        if (mixFaces.length === 0) break;
        const diffMix = mixFaces.filter((fl) => fl.axis !== lastAxis);
        const chosenM = pickRandom(diffMix.length > 0 ? diffMix : mixFaces);
        pushIfLegal(chosenM.axis, chosenM.layer, pickRandom([-2, 2, 4]), phase2Label);
      }
    }

    // ------------------------------------------------------------------
    // PHASE 3: Heavy Deep Jumbling & Worst Shapeshifting Finale (12 moves)
    // Maximizes multi-axis 45° offsets, protruding corners/kites, and bandaging.
    // ------------------------------------------------------------------
    const phase3Label = 'Phase 3/3 · Jumbling';
    const phase3Moves = 12;
    for (let i = 0; i < phase3Moves; i++) {
      const isFinalMoves = i >= phase3Moves - 3;
      const candidates: { axis: Axis; layer: number; steps: number; weight: number }[] = [];

      for (const axis of axes) {
        for (const layer of [0, 2]) {
          if (axis === lastAxis && layer === lastLayer) continue;
          if (!sim.checkMove(axis, layer).allowed) continue;

          const stepOptions = isFinalMoves ? [-1, 1, -3, 3, -2, 2] : [-1, 1, -2, 2, 4];
          for (const steps of stepOptions) {
            const probe = sim.clone();
            if (!probe.applyMove(axis, layer, steps)) continue;

            const status = probe.getStatus();
            let openFaces = 0;
            for (const a2 of axes) {
              for (const l2 of [0, 2]) {
                if (a2 === axis && l2 === layer) continue;
                if (probe.checkMove(a2, l2).allowed) openFaces++;
              }
            }

            // Before the final 2 moves, keep at least 1 other face open so jumbling continues
            if (!isFinalMoves && openFaces === 0) continue;

            const isHalf = Math.abs(steps) % 2 === 1;
            const tiltBonus = 1 + status.tiltedPieces * 0.08;
            const bandageBonus = isFinalMoves && status.hasBandagedLayer ? 2.4 : 1.0;
            const opennessBonus = isFinalMoves ? 1.0 : openFaces >= 2 ? 1.8 : 0.7;
            const weight = (isHalf ? 3.0 : 1.2) * tiltBonus * bandageBonus * opennessBonus;
            candidates.push({ axis, layer, steps, weight });
          }
        }
      }

      if (candidates.length === 0) break;

      const totalW = candidates.reduce((acc, c) => acc + c.weight, 0);
      let r = Math.random() * totalW;
      let chosen = candidates[0];
      for (const c of candidates) {
        r -= c.weight;
        if (r <= 0) {
          chosen = c;
          break;
        }
      }

      pushIfLegal(chosen.axis, chosen.layer, chosen.steps, phase3Label);
    }

    return moves;
  }
}
