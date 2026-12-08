import * as THREE from 'three';
import { CubeStyle } from './types';
import { PCubesEngine, PCubesPartState } from './pcubesEngine';

export interface BuiltPCubesScene {
  root: THREE.Group;
  partGroups: Map<number, THREE.Group>;
  dispose: () => void;
}

/**
 * Project 3D polygon vertices onto local 2D plane (u, v) centered at polygon centroid.
 */
function projectFaceTo2D(
  verts: THREE.Vector3[],
  indices: number[],
  normal: THREE.Vector3,
): {
  origin: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  pts2D: THREE.Vector2[];
} {
  const origin = new THREE.Vector3();
  for (const idx of indices) {
    origin.add(verts[idx]);
  }
  origin.divideScalar(Math.max(1, indices.length));

  const ref = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(ref, normal).normalize();
  const v = new THREE.Vector3().crossVectors(normal, u).normalize();

  const pts2D = indices.map((idx) => {
    const p = verts[idx];
    const dx = p.x - origin.x;
    const dy = p.y - origin.y;
    const dz = p.z - origin.z;
    return new THREE.Vector2(
      dx * u.x + dy * u.y + dz * u.z,
      dx * v.x + dy * v.y + dz * v.z,
    );
  });

  return { origin, u, v, pts2D };
}

/**
 * Cleanly inset a 2D polygon toward its interior for crisp dark plastic borders.
 * Uses exact edge-offset for convex shapes, falling back to safe centroid-shrink for concave/tiny faces.
 */
function insetPolygon2D(pts: THREE.Vector2[], inset: number): THREE.Vector2[] {
  const n = pts.length;
  if (n < 3) return pts;

  // Check area & convexity
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area2 += a.x * b.y - b.x * a.y;
  }
  const ccw = area2 >= 0 ? pts : [...pts].reverse();

  // Compute centroid & average radius to cap inset safely on micro-facets
  let cx = 0;
  let cy = 0;
  for (const p of ccw) {
    cx += p.x;
    cy += p.y;
  }
  cx /= n;
  cy /= n;

  let minEdgeLen = Infinity;
  let isConvex = true;
  for (let i = 0; i < n; i++) {
    const a = ccw[i];
    const b = ccw[(i + 1) % n];
    const c = ccw[(i + 2) % n];
    const len = a.distanceTo(b);
    if (len < minEdgeLen) minEdgeLen = len;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross < -1e-5) isConvex = false;
  }

  const effectiveInset = Math.min(inset, Math.max(0.004, minEdgeLen * 0.22));

  if (isConvex && n <= 16) {
    const lines: { px: number; py: number; dx: number; dy: number }[] = [];
    for (let i = 0; i < n; i++) {
      const a = ccw[i];
      const b = ccw[(i + 1) % n];
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const len = Math.hypot(ex, ey);
      if (len < 1e-6) continue;
      const dx = ex / len;
      const dy = ey / len;
      lines.push({
        px: a.x - dy * effectiveInset,
        py: a.y + dx * effectiveInset,
        dx,
        dy,
      });
    }

    const m = lines.length;
    if (m >= 3) {
      const out: THREE.Vector2[] = [];
      for (let i = 0; i < m; i++) {
        const l1 = lines[(i + m - 1) % m];
        const l2 = lines[i];
        const det = l1.dx * l2.dy - l1.dy * l2.dx;
        if (Math.abs(det) < 1e-6) continue;
        const rx = l2.px - l1.px;
        const ry = l2.py - l1.py;
        const t = (rx * l2.dy - ry * l2.dx) / det;
        out.push(new THREE.Vector2(l1.px + t * l1.dx, l1.py + t * l1.dy));
      }

      let newArea2 = 0;
      for (let i = 0; i < out.length; i++) {
        const a = out[i];
        const b = out[(i + 1) % out.length];
        newArea2 += a.x * b.y - b.x * a.y;
      }
      if (out.length >= 3 && newArea2 > Math.abs(area2) * 0.15) {
        return out;
      }
    }
  }

  // Fallback for concave / circular / tiny faces: smooth radial shrink toward centroid
  const scale = 0.86;
  return ccw.map((p) => new THREE.Vector2(cx + (p.x - cx) * scale, cy + (p.y - cy) * scale));
}

