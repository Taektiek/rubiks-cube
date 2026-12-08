import * as THREE from 'three';

export interface PCubesCatalogItem {
  id: number;
  name: string;
  menu: string;
  group: string;
  category: string;
  inventor: string;
  cls: string;
  file: string;
}

export interface PCubesCategoryInfo {
  key: string;
  group: string;
  category: string;
  count: number;
}

export interface PCubesCatalogData {
  total: number;
  categories: PCubesCategoryInfo[];
  puzzles: PCubesCatalogItem[];
}

export interface PCubesRawLayer {
  from: number;
  to: number;
  fixed: boolean;
  angle: number;
  minAngle: number;
  maxAngle: number;
  angles: number[];
}

export interface PCubesRawAxis {
  base: [number, number, number];
  norm: [number, number, number];
  enabled: boolean;
  turnAxesWithLayer: number;
  turnAxesWithPartNo: number;
  connected: number[][];
  layers: PCubesRawLayer[];
}

export interface PCubesRawFace {
  i: number[];
  c: string | null;
}

export interface PCubesRawPart {
  id: number;
  v: number[];
  f: PCubesRawFace[];
}

export interface PCubesRawPuzzle {
  ok: boolean;
  error?: string;
  name: string;
  menu: string;
  inventor: string;
  checkSolvedProc: number;
  axes: PCubesRawAxis[];
  parts: PCubesRawPart[];
}

export interface PCubesLayerState {
  from: number;
  to: number;
  fixed: boolean;
  angle: number;
  minAngle: number;
  maxAngle: number;
  angles: number[];
}

export interface PCubesAxisState {
  base: THREE.Vector3;
  norm: THREE.Vector3;
  enabled: boolean;
  turnAxesWithLayer: number;
  turnAxesWithPartNo: number;
  connected: number[][];
  layers: PCubesLayerState[];
}

export interface PCubesFaceState {
  indices: number[];
  color: string | null;
  localNormal: THREE.Vector3;
}

export interface PCubesPartState {
  /** Local array index 0..parts.length-1 */
  index: number;
  /** Original pCubes part id (used by turnAxesWithPartNo) */
  origId: number;
  /** Solved normalized vertices */
  solvedVertices: THREE.Vector3[];
  /** Current world vertices */
  vertices: THREE.Vector3[];
  /** Current world transform matrix (rigid SE(3)) */
  worldMatrix: THREE.Matrix4;
  faces: PCubesFaceState[];
}

export interface PCubesTurnCheck {
  allowed: boolean;
  axisIdx: number;
  layersMask: boolean[];
  partIndices: number[];
  turnWithAxes: boolean;
  stepAngleRad: number;
  validAngles: number[];
  minAngle: number;
  maxAngle: number;
}

export interface PCubesMove {
  axisIdx: number;
  layersMask: boolean[];
  angle: number;
  notation: string;
  phaseLabel?: string;
}

const INF_THRESHOLD = 500;
const ANGLE_EPS = 1e-3;
const TWO_PI = Math.PI * 2;

function normalizeAngle0To2Pi(a: number): number {
  let r = a % TWO_PI;
  if (r < -ANGLE_EPS) r += TWO_PI;
  if (Math.abs(r - TWO_PI) < ANGLE_EPS || Math.abs(r) < ANGLE_EPS) return 0;
  return r;
}

function makeAxisRotateMatrix(
  base: THREE.Vector3,
  norm: THREE.Vector3,
  angle: number,
  out = new THREE.Matrix4(),
): THREE.Matrix4 {
  const tNeg = new THREE.Matrix4().makeTranslation(-base.x, -base.y, -base.z);
  const rot = new THREE.Matrix4().makeRotationAxis(norm, angle);
  const tPos = new THREE.Matrix4().makeTranslation(base.x, base.y, base.z);
  return out.copy(tPos).multiply(rot).multiply(tNeg);
}

function orthonormalizeRigidMatrix(m: THREE.Matrix4): void {
  const e = m.elements;
  const c0 = new THREE.Vector3(e[0], e[1], e[2]).normalize();
  const c1 = new THREE.Vector3(e[4], e[5], e[6]);
  c1.addScaledVector(c0, -c1.dot(c0)).normalize();
  const c2 = new THREE.Vector3().crossVectors(c0, c1).normalize();
  e[0] = c0.x; e[1] = c0.y; e[2] = c0.z; e[3] = 0;
  e[4] = c1.x; e[5] = c1.y; e[6] = c1.z; e[7] = 0;
  e[8] = c2.x; e[9] = c2.y; e[10] = c2.z; e[11] = 0;
  e[15] = 1;
}

