import {
  Hyper4DAxis,
  Hyper4DPlane,
  Hyper4DSticker,
  Vec4,
  add4,
  dot4,
  identityMat4,
  len4,
  norm4,
  scale4,
  sub4,
} from './hyper4dEngine';
import { Prism4DBase } from './types';

type V3 = [number, number, number];
const EPS = 1e-6;

// Rich high-contrast 4D cell color generator (crisp named colors first, then golden-angle HSL hues for up to 120 cells!)
const BASE_4D_COLORS = [
  '#c026d3', '#e11d48', '#f97316', '#facc15', '#10b981', '#2563eb',
  '#06b6d4', '#f8fafc', '#84cc16', '#8b5cf6', '#ec4899', '#14b8a6',
  '#f59e0b', '#3b82f6', '#fb7185', '#4ade80', '#a855f7', '#fbbf24',
  '#38bdf8', '#22c55e', '#f472b6', '#6366f1', '#2dd4bf', '#fb923c',
];

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, (v + m) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function getCellColor(idx: number): string {
  if (idx < BASE_4D_COLORS.length) return BASE_4D_COLORS[idx];
  const hue = (idx * 137.508) % 360;
  const light = 0.52 + ((idx % 3) - 1) * 0.1;
  return hslToHex(hue, 0.78, light);
}

// ============================================================================
// 4D Orthogonal Basis & 3D Convex Half-Space Slicer
// ============================================================================

function orthoComplement4D(basisVectors: Vec4[]): Vec4[] {
  const ortho: Vec4[] = [];
  for (const bv of basisVectors) {
    let w = bv;
    for (const q of ortho) w = sub4(w, scale4(q, dot4(w, q)));
    if (len4(w) > 1e-6) ortho.push(norm4(w));
  }
  const result: Vec4[] = [];
  const std: Vec4[] = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  for (const e of std) {
    let w = e;
    for (const q of ortho) w = sub4(w, scale4(q, dot4(w, q)));
    for (const q of result) w = sub4(w, scale4(q, dot4(w, q)));
    if (len4(w) > 1e-5) {
      result.push(norm4(w));
      if (ortho.length + result.length === 4) break;
    }
  }
  return result;
}

function makeCube3DFaces(half: number): V3[][] {
  const h = half;
  const v: V3[] = [
    [-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h],
    [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h],
  ];
  return [
    [v[0], v[3], v[2], v[1]], // -Z
    [v[4], v[5], v[6], v[7]], // +Z
    [v[0], v[1], v[5], v[4]], // -Y
    [v[2], v[3], v[7], v[6]], // +Y
    [v[0], v[4], v[7], v[3]], // -X
    [v[1], v[2], v[6], v[5]], // +X
  ];
}