function buildPartBodyGeometry(part: PCubesPartState, shrink: number): THREE.BufferGeometry {
  const verts = part.solvedVertices;
  const centroid = new THREE.Vector3();
  for (const v of verts) centroid.add(v);
  if (verts.length > 0) centroid.divideScalar(verts.length);

  // Gently shrink part slightly toward its centroid to create crisp dark mechanical seams
  const shrunk = verts.map((v) =>
    new THREE.Vector3(
      centroid.x + (v.x - centroid.x) * shrink,
      centroid.y + (v.y - centroid.y) * shrink,
      centroid.z + (v.z - centroid.z) * shrink,
    ),
  );

  const positions: number[] = [];

  for (const face of part.faces) {
    const idx = face.indices;
    if (idx.length < 3) continue;

    if (idx.length === 3) {
      const a = shrunk[idx[0]];
      const b = shrunk[idx[1]];
      const c = shrunk[idx[2]];
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    } else if (idx.length === 4) {
      const a = shrunk[idx[0]];
      const b = shrunk[idx[1]];
      const c = shrunk[idx[2]];
      const d = shrunk[idx[3]];
      positions.push(
        a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z,
        a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z,
      );
    } else {
      // General triangulation (handles octagons, crazy circles, concave faces!)
      const { pts2D } = projectFaceTo2D(shrunk, idx, face.localNormal);
      const tris = THREE.ShapeUtils.triangulateShape(pts2D, []);
      for (const [t0, t1, t2] of tris) {
        const a = shrunk[idx[t0]];
        const b = shrunk[idx[t1]];
        const c = shrunk[idx[t2]];
        if (!a || !b || !c) continue;
        positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build raised sticker meshes for a single pCubes part.
 * Uses crisp inset polygons elevated slightly above the dark plastic body so every piece
 * looks like an authentic stickered physical twisty puzzle.
 */
function buildPartStickers(
  part: PCubesPartState,
  getColorMat: (hex: string) => THREE.Material,
  style: CubeStyle,
  fastMode: boolean,
  geometriesOut: THREE.BufferGeometry[],
): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  const verts = part.solvedVertices;

  const centroid = new THREE.Vector3();
  for (const v of verts) centroid.add(v);
  if (verts.length > 0) centroid.divideScalar(verts.length);

  const insetAmount = style === 'stickerless' ? 0.012 : 0.032;
  const liftOffset = fastMode ? 0.004 : 0.003;

  // Group flat stickers by color to minimize draw calls when fastMode is enabled
  if (fastMode) {
    const byColor = new Map<string, number[]>();

    for (const face of part.faces) {
      if (!face.color || face.indices.length < 3) continue;
      const { origin, u, v, pts2D } = projectFaceTo2D(verts, face.indices, face.localNormal);
      const inset2D = insetPolygon2D(pts2D, insetAmount);
      const tris = THREE.ShapeUtils.triangulateShape(inset2D, []);
      if (tris.length === 0) continue;

      let buf = byColor.get(face.color);
      if (!buf) {
        buf = [];
        byColor.set(face.color, buf);
      }

      const to3D = (p: THREE.Vector2) =>
        new THREE.Vector3()
          .copy(origin)
          .addScaledVector(u, p.x)
          .addScaledVector(v, p.y)
          .addScaledVector(face.localNormal, liftOffset);

      const pts3D = inset2D.map(to3D);
      for (const [t0, t1, t2] of tris) {
        const a = pts3D[t0];
        const b = pts3D[t1];
        const c = pts3D[t2];
        if (!a || !b || !c) continue;
        buf.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
    }

    for (const [hex, positions] of byColor.entries()) {
      if (positions.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.computeVertexNormals();
      geometriesOut.push(geo);

      const mesh = new THREE.Mesh(geo, getColorMat(hex));
      mesh.userData.pieceId = part.index;
      mesh.userData.isSticker = true;
      meshes.push(mesh);
    }

    return meshes;
  }

  // High-detail mode: extruded beveled glossy vinyl stickers!
  const thick = style === 'stickerless' ? 0.008 : 0.006;
  const bevel = style === 'stickerless' ? 0.005 : 0.004;

  for (const face of part.faces) {
    if (!face.color || face.indices.length < 3) continue;
    const { origin, u, v, pts2D } = projectFaceTo2D(verts, face.indices, face.localNormal);
    const inset2D = insetPolygon2D(pts2D, insetAmount + bevel);
    if (inset2D.length < 3) continue;

    // Build slightly rounded shape for realistic die-cut vinyl stickers
    const shape = new THREE.Shape();
    const m = inset2D.length;
    if (m <= 14) {
      for (let i = 0; i < m; i++) {
        const prev = inset2D[(i + m - 1) % m];
        const curr = inset2D[i];
        const next = inset2D[(i + 1) % m];
        const l1 = curr.distanceTo(prev);
        const l2 = curr.distanceTo(next);
        const r = Math.min(0.02, l1 * 0.24, l2 * 0.24);
        const pStartX = curr.x + ((prev.x - curr.x) / Math.max(1e-6, l1)) * r;
        const pStartY = curr.y + ((prev.y - curr.y) / Math.max(1e-6, l1)) * r;
        const pEndX = curr.x + ((next.x - curr.x) / Math.max(1e-6, l2)) * r;
        const pEndY = curr.y + ((next.y - curr.y) / Math.max(1e-6, l2)) * r;

        if (i === 0) shape.moveTo(pStartX, pStartY);
        else shape.lineTo(pStartX, pStartY);
        shape.quadraticCurveTo(curr.x, curr.y, pEndX, pEndY);
      }
      shape.closePath();
    } else {
      shape.moveTo(inset2D[0].x, inset2D[0].y);
      for (let i = 1; i < m; i++) shape.lineTo(inset2D[i].x, inset2D[i].y);
      shape.closePath();
    }

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thick,
      bevelEnabled: m <= 16,
      bevelSegments: 2,
      steps: 1,
      bevelSize: bevel,
      bevelThickness: bevel,
      curveSegments: 4,
    });
    geo.computeVertexNormals();
    geometriesOut.push(geo);

    const mesh = new THREE.Mesh(geo, getColorMat(face.color));
    const basis = new THREE.Matrix4().makeBasis(u, v, face.localNormal);
    mesh.quaternion.setFromRotationMatrix(basis);
    mesh.position.copy(origin).addScaledVector(face.localNormal, -0.002);
    mesh.userData.pieceId = part.index;
    mesh.userData.isSticker = true;
    meshes.push(mesh);
  }

  return meshes;
}

export function buildPCubesVisuals(
  engine: PCubesEngine,
  style: CubeStyle,
  opts?: { isPreview?: boolean },
): BuiltPCubesScene {
  const root = new THREE.Group();
  const partGroups = new Map<number, THREE.Group>();
  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const materialsToDispose: THREE.Material[] = [];

  const plasticMat = new THREE.MeshPhysicalMaterial({
    color: style === 'classic' ? 0x15161b : 0x1e2026,
    roughness: style === 'classic' ? 0.3 : 0.4,
    metalness: 0.04,
    clearcoat: style === 'classic' ? 0.42 : 0.2,
    clearcoatRoughness: 0.22,
  });
  materialsToDispose.push(plasticMat);

  const colorMatCache = new Map<string, THREE.MeshPhysicalMaterial>();
  const getColorMat = (hex: string): THREE.Material => {
    let mat = colorMatCache.get(hex);
    if (!mat) {
      mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(hex),
        roughness: style === 'classic' ? 0.24 : 0.27,
        metalness: 0.02,
        clearcoat: style === 'classic' ? 0.65 : 0.5,
        clearcoatRoughness: 0.16,
        side: THREE.DoubleSide,
      });
      colorMatCache.set(hex, mat);
      materialsToDispose.push(mat);
    }
    return mat;
  };

  // Adaptive detail: fast raised polygon stickers for preview cards or high-part puzzles (>160 parts)
  const fastMode = Boolean(opts?.isPreview) || engine.parts.length > 160;
  const shrink = engine.parts.length > 300 ? 0.996 : 0.99;

  for (const part of engine.parts) {
    const group = new THREE.Group();
    group.userData.pieceId = part.index;

    const bodyGeo = buildPartBodyGeometry(part, shrink);
    geometriesToDispose.push(bodyGeo);
    const bodyMesh = new THREE.Mesh(bodyGeo, plasticMat);
    bodyMesh.userData.pieceId = part.index;
    group.add(bodyMesh);

    const stickers = buildPartStickers(part, getColorMat, style, fastMode, geometriesToDispose);
    for (const s of stickers) {
      group.add(s);
    }

    group.matrixAutoUpdate = false;
    group.matrix.copy(part.worldMatrix);
    group.matrixWorldNeedsUpdate = true;

    root.add(group);
    partGroups.set(part.index, group);
  }

  return {
    root,
    partGroups,
    dispose: () => {
      geometriesToDispose.forEach((g) => g.dispose());
      materialsToDispose.forEach((m) => m.dispose());
    },
  };
}
