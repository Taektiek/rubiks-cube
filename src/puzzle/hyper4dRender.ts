import * as THREE from 'three';
import {
  Hyper4DEngine,
  Mat4,
  Vec4,
  dot4,
  mulMat4,
  mulMat4Vec4,
} from './hyper4dEngine';

export type OuterCellMode = 'hide' | 'ghost' | 'show';

export interface Hyper4DRenderOptions {
  view4D: Mat4;
  projDist: number;
  cellShrink: number;
  stickerShrink: number;
  outerCellMode: OuterCellMode;
  activeTwist?: {
    stickerIds: Set<number>;
    rotMat: Mat4;
  } | null;
  hoveredStickerId?: number | null;
}

export interface Hyper4DVisuals {
  group: THREE.Group;
  solidMesh: THREE.Mesh;
  wireLines: THREE.LineSegments;
  ghostMesh: THREE.Mesh;
  highlightLines: THREE.LineSegments;
  /** Maps triangle index in solidMesh to Hyper4DSticker.id (-1 if hidden) */
  triToStickerId: Int32Array;
  dispose: () => void;
}

/**
 * Project a 4D point (already in view4D space) into 3D studio coordinates.
 */
export function project4Dto3D(
  q: Vec4,
  projDist: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const denom = Math.max(0.42, projDist - q[3]);
  const scale = (projDist * 0.62) / denom;
  return out.set(q[0] * scale, q[1] * scale, q[2] * scale);
}

/**
 * Compute the shrunk 4D vertex position of a sticker before applying its runtime matrix.
 */
function shrunkHomeVert(
  hv: Vec4,
  homeCentroid: Vec4,
  homeCellCenter: Vec4,
  cellShrink: number,
  stickerShrink: number,
): Vec4 {
  const x1 = homeCentroid[0] + stickerShrink * (hv[0] - homeCentroid[0]);
  const y1 = homeCentroid[1] + stickerShrink * (hv[1] - homeCentroid[1]);
  const z1 = homeCentroid[2] + stickerShrink * (hv[2] - homeCentroid[2]);
  const w1 = homeCentroid[3] + stickerShrink * (hv[3] - homeCentroid[3]);
  return [
    homeCellCenter[0] + cellShrink * (x1 - homeCellCenter[0]),
    homeCellCenter[1] + cellShrink * (y1 - homeCellCenter[1]),
    homeCellCenter[2] + cellShrink * (z1 - homeCellCenter[2]),
    homeCellCenter[3] + cellShrink * (w1 - homeCellCenter[3]),
  ];
}

export function createHyper4DVisuals(engine: Hyper4DEngine): Hyper4DVisuals {
  const group = new THREE.Group();

  let totalTris = 0;
  let totalEdges = 0;
  let maxStickerEdges = 12;
  for (const st of engine.stickers) {
    totalTris += st.triangles.length;
    totalEdges += st.edges.length;
    if (st.edges.length > maxStickerEdges) maxStickerEdges = st.edges.length;
  }

  // Solid batched geometry (non-indexed for crisp per-face normals & lighting)
  const solidGeo = new THREE.BufferGeometry();
  solidGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalTris * 9), 3));
  solidGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(totalTris * 9), 3));
  solidGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(totalTris * 9), 3));

  const solidMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.65,
    clearcoatRoughness: 0.18,
    side: THREE.DoubleSide,
  });
  const solidMesh = new THREE.Mesh(solidGeo, solidMat);
  solidMesh.frustumCulled = false;
  group.add(solidMesh);

  // Crisp dark edge seams around every 3D sticker polyhedron
  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalEdges * 6), 3));
  const wireMat = new THREE.LineBasicMaterial({
    color: 0x0b0e17,
    transparent: true,
    opacity: 0.78,
  });
  const wireLines = new THREE.LineSegments(wireGeo, wireMat);
  wireLines.frustumCulled = false;
  group.add(wireLines);

  // Translucent ghost mesh for the hidden outer +W cell when OuterCellMode === 'ghost'
  const ghostGeo = new THREE.BufferGeometry();
  ghostGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalTris * 9), 3));
  ghostGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(totalTris * 9), 3));
  ghostGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(totalTris * 9), 3));
  const ghostMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.35,
    transparent: true,
    opacity: 0.11,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ghostMesh = new THREE.Mesh(ghostGeo, ghostMat);
  ghostMesh.frustumCulled = false;
  ghostMesh.renderOrder = 2;
  group.add(ghostMesh);

  // Hover highlight wireframe
  const hlGeo = new THREE.BufferGeometry();
  hlGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxStickerEdges * 6), 3));
  hlGeo.setDrawRange(0, 0);
  const hlMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  const highlightLines = new THREE.LineSegments(hlGeo, hlMat);
  highlightLines.frustumCulled = false;
  highlightLines.renderOrder = 5;
  group.add(highlightLines);

  const triToStickerId = new Int32Array(totalTris);
  triToStickerId.fill(-1);

  return {
    group,
    solidMesh,
    wireLines,
    ghostMesh,
    highlightLines,
    triToStickerId,
    dispose: () => {
      solidGeo.dispose();
      solidMat.dispose();
      wireGeo.dispose();
      wireMat.dispose();
      ghostGeo.dispose();
      ghostMat.dispose();
      hlGeo.dispose();
      hlMat.dispose();
    },
  };
}

