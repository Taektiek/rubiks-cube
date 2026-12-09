import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CubeStyle, FACE_COLORS_HEX, FaceColor, StickerInfo } from './types';
import { NxNEngine } from './nxnEngine';
import { MIXUP_C, MixupEngine, MixupPiece } from './mixupEngine';
import { BaguaEngine, BaguaStickerFace } from './baguaEngine';

export interface MaterialPalette {
  plastic: THREE.MeshPhysicalMaterial;
  core: THREE.MeshStandardMaterial;
  stickers: Record<FaceColor, THREE.MeshPhysicalMaterial>;
  dispose: () => void;
}

export function createMaterialPalette(style: CubeStyle): MaterialPalette {
  const plastic = new THREE.MeshPhysicalMaterial({
    color: style === 'classic' ? 0x15161a : 0x1e2026,
    roughness: style === 'classic' ? 0.3 : 0.4,
    metalness: 0.04,
    clearcoat: style === 'classic' ? 0.42 : 0.2,
    clearcoatRoughness: 0.22,
  });

  const core = new THREE.MeshStandardMaterial({
    color: 0x0c0d10,
    roughness: 0.62,
    metalness: 0.12,
  });

  const stickers = {} as Record<FaceColor, THREE.MeshPhysicalMaterial>;
  (Object.keys(FACE_COLORS_HEX) as FaceColor[]).forEach((c) => {
    stickers[c] = new THREE.MeshPhysicalMaterial({
      color: FACE_COLORS_HEX[c],
      roughness: style === 'classic' ? 0.22 : 0.25,
      metalness: 0.02,
      clearcoat: style === 'classic' ? 0.72 : 0.56,
      clearcoatRoughness: style === 'classic' ? 0.14 : 0.18,
    });
  });

  return {
    plastic,
    core,
    stickers,
    dispose: () => {
      plastic.dispose();
      core.dispose();
      Object.values(stickers).forEach((m) => m.dispose());
    },
  };
}

/**
 * Create a rounded-rectangle extruded sticker geometry centered in XY, lying in Z in [0, depth + bevel].
 */
function createRoundedStickerGeometry(
  width: number,
  height: number,
  cornerRadius: number,
  thickness: number,
  bevel: number,
): THREE.ExtrudeGeometry {
  const w = Math.max(0.02, width - bevel * 2);
  const h = Math.max(0.02, height - bevel * 2);
  const r = Math.min(cornerRadius, w * 0.45, h * 0.45);
  const hw = w / 2;
  const hh = h / 2;

  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 6,
  });

  geo.computeVertexNormals();
  return geo;
}

/**
 * Orient a sticker mesh so its local +Z normal aligns with `sticker.localNormal`,
 * local +X aligns with `localTangentU`, local +Y aligns with `localTangentV`.
 */
function placeStickerMesh(
  mesh: THREE.Mesh,
  sticker: StickerInfo,
  surfaceOffset: number,
): void {
  const u = new THREE.Vector3(...sticker.localTangentU).normalize();
  const v = new THREE.Vector3(...sticker.localTangentV).normalize();
  const n = new THREE.Vector3(...sticker.localNormal).normalize();
  const basis = new THREE.Matrix4().makeBasis(u, v, n);
  mesh.quaternion.setFromRotationMatrix(basis);
  mesh.position.set(
    sticker.localCenter[0] + n.x * surfaceOffset,
    sticker.localCenter[1] + n.y * surfaceOffset,
    sticker.localCenter[2] + n.z * surfaceOffset,
  );
}

/**
 * Build a crisp beveled frustum / square pyramid for a Mixup Center piece.
 * Constructed in local coordinates facing +Z:
 *   - Outer rim at z = zOuter (≈ 1 - gap)
 *   - Inner truncated tip at z = zApex (≈ 1 - c + gap)
 */