function computePolygonNormal(verts: THREE.Vector3[], indices: number[]): THREE.Vector3 {
  // Newell's method handles arbitrary convex & concave polygons reliably
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const n = indices.length;
  for (let i = 0; i < n; i++) {
    const a = verts[indices[i]];
    const b = verts[indices[(i + 1) % n]];
    if (!a || !b) continue;
    nx += (a.y - b.y) * (a.z + b.z);
    ny += (a.z - b.z) * (a.x + b.x);
    nz += (a.x - b.x) * (a.y + b.y);
  }
  const v = new THREE.Vector3(nx, ny, nz);
  if (v.lengthSq() > 1e-12) v.normalize();
  else v.set(0, 1, 0);
  return v;
}

export class PCubesEngine {
  readonly raw: PCubesRawPuzzle;
  readonly name: string;
  readonly menu: string;
  readonly inventor: string;
  readonly scaleFactor: number;
  readonly centerOffset: THREE.Vector3;
  readonly posDelta: number;

  axes: PCubesAxisState[] = [];
  parts: PCubesPartState[] = [];
  private origIdToIndex = new Map<number, number>();
  private partPosCache: { iFrom: number; iTo: number }[][] = [];
  private axisCacheValid: boolean[] = [];
  private hasCurvedColorRegions = false;
  private solvedColorPoles: { normal: THREE.Vector3; color: string }[] = [];

