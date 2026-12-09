import * as THREE from 'three';
import { PCubesEngine, PCubesTurnCheck } from './pcubesEngine';
import { getInstancedPCubesController } from './pcubesGeometry';

export interface ResolvedPCubesDrag {
  check: PCubesTurnCheck;
  screenDirX: number;
  screenDirY: number;
}

/**
 * Given a raycast hit on a pCubes part and a 2D pixel drag vector, find the best valid
 * rotation axis & layer from `engine.axes` by projecting each candidate axis's tangential
 * velocity at `hitPoint` into screen pixels.
 */
export function resolvePCubesDragAxis(
  engine: PCubesEngine,
  camera: THREE.Camera,
  rect: DOMRect,
  partIdx: number,
  hitPoint: THREE.Vector3,
  hitNormal: THREE.Vector3,
  dragDx: number,
  dragDy: number,
): ResolvedPCubesDrag | null {
  const dragDist = Math.hypot(dragDx, dragDy);
  if (dragDist < 1e-4) return null;
  const dragUx = dragDx / dragDist;
  const dragUy = dragDy / dragDist;

  const projectToPx = (pt: THREE.Vector3): [number, number] => {
    const p = pt.clone().project(camera);
    return [
      ((p.x + 1) * 0.5) * rect.width,
      ((1 - p.y) * 0.5) * rect.height,
    ];
  };

  const [p0x, p0y] = projectToPx(hitPoint);
  let bestScore = -1;
  let bestResult: ResolvedPCubesDrag | null = null;

  const runPass = (allowParallel: boolean) => {
    for (let a = 0; a < engine.axes.length; a++) {
      const axis = engine.axes[a];
      if (!axis.enabled) continue;

      const normalAlign = Math.abs(hitNormal.dot(axis.norm));
      if (!allowParallel && normalAlign > 0.9) continue;

      const check = engine.checkTurnFromPart(a, partIdx);
      if (!check.allowed) continue;

      const rel = new THREE.Vector3().subVectors(hitPoint, axis.base);
      const vel = new THREE.Vector3().crossVectors(axis.norm, rel);
      if (vel.lengthSq() < 0.002) continue;
      vel.normalize().multiplyScalar(0.25);

      const [p1x, p1y] = projectToPx(hitPoint.clone().add(vel));
      const sx = p1x - p0x;
      const sy = p1y - p0y;
      const slen = Math.hypot(sx, sy);
      if (slen < 1.2) continue;

      const sux = sx / slen;
      const suy = sy / slen;
      const align = Math.abs(sux * dragUx + suy * dragUy);
      const score = align * Math.min(1, slen / 10);

      if (score > bestScore) {
        bestScore = score;
        bestResult = {
          check,
          screenDirX: sux,
          screenDirY: suy,
        };
      }
    }
  };

  runPass(false);
  if (bestScore < 0.14) {
    runPass(true);
  }

  return bestScore >= 0.14 ? bestResult : null;
}

/**
 * Apply a live preview rotation around `(axis.base, axis.norm)` by `angle` radians
 * directly onto each moving part's Three.js matrix (zero geometry rebuild, supports off-origin axes!).
 */
export function applyLivePCubesRotation(
  engine: PCubesEngine,
  partGroups: Map<number, THREE.Group>,
  axisIdx: number,
  partIndices: number[],
  angle: number,
): void {
  const axis = engine.axes[axisIdx];
  if (!axis) return;
  const b = axis.base;
  const rotMat = new THREE.Matrix4()
    .makeTranslation(b.x, b.y, b.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(axis.norm, angle))
    .multiply(new THREE.Matrix4().makeTranslation(-b.x, -b.y, -b.z));

  const instCtrl = getInstancedPCubesController(partGroups);
  if (instCtrl) {
    instCtrl.applyLiveRotation(engine, partIndices, rotMat);
    return;
  }

  for (const idx of partIndices) {
    const grp = partGroups.get(idx);
    const part = engine.parts[idx];
    if (!grp || !part) continue;
    grp.matrix.copy(rotMat).multiply(part.worldMatrix);
    grp.matrixWorldNeedsUpdate = true;
  }
}

export function syncPCubesMatrices(
  engine: PCubesEngine,
  partGroups: Map<number, THREE.Group>,
): void {
  const instCtrl = getInstancedPCubesController(partGroups);
  if (instCtrl) {
    instCtrl.syncAll(engine);
    return;
  }

  for (const part of engine.parts) {
    const grp = partGroups.get(part.index);
    if (!grp) continue;
    grp.matrix.copy(part.worldMatrix);
    grp.matrixWorldNeedsUpdate = true;
  }
}