function clipPoly3D(
  faces: V3[][],
  nx: number,
  ny: number,
  nz: number,
  d: number,
  keepSide: -1 | 1,
): V3[][] | null {
  const s = keepSide === -1 ? 1 : -1;
  const ax = nx * s, ay = ny * s, az = nz * s, c = d * s;
  const dist = (p: V3) => ax * p[0] + ay * p[1] + az * p[2] - c;

  let hasIn = false;
  let hasOut = false;
  for (const poly of faces) {
    for (const p of poly) {
      const dd = dist(p);
      if (dd < -EPS) hasIn = true;
      else if (dd > EPS) hasOut = true;
    }
  }
  if (!hasIn) return null;
  if (!hasOut) return faces;

  const nextFaces: V3[][] = [];
  const cutPts: V3[] = [];

  for (const poly of faces) {
    const out: V3[] = [];
    const n = poly.length;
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
        const inter: V3 = [
          a[0] + t * (b[0] - a[0]),
          a[1] + t * (b[1] - a[1]),
          a[2] + t * (b[2] - a[2]),
        ];
        out.push(inter);
        cutPts.push(inter);
      }
    }
    const clean: V3[] = [];
    for (const p of out) {
      const prev = clean[clean.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) > 1e-5) {
        clean.push(p);
      }
    }
    if (clean.length > 1) {
      const f = clean[0];
      const l = clean[clean.length - 1];
      if (Math.hypot(f[0] - l[0], f[1] - l[1], f[2] - l[2]) <= 1e-5) clean.pop();
    }
    if (clean.length >= 3) nextFaces.push(clean);
  }

  const cap: V3[] = [];
  for (const p of cutPts) {
    if (!cap.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-4)) {
      cap.push(p);
    }
  }
  if (cap.length >= 3) {
    const center: V3 = [0, 0, 0];
    for (const p of cap) {
      center[0] += p[0];
      center[1] += p[1];
      center[2] += p[2];
    }
    center[0] /= cap.length;
    center[1] /= cap.length;
    center[2] /= cap.length;

    const nLen = Math.hypot(ax, ay, az) || 1;
    const nn: V3 = [ax / nLen, ay / nLen, az / nLen];
    const ref: V3 = Math.abs(nn[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    const ux = nn[1] * ref[2] - nn[2] * ref[1];
    const uy = nn[2] * ref[0] - nn[0] * ref[2];
    const uz = nn[0] * ref[1] - nn[1] * ref[0];
    const uLen = Math.hypot(ux, uy, uz) || 1;
    const u: V3 = [ux / uLen, uy / uLen, uz / uLen];
    const v: V3 = [
      nn[1] * u[2] - nn[2] * u[1],
      nn[2] * u[0] - nn[0] * u[2],
      nn[0] * u[1] - nn[1] * u[0],
    ];

    cap.sort((p, q) => {
      const ap = Math.atan2(
        (p[0] - center[0]) * v[0] + (p[1] - center[1]) * v[1] + (p[2] - center[2]) * v[2],
        (p[0] - center[0]) * u[0] + (p[1] - center[1]) * u[1] + (p[2] - center[2]) * u[2],
      );
      const aq = Math.atan2(
        (q[0] - center[0]) * v[0] + (q[1] - center[1]) * v[1] + (q[2] - center[2]) * v[2],
        (q[0] - center[0]) * u[0] + (q[1] - center[1]) * u[1] + (q[2] - center[2]) * u[2],
      );
      return ap - aq;
    });
    nextFaces.push(cap);
  }

  return nextFaces.length >= 4 ? nextFaces : null;
}

function buildPoly3DFromHalfSpaces(
  planes: { n: V3; d: number }[],
  bound = 4.0,
): V3[][] | null {
  let poly: V3[][] | null = makeCube3DFaces(bound);
  for (const pl of planes) {
    if (!poly) return null;
    poly = clipPoly3D(poly, pl.n[0], pl.n[1], pl.n[2], pl.d, -1);
  }
  return poly;
}

function slicePoly3DByPlanes(
  initial: V3[][],
  cutPlanes: { n: V3; d: number }[],
  maxPieces = 64,
): V3[][][] {
  let pieces: V3[][][] = [initial];
  for (const pl of cutPlanes) {
    if (pieces.length >= maxPieces) break;
    const next: V3[][][] = [];
    for (const poly of pieces) {
      const left = clipPoly3D(poly, pl.n[0], pl.n[1], pl.n[2], pl.d, -1);
      const right = clipPoly3D(poly, pl.n[0], pl.n[1], pl.n[2], pl.d, 1);
      if (left) next.push(left);
      if (right) next.push(right);
    }
    pieces = next;
  }
  return pieces;
}

function createStickerFrom3D(
  id: number,
  cellIndex: number,
  cellName: string,
  color: string,
  homeCellNormal: Vec4,
  homeCellCenter: Vec4,
  faces3D: V3[][],
  embed: (p: V3) => Vec4,
): Hyper4DSticker | null {
  const verts3: V3[] = [];
  const findOrAdd = (p: V3): number => {
    for (let i = 0; i < verts3.length; i++) {
      if (Math.hypot(verts3[i][0] - p[0], verts3[i][1] - p[1], verts3[i][2] - p[2]) < 1e-4) {
        return i;
      }
    }
    verts3.push(p);
    return verts3.length - 1;
  };

  const indexedPolys = faces3D.map((poly) => poly.map(findOrAdd));
  if (verts3.length < 4) return null;

  const c3: V3 = [0, 0, 0];
  for (const v of verts3) {
    c3[0] += v[0];
    c3[1] += v[1];
    c3[2] += v[2];
  }
  c3[0] /= verts3.length;
  c3[1] /= verts3.length;
  c3[2] /= verts3.length;

  const triangles: [number, number, number][] = [];
  const edgeSet = new Set<string>();
  const edges: [number, number][] = [];

  for (const poly of indexedPolys) {
    if (poly.length < 3) continue;
    const p0 = verts3[poly[0]], p1 = verts3[poly[1]], p2 = verts3[poly[2]];
    const e1: V3 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2: V3 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const ny = e1[2] * e2[0] - e1[0] * e2[2];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    const outward = (p0[0] - c3[0]) * nx + (p0[1] - c3[1]) * ny + (p0[2] - c3[2]) * nz;
    const ordered = outward >= 0 ? poly : [...poly].reverse();

    for (let i = 1; i < ordered.length - 1; i++) {
      triangles.push([ordered[0], ordered[i], ordered[i + 1]]);
    }
    for (let i = 0; i < ordered.length; i++) {
      const a = ordered[i];
      const b = ordered[(i + 1) % ordered.length];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push([a, b]);
      }
    }
  }

  if (triangles.length < 4) return null;

  const homeVerts = verts3.map(embed);
  const homeCentroid: Vec4 = [0, 0, 0, 0];
  for (const v of homeVerts) {
    homeCentroid[0] += v[0];
    homeCentroid[1] += v[1];
    homeCentroid[2] += v[2];
    homeCentroid[3] += v[3];
  }
  homeCentroid[0] /= homeVerts.length;
  homeCentroid[1] /= homeVerts.length;
  homeCentroid[2] /= homeVerts.length;
  homeCentroid[3] /= homeVerts.length;

  return {
    id,
    cellIndex,
    cellName,
    color,
    homeCellNormal,
    homeCellCenter,
    homeCentroid,
    homeVerts,
    triangles,
    edges,
    matrix: identityMat4(),
    currentCellNormal: [...homeCellNormal] as Vec4,
    currentCellCenter: [...homeCellCenter] as Vec4,
    currentCentroid: [...homeCentroid] as Vec4,
  };
}

// ============================================================================
// 1. 24-Cell {3, 4, 3} (Icositetrachoron — 24 Regular Octahedral Cells!)
// ============================================================================