function createMixupCenterPyramidGeometry(gap: number): THREE.BufferGeometry {
  const c = MIXUP_C;
  const zOuter = 1 - gap;
  const zBevel = zOuter - 0.022;
  const zApex = 1 - c + 0.014;

  const hOuter = c - gap - 0.022; // chamfered outer lip
  const hRim = c - gap;           // widest point right behind lip
  const hTip = 0.028;             // small flat tip at apex for clean normals

  const rings = [
    { z: zOuter, h: hOuter },
    { z: zBevel, h: hRim },
    { z: zApex, h: hTip },
  ];

  const positions: number[] = [];

  const pushTri = (a: [number, number, number], b: [number, number, number], d: [number, number, number]) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], d[0], d[1], d[2]);
  };

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number],
    e: [number, number, number],
  ) => {
    pushTri(a, b, d);
    pushTri(a, d, e);
  };

  const ringPts = (z: number, h: number): [number, number, number][] => [
    [-h, -h, z],
    [h, -h, z],
    [h, h, z],
    [-h, h, z],
  ];

  const r0 = ringPts(rings[0].z, rings[0].h);
  const r1 = ringPts(rings[1].z, rings[1].h);
  const r2 = ringPts(rings[2].z, rings[2].h);

  // Outer flat cap (+Z facing)
  pushQuad(r0[0], r0[1], r0[2], r0[3]);

  // Bevel band (r0 -> r1)
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    pushQuad(r1[i], r1[j], r0[j], r0[i]);
  }

  // Pyramid sloping walls (r1 -> r2)
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    pushQuad(r2[i], r2[j], r1[j], r1[i]);
  }

  // Inner tiny apex cap (-Z facing)
  pushQuad(r2[3], r2[2], r2[1], r2[0]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

export interface BuiltPuzzleScene {
  root: THREE.Group;
  pieceGroups: Map<number, THREE.Group>;
  /** Present on instanced high-N cubes (N > 8) for 60 FPS GPU-instanced updates */
  isInstanced?: boolean;
  syncInstances?: (
    pivotPieceIds?: number[] | null,
    pivotQuat?: THREE.Quaternion | null,
    fullSync?: boolean,
  ) => void;
  dispose: () => void;
}

export function buildNxNVisuals(
  engine: NxNEngine,
  palette: MaterialPalette,
  style: CubeStyle,
): BuiltPuzzleScene {
  const root = new THREE.Group();
  const pieceGroups = new Map<number, THREE.Group>();
  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const materialsToDispose: THREE.Material[] = [];

  const span = engine.cubieSpan;
  const gap = Math.min(0.022, span * (engine.size > 8 ? 0.055 : 0.042));
  const bodySize = span - gap;

  // Dark inner core sphere so mid-turn gaps look solid
  const coreRadius = Math.max(0.35, 1.0 - span * 0.62);
  const coreGeo = new THREE.SphereGeometry(coreRadius, 24, 24);
  geometriesToDispose.push(coreGeo);
  const coreMesh = new THREE.Mesh(coreGeo, palette.core);
  root.add(coreMesh);

  // ============================================================================
  // HIGH-N GPU INSTANCED PATH (N = 9..32): 7 WebGL Draw Calls Total (60 FPS!)
  // ============================================================================
  if (engine.size > 8) {
    const cubies = engine.cubies;
    const cubieCount = cubies.length;

    const bodyGeo = new THREE.BoxGeometry(bodySize, bodySize, bodySize);
    const stickerScale = style === 'stickerless' ? 0.94 : 0.84;
    const stickerDim = bodySize * stickerScale;
    const stickerGeo = new THREE.PlaneGeometry(stickerDim, stickerDim);
    geometriesToDispose.push(bodyGeo, stickerGeo);

    // 1 InstancedMesh for all dark cubie bodies
    const bodyInst = new THREE.InstancedMesh(bodyGeo, palette.plastic, cubieCount);
    bodyInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bodyInst.frustumCulled = false;
    root.add(bodyInst);

    // 6 InstancedMeshes (one per sticker color)
    const colors: FaceColor[] = ['W', 'Y', 'G', 'B', 'R', 'O'];
    const colorCounts: Record<FaceColor, number> = { W: 0, Y: 0, G: 0, B: 0, R: 0, O: 0 };
    for (const c of cubies) {
      for (const s of c.stickers) {
        colorCounts[s.color]++;
      }
    }

    const stickerInsts = {} as Record<FaceColor, THREE.InstancedMesh>;
    for (const col of colors) {
      const inst = new THREE.InstancedMesh(stickerGeo, palette.stickers[col], Math.max(1, colorCounts[col]));
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.frustumCulled = false;
      root.add(inst);
      stickerInsts[col] = inst;
    }

    // Invisible 2x2x2 hit proxy for O(1) 0.01ms raycasting on massive cubes
    const proxyGeo = new THREE.BoxGeometry(2.0, 2.0, 2.0);
    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
    geometriesToDispose.push(proxyGeo);
    materialsToDispose.push(proxyMat);
    const hitProxy = new THREE.Mesh(proxyGeo, proxyMat);
    hitProxy.userData.isNxNProxy = true;
    root.add(hitProxy);

    interface StickerRef {
      color: FaceColor;
      instanceIndex: number;
      localMat: THREE.Matrix4;
    }

    const idToIdx = new Map<number, number>();
    const cubieStickers: StickerRef[][] = new Array(cubieCount);
    const colorCursors: Record<FaceColor, number> = { W: 0, Y: 0, G: 0, B: 0, R: 0, O: 0 };

    const stickerLift = -gap * 0.5 + Math.max(0.0005, span * 0.014);
    const tmpU = new THREE.Vector3();
    const tmpV = new THREE.Vector3();
    const tmpN = new THREE.Vector3();
    const tmpPos = new THREE.Vector3();

    for (let i = 0; i < cubieCount; i++) {
      const c = cubies[i];
      idToIdx.set(c.id, i);
      const refs: StickerRef[] = [];
      for (const s of c.stickers) {
        tmpU.set(s.localTangentU[0], s.localTangentU[1], s.localTangentU[2]);
        tmpV.set(s.localTangentV[0], s.localTangentV[1], s.localTangentV[2]);
        tmpN.set(s.localNormal[0], s.localNormal[1], s.localNormal[2]);
        tmpPos
          .set(s.localCenter[0], s.localCenter[1], s.localCenter[2])
          .addScaledVector(tmpN, stickerLift);

        const localMat = new THREE.Matrix4().makeBasis(tmpU, tmpV, tmpN);
        localMat.setPosition(tmpPos);

        refs.push({
          color: s.color,
          instanceIndex: colorCursors[s.color]++,
          localMat,
        });
      }
      cubieStickers[i] = refs;
    }

    // Scratch math objects (zero allocations per frame!)
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const oneScale = new THREE.Vector3(1, 1, 1);
    const cubieMat = new THREE.Matrix4();
    const stickerMat = new THREE.Matrix4();
    let prevPivotIds: number[] = [];

    const updateOne = (idx: number, pivotQuat: THREE.Quaternion | null) => {
      const c = cubies[idx];
      engine.getCubiePosition(c, pos);
      engine.getCubieQuaternion(c, quat);
      if (pivotQuat) {
        pos.applyQuaternion(pivotQuat);
        quat.premultiply(pivotQuat);
      }
      cubieMat.compose(pos, quat, oneScale);
      bodyInst.setMatrixAt(idx, cubieMat);

      const refs = cubieStickers[idx];
      for (let j = 0; j < refs.length; j++) {
        const r = refs[j];
        stickerMat.multiplyMatrices(cubieMat, r.localMat);
        stickerInsts[r.color].setMatrixAt(r.instanceIndex, stickerMat);
      }
    };

    const markAllDirty = () => {
      bodyInst.instanceMatrix.needsUpdate = true;
      for (const col of colors) {
        stickerInsts[col].instanceMatrix.needsUpdate = true;
      }
    };

    const syncInstances = (
      pivotPieceIds?: number[] | null,
      pivotQuat?: THREE.Quaternion | null,
      fullSync = false,
    ) => {
      if (fullSync || !pivotPieceIds || pivotPieceIds.length === 0 || !pivotQuat) {
        if (!fullSync && prevPivotIds.length > 0) {
          for (let k = 0; k < prevPivotIds.length; k++) {
            const idx = idToIdx.get(prevPivotIds[k]);
            if (idx !== undefined) updateOne(idx, null);
          }
          prevPivotIds = [];
          markAllDirty();
          return;
        }
        for (let i = 0; i < cubieCount; i++) {
          updateOne(i, null);
        }
        prevPivotIds = [];
        markAllDirty();
        return;
      }

      // Restore any cubies from a different previous pivot set
      if (prevPivotIds.length > 0 && prevPivotIds !== pivotPieceIds) {
        for (let k = 0; k < prevPivotIds.length; k++) {
          const idx = idToIdx.get(prevPivotIds[k]);
          if (idx !== undefined) updateOne(idx, null);
        }
      }

      for (let k = 0; k < pivotPieceIds.length; k++) {
        const idx = idToIdx.get(pivotPieceIds[k]);
        if (idx !== undefined) updateOne(idx, pivotQuat);
      }
      prevPivotIds = pivotPieceIds;
      markAllDirty();
    };

    // Initial full populate
    syncInstances(null, null, true);

    return {
      root,
      pieceGroups,
      isInstanced: true,
      syncInstances,
      dispose: () => {
        geometriesToDispose.forEach((g) => g.dispose());
        materialsToDispose.forEach((m) => m.dispose());
      },
    };
  }

  // ============================================================================
  // STANDARD HIGH-DETAIL PATH (N = 2..8): Individual Beveled Cubies & Stickers
  // ============================================================================
  const bodyRadius = Math.min(0.055, bodySize * (style === 'stickerless' ? 0.17 : 0.14));

  // Shared cubie body geometry
  const bodyGeo = new RoundedBoxGeometry(bodySize, bodySize, bodySize, 4, bodyRadius);
  geometriesToDispose.push(bodyGeo);

  // Shared sticker geometry
  const stickerScale = style === 'stickerless' ? 0.91 : 0.82;
  const stickerDim = bodySize * stickerScale;
  const stickerCorner = stickerDim * (style === 'stickerless' ? 0.2 : 0.16);
  const stickerThickness = Math.max(0.004, span * (style === 'stickerless' ? 0.02 : 0.012));
  const stickerBevel = Math.max(0.003, span * (style === 'stickerless' ? 0.015 : 0.01));
  const stickerGeo = createRoundedStickerGeometry(
    stickerDim,
    stickerDim,
    stickerCorner,
    stickerThickness,
    stickerBevel,
  );
  geometriesToDispose.push(stickerGeo);

  const surfaceOffset = -gap * 0.5 - stickerBevel * 0.35;

  for (const cubie of engine.cubies) {
    const group = new THREE.Group();
    group.userData.pieceId = cubie.id;

    const body = new THREE.Mesh(bodyGeo, palette.plastic);
    body.userData.pieceId = cubie.id;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    for (const s of cubie.stickers) {
      const tile = new THREE.Mesh(stickerGeo, palette.stickers[s.color]);
      tile.userData.pieceId = cubie.id;
      tile.userData.isSticker = true;
      placeStickerMesh(tile, s, surfaceOffset);
      group.add(tile);
    }

    engine.getCubiePosition(cubie, group.position);
    engine.getCubieQuaternion(cubie, group.quaternion);

    root.add(group);
    pieceGroups.set(cubie.id, group);
  }

  return {
    root,
    pieceGroups,
    dispose: () => {
      geometriesToDispose.forEach((g) => g.dispose());
      materialsToDispose.forEach((m) => m.dispose());
    },
  };
}

export function buildMixupVisuals(
  engine: MixupEngine,
  palette: MaterialPalette,
  style: CubeStyle,
): BuiltPuzzleScene {
  const root = new THREE.Group();
  const pieceGroups = new Map<number, THREE.Group>();
  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const stickerGeoCache = new Map<string, THREE.BufferGeometry>();

  const gap = 0.016;
  const bevelRad = style === 'stickerless' ? 0.06 : 0.048;

  // Dark internal mechanical sphere core (radius 0.555 < 2 - sqrt(2) ≈ 0.5858)
  const coreGeo = new THREE.SphereGeometry(0.555, 32, 32);
  geometriesToDispose.push(coreGeo);
  const coreMesh = new THREE.Mesh(coreGeo, palette.core);
  root.add(coreMesh);

  // Shared center pyramid geometry
  const centerPyramidGeo = createMixupCenterPyramidGeometry(gap);
  geometriesToDispose.push(centerPyramidGeo);

  const getStickerGeo = (w: number, h: number): THREE.BufferGeometry => {
    const scale = style === 'stickerless' ? 1.07 : 1.0;
    const sw = w * scale;
    const sh = h * scale;
    const key = `${sw.toFixed(3)}x${sh.toFixed(3)}`;
    let geo = stickerGeoCache.get(key);
    if (!geo) {
      const corner = Math.min(sw, sh) * (style === 'stickerless' ? 0.19 : 0.15);
      const thick = style === 'stickerless' ? 0.011 : 0.008;
      const bev = style === 'stickerless' ? 0.009 : 0.006;
      geo = createRoundedStickerGeometry(sw, sh, corner, thick, bev);
      stickerGeoCache.set(key, geo);
      geometriesToDispose.push(geo);
    }
    return geo;
  };

  const buildPiece = (piece: MixupPiece) => {
    const group = new THREE.Group();
    group.userData.pieceId = piece.id;

    if (piece.kind === 'center' && piece.solvedCenterNormal) {
      const s = piece.stickers[0];
      const u = new THREE.Vector3(...s.localTangentU).normalize();
      const v = new THREE.Vector3(...s.localTangentV).normalize();
      const n = new THREE.Vector3(...s.localNormal).normalize();
      const basis = new THREE.Matrix4().makeBasis(u, v, n);

      const pyramid = new THREE.Mesh(centerPyramidGeo, palette.plastic);
      pyramid.quaternion.setFromRotationMatrix(basis);
      pyramid.userData.pieceId = piece.id;
      pyramid.castShadow = true;
      pyramid.receiveShadow = true;
      group.add(pyramid);

      const sGeo = getStickerGeo(s.width, s.height);
      const tile = new THREE.Mesh(sGeo, palette.stickers[s.color]);
      tile.userData.pieceId = piece.id;
      tile.userData.isSticker = true;
      placeStickerMesh(tile, s, -gap - 0.001);
      group.add(tile);
    } else if (piece.solvedBox) {
      const { min, max } = piece.solvedBox;
      const wx = max[0] - min[0] - gap * 2;
      const wy = max[1] - min[1] - gap * 2;
      const wz = max[2] - min[2] - gap * 2;
      const cx = (min[0] + max[0]) / 2;
      const cy = (min[1] + max[1]) / 2;
      const cz = (min[2] + max[2]) / 2;

      const bodyGeo = new RoundedBoxGeometry(wx, wy, wz, 4, bevelRad);
      geometriesToDispose.push(bodyGeo);
      const body = new THREE.Mesh(bodyGeo, palette.plastic);
      body.position.set(cx, cy, cz);
      body.userData.pieceId = piece.id;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      for (const s of piece.stickers) {
        const sGeo = getStickerGeo(s.width, s.height);
        const tile = new THREE.Mesh(sGeo, palette.stickers[s.color]);
        tile.userData.pieceId = piece.id;
        tile.userData.isSticker = true;
        placeStickerMesh(tile, s, -gap - 0.001);
        group.add(tile);
      }
    }

    group.quaternion.copy(piece.quat);
    root.add(group);
    pieceGroups.set(piece.id, group);
  };

  for (const piece of engine.pieces) {
    buildPiece(piece);
  }

  return {
    root,
    pieceGroups,
    dispose: () => {
      geometriesToDispose.forEach((g) => g.dispose());
    },
  };
}

// ============================================================================
// DaYan Bagua Cube 3D Geometry Builder
// ============================================================================

type Vec3Tuple = [number, number, number];
type ClipPlane = { nx: number; ny: number; nz: number; c: number };

function clipPolyFacesForMesh(faces: Vec3Tuple[][], plane: ClipPlane): Vec3Tuple[][] {
  const EPS = 1e-7;
  const dist = (p: Vec3Tuple) => plane.nx * p[0] + plane.ny * p[1] + plane.nz * p[2] - plane.c;
  const newFaces: Vec3Tuple[][] = [];
  const cutEdges: [Vec3Tuple, Vec3Tuple][] = [];

  for (const poly of faces) {
    const out: Vec3Tuple[] = [];
    const n = poly.length;
    let enterPt: Vec3Tuple | null = null;
    let exitPt: Vec3Tuple | null = null;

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
        const inter: Vec3Tuple = [
          a[0] + t * (b[0] - a[0]),
          a[1] + t * (b[1] - a[1]),
          a[2] + t * (b[2] - a[2]),
        ];
        out.push(inter);
        if (aIn && !bIn) exitPt = inter;
        else enterPt = inter;
      }
    }

    const cleaned: Vec3Tuple[] = [];
    for (const p of out) {
      const prev = cleaned[cleaned.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) > 1e-6) {
        cleaned.push(p);
      }
    }
    if (cleaned.length > 1) {
      const f0 = cleaned[0];
      const fl = cleaned[cleaned.length - 1];
      if (Math.hypot(f0[0] - fl[0], f0[1] - fl[1], f0[2] - fl[2]) < 1e-6) cleaned.pop();
    }
    if (cleaned.length >= 3) newFaces.push(cleaned);
    if (
      enterPt &&
      exitPt &&
      Math.hypot(enterPt[0] - exitPt[0], enterPt[1] - exitPt[1], enterPt[2] - exitPt[2]) > 1e-6
    ) {
      cutEdges.push([exitPt, enterPt]);
    }
  }

  if (cutEdges.length >= 3) {
    const pts: Vec3Tuple[] = [];
    for (const [p] of cutEdges) {
      if (!pts.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-5)) {
        pts.push(p);
      }
    }
    if (pts.length >= 3) {
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      const cz = pts.reduce((s, p) => s + p[2], 0) / pts.length;
      const nVec: Vec3Tuple = [plane.nx, plane.ny, plane.nz];
      const ref: Vec3Tuple = Math.abs(nVec[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const ux = ref[1] * nVec[2] - ref[2] * nVec[1];
      const uy = ref[2] * nVec[0] - ref[0] * nVec[2];
      const uz = ref[0] * nVec[1] - ref[1] * nVec[0];
      const ul = Math.hypot(ux, uy, uz);
      const u: Vec3Tuple = [ux / ul, uy / ul, uz / ul];
      const v: Vec3Tuple = [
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

/**
 * Create a solid convex polyhedron geometry with uniform inward face inset `gap`
 * for crisp physical seam lines between adjacent Bagua pieces.
 */
function createInsetConvexPolyGeometry(
  polyFaces: Vec3Tuple[][],
  gap: number,
): THREE.BufferGeometry {
  // Compute centroid of all vertices
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let count = 0;
  for (const f of polyFaces) {
    for (const p of f) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
      count++;
    }
  }
  cx /= count;
  cy /= count;
  cz /= count;

  // Extract outward-oriented plane for each face, shifted inward by `gap`
  const planes: ClipPlane[] = [];
  for (const f of polyFaces) {
    if (f.length < 3) continue;
    const a = f[0];
    const b = f[1];
    const c = f[2];
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-7) continue;
    nx /= len;
    ny /= len;
    nz /= len;

    // Ensure normal points outward (away from centroid)
    const dotC = nx * (a[0] - cx) + ny * (a[1] - cy) + nz * (a[2] - cz);
    if (dotC < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }

    const planeD = nx * a[0] + ny * a[1] + nz * a[2];
    planes.push({ nx, ny, nz, c: planeD - gap });
  }

  // Start from cube [-1.2, 1.2]^3 and clip by all inset planes
  const M = 1.2;
  let clipped: Vec3Tuple[][] = [
    [[M, -M, M], [M, -M, -M], [M, M, -M], [M, M, M]],
    [[-M, -M, -M], [-M, -M, M], [-M, M, M], [-M, M, -M]],
    [[-M, M, M], [M, M, M], [M, M, -M], [-M, M, -M]],
    [[-M, -M, -M], [M, -M, -M], [M, -M, M], [-M, -M, M]],
    [[-M, -M, M], [M, -M, M], [M, M, M], [-M, M, M]],
    [[M, -M, -M], [-M, -M, -M], [-M, M, -M], [M, M, -M]],
  ];

  for (const pl of planes) {
    clipped = clipPolyFacesForMesh(clipped, pl);
    if (clipped.length === 0) break;
  }

  // Fallback to un-inset faces if a micro-piece ever clipped away
  const finalFaces = clipped.length > 0 ? clipped : polyFaces;

  const positions: number[] = [];
  for (const f of finalFaces) {
    if (f.length < 3) continue;
    // Check winding relative to centroid so every triangle faces outward
    const a = f[0];
    const b = f[1];
    const c = f[2];
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const flip = nx * (a[0] - cx) + ny * (a[1] - cy) + nz * (a[2] - cz) < 0;

    for (let i = 1; i < f.length - 1; i++) {
      const p0 = f[0];
      const p1 = flip ? f[i + 1] : f[i];
      const p2 = flip ? f[i] : f[i + 1];
      positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Exact 2D convex polygon uniform inward offset (edge-normal shifting + line intersections).
 * Guarantees a crisp uniform plastic border on triangles, kites, squares, and octagons.
 */
function offsetConvexPolygon2D(pts: [number, number][], inset: number): [number, number][] {
  const n = pts.length;
  if (n < 3) return pts;

  // Ensure CCW winding in 2D
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    area2 += x0 * y1 - x1 * y0;
  }
  const ccw = area2 >= 0 ? pts : [...pts].reverse();

  // Compute shifted edge lines: p + t*d, shifted inward by `inset` along left normal (-dy, dx)
  const lines: { px: number; py: number; dx: number; dy: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = ccw[i];
    const b = ccw[(i + 1) % n];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const len = Math.hypot(ex, ey);
    if (len < 1e-6) continue;
    const dx = ex / len;
    const dy = ey / len;
    // Inward normal for CCW polygon is (-dy, dx)
    lines.push({
      px: a[0] - dy * inset,
      py: a[1] + dx * inset,
      dx,
      dy,
    });
  }

  const m = lines.length;
  if (m < 3) return ccw;

  const result: [number, number][] = [];
  for (let i = 0; i < m; i++) {
    const l1 = lines[(i + m - 1) % m];
    const l2 = lines[i];
    const det = l1.dx * l2.dy - l1.dy * l2.dx;
    if (Math.abs(det) < 1e-6) continue;
    const rx = l2.px - l1.px;
    const ry = l2.py - l1.py;
    const t = (rx * l2.dy - ry * l2.dx) / det;
    result.push([l1.px + t * l1.dx, l1.py + t * l1.dy]);
  }

  // Verify the offset polygon didn't invert (area stayed positive)
  let newArea2 = 0;
  for (let i = 0; i < result.length; i++) {
    const [x0, y0] = result[i];
    const [x1, y1] = result[(i + 1) % result.length];
    newArea2 += x0 * y1 - x1 * y0;
  }
  if (result.length < 3 || newArea2 <= 1e-5) {
    // Graceful scale fallback toward centroid for ultra-narrow shapes
    const cx = ccw.reduce((s, p) => s + p[0], 0) / ccw.length;
    const cy = ccw.reduce((s, p) => s + p[1], 0) / ccw.length;
    return ccw.map(([x, y]) => [cx + (x - cx) * 0.72, cy + (y - cy) * 0.72]);
  }
  return result;
}

/**
 * Create a rounded-corner beveled ExtrudeGeometry for an arbitrary convex 2D sticker polygon.
 */
function createPolygonalStickerMesh(
  sticker: BaguaStickerFace,
  material: THREE.Material,
  inset: number,
  surfaceOffset: number,
  thickness: number,
  bevel: number,
  geometriesOut: THREE.BufferGeometry[],
): THREE.Mesh {
  const n = new THREE.Vector3(...sticker.localNormal).normalize();
  const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(ref, n).normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();

  // Origin on the sticker plane at polygon centroid
  const origin = new THREE.Vector3();
  for (const pt of sticker.polygon) {
    origin.x += pt[0];
    origin.y += pt[1];
    origin.z += pt[2];
  }
  origin.divideScalar(sticker.polygon.length);

  // Project 3D polygon to 2D local coords
  const pts2D: [number, number][] = sticker.polygon.map((pt) => {
    const dx = pt[0] - origin.x;
    const dy = pt[1] - origin.y;
    const dz = pt[2] - origin.z;
    return [dx * u.x + dy * u.y + dz * u.z, dx * v.x + dy * v.y + dz * v.z];
  });

  // Inset inward for plastic rim + extrude bevel margin
  const offsetPts = offsetConvexPolygon2D(pts2D, inset + bevel);
  const m = offsetPts.length;

  const shape = new THREE.Shape();
  for (let i = 0; i < m; i++) {
    const prev = offsetPts[(i + m - 1) % m];
    const curr = offsetPts[i];
    const next = offsetPts[(i + 1) % m];

    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y);
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l2 = Math.hypot(v2x, v2y);

    const r = Math.min(0.022, l1 * 0.28, l2 * 0.28);
    const pStartX = curr[0] + (v1x / Math.max(1e-6, l1)) * r;
    const pStartY = curr[1] + (v1y / Math.max(1e-6, l1)) * r;
    const pEndX = curr[0] + (v2x / Math.max(1e-6, l2)) * r;
    const pEndY = curr[1] + (v2y / Math.max(1e-6, l2)) * r;

    if (i === 0) shape.moveTo(pStartX, pStartY);
    else shape.lineTo(pStartX, pStartY);
    shape.quadraticCurveTo(curr[0], curr[1], pEndX, pEndY);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 5,
  });
  geo.computeVertexNormals();
  geometriesOut.push(geo);

  const mesh = new THREE.Mesh(geo, material);
  const basis = new THREE.Matrix4().makeBasis(u, v, n);
  mesh.quaternion.setFromRotationMatrix(basis);
  mesh.position.copy(origin).addScaledVector(n, surfaceOffset);
  return mesh;
}

export function buildBaguaVisuals(
  engine: BaguaEngine,
  palette: MaterialPalette,
  style: CubeStyle,
): BuiltPuzzleScene {
  const root = new THREE.Group();
  const pieceGroups = new Map<number, THREE.Group>();
  const geometriesToDispose: THREE.BufferGeometry[] = [];

  const gap = 0.0085;
  const stickerInset = style === 'stickerless' ? 0.014 : 0.024;
  const stickerThick = style === 'stickerless' ? 0.009 : 0.0065;
  const stickerBevel = style === 'stickerless' ? 0.006 : 0.0045;
  const surfaceOffset = -gap - 0.0005;

  // Internal dark spherical core (radius 0.69 < 1/sqrt(2) ≈ 0.7071)
  const coreGeo = new THREE.SphereGeometry(0.69, 32, 32);
  geometriesToDispose.push(coreGeo);
  const coreMesh = new THREE.Mesh(coreGeo, palette.core);
  root.add(coreMesh);

  // Subtle decorative Bagua ring geometry for the 6 octagonal centers
  const ringGeo = new THREE.TorusGeometry(0.185, 0.0085, 10, 32);
  geometriesToDispose.push(ringGeo);

  for (const piece of engine.pieces) {
    const group = new THREE.Group();
    group.userData.pieceId = piece.id;

    let bodyGeo: THREE.BufferGeometry;
    if (piece.kind === 'corner') {
      // Crisp rounded box for the 8 corners
      const minX = Math.min(...piece.localVertices.map((v) => v.x));
      const maxX = Math.max(...piece.localVertices.map((v) => v.x));
      const minY = Math.min(...piece.localVertices.map((v) => v.y));
      const maxY = Math.max(...piece.localVertices.map((v) => v.y));
      const minZ = Math.min(...piece.localVertices.map((v) => v.z));
      const maxZ = Math.max(...piece.localVertices.map((v) => v.z));
      const w = maxX - minX - gap * 2;
      bodyGeo = new RoundedBoxGeometry(w, w, w, 3, Math.min(0.032, w * 0.14));
      geometriesToDispose.push(bodyGeo);
      const body = new THREE.Mesh(bodyGeo, palette.plastic);
      body.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
      body.userData.pieceId = piece.id;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);
    } else {
      bodyGeo = createInsetConvexPolyGeometry(piece.polyFaces, gap);
      geometriesToDispose.push(bodyGeo);
      const body = new THREE.Mesh(bodyGeo, palette.plastic);
      body.userData.pieceId = piece.id;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);
    }

    for (const s of piece.stickers) {
      // Slightly smaller inset on half-triangles so they remain bold and readable
      const pieceInset =
        piece.kind === 'half-tri' ? stickerInset * 0.72 : stickerInset;
      const tile = createPolygonalStickerMesh(
        s,
        palette.stickers[s.color],
        pieceInset,
        surfaceOffset,
        stickerThick,
        stickerBevel,
        geometriesToDispose,
      );
      tile.userData.pieceId = piece.id;
      tile.userData.isSticker = true;
      group.add(tile);

      // Add iconic subtle circular medallion ring on the 6 octagonal centers
      if (piece.kind === 'octagon') {
        const n = new THREE.Vector3(...s.localNormal).normalize();
        const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const u = new THREE.Vector3().crossVectors(ref, n).normalize();
        const v = new THREE.Vector3().crossVectors(n, u).normalize();
        const ring = new THREE.Mesh(ringGeo, palette.plastic);
        ring.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n));
        ring.position.copy(n).multiplyScalar(1 - gap + stickerThick + stickerBevel * 0.6);
        ring.userData.pieceId = piece.id;
        group.add(ring);
      }
    }

    group.quaternion.copy(piece.quat);
    root.add(group);
    pieceGroups.set(piece.id, group);
  }

  return {
    root,
    pieceGroups,
    dispose: () => {
      geometriesToDispose.forEach((g) => g.dispose());
    },
  };
}