  constructor(raw: PCubesRawPuzzle) {
    this.raw = raw;
    this.name = raw.name;
    this.menu = raw.menu;
    this.inventor = raw.inventor;

    // Compute bounding center & max radius to normalize every puzzle to hero radius 1.45
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;

    for (const p of raw.parts) {
      for (let i = 0; i < p.v.length; i += 3) {
        const x = p.v[i];
        const y = p.v[i + 1];
        const z = p.v[i + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }

    if (!Number.isFinite(minX)) {
      this.centerOffset = new THREE.Vector3();
      this.scaleFactor = 1;
    } else {
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      this.centerOffset = new THREE.Vector3(cx, cy, cz);

      let maxR = 0;
      for (const p of raw.parts) {
        for (let i = 0; i < p.v.length; i += 3) {
          const r = Math.hypot(p.v[i] - cx, p.v[i + 1] - cy, p.v[i + 2] - cz);
          if (r > maxR) maxR = r;
        }
      }
      this.scaleFactor = maxR > 1e-4 ? 1.45 / maxR : 1;
    }

    this.posDelta = Math.max(2e-4, 2e-4 * this.scaleFactor);
    this.reset();
  }

  reset(): void {
    const s = this.scaleFactor;
    const c = this.centerOffset;

    this.axes = this.raw.axes.map((a) => {
      const norm = new THREE.Vector3(a.norm[0], a.norm[1], a.norm[2]);
      if (norm.lengthSq() > 1e-12) norm.normalize();
      else norm.set(0, 1, 0);

      // Transform axis base by centering + scaling
      const base = new THREE.Vector3(
        (a.base[0] - c.x) * s,
        (a.base[1] - c.y) * s,
        (a.base[2] - c.z) * s,
      );

      return {
        base,
        norm,
        enabled: a.enabled,
        turnAxesWithLayer: a.turnAxesWithLayer,
        turnAxesWithPartNo: a.turnAxesWithPartNo,
        connected: a.connected.map((g) => [...g]),
        layers: a.layers.map((l) => ({
          from: Math.abs(l.from) > INF_THRESHOLD ? l.from : l.from * s,
          to: Math.abs(l.to) > INF_THRESHOLD ? l.to : l.to * s,
          fixed: l.fixed,
          angle: l.angle,
          minAngle: l.minAngle,
          maxAngle: l.maxAngle,
          angles: l.angles.length > 0 ? [...l.angles] : [Math.PI / 2, Math.PI, (3 * Math.PI) / 2],
        })),
      };
    });

    this.origIdToIndex.clear();
    this.parts = this.raw.parts.map((p, idx) => {
      this.origIdToIndex.set(p.id, idx);
      const solvedVertices: THREE.Vector3[] = [];
      for (let i = 0; i < p.v.length; i += 3) {
        solvedVertices.push(
          new THREE.Vector3(
            (p.v[i] - c.x) * s,
            (p.v[i + 1] - c.y) * s,
            (p.v[i + 2] - c.z) * s,
          ),
        );
      }

      // Compute part centroid to orient face normals consistently outward
      const partCenter = new THREE.Vector3();
      for (const v of solvedVertices) partCenter.add(v);
      if (solvedVertices.length > 0) partCenter.divideScalar(solvedVertices.length);

      const faces: PCubesFaceState[] = p.f.map((f) => {
        const localNormal = computePolygonNormal(solvedVertices, f.i);
        // Ensure face winding / normal points away from part centroid
        const firstV = solvedVertices[f.i[0]];
        let indices = [...f.i];
        if (firstV) {
          const toFace = new THREE.Vector3().subVectors(firstV, partCenter);
          if (toFace.dot(localNormal) < 0) {
            localNormal.negate();
            indices.reverse();
          }
        }
        return {
          indices,
          color: f.c,
          localNormal,
        };
      });

      return {
        index: idx,
        origId: p.id,
        solvedVertices,
        vertices: solvedVertices.map((v) => v.clone()),
        worldMatrix: new THREE.Matrix4(),
        faces,
      };
    });

    this.invalidatePositions();

    // Detect curved/multi-facet color regions (e.g. geodesic spheres, cylinders, rounded shells)
    // where multiple differently-oriented facets intentionally share one sticker color when solved.
    const refColorDir = new Map<string, THREE.Vector3>();
    let curved = false;
    for (const part of this.parts) {
      for (const face of part.faces) {
        if (!face.color) continue;
        const prev = refColorDir.get(face.color);
        if (!prev) {
          refColorDir.set(face.color, face.localNormal);
        } else if (prev.dot(face.localNormal) < 0.96) {
          curved = true;
          break;
        }
      }
      if (curved) break;
    }
    this.hasCurvedColorRegions = curved;
    this.solvedColorPoles = [];
    if (curved) {
      for (const part of this.parts) {
        for (const face of part.faces) {
          if (!face.color) continue;
          const dup = this.solvedColorPoles.some(
            (p) => p.color === face.color && p.normal.dot(face.localNormal) > 0.998,
          );
          if (!dup) {
            this.solvedColorPoles.push({
              normal: face.localNormal.clone(),
              color: face.color,
            });
          }
        }
      }
    }
  }

  private invalidatePositions(): void {
    this.axisCacheValid = new Array(this.axes.length).fill(false);
    this.partPosCache = new Array(this.axes.length);
  }

  private ensureAxisCache(axisIdx: number): void {
    if (this.axisCacheValid[axisIdx]) return;
    const axis = this.axes[axisIdx];
    const baseProj = axis.norm.dot(axis.base);
    const delta = this.posDelta;
    const layers = axis.layers;
    const nLayers = layers.length;
    const arr: { iFrom: number; iTo: number }[] = new Array(this.parts.length);

    for (let pIdx = 0; pIdx < this.parts.length; pIdx++) {
      const verts = this.parts[pIdx].vertices;
      let aMin = Infinity;
      let aMax = -Infinity;
      for (let vi = 0; vi < verts.length; vi++) {
        const d = verts[vi].dot(axis.norm) - baseProj;
        if (d < aMin) aMin = d;
        if (d > aMax) aMax = d;
      }

      let iFrom = 0;
      for (let i = 1; i < nLayers; i++) {
        if (layers[i].from < aMin + delta) iFrom = i;
        else break;
      }

      let iTo = nLayers - 1;
      for (let i = nLayers - 2; i >= 0; i--) {
        if (layers[i].to > aMax - delta) iTo = i;
        else break;
      }

      if (iTo < iFrom) iTo = iFrom;
      arr[pIdx] = { iFrom, iTo };
    }

    this.partPosCache[axisIdx] = arr;
    this.axisCacheValid[axisIdx] = true;
  }

  getPartPosition(axisIdx: number, partIdx: number): { iFrom: number; iTo: number } {
    this.ensureAxisCache(axisIdx);
    return this.partPosCache[axisIdx][partIdx];
  }

  private isPlaneBlocked(axisIdx: number, planeNo: number): boolean {
    const axis = this.axes[axisIdx];
    if (!axis || !axis.enabled) return true;
    this.ensureAxisCache(axisIdx);
    const cache = this.partPosCache[axisIdx];
    for (let i = 0; i < cache.length; i++) {
      const { iFrom, iTo } = cache[i];
      if (iFrom < planeNo + 1 && iTo > planeNo) return true;
    }
    return false;
  }

  private isTurnWithAxes(axisIdx: number, layersMask: boolean[]): boolean {
    const axis = this.axes[axisIdx];
    if (axis.turnAxesWithLayer >= 0 && layersMask[axis.turnAxesWithLayer]) {
      return true;
    }
    if (axis.turnAxesWithPartNo >= 0) {
      const partIdx = this.origIdToIndex.get(axis.turnAxesWithPartNo);
      if (partIdx !== undefined) {
        const { iFrom, iTo } = this.getPartPosition(axisIdx, partIdx);
        for (let i = iFrom; i <= iTo; i++) {
          if (layersMask[i]) return true;
        }
      }
    }
    return false;
  }

  private isLayerFixed(axisIdx: number, layersMask: boolean[]): boolean {
    const axis = this.axes[axisIdx];
    for (let i = 0; i < layersMask.length; i++) {
      if (layersMask[i] && axis.layers[i]?.fixed) return true;
    }
    return false;
  }

  private isLayerValidAngle(layer: PCubesLayerState, totalAngle: number): boolean {
    const norm = normalizeAngle0To2Pi(totalAngle);
    if (norm < ANGLE_EPS) return true;
    for (const a of layer.angles) {
      const na = normalizeAngle0To2Pi(a);
      if (Math.abs(norm - na) < 0.015) return true;
    }
    return false;
  }

  private computeValidDeltaAngles(
    axisIdx: number,
    layersMask: boolean[],
  ): { validAngles: number[]; minAngle: number; maxAngle: number } {
    const axis = this.axes[axisIdx];
    const turnWithAxes = this.isTurnWithAxes(axisIdx, layersMask);

    let minAngle = -1e6;
    let maxAngle = 1e6;

    if (!turnWithAxes) {
      for (let i = 0; i < layersMask.length; i++) {
        if (!layersMask[i]) continue;
        const l = axis.layers[i];
        minAngle = Math.max(minAngle, l.minAngle - l.angle);
        maxAngle = Math.min(maxAngle, l.maxAngle - l.angle);
      }
    } else {
      for (let i = 0; i < layersMask.length; i++) {
        if (layersMask[i]) continue;
        const l = axis.layers[i];
        minAngle = Math.max(minAngle, -(l.maxAngle - l.angle));
        maxAngle = Math.min(maxAngle, -(l.minAngle - l.angle));
      }
    }

    // Collect candidate positive angles from the first active layer's available angles
    const activeIndices: number[] = [];
    for (let i = 0; i < layersMask.length; i++) {
      if (turnWithAxes ? !layersMask[i] : layersMask[i]) {
        activeIndices.push(i);
      }
    }
    if (activeIndices.length === 0) {
      return { validAngles: [], minAngle, maxAngle };
    }

    const firstLayer = axis.layers[activeIndices[0]];
    const candidateTargets = [0, ...firstLayer.angles];
    const validSet: number[] = [];

    const checkDelta = (delta: number) => {
      if (Math.abs(delta) < 0.01) return;
      if (delta < minAngle - ANGLE_EPS || delta > maxAngle + ANGLE_EPS) return;
      for (const li of activeIndices) {
        const l = axis.layers[li];
        const nextA = turnWithAxes ? l.angle - delta : l.angle + delta;
        if (!this.isLayerValidAngle(l, nextA)) return;
      }
      if (!validSet.some((v) => Math.abs(v - delta) < 0.015)) {
        validSet.push(delta);
      }
    };

    for (const target of candidateTargets) {
      const base = turnWithAxes
        ? normalizeAngle0To2Pi(firstLayer.angle - target)
        : normalizeAngle0To2Pi(target - firstLayer.angle);
      if (base > 0.01) {
        checkDelta(base);
        checkDelta(base - TWO_PI);
      }
    }

    validSet.sort((a, b) => Math.abs(a) - Math.abs(b));
    return { validAngles: validSet, minAngle, maxAngle };
  }

  /**
   * Exact port of TPuzzle.CalcMovingLayers + AddMovingLayer flood-fill!
   */
  checkTurnFromPart(axisIdx: number, partIdx: number): PCubesTurnCheck {
    const axis = this.axes[axisIdx];
    const empty: PCubesTurnCheck = {
      allowed: false,
      axisIdx,
      layersMask: [],
      partIndices: [],
      turnWithAxes: false,
      stepAngleRad: Math.PI / 2,
      validAngles: [],
      minAngle: 0,
      maxAngle: 0,
    };

    if (!axis || !axis.enabled || axis.layers.length < 2) return empty;
    if (partIdx < 0 || partIdx >= this.parts.length) return empty;

    this.ensureAxisCache(axisIdx);
    const cache = this.partPosCache[axisIdx];
    const nLayers = axis.layers.length;
    const layersMask = new Array<boolean>(nLayers).fill(false);

    const addLayer = (layerNo: number) => {
      if (layerNo < 0 || layerNo >= nLayers || layersMask[layerNo]) return;
      layersMask[layerNo] = true;

      if (layerNo < nLayers - 1 && this.isPlaneBlocked(axisIdx, layerNo)) {
        addLayer(layerNo + 1);
      }
      if (layerNo > 0 && this.isPlaneBlocked(axisIdx, layerNo - 1)) {
        addLayer(layerNo - 1);
      }

      for (let i = 0; i < cache.length; i++) {
        const { iFrom, iTo } = cache[i];
        if (layerNo >= iFrom && layerNo <= iTo) {
          for (let j = iFrom; j <= iTo; j++) {
            addLayer(j);
          }
        }
      }

      for (const group of axis.connected) {
        if (group.includes(layerNo)) {
          for (const other of group) addLayer(other);
        }
      }
    };

    const seed = cache[partIdx];
    for (let l = seed.iFrom; l <= seed.iTo; l++) {
      addLayer(l);
    }

    const isWhole = layersMask.every(Boolean);
    if (isWhole) return empty;

    // If the selected layers include a fixed layer, check if flipping to the complement works?
    // In pCubes, fixed layers simply cannot move.
    if (this.isLayerFixed(axisIdx, layersMask)) {
      return empty;
    }

    const partIndices: number[] = [];
    for (let i = 0; i < cache.length; i++) {
      const { iFrom, iTo } = cache[i];
      let inMove = false;
      for (let l = iFrom; l <= iTo; l++) {
        if (layersMask[l]) {
          inMove = true;
          break;
        }
      }
      if (inMove) partIndices.push(i);
    }

    if (partIndices.length === 0 || partIndices.length === this.parts.length) {
      return empty;
    }

    const { validAngles, minAngle, maxAngle } = this.computeValidDeltaAngles(axisIdx, layersMask);
    if (validAngles.length === 0) return empty;

    // Smallest positive angle magnitude = natural snap step!
    const stepAngleRad = Math.min(...validAngles.map((a) => Math.abs(a)));

    return {
      allowed: true,
      axisIdx,
      layersMask,
      partIndices,
      turnWithAxes: this.isTurnWithAxes(axisIdx, layersMask),
      stepAngleRad,
      validAngles,
      minAngle,
      maxAngle,
    };
  }

  /**
   * Check a turn directly by an explicit layersMask (for undo/redo/scramble/auto-solve).
   */
  checkTurnByMask(axisIdx: number, layersMask: boolean[]): PCubesTurnCheck {
    const axis = this.axes[axisIdx];
    const empty: PCubesTurnCheck = {
      allowed: false,
      axisIdx,
      layersMask: [...layersMask],
      partIndices: [],
      turnWithAxes: false,
      stepAngleRad: Math.PI / 2,
      validAngles: [],
      minAngle: 0,
      maxAngle: 0,
    };
    if (!axis || !axis.enabled) return empty;
    this.ensureAxisCache(axisIdx);
    const cache = this.partPosCache[axisIdx];
    const partIndices: number[] = [];
    for (let i = 0; i < cache.length; i++) {
      const { iFrom, iTo } = cache[i];
      for (let l = iFrom; l <= iTo; l++) {
        if (layersMask[l]) {
          partIndices.push(i);
          break;
        }
      }
    }
    if (partIndices.length === 0 || partIndices.length === this.parts.length) return empty;
    const { validAngles, minAngle, maxAngle } = this.computeValidDeltaAngles(axisIdx, layersMask);
    const stepAngleRad = validAngles.length > 0 ? Math.min(...validAngles.map((a) => Math.abs(a))) : Math.PI / 2;
    return {
      allowed: validAngles.length > 0,
      axisIdx,
      layersMask: [...layersMask],
      partIndices,
      turnWithAxes: this.isTurnWithAxes(axisIdx, layersMask),
      stepAngleRad,
      validAngles,
      minAngle,
      maxAngle,
    };
  }

  /**
   * Snap an interactive drag angle `rawAngle` to the nearest valid available turn angle
   * (or 0 if drag was tiny and slow).
   */
  snapAngleForTurn(check: PCubesTurnCheck, rawAngle: number, velRadPerSec: number): number {
    if (!check.allowed || check.validAngles.length === 0) return 0;

    // Allow cancelling back to 0 on tiny slow drags
    if (Math.abs(rawAngle) < Math.min(0.14, check.stepAngleRad * 0.22) && Math.abs(velRadPerSec) < 2.0) {
      return 0;
    }

    // Find closest valid angle in check.validAngles (including 0 if rawAngle is close to 0)
    const dir = Math.sign(rawAngle !== 0 ? rawAngle : velRadPerSec);
    let best = 0;
    let bestDist = Infinity;

    for (const a of check.validAngles) {
      const d = Math.abs(a - rawAngle);
      if (d < bestDist) {
        bestDist = d;
        best = a;
      }
    }

    // If user flicked clearly in direction `dir`, prefer a non-zero angle in that direction
    if (best === 0 || Math.sign(best) !== dir) {
      const sameDir = check.validAngles.filter((a) => Math.sign(a) === dir);
      if (sameDir.length > 0) {
        best = sameDir[0]; // smallest valid angle in drag direction
      }
    }

    return best;
  }

  /**
   * Commit a rotation around `(axis.base, axis.norm)` by `angle` radians.
   */
  applyTurn(axisIdx: number, layersMask: boolean[], angle: number): PCubesMove | null {
    if (Math.abs(angle) < 1e-4) return null;
    const axis = this.axes[axisIdx];
    if (!axis || !axis.enabled) return null;

    this.ensureAxisCache(axisIdx);
    const cache = this.partPosCache[axisIdx];
    const turnWithAxes = this.isTurnWithAxes(axisIdx, layersMask);
    const rotMat = makeAxisRotateMatrix(axis.base, axis.norm, angle);

    // Transform moving parts
    for (let i = 0; i < cache.length; i++) {
      const { iFrom, iTo } = cache[i];
      let moving = false;
      for (let l = iFrom; l <= iTo; l++) {
        if (layersMask[l]) {
          moving = true;
          break;
        }
      }
      if (!moving) continue;

      const part = this.parts[i];
      part.worldMatrix.premultiply(rotMat);
      orthonormalizeRigidMatrix(part.worldMatrix);
      for (let vi = 0; vi < part.solvedVertices.length; vi++) {
        part.vertices[vi].copy(part.solvedVertices[vi]).applyMatrix4(part.worldMatrix);
      }
    }

    // Transform all axes if TurnWithAxes
    if (turnWithAxes) {
      const normMat = new THREE.Matrix3().setFromMatrix4(rotMat);
      for (const a of this.axes) {
        a.base.applyMatrix4(rotMat);
        a.norm.applyMatrix3(normMat).normalize();
      }
    }

    // Update layer angles
    if (!turnWithAxes) {
      for (let i = 0; i < layersMask.length; i++) {
        if (layersMask[i]) axis.layers[i].angle += angle;
      }
    } else {
      for (let i = 0; i < layersMask.length; i++) {
        if (!layersMask[i]) axis.layers[i].angle -= angle;
      }
    }

    this.invalidatePositions();

    const deg = Math.round((angle * 180) / Math.PI);
    const layerIds = layersMask
      .map((on, idx) => (on ? idx : -1))
      .filter((x) => x >= 0)
      .join(',');
    const notation = `A${axisIdx + 1}[${layerIds}] ${deg > 0 ? '+' : ''}${deg}°`;

    return {
      axisIdx,
      layersMask: [...layersMask],
      angle,
      notation,
    };
  }

  /**
   * Default pCubes solved checker (cspEachColorHasSameDirection):
   * All stickers of the same color point in the same outward normal direction.
   * For curved/spherical puzzles where one color spans multiple facets, checks
   * that every sticker's normal (relative to the puzzle's global frame) lands
   * in a matching solved color patch.
   */
  isSolved(): boolean {
    const normalMat = new THREE.Matrix3();
    const worldNorm = new THREE.Vector3();

    if (this.hasCurvedColorRegions && this.solvedColorPoles.length > 0) {
      let anchorPart: PCubesPartState | null = null;
      for (const p of this.parts) {
        if (p.faces.some((f) => !!f.color)) {
          anchorPart = p;
          break;
        }
      }
      if (!anchorPart) return false;

      // Global orientation frame taken from the anchor part's rigid rotation (transpose = inverse)
      const anchorRot = new THREE.Matrix3().setFromMatrix4(anchorPart.worldMatrix).transpose();
      const refNorm = new THREE.Vector3();
      let coloredCount = 0;

      for (const part of this.parts) {
        normalMat.getNormalMatrix(part.worldMatrix);
        for (const face of part.faces) {
          if (!face.color) continue;
          coloredCount++;
          worldNorm.copy(face.localNormal).applyMatrix3(normalMat).normalize();
          refNorm.copy(worldNorm).applyMatrix3(anchorRot).normalize();

          let bestDot = -Infinity;
          let bestColor = '';
          for (const pole of this.solvedColorPoles) {
            const d = refNorm.dot(pole.normal);
            if (d > bestDot) {
              bestDot = d;
              bestColor = pole.color;
            }
          }
          if (bestColor !== face.color || bestDot < 0.94) {
            return false;
          }
        }
      }
      return coloredCount > 0;
    }

    const colorDir = new Map<string, THREE.Vector3>();
    let coloredCount = 0;

    for (const part of this.parts) {
      normalMat.getNormalMatrix(part.worldMatrix);
      for (const face of part.faces) {
        if (!face.color) continue;
        coloredCount++;
        worldNorm.copy(face.localNormal).applyMatrix3(normalMat).normalize();
        const existing = colorDir.get(face.color);
        if (!existing) {
          colorDir.set(face.color, worldNorm.clone());
        } else if (existing.dot(worldNorm) < 0.96) {
          return false;
        }
      }
    }

    return coloredCount > 0;
  }

  clone(): PCubesEngine {
    const copy = new PCubesEngine(this.raw);
    for (let i = 0; i < this.axes.length; i++) {
      copy.axes[i].base.copy(this.axes[i].base);
      copy.axes[i].norm.copy(this.axes[i].norm);
      copy.axes[i].enabled = this.axes[i].enabled;
      for (let l = 0; l < this.axes[i].layers.length; l++) {
        copy.axes[i].layers[l].angle = this.axes[i].layers[l].angle;
      }
    }
    for (let i = 0; i < this.parts.length; i++) {
      copy.parts[i].worldMatrix.copy(this.parts[i].worldMatrix);
      for (let vi = 0; vi < this.parts[i].vertices.length; vi++) {
        copy.parts[i].vertices[vi].copy(this.parts[i].vertices[vi]);
      }
    }
    copy.invalidatePositions();
    return copy;
  }

  /**
   * Deep, adaptive 2-phase universal pCubes scrambler:
   *  - Scales move count cleanly to puzzle complexity (28 moves for small cubes up to 64 for Megaminx / big polyhedra).
   *  - Phase 1 (~75% of moves): Least-used-axis coverage + anti-backtrack + non-bandaging preference
   *    (keeps maximum axes open so every face/slice around the entire puzzle gets deeply scrambled!).
   *  - Phase 2 (~25% of moves): Allows/prefers jumbling and shapeshifting angles for puzzles with
   *    non-orthogonal/half-turn cuts so the final state is genuinely mixed and shapeshifted.
   */
  generateScramble(customCount?: number): PCubesMove[] {
    const sim = this.clone();
    const moves: PCubesMove[] = [];
    const nAxes = Math.max(1, sim.axes.length);
    const nParts = sim.parts.length;

    const targetCount =
      customCount ??
      Math.min(64, Math.max(28, Math.round(18 + nAxes * 2.8 + Math.sqrt(nParts) * 1.8)));
    const phase1Count = Math.round(targetCount * 0.76);
    const useLookahead = nParts <= 180 && nAxes <= 14;

    const axisUsage = new Array<number>(nAxes).fill(0);
    const layerKeyUsage = new Map<string, number>();
    let lastAxis = -1;
    let lastMaskKey = '';

    const countOpenAxes = (eng: PCubesEngine): number => {
      let open = 0;
      for (let a = 0; a < eng.axes.length; a++) {
        if (!eng.axes[a].enabled) continue;
        eng.ensureAxisCache(a);
        const cache = eng.partPosCache[a];
        const tried = new Set<number>();
        for (let p = 0; p < cache.length; p++) {
          const l0 = cache[p].iFrom;
          if (tried.has(l0)) continue;
          tried.add(l0);
          if (eng.checkTurnFromPart(a, p).allowed) {
            open++;
            break;
          }
        }
      }
      return open;
    };

    const collectLegalTurns = (eng: PCubesEngine, excludeAxis: number): { check: PCubesTurnCheck; key: string }[] => {
      const out: { check: PCubesTurnCheck; key: string }[] = [];
      const seen = new Set<string>();

      for (let a = 0; a < eng.axes.length; a++) {
        if (!eng.axes[a].enabled) continue;
        if (a === excludeAxis) continue;
        eng.ensureAxisCache(a);
        const cache = eng.partPosCache[a];
        const triedLayer = new Set<number>();
        for (let pIdx = 0; pIdx < cache.length; pIdx++) {
          const l0 = cache[pIdx].iFrom;
          if (triedLayer.has(l0)) continue;
          triedLayer.add(l0);

          const chk = eng.checkTurnFromPart(a, pIdx);
          if (!chk.allowed) continue;
          const maskKey = `${a}:${chk.layersMask.map((b) => (b ? '1' : '0')).join('')}`;
          if (seen.has(maskKey) || maskKey === lastMaskKey) continue;
          seen.add(maskKey);
          out.push({ check: chk, key: maskKey });
        }
      }
      return out;
    };

    for (let step = 0; step < targetCount; step++) {
      const isPhase2 = step >= phase1Count;
      const phaseLabel = isPhase2 ? 'Phase 2/2 · Jumbling' : 'Phase 1/2 · Mixing';

      let turns = collectLegalTurns(sim, nAxes > 1 ? lastAxis : -1);
      if (turns.length === 0) {
        turns = collectLegalTurns(sim, -1);
      }
      if (turns.length === 0) break;

      // Score candidate (turn, angle) pairs
      interface ScoredMove {
        check: PCubesTurnCheck;
        key: string;
        angle: number;
        weight: number;
      }

      const scored: ScoredMove[] = [];
      // If many turns exist (e.g. 12-axis Megaminx), pre-filter to top least-used turns for fast scoring
      turns.sort((a, b) => {
        const ua = axisUsage[a.check.axisIdx] * 2 + (layerKeyUsage.get(a.key) ?? 0);
        const ub = axisUsage[b.check.axisIdx] * 2 + (layerKeyUsage.get(b.key) ?? 0);
        return ua - ub + (Math.random() - 0.5) * 1.4;
      });
      const sampleTurns = useLookahead ? turns.slice(0, 10) : turns.slice(0, 18);

      for (const item of sampleTurns) {
        const { check, key } = item;
        const aUse = axisUsage[check.axisIdx];
        const lUse = layerKeyUsage.get(key) ?? 0;
        const coverageBonus = 1 / (1 + aUse * 0.65 + lUse * 0.9);

        // Pick 2-3 representative angles from check.validAngles
        const angles = check.validAngles;
        const angleSamples =
          angles.length <= 3
            ? angles
            : [
                angles[0],
                angles[1],
                angles[Math.floor(angles.length / 2)],
                angles[angles.length - 1],
              ];

        for (const angle of angleSamples) {
          let weight = coverageBonus;

          if (useLookahead) {
            const probe = sim.clone();
            if (!probe.applyTurn(check.axisIdx, check.layersMask, angle)) continue;
            const openAfter = countOpenAxes(probe);

            if (!isPhase2) {
              // Phase 1: Strongly avoid locking up the puzzle so every face mixes deeply!
              if (openAfter <= 1 && nAxes >= 3) {
                weight *= 0.04;
              } else {
                weight *= 0.4 + openAfter * 0.7;
              }
            } else {
              // Phase 2: Favor jumbling / non-trivial angles while keeping at least 1 other axis open until the end
              const isFinal = step >= targetCount - 3;
              if (!isFinal && openAfter <= 1 && nAxes >= 3) {
                weight *= 0.12;
              }
              const degMod90 = Math.abs((angle * 180) / Math.PI) % 90;
              if (degMod90 > 6 && degMod90 < 84) {
                weight *= 2.4;
              }
            }
          } else {
            // Fast path for huge >180-part puzzles
            weight *= 0.8 + Math.random() * 0.4;
          }

          scored.push({ check, key, angle, weight: Math.max(0.001, weight) });
        }
      }

      if (scored.length === 0) break;

      const totalW = scored.reduce((s, c) => s + c.weight, 0);
      let r = Math.random() * totalW;
      let chosen = scored[0];
      for (const c of scored) {
        r -= c.weight;
        if (r <= 0) {
          chosen = c;
          break;
        }
      }

      const applied = sim.applyTurn(chosen.check.axisIdx, chosen.check.layersMask, chosen.angle);
      if (applied) {
        moves.push({ ...applied, phaseLabel });
        axisUsage[chosen.check.axisIdx]++;
        layerKeyUsage.set(chosen.key, (layerKeyUsage.get(chosen.key) ?? 0) + 1);
        lastAxis = chosen.check.axisIdx;
        lastMaskKey = chosen.key;
      }
    }

    return moves;
  }
}
