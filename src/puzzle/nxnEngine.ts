import * as THREE from 'three';
import { Axis, FaceColor, MoveCheckResult, PuzzleMove, StickerInfo } from './types';

export type Int3 = [number, number, number];
export type IntMat3 = [
  number, number, number,
  number, number, number,
  number, number, number,
];

export interface NxNCubie {
  id: number;
  ix: number;
  iy: number;
  iz: number;
  /** Exact integer 3x3 column-major orientation matrix (entries in {-1, 0, 1}) */
  mat: IntMat3;
  stickers: StickerInfo[];
}

function identityMat3(): IntMat3 {
  return [1, 0, 0, 0, 1, 0, 0, 0, 1];
}

/**
 * Exact 90-degree rotation matrix around +axis by `steps` * 90 deg (right-hand rule).
 * Column-major 3x3 matching THREE.Matrix3 / Matrix4.
 */
function rotationMat3(axis: Axis, steps: number): IntMat3 {
  const k = ((steps % 4) + 4) % 4;
  if (k === 0) return identityMat3();
  // cos and sin of k * 90°
  const c = k === 2 ? -1 : 0;
  const s = k === 1 ? 1 : k === 3 ? -1 : 0;

  if (axis === 'x') {
    // col0=(1,0,0), col1=(0,c,s), col2=(0,-s,c)
    return [1, 0, 0, 0, c, s, 0, -s, c];
  } else if (axis === 'y') {
    // col0=(c,0,-s), col1=(0,1,0), col2=(s,0,c)
    return [c, 0, -s, 0, 1, 0, s, 0, c];
  } else {
    // col0=(c,s,0), col1=(-s,c,0), col2=(0,0,1)
    return [c, s, 0, -s, c, 0, 0, 0, 1];
  }
}

function mulMat3(a: IntMat3, b: IntMat3): IntMat3 {
  // Column-major C = A * B
  const out = new Array<number>(9) as IntMat3;
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 3; row++) {
      out[col * 3 + row] =
        a[0 * 3 + row] * b[col * 3 + 0] +
        a[1 * 3 + row] * b[col * 3 + 1] +
        a[2 * 3 + row] * b[col * 3 + 2];
    }
  }
  return out;
}

function applyMat3Vec(m: IntMat3, v: Int3): Int3 {
  return [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ];
}

export function formatNxNNotation(size: number, axis: Axis, layer: number, steps: number): string {
  const normSteps = ((steps % 4) + 4) % 4;
  if (normSteps === 0) return '';

  // Determine canonical face & clockwise direction (looking at that face from outside)
  // For +axis outer layer (layer === size - 1): clockwise looking from +axis is -90° (steps = -1 => 3)
  // For -axis outer layer (layer === 0): clockwise looking from -axis is +90° (steps = +1 => 1)
  let base = '';
  let cwSteps = 3; // which normSteps corresponds to clockwise (no prime)

  const mid = (size - 1) / 2;

  if (axis === 'x') {
    if (layer === size - 1) {
      base = 'R';
      cwSteps = 3;
    } else if (layer === 0) {
      base = 'L';
      cwSteps = 1;
    } else if (layer === mid) {
      base = 'M';
      cwSteps = 1; // M follows L
    } else if (layer > mid) {
      base = `${size - layer}R`;
      cwSteps = 3;
    } else {
      base = `${layer + 1}L`;
      cwSteps = 1;
    }
  } else if (axis === 'y') {
    if (layer === size - 1) {
      base = 'U';
      cwSteps = 3;
    } else if (layer === 0) {
      base = 'D';
      cwSteps = 1;
    } else if (layer === mid) {
      base = 'E';
      cwSteps = 1; // E follows D
    } else if (layer > mid) {
      base = `${size - layer}U`;
      cwSteps = 3;
    } else {
      base = `${layer + 1}D`;
      cwSteps = 1;
    }
  } else {
    if (layer === size - 1) {
      base = 'F';
      cwSteps = 3;
    } else if (layer === 0) {
      base = 'B';
      cwSteps = 1;
    } else if (layer === mid) {
      base = 'S';
      cwSteps = 3; // S follows F
    } else if (layer > mid) {
      base = `${size - layer}F`;
      cwSteps = 3;
    } else {
      base = `${layer + 1}B`;
      cwSteps = 1;
    }
  }

  if (normSteps === 2) return `${base}2`;
  return normSteps === cwSteps ? base : `${base}'`;
}

export class NxNEngine {
  readonly size: number;
  readonly cubies: NxNCubie[] = [];
  readonly cubieSpan: number;