// Reusable scratch objects to keep 60 FPS updates allocation-light
const _col = new THREE.Color();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n3 = new THREE.Vector3();

/**
 * Re-project all 4D stickers through `view4D` + stereographic projection into the batched 3D meshes.
 */
export function updateHyper4DVisuals(
  visuals: Hyper4DVisuals,
  engine: Hyper4DEngine,
  opts: Hyper4DRenderOptions,
): void {
  const {
    view4D,
    projDist,
    cellShrink,
    stickerShrink,
    outerCellMode,
    activeTwist,
    hoveredStickerId,
  } = opts;

  const solidPos = visuals.solidMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const solidNorm = visuals.solidMesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
  const solidCol = visuals.solidMesh.geometry.getAttribute('color') as THREE.BufferAttribute;
  const sPosArr = solidPos.array as Float32Array;
  const sNormArr = solidNorm.array as Float32Array;
  const sColArr = solidCol.array as Float32Array;

  const ghostPos = visuals.ghostMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const ghostNorm = visuals.ghostMesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
  const ghostCol = visuals.ghostMesh.geometry.getAttribute('color') as THREE.BufferAttribute;
  const gPosArr = ghostPos.array as Float32Array;
  const gNormArr = ghostNorm.array as Float32Array;
  const gColArr = ghostCol.array as Float32Array;

  const wirePos = visuals.wireLines.geometry.getAttribute('position') as THREE.BufferAttribute;
  const wPosArr = wirePos.array as Float32Array;

  const hlPos = visuals.highlightLines.geometry.getAttribute('position') as THREE.BufferAttribute;
  const hlArr = hlPos.array as Float32Array;

  const triMap = visuals.triToStickerId;

  let sTriCursor = 0;
  let gTriCursor = 0;
  let wEdgeCursor = 0;
  let hlEdgeCount = 0;

  // Threshold for hiding the outermost +W cell closest to the 4D eye
  const hideThreshold = 0.72;

  for (const st of engine.stickers) {
    const isTurning = !!(activeTwist && activeTwist.stickerIds.has(st.id));
    const effMat = isTurning ? mulMat4(activeTwist!.rotMat, st.matrix) : st.matrix;
    const viewMat = mulMat4(view4D, effMat);

    // Check whether this sticker's cell currently faces straight into the +W 4D eye
    const viewNormal = mulMat4Vec4(viewMat, st.homeCellNormal);
    const isOuterCell = viewNormal[3] > hideThreshold;

    if (isOuterCell && outerCellMode === 'hide') {
      continue;
    }

    // Project all vertices of this 3D sticker polyhedron
    const projected: THREE.Vector3[] = new Array(st.homeVerts.length);
    let avgW = 0;
    for (let i = 0; i < st.homeVerts.length; i++) {
      const sh = shrunkHomeVert(
        st.homeVerts[i],
        st.homeCentroid,
        st.homeCellCenter,
        cellShrink,
        stickerShrink,
      );
      const q = mulMat4Vec4(viewMat, sh);
      avgW += q[3];
      projected[i] = project4Dto3D(q, projDist, new THREE.Vector3());
    }
    avgW /= Math.max(1, st.homeVerts.length);

    // Compute subtle 4D depth luminance & hover highlight
    _col.set(st.color);
    const depthFactor = 0.86 + 0.18 * Math.max(-1, Math.min(1, avgW));
    const isHovered = hoveredStickerId === st.id;
    const boost = isHovered ? 1.24 : depthFactor;
    const cr = Math.min(1, _col.r * boost + (isHovered ? 0.14 : 0));
    const cg = Math.min(1, _col.g * boost + (isHovered ? 0.14 : 0));
    const cb = Math.min(1, _col.b * boost + (isHovered ? 0.14 : 0));

    const writeAsGhost = isOuterCell && outerCellMode === 'ghost';

    if (writeAsGhost) {
      for (const [ia, ib, ic] of st.triangles) {
        _vA.copy(projected[ia]);
        _vB.copy(projected[ib]);
        _vC.copy(projected[ic]);
        _e1.subVectors(_vB, _vA);
        _e2.subVectors(_vC, _vA);
        _n3.crossVectors(_e1, _e2);
        if (_n3.lengthSq() > 1e-12) _n3.normalize();
        else _n3.set(0, 1, 0);

        const off = gTriCursor * 9;
        gPosArr[off] = _vA.x; gPosArr[off + 1] = _vA.y; gPosArr[off + 2] = _vA.z;
        gPosArr[off + 3] = _vB.x; gPosArr[off + 4] = _vB.y; gPosArr[off + 5] = _vB.z;
        gPosArr[off + 6] = _vC.x; gPosArr[off + 7] = _vC.y; gPosArr[off + 8] = _vC.z;

        gNormArr[off] = _n3.x; gNormArr[off + 1] = _n3.y; gNormArr[off + 2] = _n3.z;
        gNormArr[off + 3] = _n3.x; gNormArr[off + 4] = _n3.y; gNormArr[off + 5] = _n3.z;
        gNormArr[off + 6] = _n3.x; gNormArr[off + 7] = _n3.y; gNormArr[off + 8] = _n3.z;

        gColArr[off] = cr; gColArr[off + 1] = cg; gColArr[off + 2] = cb;
        gColArr[off + 3] = cr; gColArr[off + 4] = cg; gColArr[off + 5] = cb;
        gColArr[off + 6] = cr; gColArr[off + 7] = cg; gColArr[off + 8] = cb;
        gTriCursor++;
      }
      continue;
    }

    // Write solid triangles
    for (const [ia, ib, ic] of st.triangles) {
      _vA.copy(projected[ia]);
      _vB.copy(projected[ib]);
      _vC.copy(projected[ic]);
      _e1.subVectors(_vB, _vA);
      _e2.subVectors(_vC, _vA);
      _n3.crossVectors(_e1, _e2);
      if (_n3.lengthSq() > 1e-12) _n3.normalize();
      else _n3.set(0, 1, 0);

      const off = sTriCursor * 9;
      sPosArr[off] = _vA.x; sPosArr[off + 1] = _vA.y; sPosArr[off + 2] = _vA.z;
      sPosArr[off + 3] = _vB.x; sPosArr[off + 4] = _vB.y; sPosArr[off + 5] = _vB.z;
      sPosArr[off + 6] = _vC.x; sPosArr[off + 7] = _vC.y; sPosArr[off + 8] = _vC.z;

      sNormArr[off] = _n3.x; sNormArr[off + 1] = _n3.y; sNormArr[off + 2] = _n3.z;
      sNormArr[off + 3] = _n3.x; sNormArr[off + 4] = _n3.y; sNormArr[off + 5] = _n3.z;
      sNormArr[off + 6] = _n3.x; sNormArr[off + 7] = _n3.y; sNormArr[off + 8] = _n3.z;

      sColArr[off] = cr; sColArr[off + 1] = cg; sColArr[off + 2] = cb;
      sColArr[off + 3] = cr; sColArr[off + 4] = cg; sColArr[off + 5] = cb;
      sColArr[off + 6] = cr; sColArr[off + 7] = cg; sColArr[off + 8] = cb;

      triMap[sTriCursor] = st.id;
      sTriCursor++;
    }

    // Write wireframe seams
    for (const [ea, eb] of st.edges) {
      const pA = projected[ea];
      const pB = projected[eb];
      const off = wEdgeCursor * 6;
      wPosArr[off] = pA.x; wPosArr[off + 1] = pA.y; wPosArr[off + 2] = pA.z;
      wPosArr[off + 3] = pB.x; wPosArr[off + 4] = pB.y; wPosArr[off + 5] = pB.z;
      wEdgeCursor++;
    }

    // Write hover highlight edges
    if (isHovered) {
      for (const [ea, eb] of st.edges) {
        const pA = projected[ea];
        const pB = projected[eb];
        const off = hlEdgeCount * 6;
        hlArr[off] = pA.x; hlArr[off + 1] = pA.y; hlArr[off + 2] = pA.z;
        hlArr[off + 3] = pB.x; hlArr[off + 4] = pB.y; hlArr[off + 5] = pB.z;
        hlEdgeCount++;
      }
    }
  }

  visuals.solidMesh.geometry.setDrawRange(0, sTriCursor * 3);
  solidPos.needsUpdate = true;
  solidNorm.needsUpdate = true;
  solidCol.needsUpdate = true;
  visuals.solidMesh.geometry.computeBoundingSphere();

  visuals.ghostMesh.geometry.setDrawRange(0, gTriCursor * 3);
  visuals.ghostMesh.visible = gTriCursor > 0;
  if (gTriCursor > 0) {
    ghostPos.needsUpdate = true;
    ghostNorm.needsUpdate = true;
    ghostCol.needsUpdate = true;
  }

  visuals.wireLines.geometry.setDrawRange(0, wEdgeCursor * 2);
  wirePos.needsUpdate = true;

  visuals.highlightLines.geometry.setDrawRange(0, hlEdgeCount * 2);
  visuals.highlightLines.visible = hlEdgeCount > 0;
  if (hlEdgeCount > 0) hlPos.needsUpdate = true;
}