export function buildCell24_4D(layersInput: number): {
  name: string;
  subtitle: string;
  axes: Hyper4DAxis[];
  stickers: Hyper4DSticker[];
} {
  const L = Math.max(2, Math.min(3, Math.round(layersInput)));
  const R = 1.24;

  // 24 unit cell normals: 8 coordinate ±e_i + 16 half-diagonals (±1,±1,±1,±1)/2
  const normals: Vec4[] = [
    [0, 0, 0, -1], [0, 0, 0, 1], // put -W first as Cell 0 (Center!)
    [1, 0, 0, 0], [-1, 0, 0, 0],
    [0, 1, 0, 0], [0, -1, 0, 0],
    [0, 0, 1, 0], [0, 0, -1, 0],
  ];
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      for (const sz of [1, -1]) {
        for (const sw of [1, -1]) {
          normals.push([sx * 0.5, sy * 0.5, sz * 0.5, sw * 0.5]);
        }
      }
    }
  }

  // 12 opposite pairs -> 12 axes
  const axisNormals: Vec4[] = [];
  for (const n of normals) {
    if (!axisNormals.some((a) => Math.abs(dot4(a, n)) > 0.99)) {
      axisNormals.push(n);
    }
  }

  // Shallow cut at ±0.76*R (layers=2: clean 1 core + 8 non-colliding face-cap stickers per cell = 216 stickers)
  // Deeper cut at ±0.64*R (layers=3: rich 3-layer F4 symmetry slicing!)
  const cutVal = L === 2 ? 0.76 * R : 0.64 * R;
  const cuts = [-cutVal, cutVal];

  const stickers: Hyper4DSticker[] = [];
  let nextId = 0;

  for (let k = 0; k < normals.length; k++) {
    const nK = normals[k];
    const cellCenter = scale4(nK, R);
    const [e1, e2, e3] = orthoComplement4D([nK]);
    const embed = (q: V3): Vec4 =>
      add4(cellCenter, add4(scale4(e1, q[0]), add4(scale4(e2, q[1]), scale4(e3, q[2]))));

    // Bounding planes from the 8 adjacent neighbor cells (n_m · n_k === 0.5)
    const nbrNormals = normals.filter((m) => Math.abs(dot4(m, nK) - 0.5) < 1e-4);
    const boundPlanes = nbrNormals.map((m) => ({
      n: [dot4(m, e1), dot4(m, e2), dot4(m, e3)] as V3,
      d: R - dot4(m, cellCenter), // R - 0.5*R = 0.5*R
    }));
    const baseOct = buildPoly3DFromHalfSpaces(boundPlanes, R * 2.5);
    if (!baseOct) continue;

    // Slice by ALL non-parallel axes' cut planes (±cutVal) so all 12 axes preserve exact F4 symmetry!
    const slicePlanes: { n: V3; d: number }[] = [];
    for (const m of axisNormals) {
      if (Math.abs(dot4(m, nK)) > 0.99) continue;
      const n3: V3 = [dot4(m, e1), dot4(m, e2), dot4(m, e3)];
      const baseDot = dot4(m, cellCenter);
      slicePlanes.push({ n: n3, d: cutVal - baseDot });
      slicePlanes.push({ n: n3, d: -cutVal - baseDot });
    }
    const pieces = slicePoly3DByPlanes(baseOct, slicePlanes, 400);

    const cellName = k === 0 ? 'Center (-W)' : `Cell ${k + 1}`;
    const color = getCellColor(k);

    for (const poly of pieces) {
      const st = createStickerFrom3D(nextId, k, cellName, color, nK, cellCenter, poly, embed);
      if (st) {
        stickers.push(st);
        nextId++;
      }
    }
  }

  // For each of the 12 axes nA, find the 3 orthogonal octahedral vertex directions of cell nA!
  // On cell nA, the 6 octahedral vertices are the 6 unit vectors v orthogonal to nA such that
  // nA + v is a vertex of the 24-cell! Notice that for any orthogonal cell nB (nB · nA === 0),
  // there are 6 orthogonal cells ±b1, ±b2, ±b3 forming an EXACT orthonormal 3D frame in nA^⊥!
  const axes: Hyper4DAxis[] = axisNormals.map((nA, aIdx) => {
    const orthoCellNormals = normals.filter((m) => Math.abs(dot4(m, nA)) < 1e-4);
    const frame: Vec4[] = [];
    for (const m of orthoCellNormals) {
      if (frame.every((f) => Math.abs(dot4(f, m)) < 1e-4)) {
        frame.push(m);
        if (frame.length === 3) break;
      }
    }
    const [u0, u1, u2] = frame.length === 3 ? frame : orthoComplement4D([nA]);
    const planes: Hyper4DPlane[] = [
      { name: 'P1', u: u0, v: u1, stepAngle: Math.PI / 2 },
      { name: 'P2', u: u1, v: u2, stepAngle: Math.PI / 2 },
      { name: 'P3', u: u0, v: u2, stepAngle: Math.PI / 2 },
    ];
    return {
      index: aIdx,
      name: `O${aIdx + 1}`,
      normal: nA,
      cuts,
      planes,
    };
  });

  return {
    name: L === 2 ? '24-Cell {3,4,3}' : 'Deep 24-Cell {3,4,3}',
    subtitle: `4D Icositetrachoron · 24 octahedral cells · ${stickers.length} 3D stickers`,
    axes,
    stickers,
  };
}

// ============================================================================
// 2. 120-Cell {5, 3, 3} (Magic120Cell — 120 Dodecahedral Cells!)
// ============================================================================