  constructor(size: number) {
    this.size = Math.max(2, Math.min(32, Math.round(size)));
    // Total cube width is 2.0 (spanning [-1, 1])
    this.cubieSpan = 2.0 / this.size;
    this.reset();
  }

  reset(): void {
    this.cubies.length = 0;
    const n = this.size;
    let id = 0;
    const stickerSize = this.cubieSpan * 0.84;
    const half = this.cubieSpan * 0.5;

    for (let ix = 0; ix < n; ix++) {
      for (let iy = 0; iy < n; iy++) {
        for (let iz = 0; iz < n; iz++) {
          // Only outer shell cubies
          if (
            ix !== 0 && ix !== n - 1 &&
            iy !== 0 && iy !== n - 1 &&
            iz !== 0 && iz !== n - 1
          ) {
            continue;
          }

          const stickers: StickerInfo[] = [];
          if (iy === n - 1) {
            stickers.push({
              color: 'W',
              localNormal: [0, 1, 0],
              localCenter: [0, half, 0],
              localTangentU: [1, 0, 0],
              localTangentV: [0, 0, -1],
              width: stickerSize,
              height: stickerSize,
            });
          }
          if (iy === 0) {
            stickers.push({
              color: 'Y',
              localNormal: [0, -1, 0],
              localCenter: [0, -half, 0],
              localTangentU: [1, 0, 0],
              localTangentV: [0, 0, 1],
              width: stickerSize,
              height: stickerSize,
            });
          }
          if (iz === n - 1) {
            stickers.push({
              color: 'G',
              localNormal: [0, 0, 1],
              localCenter: [0, 0, half],
              localTangentU: [1, 0, 0],
              localTangentV: [0, 1, 0],
              width: stickerSize,
              height: stickerSize,
            });
          }
          if (iz === 0) {
            stickers.push({
              color: 'B',
              localNormal: [0, 0, -1],
              localCenter: [0, 0, -half],
              localTangentU: [-1, 0, 0],
              localTangentV: [0, 1, 0],
              width: stickerSize,
              height: stickerSize,
            });
          }
          if (ix === n - 1) {
            stickers.push({
              color: 'R',
              localNormal: [1, 0, 0],
              localCenter: [half, 0, 0],
              localTangentU: [0, 0, -1],
              localTangentV: [0, 1, 0],
              width: stickerSize,
              height: stickerSize,
            });
          }
          if (ix === 0) {
            stickers.push({
              color: 'O',
              localNormal: [-1, 0, 0],
              localCenter: [-half, 0, 0],
              localTangentU: [0, 0, 1],
              localTangentV: [0, 1, 0],
              width: stickerSize,
              height: stickerSize,
            });
          }

          this.cubies.push({
            id: id++,
            ix,
            iy,
            iz,
            mat: identityMat3(),
            stickers,
          });
        }
      }
    }
  }

  getCubiePosition(cubie: NxNCubie, out = new THREE.Vector3()): THREE.Vector3 {
    const offset = (this.size - 1) / 2;
    return out.set(
      (cubie.ix - offset) * this.cubieSpan,
      (cubie.iy - offset) * this.cubieSpan,
      (cubie.iz - offset) * this.cubieSpan,
    );
  }

  getCubieQuaternion(cubie: NxNCubie, out = new THREE.Quaternion()): THREE.Quaternion {
    const m = cubie.mat;
    const mat4 = new THREE.Matrix4().set(
      m[0], m[3], m[6], 0,
      m[1], m[4], m[7], 0,
      m[2], m[5], m[8], 0,
      0, 0, 0, 1,
    );
    return out.setFromRotationMatrix(mat4);
  }

  getPieceLayer(pieceId: number, axis: Axis): number {
    const c = this.cubies[pieceId];
    if (!c) return -1;
    return axis === 'x' ? c.ix : axis === 'y' ? c.iy : c.iz;
  }

  checkMove(axis: Axis, layer: number): MoveCheckResult {
    const pieceIds: number[] = [];
    for (const c of this.cubies) {
      const coord = axis === 'x' ? c.ix : axis === 'y' ? c.iy : c.iz;
      if (coord === layer) {
        pieceIds.push(c.id);
      }
    }
    return {
      allowed: pieceIds.length > 0,
      pieceIds,
      blockingIds: [],
      stepAngleRad: Math.PI / 2,
    };
  }

