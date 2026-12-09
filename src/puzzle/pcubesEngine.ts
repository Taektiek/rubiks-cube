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
    // Mono-color shape-mod puzzles (e.g. Mirror Bump / Ghost Cube): verify exact 3D shape alignment
    // modulo global rigid anchor transform so shapeshifted states never falsely report Solved!
    const uniqueColors = new Set<string>();
    for (const part of this.parts) {
      for (const face of part.faces) {
        if (face.color) uniqueColors.add(face.color);
      }
      if (uniqueColors.size > 1) break;
    }
    if (uniqueColors.size === 1 && this.parts.length > 1) {
      const anchor = this.parts[0];
      const invAnchor = anchor.worldMatrix.clone().invert();
      const rel = new THREE.Matrix4();
      for (let i = 1; i < this.parts.length; i++) {
        rel.multiplyMatrices(invAnchor, this.parts[i].worldMatrix);
        const e = rel.elements;
        // Compare against 4x4 identity matrix
        if (
          Math.abs(e[0] - 1) > 0.04 || Math.abs(e[5] - 1) > 0.04 || Math.abs(e[10] - 1) > 0.04 ||
          Math.abs(e[12]) > 0.04 || Math.abs(e[13]) > 0.04 || Math.abs(e[14]) > 0.04
        ) {
          return false;
        }
      }
      return true;
    }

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
   * Complexity-scaled, blocking-aware universal multi-phase pCubes scrambler:
   *  - Computes true puzzle complexity from movable layers, enabled axes, and piece count
   *    (30 moves for small 2x2/Skewb up to 140 for deep polyhedra and 340 for 32x32x32 cuboids).
   *  - Dynamically probes whether turns can block/bandage other axes (jumbling, shapeshifting
   *    cuboids, bandaged cubes, Bagua/Mixup/Helicopter/Crazy puzzles).
   *  - Blocking/Jumbling puzzles automatically run 3 structured phases:
   *      Phase 1/3 · Open Mixing:    Maximizes open axes so every face/slice mixes deeply first.
   *      Phase 2/3 · Split Cycles:   Deliberate [block/jumble -> twist open axes -> unblock/realign]
   *                                  cycles + automatic unblock recovery if mobility drops.
   *      Phase 3/3 · Shapeshift:     High-entropy jumbling & shapeshifting finale.
   *  - Non-blocking puzzles run fast 2-phase stratified full-coverage + deep cross-axis mixing.
   */
  generateScramble(customCount?: number): PCubesMove[] {
    const sim = this.clone();
    const moves: PCubesMove[] = [];
    const nAxes = Math.max(1, sim.axes.length);
    const nParts = sim.parts.length;

    // Count actual movable non-fixed layers across all enabled axes
    let movableLayers = 0;
    for (let a = 0; a < sim.axes.length; a++) {
      const ax = sim.axes[a];
      if (!ax.enabled) continue;
      let nonFixed = 0;
      for (const l of ax.layers) {
        if (!l.fixed) nonFixed++;
      }
      movableLayers += Math.max(1, nonFixed);
    }

    const collectLegalTurns = (
      eng: PCubesEngine,
      excludeAxis: number,
      excludeMaskKey: string,
    ): { check: PCubesTurnCheck; key: string }[] => {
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
          if (seen.has(maskKey) || maskKey === excludeMaskKey) continue;
          seen.add(maskKey);
          out.push({ check: chk, key: maskKey });
        }
      }
      return out;
    };

    const countOpenAxesAndTurns = (eng: PCubesEngine): { openAxes: number; openTurns: number } => {
      let openAxes = 0;
      let openTurns = 0;
      for (let a = 0; a < eng.axes.length; a++) {
        if (!eng.axes[a].enabled) continue;
        eng.ensureAxisCache(a);
        const cache = eng.partPosCache[a];
        const tried = new Set<number>();
        let axisHasOpen = false;
        for (let p = 0; p < cache.length; p++) {
          const l0 = cache[p].iFrom;
          if (tried.has(l0)) continue;
          tried.add(l0);
          if (eng.checkTurnFromPart(a, p).allowed) {
            openTurns++;
            axisHasOpen = true;
          }
        }
        if (axisHasOpen) openAxes++;
      }
      return { openAxes, openTurns };
    };

    const initialMobility = countOpenAxesAndTurns(sim);
    const initialTurns = collectLegalTurns(sim, -1, '');

    // Per-axis round-robin probe to detect whether ANY axis has blocking/bandaging/jumbling turns
    let hasBlocking = false;
    let hasCleanAngles = false;
    if (nAxes >= 2 && initialTurns.length > 0) {
      const perAxis = new Map<number, { check: PCubesTurnCheck; key: string }[]>();
      for (const item of initialTurns) {
        let list = perAxis.get(item.check.axisIdx);
        if (!list) {
          list = [];
          perAxis.set(item.check.axisIdx, list);
        }
        list.push(item);
      }
      const probeTurns: { check: PCubesTurnCheck; key: string }[] = [];
      const maxPerAxis = nParts > 400 ? 1 : 2;
      for (const list of perAxis.values()) {
        if (list.length > 0) probeTurns.push(list[0]);
        if (maxPerAxis >= 2 && list.length > 2) probeTurns.push(list[Math.floor(list.length / 2)]);
        if (probeTurns.length >= 12) break;
      }

      for (const item of probeTurns) {
        const angles = item.check.validAngles;
        const sampleAngles =
          angles.length <= 3
            ? angles
            : [angles[0], angles[Math.floor(angles.length / 2)], angles[angles.length - 1]];
        for (const ang of sampleAngles) {
          const probe = sim.clone();
          if (!probe.applyTurn(item.check.axisIdx, item.check.layersMask, ang)) continue;
          const mob = countOpenAxesAndTurns(probe);
          if (mob.openTurns < initialMobility.openTurns || mob.openAxes < initialMobility.openAxes) {
            hasBlocking = true;
          } else {
            hasCleanAngles = true;
          }
        }
        if (hasBlocking && hasCleanAngles) break;
      }
    }

    // Complexity-based target move count
    const effectiveDOF = Math.max(movableLayers, nAxes * 2);
    const autoTarget =
      nParts > 300
        ? Math.min(340, Math.max(76, Math.round(24 + movableLayers * 3.4)))
        : Math.min(
            140,
            Math.max(
              30,
              Math.round(18 + effectiveDOF * 2.5 + Math.sqrt(nParts) * 1.4 + (hasBlocking ? 10 : 0)),
            ),
          );
    const targetCount = customCount ?? autoTarget;

    // Lookahead budget scales safely with part count so even giant shapeshift cuboids stay fast
    const canLookahead = hasBlocking && nParts <= 1800 && nAxes <= 16;
    const lookaheadCandidateCap = nParts <= 160 ? 10 : nParts <= 500 ? 6 : 4;

    const axisUsage = new Array<number>(nAxes).fill(0);
    const layerKeyUsage = new Map<string, number>();
    let lastAxis = -1;
    let prevAxis = -1;
    let lastMaskKey = '';
    let lastAngle = 0;

    const commitMove = (
      check: PCubesTurnCheck,
      key: string,
      angle: number,
      phaseLabel: string,
    ): boolean => {
      const applied = sim.applyTurn(check.axisIdx, check.layersMask, angle);
      if (!applied) return false;
      moves.push({ ...applied, phaseLabel });
      axisUsage[check.axisIdx]++;
      layerKeyUsage.set(key, (layerKeyUsage.get(key) ?? 0) + 1);
      prevAxis = lastAxis;
      lastAxis = check.axisIdx;
      lastMaskKey = key;
      lastAngle = angle;
      return true;
    };

    const pickWeighted = <T extends { weight: number }>(items: T[]): T => {
      const totalW = items.reduce((s, c) => s + c.weight, 0);
      let r = Math.random() * totalW;
      for (const c of items) {
        r -= c.weight;
        if (r <= 0) return c;
      }
      return items[items.length - 1];
    };

    const sampleAnglesFor = (angles: number[]): number[] => {
      if (angles.length <= 4) return angles;
      return [
        angles[0],
        angles[1],
        angles[Math.floor(angles.length / 2)],
        angles[angles.length - 1],
      ];
    };

    const pickBestUnblockMove = (phaseLabel: string): boolean => {
      const allTurns = collectLegalTurns(sim, -1, '');
      if (allTurns.length === 0) return false;
      const curMob = countOpenAxesAndTurns(sim);
      let best: { check: PCubesTurnCheck; key: string; angle: number; score: number } | null = null;

      // Prioritize testing the last-turned axis first (realigning it usually unblocks everything!)
      allTurns.sort((a, b) => {
        const aLast = a.check.axisIdx === lastAxis ? -10 : 0;
        const bLast = b.check.axisIdx === lastAxis ? -10 : 0;
        return aLast - bLast;
      });

      const limit = Math.min(allTurns.length, lookaheadCandidateCap + 4);
      for (let i = 0; i < limit; i++) {
        const item = allTurns[i];
        for (const ang of sampleAnglesFor(item.check.validAngles)) {
          // Avoid undoing immediately unless it actually increases mobility
          const probe = sim.clone();
          if (!probe.applyTurn(item.check.axisIdx, item.check.layersMask, ang)) continue;
          const mob = countOpenAxesAndTurns(probe);
          const gain = (mob.openAxes - curMob.openAxes) * 8 + (mob.openTurns - curMob.openTurns);
          if (gain > 0 && (!best || gain > best.score)) {
            best = { check: item.check, key: item.key, angle: ang, score: gain };
          }
        }
      }

      if (best) {
        return commitMove(best.check, best.key, best.angle, phaseLabel);
      }
      return false;
    };

    // ========================================================================
    // BRANCH A: BLOCKING / BANDAGING / JUMBLING PUZZLE -> 3-PHASE SCRAMBLER
    // ========================================================================
    if (hasBlocking && canLookahead) {
      const phase1Target = Math.round(targetCount * 0.42);
      const phase2Target = Math.round(targetCount * 0.80);

      // Phase 1/3: Open Mixing (maximize open axes so every face/slice scrambles deeply before bandaging!)
      while (moves.length < phase1Target) {
        const curMob = countOpenAxesAndTurns(sim);
        if (curMob.openAxes <= Math.max(1, Math.floor(initialMobility.openAxes * 0.45))) {
          if (pickBestUnblockMove('Phase 1/3 · Unblocking')) continue;
        }

        let turns = collectLegalTurns(sim, nAxes > 1 ? lastAxis : -1, lastMaskKey);
        if (turns.length === 0) turns = collectLegalTurns(sim, -1, lastMaskKey);
        if (turns.length === 0) break;

        turns.sort((a, b) => {
          const ua = axisUsage[a.check.axisIdx] * 2.2 + (layerKeyUsage.get(a.key) ?? 0);
          const ub = axisUsage[b.check.axisIdx] * 2.2 + (layerKeyUsage.get(b.key) ?? 0);
          const penA = a.check.axisIdx === prevAxis ? 1.5 : 0;
          const penB = b.check.axisIdx === prevAxis ? 1.5 : 0;
          return ua + penA - (ub + penB) + (Math.random() - 0.5) * 1.2;
        });

        const scored: { check: PCubesTurnCheck; key: string; angle: number; weight: number }[] = [];
        for (const item of turns.slice(0, lookaheadCandidateCap)) {
          const cov = 1 / (1 + axisUsage[item.check.axisIdx] * 0.8 + (layerKeyUsage.get(item.key) ?? 0) * 1.1);
          for (const ang of sampleAnglesFor(item.check.validAngles)) {
            const probe = sim.clone();
            if (!probe.applyTurn(item.check.axisIdx, item.check.layersMask, ang)) continue;
            const mob = countOpenAxesAndTurns(probe);
            const openRatio = mob.openTurns / Math.max(1, initialMobility.openTurns);
            // Strongly reward moves that preserve full mobility in Phase 1
            const mobilityFactor =
              openRatio >= 0.92 ? 4.0 : openRatio >= 0.65 ? 1.4 : mob.openAxes <= 1 ? 0.01 : 0.12;
            scored.push({ check: item.check, key: item.key, angle: ang, weight: cov * mobilityFactor });
          }
        }
        if (scored.length === 0) break;
        const chosen = pickWeighted(scored);
        commitMove(chosen.check, chosen.key, chosen.angle, 'Phase 1/3 · Open Mixing');
      }

      // Phase 2/3: Controlled Split & Unblock Cycles (block/jumble -> turn open axes -> realign/unblock!)
      let safety = 0;
      while (moves.length < phase2Target && safety++ < targetCount * 2) {
        const curMob = countOpenAxesAndTurns(sim);
        // If currently heavily blocked, unblock first so we can start a fresh cycle on a new axis
        if (curMob.openAxes <= Math.max(1, Math.floor(initialMobility.openAxes * 0.45))) {
          if (pickBestUnblockMove('Phase 2/3 · Split & Unblock')) continue;
        }

        // Step 2a: Find a blocking/jumbling turn that still leaves >= 1 intersecting axis open!
        let turns = collectLegalTurns(sim, nAxes > 1 ? lastAxis : -1, lastMaskKey);
        if (turns.length === 0) turns = collectLegalTurns(sim, -1, '');
        if (turns.length === 0) break;

        turns.sort((a, b) => {
          const ua = axisUsage[a.check.axisIdx] * 1.8 + (layerKeyUsage.get(a.key) ?? 0);
          const ub = axisUsage[b.check.axisIdx] * 1.8 + (layerKeyUsage.get(b.key) ?? 0);
          return ua - ub + (Math.random() - 0.5) * 1.4;
        });

        const jumbleCands: { check: PCubesTurnCheck; key: string; angle: number; weight: number }[] = [];
        for (const item of turns.slice(0, lookaheadCandidateCap)) {
          const cov = 1 / (1 + axisUsage[item.check.axisIdx] * 0.7 + (layerKeyUsage.get(item.key) ?? 0));
          for (const ang of sampleAnglesFor(item.check.validAngles)) {
            const probe = sim.clone();
            if (!probe.applyTurn(item.check.axisIdx, item.check.layersMask, ang)) continue;
            const mob = countOpenAxesAndTurns(probe);
            if (mob.openAxes < 2 && nAxes >= 2) continue; // Don't dead-end completely!
            const reducesMobility = mob.openTurns < curMob.openTurns;
            const degMod90 = Math.abs((ang * 180) / Math.PI) % 90;
            const isHalfAngle = degMod90 > 6 && degMod90 < 84;
            const w = cov * (reducesMobility ? 3.5 : 1.0) * (isHalfAngle ? 2.2 : 1.0);
            jumbleCands.push({ check: item.check, key: item.key, angle: ang, weight: w });
          }
        }

        if (jumbleCands.length === 0) {
          if (!pickBestUnblockMove('Phase 2/3 · Split & Unblock')) break;
          continue;
        }

        const splitMove = pickWeighted(jumbleCands);
        if (!commitMove(splitMove.check, splitMove.key, splitMove.angle, 'Phase 2/3 · Split & Unblock')) {
          break;
        }

        // Step 2b: Twist 1-2 open intersecting axes to swap split pieces across the seam!
        const crossTurns = Math.random() < 0.55 ? 2 : 1;
        for (let k = 0; k < crossTurns && moves.length < phase2Target; k++) {
          const openOther = collectLegalTurns(sim, lastAxis, lastMaskKey);
          if (openOther.length === 0) break;
          openOther.sort((a, b) => {
            const ua = axisUsage[a.check.axisIdx] + (layerKeyUsage.get(a.key) ?? 0);
            const ub = axisUsage[b.check.axisIdx] + (layerKeyUsage.get(b.key) ?? 0);
            return ua - ub + (Math.random() - 0.5) * 1.2;
          });
          const pickItem = openOther[0];
          const ang = pickItem.check.validAngles[Math.floor(Math.random() * pickItem.check.validAngles.length)];
          commitMove(pickItem.check, pickItem.key, ang, 'Phase 2/3 · Split & Unblock');
        }

        // Step 2c: Re-align / unblock so the next cycle can hit a brand-new axis cleanly!
        if (moves.length < phase2Target) {
          const afterMob = countOpenAxesAndTurns(sim);
          if (afterMob.openTurns < initialMobility.openTurns * 0.78) {
            pickBestUnblockMove('Phase 2/3 · Split & Unblock');
          }
        }
      }

      // Phase 3/3: Heavy Shapeshifting & Jumbling Finale
      while (moves.length < targetCount) {
        const isFinal = moves.length >= targetCount - 3;
        let turns = collectLegalTurns(sim, nAxes > 1 ? lastAxis : -1, lastMaskKey);
        if (turns.length === 0) turns = collectLegalTurns(sim, -1, '');
        if (turns.length === 0) break;

        turns.sort((a, b) => {
          const ua = axisUsage[a.check.axisIdx] + (layerKeyUsage.get(a.key) ?? 0);
          const ub = axisUsage[b.check.axisIdx] + (layerKeyUsage.get(b.key) ?? 0);
          return ua - ub + (Math.random() - 0.5) * 1.4;
        });

        const scored: { check: PCubesTurnCheck; key: string; angle: number; weight: number }[] = [];
        for (const item of turns.slice(0, lookaheadCandidateCap)) {
          const cov = 1 / (1 + axisUsage[item.check.axisIdx] * 0.5 + (layerKeyUsage.get(item.key) ?? 0) * 0.7);
          for (const ang of sampleAnglesFor(item.check.validAngles)) {
            const probe = sim.clone();
            if (!probe.applyTurn(item.check.axisIdx, item.check.layersMask, ang)) continue;
            const mob = countOpenAxesAndTurns(probe);
            if (!isFinal && mob.openAxes <= 1 && nAxes >= 2) continue;
            const degMod90 = Math.abs((ang * 180) / Math.PI) % 90;
            const isHalfAngle = degMod90 > 6 && degMod90 < 84;
            const isShapeshift = mob.openTurns < initialMobility.openTurns;
            const w = cov * (isHalfAngle ? 3.2 : 1.0) * (isShapeshift ? 2.4 : 1.0);
            scored.push({ check: item.check, key: item.key, angle: ang, weight: w });
          }
        }

        if (scored.length === 0) {
          if (!pickBestUnblockMove('Phase 3/3 · Shapeshift')) break;
          continue;
        }
        const chosen = pickWeighted(scored);
        commitMove(chosen.check, chosen.key, chosen.angle, 'Phase 3/3 · Shapeshift');
      }

      return moves;
    }

    // ========================================================================
    // BRANCH B: CLEAN NON-BLOCKING PUZZLE -> FAST 2-PHASE FULL-COVERAGE SCRAMBLE
    // ========================================================================
    const phase1Count = Math.round(targetCount * 0.55);
    const usedKeysOnCurrentAxis = new Set<string>();
    const useStaticTurnPool = !hasBlocking && nParts > 300;

    for (let step = 0; step < targetCount; step++) {
      const phaseLabel = step < phase1Count ? 'Phase 1/2 · Coverage' : 'Phase 2/2 · Deep Mixing';
      const switchAxis = nAxes > 1 && (Math.random() < 0.78 || usedKeysOnCurrentAxis.size >= 4);

      let turns = useStaticTurnPool
        ? initialTurns.filter(
            (t) =>
              t.key !== lastMaskKey &&
              (!switchAxis || t.check.axisIdx !== lastAxis),
          )
        : collectLegalTurns(sim, switchAxis ? lastAxis : -1, lastMaskKey);
      // Never repeat a layer already turned during this same-axis run
      if (!switchAxis && usedKeysOnCurrentAxis.size > 0) {
        const filtered = turns.filter((t) => !usedKeysOnCurrentAxis.has(t.key));
        if (filtered.length > 0) turns = filtered;
      }
      if (turns.length === 0) {
        turns = useStaticTurnPool
          ? initialTurns.filter((t) => t.key !== lastMaskKey)
          : collectLegalTurns(sim, -1, lastMaskKey);
      }
      if (turns.length === 0) break;

      const scored: { check: PCubesTurnCheck; key: string; angle: number; weight: number }[] = [];
      for (const item of turns) {
        const aUse = axisUsage[item.check.axisIdx];
        const lUse = layerKeyUsage.get(item.key) ?? 0;
        const oscPenalty = item.check.axisIdx === prevAxis && nAxes >= 3 ? 0.55 : 1.0;
        const weight = (oscPenalty / (1 + aUse * 0.7 + lUse * 1.5)) * (0.85 + Math.random() * 0.3);
        const angles = item.check.validAngles;
        // Avoid trivial inverse if somehow on same mask
        const valid = angles.filter((a) => !(item.key === lastMaskKey && Math.abs(a + lastAngle) < 0.02));
        const pool = valid.length > 0 ? valid : angles;
        const angle = pool[Math.floor(Math.random() * pool.length)];
        scored.push({ check: item.check, key: item.key, angle, weight });
      }

      if (scored.length === 0) break;
      const chosen = pickWeighted(scored);
      const prevA = lastAxis;

      if (useStaticTurnPool) {
        const deg = Math.round((chosen.angle * 180) / Math.PI);
        const activeLayers = chosen.check.layersMask
          .map((v, idx) => (v ? idx : -1))
          .filter((idx) => idx >= 0);
        const notation = `A${chosen.check.axisIdx + 1}[${activeLayers.join(',')}] ${deg > 0 ? '+' : ''}${deg}°`;
        moves.push({
          axisIdx: chosen.check.axisIdx,
          layersMask: [...chosen.check.layersMask],
          angle: chosen.angle,
          notation,
          phaseLabel,
        });
        axisUsage[chosen.check.axisIdx]++;
        layerKeyUsage.set(chosen.key, (layerKeyUsage.get(chosen.key) ?? 0) + 1);
        prevAxis = lastAxis;
        lastAxis = chosen.check.axisIdx;
        lastMaskKey = chosen.key;
        lastAngle = chosen.angle;
        if (chosen.check.axisIdx !== prevA) {
          usedKeysOnCurrentAxis.clear();
        }
        usedKeysOnCurrentAxis.add(chosen.key);
      } else if (commitMove(chosen.check, chosen.key, chosen.angle, phaseLabel)) {
        if (chosen.check.axisIdx !== prevA) {
          usedKeysOnCurrentAxis.clear();
        }
        usedKeysOnCurrentAxis.add(chosen.key);
      }
    }

    return moves;
  }
}