function generate600CellVertices(): Vec4[] {
  const phi = (1 + Math.sqrt(5)) / 2;
  const invPhi = 1 / phi;
  const verts: Vec4[] = [];
  const addUnique = (v: Vec4) => {
    const n = norm4(v);
    if (!verts.some((u) => dot4(u, n) > 0.999)) verts.push(n);
  };

  // 1. 8 coordinate axes (put -W first!)
  addUnique([0, 0, 0, -1]);
  addUnique([0, 0, 0, 1]);
  for (let i = 0; i < 3; i++) {
    for (const s of [1, -1]) {
      const v: Vec4 = [0, 0, 0, 0];
      v[i] = s;
      addUnique(v);
    }
  }
  // 2. 16 half-diagonals
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      for (const sz of [1, -1]) {
        for (const sw of [1, -1]) {
          addUnique([sx * 0.5, sy * 0.5, sz * 0.5, sw * 0.5]);
        }
      }
    }
  }
  // 3. 96 even permutations of (0, ±1/2, ±phi/2, ±1/(2*phi))
  const evenPerms: [number, number, number, number][] = [
    [0, 1, 2, 3], [0, 2, 3, 1], [0, 3, 1, 2],
    [1, 0, 3, 2], [1, 2, 0, 3], [1, 3, 2, 0],
    [2, 0, 1, 3], [2, 1, 3, 0], [2, 3, 0, 1],
    [3, 0, 2, 1], [3, 1, 0, 2], [3, 2, 1, 0],
  ];
  for (const perm of evenPerms) {
    for (const s1 of [1, -1]) {
      for (const s2 of [1, -1]) {
        for (const s3 of [1, -1]) {
          const vals = [0, s1 * 0.5, s2 * (phi * 0.5), s3 * (invPhi * 0.5)];
          addUnique([vals[perm[0]], vals[perm[1]], vals[perm[2]], vals[perm[3]]]);
        }
      }
    }
  }
  return verts;
}

export function buildCell120_4D(): {
  name: string;
  subtitle: string;
  axes: Hyper4DAxis[];
  stickers: Hyper4DSticker[];
} {
  const normals = generate600CellVertices(); // exactly 120 unit normals!
  const phi = (1 + Math.sqrt(5)) / 2;
  const nbrDot = phi * 0.5; // ≈ 0.809017
  const R = 1.15;

  // Shallow cut at 0.962*R so each dodecahedral cell splits into 1 central core + 12 pentagonal face caps
  // (13 stickers per cell -> 1,560 crisp 3D stickers across all 120 cells, fast 60 FPS!)
  const cutVal = 0.962 * R;
  const cuts = [-cutVal, cutVal];

  // Build one canonical unit dodecahedron in 3D, then orient & slice per cell!
  const stickers: Hyper4DSticker[] = [];
  let nextId = 0;

  // Precompute neighbor indices for all 120 cells
  const neighborsOf: number[][] = normals.map((nK) => {
    const out: number[] = [];
    for (let j = 0; j < normals.length; j++) {
      if (Math.abs(dot4(nK, normals[j]) - nbrDot) < 1e-3) out.push(j);
    }
    return out;
  });

  for (let k = 0; k < normals.length; k++) {
    const nK = normals[k];
    const cellCenter = scale4(nK, R);
    const [e1, e2, e3] = orthoComplement4D([nK]);
    const embed = (q: V3): Vec4 =>
      add4(cellCenter, add4(scale4(e1, q[0]), add4(scale4(e2, q[1]), scale4(e3, q[2]))));

    const nbrs = neighborsOf[k].map((j) => normals[j]);
    const boundPlanes = nbrs.map((m) => ({
      n: [dot4(m, e1), dot4(m, e2), dot4(m, e3)] as V3,
      d: R - dot4(m, cellCenter),
    }));
    const baseDodec = buildPoly3DFromHalfSpaces(boundPlanes, R * 1.6);
    if (!baseDodec) continue;

    // Slice shallow pentagonal face caps along neighbor hyperplanes n_m · p = cutVal
    const slicePlanes = nbrs.map((m) => ({
      n: [dot4(m, e1), dot4(m, e2), dot4(m, e3)] as V3,
      d: cutVal - dot4(m, cellCenter),
    }));
    const pieces = slicePoly3DByPlanes(baseDodec, slicePlanes, 200);

    const cellName = k === 0 ? 'Center (-W)' : `Dodec ${k + 1}`;
    const color = getCellColor(k);

    for (const poly of pieces) {
      const st = createStickerFrom3D(nextId, k, cellName, color, nK, cellCenter, poly, embed);
      if (st) {
        stickers.push(st);
        nextId++;
      }
    }
  }

  // 60 opposite pairs -> 60 axes, each with 6 five-fold (72°) dodecahedral rotation planes!
  const axisIndices: number[] = [];
  for (let k = 0; k < normals.length; k++) {
    if (!axisIndices.some((a) => Math.abs(dot4(normals[a], normals[k])) > 0.99)) {
      axisIndices.push(k);
    }
  }

  const axes: Hyper4DAxis[] = axisIndices.map((cellIdx, aIdx) => {
    const nA = normals[cellIdx];
    const nbrs = neighborsOf[cellIdx].map((j) => normals[j]);
    // 6 opposite face-axis pairs inside dodecahedron cell `cellIdx`
    const faceAxes: Vec4[] = [];
    for (const m of nbrs) {
      const proj = norm4(sub4(m, scale4(nA, dot4(m, nA))));
      if (!faceAxes.some((fa) => Math.abs(dot4(fa, proj)) > 0.98)) {
        faceAxes.push(proj);
        if (faceAxes.length === 6) break;
      }
    }
    const planes: Hyper4DPlane[] = faceAxes.map((fa, pIdx) => {
      const uv = orthoComplement4D([nA, fa]);
      return {
        name: `P${pIdx + 1}`,
        u: uv[0],
        v: uv[1],
        stepAngle: (Math.PI * 2) / 5,
      };
    });
    return {
      index: aIdx,
      name: `D${aIdx + 1}`,
      normal: nA,
      cuts,
      planes,
    };
  });

  return {
    name: '120-Cell {5,3,3} (Magic120Cell)',
    subtitle: `4D Hypermegaminx · 120 dodecahedral cells · ${stickers.length} 3D stickers`,
    axes,
    stickers,
  };
}