  applyMove(axis: Axis, layer: number, steps: number): PuzzleMove {
    const normSteps = ((steps % 4) + 4) % 4;
    const notation = formatNxNNotation(this.size, axis, layer, normSteps);
    if (normSteps === 0) {
      return { axis, layer, steps: 0, notation };
    }

    const rot = rotationMat3(axis, normSteps);
    const nMinus1 = this.size - 1;

    for (const c of this.cubies) {
      const coord = axis === 'x' ? c.ix : axis === 'y' ? c.iy : c.iz;
      if (coord !== layer) continue;

      // Map [0..n-1] to doubled centered integers [-(n-1) .. +(n-1)] to stay exact integer!
      const dx = 2 * c.ix - nMinus1;
      const dy = 2 * c.iy - nMinus1;
      const dz = 2 * c.iz - nMinus1;
      const [rx, ry, rz] = applyMat3Vec(rot, [dx, dy, dz]);
      c.ix = (rx + nMinus1) / 2;
      c.iy = (ry + nMinus1) / 2;
      c.iz = (rz + nMinus1) / 2;
      c.mat = mulMat3(rot, c.mat);
    }

    return { axis, layer, steps: normSteps === 3 ? -1 : normSteps, notation };
  }

  isSolved(): boolean {
    const faceColors = new Map<string, FaceColor>();
    const faceCounts = new Map<string, number>();

    for (const c of this.cubies) {
      for (const s of c.stickers) {
        const [nx, ny, nz] = applyMat3Vec(c.mat, s.localNormal);
        const key = `${nx},${ny},${nz}`;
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
    const expected = this.size * this.size;
    for (const count of faceCounts.values()) {
      if (count !== expected) return false;
    }
    return true;
  }

  generateScramble(length?: number): PuzzleMove[] {
    // Complexity-scaled WCA+ scramble length ensuring every slice on 2x2..32x32 gets deeply mixed
    const defaultCount =
      this.size === 2
        ? 22
        : this.size === 3
          ? 32
          : this.size === 4
            ? 54
            : this.size === 5
              ? 76
              : Math.min(360, Math.round(16 + this.size * 10.5));
    const moveCount = length ?? defaultCount;
    const phase1End = Math.round(moveCount * 0.55);
    const axes: Axis[] = ['x', 'y', 'z'];
    const moves: PuzzleMove[] = [];

    // Track per-(axis,layer) usage so every slice (including all 96 slices on 32x32x32!) gets balanced coverage
    const layerUsage = new Map<string, number>();
    let lastAxis: Axis | null = null;
    const usedLayersOnLastAxis = new Set<number>();

    for (let i = 0; i < moveCount; i++) {
      const phaseLabel =
        this.size >= 4
          ? i < phase1End
            ? 'Phase 1/2 · Slice Coverage'
            : 'Phase 2/2 · Deep Mixing'
          : undefined;

      // Never allow all N layers of an axis consecutively (that would emulate a whole-cube rotation)
      const mustSwitchAxis =
        lastAxis !== null &&
        (usedLayersOnLastAxis.size >= Math.max(1, this.size - 1) || Math.random() < 0.8);
      const candidateAxes: Axis[] = mustSwitchAxis
        ? axes.filter((a) => a !== lastAxis)
        : axes;

      const candidates: { axis: Axis; layer: number; weight: number }[] = [];
      for (const axis of candidateAxes) {
        for (let layer = 0; layer < this.size; layer++) {
          if (axis === lastAxis && usedLayersOnLastAxis.has(layer)) continue;
          const used = layerUsage.get(`${axis}:${layer}`) ?? 0;
          // Strongly favor untouched/least-used slices so no stripe is left unscrambled
          const weight = 1 / (1 + used * 1.45);
          candidates.push({ axis, layer, weight });
        }
      }

      if (candidates.length === 0) {
        usedLayersOnLastAxis.clear();
        lastAxis = null;
        i--;
        continue;
      }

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

      const stepChoices = [-1, 1, -1, 1, 2];
      const steps = stepChoices[Math.floor(Math.random() * stepChoices.length)];
      const notation = formatNxNNotation(this.size, chosen.axis, chosen.layer, steps);
      moves.push({ axis: chosen.axis, layer: chosen.layer, steps, notation, phaseLabel });

      const key = `${chosen.axis}:${chosen.layer}`;
      layerUsage.set(key, (layerUsage.get(key) ?? 0) + 1);
      if (chosen.axis !== lastAxis) {
        lastAxis = chosen.axis;
        usedLayersOnLastAxis.clear();
      }
      usedLayersOnLastAxis.add(chosen.layer);
    }

    return moves;
  }
}