/**
 * Compute the apparent 3D center and 3D rotation axis of a 4D move in the current
 * stereographic projection — used to drive the Dual Robot Arms in 4D!
 */
export function estimate4DMove3DFrame(
  engine: Hyper4DEngine,
  axisIdx: number,
  layerIdx: number,
  planeIdx: number,
  view4D: Mat4,
  projDist: number,
  cellShrink: number,
): { center: THREE.Vector3; axis3D: THREE.Vector3; radius: number } {
  const axis = engine.axes[axisIdx];
  const plane = axis.planes[planeIdx];
  const ids = engine.getLayerStickerIds(axisIdx, layerIdx);

  const center = new THREE.Vector3();
  const pts: THREE.Vector3[] = [];
  const tmp = new THREE.Vector3();

  for (const st of engine.stickers) {
    if (!ids.has(st.id)) continue;
    const viewNorm = mulMat4Vec4(view4D, st.currentCellNormal);
    if (viewNorm[3] > 0.72) continue;
    const sh: Vec4 = [
      st.currentCellCenter[0] + cellShrink * (st.currentCentroid[0] - st.currentCellCenter[0]),
      st.currentCellCenter[1] + cellShrink * (st.currentCentroid[1] - st.currentCellCenter[1]),
      st.currentCellCenter[2] + cellShrink * (st.currentCentroid[2] - st.currentCellCenter[2]),
      st.currentCellCenter[3] + cellShrink * (st.currentCentroid[3] - st.currentCellCenter[3]),
    ];
    const q = mulMat4Vec4(view4D, sh);
    project4Dto3D(q, projDist, tmp);
    pts.push(tmp.clone());
    center.add(tmp);
  }

  if (pts.length > 0) center.divideScalar(pts.length);

  let radius = 0.6;
  for (const p of pts) {
    const d = p.distanceTo(center);
    if (d > radius) radius = d;
  }
  radius = Math.min(1.35, Math.max(0.45, radius));

  // Apparent 3D rotation axis = cross(proj3(view4D * u), proj3(view4D * v))
  const uV = mulMat4Vec4(view4D, plane.u);
  const vV = mulMat4Vec4(view4D, plane.v);
  const u3 = new THREE.Vector3(uV[0], uV[1], uV[2]);
  const v3 = new THREE.Vector3(vV[0], vV[1], vV[2]);
  const axis3D = new THREE.Vector3().crossVectors(u3, v3);

  if (axis3D.lengthSq() < 0.04) {
    // Pure W-plane rotation (e.g. XW): pick a clean axis perpendicular to u3 & center
    const primary = u3.lengthSq() > v3.lengthSq() ? u3 : v3;
    const fallback = Math.abs(primary.y) < 0.8 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    axis3D.crossVectors(primary, fallback);
  }
  if (axis3D.lengthSq() < 1e-6) axis3D.set(0, 1, 0);
  else axis3D.normalize();

  return { center, axis3D, radius };
}