// ============================================================================
// 3. 4D Polyhedral Prisms ({3,3}×{}, {3,4}×{}, {5,3}×{}, {3,5}×{})
// ============================================================================

function getPlatonic3DSpec(base: Prism4DBase): {
  label: string;
  schlafli: string;
  faceNormals: V3[];
  cutAxes: { normal: V3; stepAngle: number; symmetric: boolean }[];
} {
  const norm3 = (v: V3): V3 => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };

  if (base === 'tetra') {
    const faceNormals: V3[] = [
      norm3([1, 1, 1]),
      norm3([1, -1, -1]),
      norm3([-1, 1, -1]),
      norm3([-1, -1, 1]),
    ];
    return {
      label: 'Tetrahedral Prism',
      schlafli: '{3,3}×{}',
      faceNormals,
      cutAxes: faceNormals.map((n) => ({ normal: n, stepAngle: (Math.PI * 2) / 3, symmetric: false })),
    };
  }

  if (base === 'octa') {
    const faceNormals: V3[] = [];
    for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) {
      faceNormals.push(norm3([sx, sy, sz]));
    }
    const halfPairs: V3[] = [
      norm3([1, 1, 1]),
      norm3([1, 1, -1]),
      norm3([1, -1, 1]),
      norm3([-1, 1, 1]),
    ];
    return {
      label: 'Octahedral Prism',
      schlafli: '{3,4}×{}',
      faceNormals,
      cutAxes: halfPairs.map((n) => ({ normal: n, stepAngle: (Math.PI * 2) / 3, symmetric: true })),
    };
  }

  const phi = (1 + Math.sqrt(5)) / 2;
  if (base === 'dodec') {
    const halfPairs: V3[] = [
      norm3([0, 1, phi]), norm3([0, -1, phi]),
      norm3([1, phi, 0]), norm3([-1, phi, 0]),
      norm3([phi, 0, 1]), norm3([phi, 0, -1]),
    ];
    const faceNormals: V3[] = [];
    for (const n of halfPairs) {
      faceNormals.push(n, [-n[0], -n[1], -n[2]]);
    }
    return {
      label: 'Dodecahedral Prism',
      schlafli: '{5,3}×{}',
      faceNormals,
      cutAxes: halfPairs.map((n) => ({ normal: n, stepAngle: (Math.PI * 2) / 5, symmetric: true })),
    };
  }

  // Icosahedral Prism {3,5}×{}
  const icoHalf: V3[] = [];
  for (const sy of [1, -1]) for (const sz of [1, -1]) icoHalf.push(norm3([1, sy, sz]));
  for (const s of [1, -1]) {
    icoHalf.push(norm3([0, 1 / phi, s * phi]));
    icoHalf.push(norm3([1 / phi, s * phi, 0]));
    icoHalf.push(norm3([phi, 0, s / phi]));
  }
  const faceNormals: V3[] = [];
  for (const n of icoHalf) faceNormals.push(n, [-n[0], -n[1], -n[2]]);
  return {
    label: 'Icosahedral Prism',
    schlafli: '{3,5}×{}',
    faceNormals,
    cutAxes: icoHalf.map((n) => ({ normal: n, stepAngle: (Math.PI * 2) / 3, symmetric: true })),
  };
}