/**
 * Resolve a screen-space mouse drag on a clicked 4D sticker into the best-matching
 * legal 4D move (axisIdx, layerIdx, planeIdx, sign).
 */
export function resolveHyper4DDrag(
  engine: Hyper4DEngine,
  stickerId: number,
  dragScreenDir: THREE.Vector2,
  camera: THREE.Camera,
  puzzleWorldQuat: THREE.Quaternion,
  view4D: Mat4,
  projDist: number,
  cellShrink: number,
  sliceFilter: 'outer' | 'inner',
): {
  axisIdx: number;
  layerIdx: number;
  planeIdx: number;
  sign: 1 | -1;
  stepAngle: number;
  screenTangent: THREE.Vector2;
} | null {
  const st = engine.stickers[stickerId];
  if (!st) return null;

  // Shrunk current 4D centroid of the clicked sticker
  const p4: Vec4 = [
    st.currentCellCenter[0] + cellShrink * (st.currentCentroid[0] - st.currentCellCenter[0]),
    st.currentCellCenter[1] + cellShrink * (st.currentCentroid[1] - st.currentCellCenter[1]),
    st.currentCellCenter[2] + cellShrink * (st.currentCentroid[2] - st.currentCellCenter[2]),
    st.currentCellCenter[3] + cellShrink * (st.currentCentroid[3] - st.currentCellCenter[3]),
  ];
  const pView = mulMat4Vec4(view4D, p4);
  const p3Local = project4Dto3D(pView, projDist, new THREE.Vector3());
  const p3World = p3Local.clone().applyQuaternion(puzzleWorldQuat);
  const pNDC = p3World.clone().project(camera);

  const eps = 0.08;
  let bestScore = 0.25;
  let best: {
    axisIdx: number;
    layerIdx: number;
    planeIdx: number;
    sign: 1 | -1;
    stepAngle: number;
    screenTangent: THREE.Vector2;
  } | null = null;

  // Identify the sticker's own cell axis (if aligned with one)
  let homeCellAxis = -1;
  let maxAxisAlign = 0.85;
  for (let a = 0; a < engine.axes.length; a++) {
    const al = Math.abs(dot4(st.currentCellNormal, engine.axes[a].normal));
    if (al > maxAxisAlign) {
      maxAxisAlign = al;
      homeCellAxis = a;
    }
  }

  for (let a = 0; a < engine.axes.length; a++) {
    const axis = engine.axes[a];
    const layerIdx = engine.getLayerIndexForSticker(a, st);
    const numLayers = axis.cuts.length + 1;
    const isOuterLayer = layerIdx === 0 || layerIdx === numLayers - 1;

    // Respect user's Outer vs Inner slice selector when inner layers exist
    if (numLayers >= 3) {
      if (sliceFilter === 'inner' && isOuterLayer) continue;
      if (sliceFilter === 'outer' && !isOuterLayer && homeCellAxis >= 0) continue;
    }

    // Prefer twisting the clicked cell itself in outer mode (classic intuitive 4D control!)
    const axisBias =
      sliceFilter === 'outer' && homeCellAxis >= 0
        ? a === homeCellAxis
          ? 1.35
          : 0.72
        : 1.0;

    for (let p = 0; p < axis.planes.length; p++) {
      const plane = axis.planes[p];
      // Evaluate exact 4D tangent displacement under +eps rotation in plane (u, v)
      // d/dtheta [R(u,v,theta) * p4] at 0 = (u·p4)*v - (v·p4)*u
      const pu = dot4(plane.u, p4);
      const pv = dot4(plane.v, p4);
      const tangMag4 = Math.hypot(pu, pv);
      if (tangMag4 < 0.04) continue; // sticker sits on the fixed axis of this plane

      const p4Next: Vec4 = [
        p4[0] + eps * (pu * plane.v[0] - pv * plane.u[0]),
        p4[1] + eps * (pu * plane.v[1] - pv * plane.u[1]),
        p4[2] + eps * (pu * plane.v[2] - pv * plane.u[2]),
        p4[3] + eps * (pu * plane.v[3] - pv * plane.u[3]),
      ];

      const qNext = mulMat4Vec4(view4D, p4Next);
      const p3Next = project4Dto3D(qNext, projDist, new THREE.Vector3()).applyQuaternion(puzzleWorldQuat);
      const nextNDC = p3Next.project(camera);

      // Screen-space Y is inverted relative to NDC Y
      const screenVec = new THREE.Vector2(nextNDC.x - pNDC.x, -(nextNDC.y - pNDC.y));
      const screenLen = screenVec.length();
      if (screenLen < 1e-4) continue;
      screenVec.divideScalar(screenLen);

      const alignment = dragScreenDir.dot(screenVec);
      const score = Math.abs(alignment) * axisBias;
      if (score > bestScore) {
        bestScore = score;
        best = {
          axisIdx: a,
          layerIdx,
          planeIdx: p,
          sign: alignment >= 0 ? 1 : -1,
          stepAngle: plane.stepAngle,
          screenTangent: screenVec.clone(),
        };
      }
    }
  }

  return best;
}