export function buildPolyhedralPrism4D(
  prismBase: Prism4DBase,
  layersInput: number,
  wLayersInput: number,
): {
  name: string;
  subtitle: string;
  axes: Hyper4DAxis[];
  stickers: Hyper4DSticker[];
} {
  const L = Math.max(2, Math.min(3, Math.round(layersInput)));
  const Lw = Math.max(2, Math.min(4, Math.round(wLayersInput)));
  const spec = getPlatonic3DSpec(prismBase);

  const R3 = prismBase === 'tetra' ? 0.72 : 0.92;
  const hw = 0.88;

  // Build base 3D Platonic solid
  const base3D = buildPoly3DFromHalfSpaces(
    spec.faceNormals.map((n) => ({ n, d: R3 })),
    R3 * 3.5,
  )!;

  // Compute cut distances along each 3D axis of the base solid
  const getAxisCuts3D = (symmetric: boolean): number[] => {
    if (!symmetric) {
      // Regular tetrahedron spans [-3*R3, +R3] along each outward face normal
      return L === 2 ? [-R3] : [(-5 / 3) * R3, (-1 / 3) * R3];
    }
    if (prismBase === 'dodec') {
      const d = L === 2 ? 0.74 * R3 : 0.64 * R3;
      return [-d, d];
    }
    if (prismBase === 'icosa') {
      const d = L === 2 ? 0.88 * R3 : 0.82 * R3;
      return [-d, d];
    }
    // Octahedron
    return L === 2 ? [0] : [-0.42 * R3, 0.42 * R3];
  };

  const cutPlanes3D: { n: V3; d: number }[] = [];
  for (const ax of spec.cutAxes) {
    for (const c of getAxisCuts3D(ax.symmetric)) {
      cutPlanes3D.push({ n: ax.normal, d: c });
    }
  }

  const wCuts: number[] = [];
  for (let k = 1; k < Lw; k++) {
    wCuts.push(-hw + (2 * hw * k) / Lw);
  }

  const stickers: Hyper4DSticker[] = [];
  let nextId = 0;

  // 1. Two 3D Platonic End-Cells at w = -hw (Center!) and w = +hw (Outer)
  const endPieces = slicePoly3DByPlanes(base3D, cutPlanes3D, 400);
  for (const [endIdx, sw] of ([[-1], [1]] as const).map((s, idx) => [idx, s[0]] as const)) {
    const nK: Vec4 = [0, 0, 0, sw];
    const cellCenter: Vec4 = [0, 0, 0, sw * hw];
    const cellName = sw < 0 ? 'Center (-W)' : 'Outer (+W)';
    const color = getCellColor(endIdx);
    const embed = (p: V3): Vec4 => [p[0], p[1], p[2], sw * hw];

    for (const poly of endPieces) {
      const st = createStickerFrom3D(nextId, endIdx, cellName, color, nK, cellCenter, poly, embed);
      if (st) {
        stickers.push(st);
        nextId++;
      }
    }
  }

  // 2. Side Prism Cells (one extruded 3D prism per face of the base Platonic solid!)
  for (let fIdx = 0; fIdx < spec.faceNormals.length; fIdx++) {
    const fn = spec.faceNormals[fIdx];
    const nK: Vec4 = [fn[0], fn[1], fn[2], 0];
    const cellCenter: Vec4 = [fn[0] * R3, fn[1] * R3, fn[2] * R3, 0];

    // Local 3D basis in side-cell hyperplane: (u1, u2) tangent to 3D face, u3 = W axis!
    const ref: V3 = Math.abs(fn[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    const ux = fn[1] * ref[2] - fn[2] * ref[1];
    const uy = fn[2] * ref[0] - fn[0] * ref[2];
    const uz = fn[0] * ref[1] - fn[1] * ref[0];
    const ul = Math.hypot(ux, uy, uz) || 1;
    const u1: V3 = [ux / ul, uy / ul, uz / ul];
    const u2: V3 = [
      fn[1] * u1[2] - fn[2] * u1[1],
      fn[2] * u1[0] - fn[0] * u1[2],
      fn[0] * u1[1] - fn[1] * u1[0],
    ];

    const embed = (q: V3): Vec4 => [
      fn[0] * R3 + q[0] * u1[0] + q[1] * u2[0],
      fn[1] * R3 + q[0] * u1[1] + q[1] * u2[1],
      fn[2] * R3 + q[0] * u1[2] + q[1] * u2[2],
      q[2],
    ];

    // Bound this side-prism cell by other face normals (in u1,u2) + W in [-hw, +hw]
    const bPlanes: { n: V3; d: number }[] = [
      { n: [0, 0, 1], d: hw },
      { n: [0, 0, -1], d: hw },
    ];
    for (let j = 0; j < spec.faceNormals.length; j++) {
      if (j === fIdx) continue;
      const other = spec.faceNormals[j];
      const a0 = other[0] * u1[0] + other[1] * u1[1] + other[2] * u1[2];
      const a1 = other[0] * u2[0] + other[1] * u2[1] + other[2] * u2[2];
      if (Math.hypot(a0, a1) < 1e-4) continue;
      const baseDot = (other[0] * fn[0] + other[1] * fn[1] + other[2] * fn[2]) * R3;
      bPlanes.push({ n: [a0, a1, 0], d: R3 - baseDot });
    }
    const sideCell3D = buildPoly3DFromHalfSpaces(bPlanes, R3 * 3.5);
    if (!sideCell3D) continue;

    // Slice by W-cuts and non-parallel 3D cut planes
    const sPlanes: { n: V3; d: number }[] = wCuts.map((wc) => ({ n: [0, 0, 1] as V3, d: wc }));
    for (const cp of cutPlanes3D) {
      const a0 = cp.n[0] * u1[0] + cp.n[1] * u1[1] + cp.n[2] * u1[2];
      const a1 = cp.n[0] * u2[0] + cp.n[1] * u2[1] + cp.n[2] * u2[2];
      if (Math.hypot(a0, a1) < 1e-4) continue;
      const baseDot = (cp.n[0] * fn[0] + cp.n[1] * fn[1] + cp.n[2] * fn[2]) * R3;
      sPlanes.push({ n: [a0, a1, 0], d: cp.d - baseDot });
    }

    const pieces = slicePoly3DByPlanes(sideCell3D, sPlanes, 400);
    const cellIdx = 2 + fIdx;
    const cellName = `Side ${fIdx + 1}`;
    const color = getCellColor(cellIdx);

    for (const poly of pieces) {
      const st = createStickerFrom3D(nextId, cellIdx, cellName, color, nK, cellCenter, poly, embed);
      if (st) {
        stickers.push(st);
        nextId++;
      }
    }
  }

  // Build exact 4D Axes:
  // 1. W-axis (rotates ±W Platonic end caps & W-slices using the base Platonic solid's 3D symmetries!)
  const wPlanes: Hyper4DPlane[] = spec.cutAxes.slice(0, 6).map((ax, idx) => {
    const n4: Vec4 = [ax.normal[0], ax.normal[1], ax.normal[2], 0];
    const uv = orthoComplement4D([[0, 0, 0, 1], n4]);
    return {
      name: `S${idx + 1}`,
      u: uv[0],
      v: uv[1],
      stepAngle: ax.stepAngle,
    };
  });

  const axes: Hyper4DAxis[] = [
    {
      index: 0,
      name: 'W',
      normal: [0, 0, 0, 1],
      cuts: wCuts,
      planes: wPlanes,
    },
  ];

  // 2. Side-cell 3D axes (rotate slices of the base Platonic solid + 180° W-flip where symmetric!)
  for (let i = 0; i < spec.cutAxes.length; i++) {
    const ax = spec.cutAxes[i];
    const n4: Vec4 = [ax.normal[0], ax.normal[1], ax.normal[2], 0];
    const uv = orthoComplement4D([n4, [0, 0, 0, 1]]);
    const planes: Hyper4DPlane[] = [
      {
        name: 'Spin',
        u: uv[0],
        v: uv[1],
        stepAngle: ax.stepAngle,
      },
    ];
    axes.push({
      index: axes.length,
      name: `F${i + 1}`,
      normal: n4,
      cuts: getAxisCuts3D(ax.symmetric),
      planes,
    });
  }

  return {
    name: `${spec.label} (${L}×${Lw})`,
    subtitle: `4D ${spec.schlafli} · ${2 + spec.faceNormals.length} cells · ${stickers.length} 3D stickers`,
    axes,
    stickers,
  };
}

// ============================================================================
// 4. 4D Duoprisms {p} × {q} (ALL combinations 3 ≤ p, q ≤ 10!)
// ============================================================================

export function buildDuoprism4D(
  pInput: number,
  qInput: number,
  layersInput: number,
): {
  name: string;
  subtitle: string;
  axes: Hyper4DAxis[];
  stickers: Hyper4DSticker[];
} {
  const p = Math.max(3, Math.min(10, Math.round(pInput)));
  const q = Math.max(3, Math.min(10, Math.round(qInput)));
  const L = Math.max(2, Math.min(3, Math.round(layersInput)));

  const rp = 0.92;
  const rq = 0.92;

  // Edge outward normals of regular p-gon in (X,Y) and regular q-gon in (Z,W)
  // Align one q-gon normal directly to (0, 0, 0, -1) so cell 0 sits straight in the inner center!
  const uNormals: Vec4[] = Array.from({ length: p }, (_, k) => {
    const a = (2 * Math.PI * k) / p;
    return [Math.cos(a), Math.sin(a), 0, 0];
  });
  const vNormals: Vec4[] = Array.from({ length: q }, (_, m) => {
    const a = -Math.PI / 2 + (2 * Math.PI * m) / q; // m=0 => (0, 0, 0, -1) = Center!
    return [0, 0, Math.cos(a), Math.sin(a)];
  });

  // Adaptive non-colliding cut depths for any regular n-gon (n = 3..10)!
  // For n >= 5, adjacent edge normals have dot cos(2π/n); placing the cut safely above
  // (1 + cos(2π/n))/2 keeps every edge cap clean and prevents combinatorial shard blowup.
  const getCutsForPoly = (nSides: number, r: number): number[] => {
    if (nSides === 3) {
      // Regular triangle spans [-2*r, +r] along each outward edge normal
      return L === 2 ? [-0.25 * r] : [-0.85 * r, 0.25 * r];
    }
    if (nSides === 4) {
      return L === 2 ? [0] : [-r * 0.34, r * 0.34];
    }
    const nbrCos = Math.cos((2 * Math.PI) / nSides);
    const shallow = r * Math.min(0.95, 0.55 + 0.44 * nbrCos);
    const deeper = r * Math.min(0.91, 0.42 + 0.52 * nbrCos);
    if (nSides % 2 === 0) {
      return L === 2 ? [-shallow, shallow] : [-deeper, 0, deeper];
    }
    return L === 2 ? [shallow] : [deeper, (shallow + r) * 0.5];
  };

  const pCutsList = getCutsForPoly(p, rp);
  const qCutsList = getCutsForPoly(q, rq);

  const stickers: Hyper4DSticker[] = [];
  let nextId = 0;

  // Group A: q cells of type (p-gon) × Edge_m(q-gon), normal = vNormals[m]
  for (let m = 0; m < q; m++) {
    const vM = vNormals[m];
    const vTang: Vec4 = [0, 0, -vM[3], vM[2]]; // tangent along edge m of q-gon
    const halfEdgeQ = rq * Math.tan(Math.PI / q);
    const cellCenter = scale4(vM, rq);

    // Local 3D coords: (x, y) in p-gon plane (X, Y), z along vTang in [-halfEdgeQ, +halfEdgeQ]
    const embed = (pt: V3): Vec4 => [
      pt[0],
      pt[1],
      cellCenter[2] + pt[2] * vTang[2],
      cellCenter[3] + pt[2] * vTang[3],
    ];

    const bPlanes: { n: V3; d: number }[] = [
      { n: [0, 0, 1], d: halfEdgeQ },
      { n: [0, 0, -1], d: halfEdgeQ },
      ...uNormals.map((u) => ({ n: [u[0], u[1], 0] as V3, d: rp })),
    ];
    const baseCell = buildPoly3DFromHalfSpaces(bPlanes, 3.0);
    if (!baseCell) continue;

    // Slice by p-gon cut planes (in XY) and neighbor q-gon cut planes (along vTang)
    const sPlanes: { n: V3; d: number }[] = [];
    const uniquePCount = p % 2 === 0 ? p / 2 : p;
    for (let k = 0; k < uniquePCount; k++) {
      const u = uNormals[k];
      for (const c of pCutsList) sPlanes.push({ n: [u[0], u[1], 0], d: c });
    }
    const uniqueQCount = q % 2 === 0 ? q / 2 : q;
    for (let j = 0; j < uniqueQCount; j++) {
      const vJ = vNormals[j];
      const nz = dot4(vJ, vTang);
      if (Math.abs(nz) < 1e-4) continue;
      const baseDot = dot4(vJ, cellCenter);
      for (const c of qCutsList) {
        sPlanes.push({ n: [0, 0, nz], d: c - baseDot });
      }
    }

    const pieces = slicePoly3DByPlanes(baseCell, sPlanes, 400);
    const cellIdx = m;
    const cellName = m === 0 ? 'Center (-W)' : `Q-Cell ${m + 1}`;
    const color = getCellColor(cellIdx);

    for (const poly of pieces) {
      const st = createStickerFrom3D(nextId, cellIdx, cellName, color, vM, cellCenter, poly, embed);
      if (st) {
        stickers.push(st);
        nextId++;
      }
    }
  }

  // Group B: p cells of type Edge_k(p-gon) × (q-gon), normal = uNormals[k]
  for (let k = 0; k < p; k++) {
    const uK = uNormals[k];
    const uTang: Vec4 = [-uK[1], uK[0], 0, 0];
    const halfEdgeP = rp * Math.tan(Math.PI / p);
    const cellCenter = scale4(uK, rp);

    // Local 3D coords: (x, y) in q-gon plane (Z, W), z along uTang in [-halfEdgeP, +halfEdgeP]
    const embed = (pt: V3): Vec4 => [
      cellCenter[0] + pt[2] * uTang[0],
      cellCenter[1] + pt[2] * uTang[1],
      pt[0],
      pt[1],
    ];

    const bPlanes: { n: V3; d: number }[] = [
      { n: [0, 0, 1], d: halfEdgeP },
      { n: [0, 0, -1], d: halfEdgeP },
      ...vNormals.map((v) => ({ n: [v[2], v[3], 0] as V3, d: rq })),
    ];
    const baseCell = buildPoly3DFromHalfSpaces(bPlanes, 3.0);
    if (!baseCell) continue;

    const sPlanes: { n: V3; d: number }[] = [];
    const uniqueQCount = q % 2 === 0 ? q / 2 : q;
    for (let m = 0; m < uniqueQCount; m++) {
      const v = vNormals[m];
      for (const c of qCutsList) sPlanes.push({ n: [v[2], v[3], 0], d: c });
    }
    const uniquePCount = p % 2 === 0 ? p / 2 : p;
    for (let j = 0; j < uniquePCount; j++) {
      const uJ = uNormals[j];
      const nz = dot4(uJ, uTang);
      if (Math.abs(nz) < 1e-4) continue;
      const baseDot = dot4(uJ, cellCenter);
      for (const c of pCutsList) {
        sPlanes.push({ n: [0, 0, nz], d: c - baseDot });
      }
    }

    const pieces = slicePoly3DByPlanes(baseCell, sPlanes, 400);
    const cellIdx = q + k;
    const cellName = `P-Cell ${k + 1}`;
    const color = getCellColor(cellIdx);

    for (const poly of pieces) {
      const st = createStickerFrom3D(nextId, cellIdx, cellName, color, uK, cellCenter, poly, embed);
      if (st) {
        stickers.push(st);
        nextId++;
      }
    }
  }

  // Axes:
  // 1. P-axes (normal uNormals[k] in XY) rotate in (Z, W) plane by 2π / q!
  const axes: Hyper4DAxis[] = [];
  const uniquePCount = p % 2 === 0 ? p / 2 : p;
  for (let k = 0; k < uniquePCount; k++) {
    axes.push({
      index: axes.length,
      name: `P${k + 1}`,
      normal: uNormals[k],
      cuts: pCutsList,
      planes: [
        {
          name: 'ZW',
          u: [0, 0, 1, 0],
          v: [0, 0, 0, 1],
          stepAngle: (Math.PI * 2) / q,
        },
      ],
    });
  }

  // 2. Q-axes (normal vNormals[m] in ZW) rotate in (X, Y) plane by 2π / p!
  const uniqueQCount = q % 2 === 0 ? q / 2 : q;
  for (let m = 0; m < uniqueQCount; m++) {
    axes.push({
      index: axes.length,
      name: `Q${m + 1}`,
      normal: vNormals[m],
      cuts: qCutsList,
      planes: [
        {
          name: 'XY',
          u: [1, 0, 0, 0],
          v: [0, 1, 0, 0],
          stepAngle: (Math.PI * 2) / p,
        },
      ],
    });
  }

  return {
    name: `{${p}}×{${q}} Duoprism${L === 3 ? ' (3-Layer)' : ''}`,
    subtitle: `4D Duoprism · ${p + q} prism cells · ${stickers.length} 3D stickers`,
    axes,
    stickers,
  };
}
