import { Hyper4DConfig, Prism4DBase } from './types';
import {
  buildCell120_4D,
  buildCell24_4D,
  buildDuoprism4D,
  buildPolyhedralPrism4D,
} from './hyper4dPolychora';

export type Vec4 = [number, number, number, number];
/** Row-major 4x4 matrix (length 16): element (r, c) is m[r * 4 + c] */
export type Mat4 = number[];

export interface Hyper4DPlane {
  name: string;
  u: Vec4;
  v: Vec4;
  stepAngle: number;
}

export interface Hyper4DAxis {
  index: number;
  name: string;
  normal: Vec4;
  /** Strictly ascending cut thresholds along normal; creates cuts.length + 1 layers */
  cuts: number[];
  planes: Hyper4DPlane[];
}

export interface Hyper4DSticker {
  id: number;
  cellIndex: number;
  cellName: string;
  color: string;
  /** Home outward unit normal of this sticker's 3D cell in R^4 */
  homeCellNormal: Vec4;
  /** Home center of the entire 3D cell (used for cellShrink) */
  homeCellCenter: Vec4;
  /** Home centroid of this individual 3D sticker (used for stickerShrink & layer tests) */
  homeCentroid: Vec4;
  /** Home 4D vertices of this 3D convex polyhedron sticker */
  homeVerts: Vec4[];
  /** Outward-wound triangle indices into homeVerts */
  triangles: [number, number, number][];
  /** Unique outer polygon edges for crisp wireframe rendering */
  edges: [number, number][];

  // Mutable runtime state (updated by SO(4) moves)
  matrix: Mat4;
  currentCellNormal: Vec4;
  currentCellCenter: Vec4;
  currentCentroid: Vec4;
}

export interface Hyper4DMove {
  axisIdx: number;
  layerIdx: number;
  planeIdx: number;
  /** Signed integer number of stepAngle increments (e.g. +1, -1, +2) */
  steps: number;
  /** Exact angle in radians = steps * axis.planes[planeIdx].stepAngle */
  angle: number;
  notation: string;
  phaseLabel?: string;
}

export interface Hyper4DPreset {
  id: string;
  name: string;
  schlafli: string;
  category: 'Regular Polychora' | 'Hypercuboids' | 'Polyhedral Prisms' | 'Duoprisms';
  subtitle: string;
  badge: string;
  config: Hyper4DConfig;
}

function buildCompleteMC4DCatalog(): Hyper4DPreset[] {
  const items: Hyper4DPreset[] = [
    // 1. Regular Polychora (ALL 5 twistable 4D Platonic polychora across slice depths!)
    {
      id: 'tesseract-2',
      name: '2⁴ Mini Tesseract',
      schlafli: '{4,3,3} (2)',
      category: 'Regular Polychora',
      subtitle: '2×2×2×2 · 8 cubic cells · 64 3D stickers',
      badge: 'Starter',
      config: { family: 'tesseract', n: 2 },
    },
    {
      id: 'tesseract-3',
      name: '3⁴ Magic Tesseract',
      schlafli: '{4,3,3} (3)',
      category: 'Regular Polychora',
      subtitle: '3×3×3×3 · Classic MC4D · 216 3D stickers',
      badge: 'Iconic 4D',
      config: { family: 'tesseract', n: 3 },
    },
    {
      id: 'tesseract-4',
      name: '4⁴ Hyper-Revenge',
      schlafli: '{4,3,3} (4)',
      category: 'Regular Polychora',
      subtitle: '4×4×4×4 · 8 cubic cells · 512 3D stickers',
      badge: 'Deep 4D',
      config: { family: 'tesseract', n: 4 },
    },
    {
      id: 'tesseract-5',
      name: '5⁴ Hyper-Professor',
      schlafli: '{4,3,3} (5)',
      category: 'Regular Polychora',
      subtitle: '5×5×5×5 · 8 cubic cells · 1,000 3D stickers',
      badge: 'Extreme',
      config: { family: 'tesseract', n: 5 },
    },
    {
      id: 'simplex-2',
      name: '5-Cell Simplex (2-Layer)',
      schlafli: '{3,3,3} (2)',
      category: 'Regular Polychora',
      subtitle: '4D Pyraminx · 5 tetrahedral cells · 120° turns',
      badge: 'Simplex',
      config: { family: 'simplex5', layers: 2 },
    },
    {
      id: 'simplex-3',
      name: 'Master 5-Cell (3-Layer)',
      schlafli: '{3,3,3} (3)',
      category: 'Regular Polychora',
      subtitle: '5 tetrahedral cells · 3-layer simplex',
      badge: 'Simplex',
      config: { family: 'simplex5', layers: 3 },
    },
    {
      id: 'simplex-4',
      name: 'Professor 5-Cell (4-Layer)',
      schlafli: '{3,3,3} (4)',
      category: 'Regular Polychora',
      subtitle: '5 tetrahedral cells · 4-layer deep simplex',
      badge: 'Simplex',
      config: { family: 'simplex5', layers: 4 },
    },
    {
      id: 'orthoplex-16-2',
      name: '16-Cell Orthoplex (2-Layer)',
      schlafli: '{3,3,4} (2)',
      category: 'Regular Polychora',
      subtitle: 'Tesseract dual · 16 tetrahedral cells · 8 vertex caps',
      badge: '16-Cell',
      config: { family: 'orthoplex16', layers: 2 },
    },
    {
      id: 'orthoplex-16-3',
      name: '16-Cell Orthoplex (3-Layer)',
      schlafli: '{3,3,4} (3)',
      category: 'Regular Polychora',
      subtitle: '16 tetrahedral cells · deep 3-layer orthoplex',
      badge: '16-Cell',
      config: { family: 'orthoplex16', layers: 3 },
    },
    {
      id: 'cell24-2',
      name: '24-Cell {3,4,3}',
      schlafli: '{3,4,3} (2)',
      category: 'Regular Polychora',
      subtitle: 'Uniquely 4D self-dual · 24 regular octahedral cells',
      badge: '24-Cell',
      config: { family: 'cell24', layers: 2 },
    },
    {
      id: 'cell24-3',
      name: 'Deep 24-Cell {3,4,3}',
      schlafli: '{3,4,3} (3)',
      category: 'Regular Polychora',
      subtitle: '24 octahedral cells · deep-cut F4 symmetry',
      badge: '24-Cell',
      config: { family: 'cell24', layers: 3 },
    },
    {
      id: 'cell120',
      name: '120-Cell {5,3,3} (Magic120Cell)',
      schlafli: '{5,3,3}',
      category: 'Regular Polychora',
      subtitle: '4D Hypermegaminx · 120 dodecahedral cells · 72° turns',
      badge: '120-Cell',
      config: { family: 'cell120' },
    },
  ];

  // 2. 4D Hypercuboids (all canonical A×B×C×D combinations)
  const cuboidSpecs: [string, [number, number, number, number], string][] = [
    ['1×3×3×3 Flat Tesseract', [1, 3, 3, 3], '3D-in-4D'],
    ['2×2×2×3 Tower Tesseract', [2, 2, 2, 3], 'Hypercuboid'],
    ['2×2×2×4 Tall Hypercuboid', [2, 2, 2, 4], 'Hypercuboid'],
    ['2×2×3×3 Dual Hypercuboid', [2, 2, 3, 3], 'Hypercuboid'],
    ['2×2×3×4 Brick Hypercuboid', [2, 2, 3, 4], 'Hypercuboid'],
    ['2×2×4×4 Double-4 Hypercuboid', [2, 2, 4, 4], 'Hypercuboid'],
    ['3×3×3×2 Domino Tesseract', [3, 3, 3, 2], 'Domino 4D'],
    ['2×3×3×4 Extended Hypercuboid', [2, 3, 3, 4], 'Hypercuboid'],
    ['3×3×3×4 Hyper-3334', [3, 3, 3, 4], 'Hypercuboid'],
    ['3×3×4×4 Dual-34 Hypercuboid', [3, 3, 4, 4], 'Hypercuboid'],
    ['4×4×4×2 Flat-4 Hypercuboid', [4, 4, 4, 2], 'Hypercuboid'],
    ['4×4×4×3 Almost-4⁴', [4, 4, 4, 3], 'Hypercuboid'],
    ['1×2×2×2 Flat Mini 4D', [1, 2, 2, 2], 'Starter'],
    ['1×2×3×4 Rainbow Hyper-Plate', [1, 2, 3, 4], 'Hypercuboid'],
    ['2×3×4×4 Asymmetric 4D', [2, 3, 4, 4], 'Hypercuboid'],
    ['3×3×2×4 Asymmetric Domino', [3, 3, 2, 4], 'Hypercuboid'],
  ];
  for (const [name, dims, badge] of cuboidSpecs) {
    items.push({
      id: `cuboid-${dims.join('x')}`,
      name,
      schlafli: `${dims.join('×')}`,
      category: 'Hypercuboids',
      subtitle: `4D Hypercuboid · 8 cells · mixed 90°/180° turns`,
      badge,
      config: { family: 'hypercuboid', dims },
    });
  }

  // 3. 4D Polyhedral Prisms ({p,q} × {}) — Tetrahedral, Octahedral, Dodecahedral (Megaminx), Icosahedral!
  const prismSpecs: [Prism4DBase, string, string, number, number][] = [
    ['tetra', 'Tetrahedral Prism', '{3,3}×{}', 2, 2],
    ['tetra', 'Tetrahedral Prism', '{3,3}×{}', 2, 3],
    ['tetra', 'Tetrahedral Prism', '{3,3}×{}', 3, 2],
    ['tetra', 'Tetrahedral Prism', '{3,3}×{}', 3, 3],
    ['tetra', 'Tetrahedral Prism', '{3,3}×{}', 3, 4],
    ['octa', 'Octahedral Prism', '{3,4}×{}', 2, 2],
    ['octa', 'Octahedral Prism', '{3,4}×{}', 2, 3],
    ['octa', 'Octahedral Prism', '{3,4}×{}', 3, 2],
    ['octa', 'Octahedral Prism', '{3,4}×{}', 3, 3],
    ['dodec', 'Megaminx Prism (Dodecahedral)', '{5,3}×{}', 2, 2],
    ['dodec', 'Megaminx Prism (Dodecahedral)', '{5,3}×{}', 2, 3],
    ['dodec', 'Megaminx Prism (Dodecahedral)', '{5,3}×{}', 2, 4],
    ['dodec', 'Deep Megaminx Prism', '{5,3}×{}', 3, 2],
    ['icosa', 'Icosahedral Prism', '{3,5}×{}', 2, 2],
    ['icosa', 'Icosahedral Prism', '{3,5}×{}', 2, 3],
    ['icosa', 'Icosahedral Prism', '{3,5}×{}', 3, 2],
  ];
  for (const [base, label, schlafli, layers, wLayers] of prismSpecs) {
    items.push({
      id: `prism4d-${base}-${layers}x${wLayers}`,
      name: `${label} (${layers}×${wLayers})`,
      schlafli: `${schlafli} (${layers}×${wLayers})`,
      category: 'Polyhedral Prisms',
      subtitle: `4D extruded ${schlafli} · ${layers}-layer base × ${wLayers} W-layers`,
      badge: '4D Prism',
      config: { family: 'prism4d', prismBase: base, layers, prismWLayers: wLayers },
    });
  }

  // 4. ALL MagicCube4D Duoprisms {p} × {q} for 3 ≤ p ≤ q ≤ 10 (plus 3-layer editions for classics!)
  for (let p = 3; p <= 10; p++) {
    for (let q = p; q <= 10; q++) {
      items.push({
        id: `duo-${p}x${q}-2`,
        name: `{${p}}×{${q}} Duoprism`,
        schlafli: `{${p}}×{${q}}`,
        category: 'Duoprisms',
        subtitle: `4D ${p}-gon × ${q}-gon duoprism · ${p + q} prism cells`,
        badge: p === q ? 'Symmetric' : 'Duoprism',
        config: { family: 'duoprism', duoP: p, duoQ: q, layers: 2 },
      });
    }
  }
  // Also add 3-layer deep versions of the most iconic duoprisms (3..7) -> total catalog > 100+ puzzles!
  const classic3LayerDuos: [number, number][] = [
    [3, 3], [3, 4], [3, 5], [3, 6], [4, 4], [4, 5], [4, 6], [5, 5], [5, 6], [6, 6], [5, 7], [6, 8],
  ];
  for (const [p, q] of classic3LayerDuos) {
    items.push({
      id: `duo-${p}x${q}-3`,
      name: `{${p}}×{${q}} Duoprism (3-Layer)`,
      schlafli: `{${p}}×{${q}} (3)`,
      category: 'Duoprisms',
      subtitle: `Deep 3-layer ${p}-gon × ${q}-gon duoprism · ${p + q} prism cells`,
      badge: '3-Layer',
      config: { family: 'duoprism', duoP: p, duoQ: q, layers: 3 },
    });
  }

  return items;
}

export const HYPER4D_PRESETS: Hyper4DPreset[] = buildCompleteMC4DCatalog();

// ============================================================================
// 4D Linear Algebra Helpers (SO(4))
// ============================================================================

export function identityMat4(): Mat4 {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
}

export function cloneMat4(m: Mat4): Mat4 {
  return m.slice();
}

export function dot4(a: Vec4, b: Vec4): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}

export function len4(a: Vec4): number {
  return Math.hypot(a[0], a[1], a[2], a[3]);
}

export function norm4(a: Vec4): Vec4 {
  const l = len4(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l, a[3] / l];
}

export function sub4(a: Vec4, b: Vec4): Vec4 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3]];
}

export function add4(a: Vec4, b: Vec4): Vec4 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]];
}

export function scale4(a: Vec4, s: number): Vec4 {
  return [a[0] * s, a[1] * s, a[2] * s, a[3] * s];
}

export function mulMat4Vec4(m: Mat4, v: Vec4): Vec4 {
  const x = v[0], y = v[1], z = v[2], w = v[3];
  return [
    m[0] * x + m[1] * y + m[2] * z + m[3] * w,
    m[4] * x + m[5] * y + m[6] * z + m[7] * w,
    m[8] * x + m[9] * y + m[10] * z + m[11] * w,
    m[12] * x + m[13] * y + m[14] * z + m[15] * w,
  ];
}

export function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16);
  for (let r = 0; r < 4; r++) {
    const r4 = r * 4;
    const a0 = a[r4], a1 = a[r4 + 1], a2 = a[r4 + 2], a3 = a[r4 + 3];
    for (let c = 0; c < 4; c++) {
      out[r4 + c] = a0 * b[c] + a1 * b[4 + c] + a2 * b[8 + c] + a3 * b[12 + c];
    }
  }
  return out;
}

export function transposeMat4(m: Mat4): Mat4 {
  return [
    m[0], m[4], m[8], m[12],
    m[1], m[5], m[9], m[13],
    m[2], m[6], m[10], m[14],
    m[3], m[7], m[11], m[15],
  ];
}

/**
 * Exact simple SO(4) rotation in the 2D plane spanned by orthonormal (u, v)
 * by angle `theta` (rotates u toward v; fixes all vectors orthogonal to u and v).
 */
export function makePlaneRotation4D(u: Vec4, v: Vec4, theta: number): Mat4 {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const cm1 = c - 1;
  const out = new Array<number>(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      out[i * 4 + j] =
        (i === j ? 1 : 0) +
        cm1 * (u[i] * u[j] + v[i] * v[j]) +
        s * (v[i] * u[j] - u[i] * v[j]);
    }
  }
  return out;
}

/**
 * Simple coordinate-plane rotation in plane (i, j) by `theta` radians.
 */
export function makeAxisPlaneRotation4D(i: number, j: number, theta: number): Mat4 {
  const m = identityMat4();
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  m[i * 4 + i] = c;
  m[i * 4 + j] = -s;
  m[j * 4 + i] = s;
  m[j * 4 + j] = c;
  return m;
}

/**
 * Returns the minimal-angle simple SO(4) rotation plane (u, v, totalAngle)
 * that rotates unit vector `from` onto unit vector `to`.
 */
export function computeAlignmentPlane4D(
  from: Vec4,
  to: Vec4,
): { u: Vec4; v: Vec4; angle: number } | null {
  const a = norm4(from);
  const b = norm4(to);
  const d = Math.max(-1, Math.min(1, dot4(a, b)));
  if (d > 0.99999) return null;

  if (d < -0.99999) {
    // 180-degree flip: pick any stable vector orthogonal to `a`
    const candidates: Vec4[] = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ];
    let best: Vec4 = [1, 0, 0, 0];
    let minAbs = Infinity;
    for (const cand of candidates) {
      const ad = Math.abs(dot4(a, cand));
      if (ad < minAbs) {
        minAbs = ad;
        best = cand;
      }
    }
    const v = norm4(sub4(best, scale4(a, dot4(a, best))));
    return { u: a, v, angle: Math.PI };
  }

  const v = norm4(sub4(b, scale4(a, d)));
  return { u: a, v, angle: Math.acos(d) };
}

/**
 * Modified Gram-Schmidt orthonormalization on the 4 columns of a 4x4 matrix
 * to prevent floating-point drift over long move sequences.
 */
export function orthonormalizeMat4(m: Mat4): Mat4 {
  const cols: Vec4[] = [0, 1, 2, 3].map((c) => [m[c], m[4 + c], m[8 + c], m[12 + c]]);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < i; j++) {
      const proj = dot4(cols[i], cols[j]);
      cols[i] = sub4(cols[i], scale4(cols[j], proj));
    }
    cols[i] = norm4(cols[i]);
  }
  const out = new Array<number>(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      out[r * 4 + c] = cols[c][r];
    }
  }
  return out;
}

/**
 * Find an orthonormal basis for the orthogonal complement of `basisVectors` in R^4.
 */
function orthogonalComplement4D(basisVectors: Vec4[]): Vec4[] {
  const ortho: Vec4[] = [];
  for (const bv of basisVectors) {
    let w = bv;
    for (const q of ortho) {
      w = sub4(w, scale4(q, dot4(w, q)));
    }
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

// ============================================================================
// 3D Convex Polyhedron Clipper (for slicing 3D tetrahedral cells in R^4!)
// ============================================================================

type V3 = [number, number, number];
const EPS = 1e-6;

function clipPoly3D(faces: V3[][], nx: number, ny: number, nz: number, d: number, keepSide: -1 | 1): V3[][] | null {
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
      const first = clean[0];
      const last = clean[clean.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) <= 1e-5) {
        clean.pop();
      }
    }
    if (clean.length >= 3) nextFaces.push(clean);
  }

  // Deduplicate cap vertices and sort CCW around cap normal (ax, ay, az)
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

function buildTetrahedronFaces3D(verts: [V3, V3, V3, V3]): V3[][] {
  const center: V3 = [
    (verts[0][0] + verts[1][0] + verts[2][0] + verts[3][0]) * 0.25,
    (verts[0][1] + verts[1][1] + verts[2][1] + verts[3][1]) * 0.25,
    (verts[0][2] + verts[1][2] + verts[2][2] + verts[3][2]) * 0.25,
  ];
  const combos: [number, number, number][] = [
    [0, 1, 2],
    [0, 1, 3],
    [0, 2, 3],
    [1, 2, 3],
  ];
  return combos.map(([a, b, c]) => {
    const p0 = verts[a], p1 = verts[b], p2 = verts[c];
    const e1: V3 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2: V3 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const ny = e1[2] * e2[0] - e1[0] * e2[2];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    const toFace = (p0[0] - center[0]) * nx + (p0[1] - center[1]) * ny + (p0[2] - center[2]) * nz;
    return toFace >= 0 ? [p0, p1, p2] : [p0, p2, p1];
  });
}

function meshFromConvexFaces3D(
  faces: V3[][],
  embed: (p: V3) => Vec4,
): {
  verts: Vec4[];
  centroid: Vec4;
  triangles: [number, number, number][];
  edges: [number, number][];
} {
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

  // Compute 3D centroid to guarantee outward triangle winding
  const indexedPolys = faces.map((poly) => poly.map(findOrAdd));
  const c3: V3 = [0, 0, 0];
  for (const v of verts3) {
    c3[0] += v[0];
    c3[1] += v[1];
    c3[2] += v[2];
  }
  const nV = Math.max(1, verts3.length);
  c3[0] /= nV;
  c3[1] /= nV;
  c3[2] /= nV;

  const triangles: [number, number, number][] = [];
  const edgeSet = new Set<string>();
  const edges: [number, number][] = [];

  for (const poly of indexedPolys) {
    if (poly.length < 3) continue;
    // Check orientation relative to centroid c3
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

  const verts = verts3.map(embed);
  const centroid: Vec4 = [0, 0, 0, 0];
  for (const v of verts) {
    centroid[0] += v[0];
    centroid[1] += v[1];
    centroid[2] += v[2];
    centroid[3] += v[3];
  }
  centroid[0] /= nV;
  centroid[1] /= nV;
  centroid[2] /= nV;
  centroid[3] /= nV;

  return { verts, centroid, triangles, edges };
}

// ============================================================================
// Color Palettes for 4D Cells
// ============================================================================

// 8 classic MagicCube4D cell colors: ±X, ±Y, ±Z match standard Rubik's cube; ±W are Vivid Cyan & Magenta!
const TESSERACT_CELL_COLORS = [
  '#e11d48', // +X (Right)   — Crimson Red
  '#f97316', // -X (Left)    — Vibrant Orange
  '#f8fafc', // +Y (Up)      — Pure White
  '#facc15', // -Y (Down)    — Solar Yellow
  '#10b981', // +Z (Front)   — Emerald Green
  '#2563eb', // -Z (Back)    — Cobalt Blue
  '#06b6d4', // +W (Outer)   — Electric Cyan
  '#c026d3', // -W (Inner)   — Neon Magenta (Center cell!)
];

const SIMPLEX5_COLORS = [
  '#c026d3', // Cell 0 (-W center!) — Neon Magenta
  '#f8fafc', // Cell 1 — White
  '#facc15', // Cell 2 — Yellow
  '#10b981', // Cell 3 — Emerald
  '#ef4444', // Cell 4 — Red
];

const ORTHOPLEX16_COLORS = [
  '#ef4444', '#f97316', '#f59e0b', '#facc15',
  '#84cc16', '#10b981', '#14b8a6', '#06b6d4',
  '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6',
  '#a855f7', '#d946ef', '#ec4899', '#f8fafc',
];

const AXIS_LABELS = ['X', 'Y', 'Z', 'W'];

// ============================================================================
// 4D Polychoron Builders
// ============================================================================

const BOX_TRIS: [number, number, number][] = [
  // 8 vertices indexed by bits: bit0=b0, bit1=b1, bit2=b2
  // -b0 (0,2,6,4)
  [0, 2, 6], [0, 6, 4],
  // +b0 (1,5,7,3)
  [1, 5, 7], [1, 7, 3],
  // -b1 (0,4,5,1)
  [0, 4, 5], [0, 5, 1],
  // +b1 (2,3,7,6)
  [2, 3, 7], [2, 7, 6],
  // -b2 (0,1,3,2)
  [0, 1, 3], [0, 3, 2],
  // +b2 (4,6,7,5)
  [4, 6, 7], [4, 7, 5],
];

const BOX_EDGES: [number, number][] = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

function makeStickerFromData(
  id: number,
  cellIndex: number,
  cellName: string,
  color: string,
  homeCellNormal: Vec4,
  homeCellCenter: Vec4,
  homeCentroid: Vec4,
  homeVerts: Vec4[],
  triangles: [number, number, number][],
  edges: [number, number][],
): Hyper4DSticker {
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

function buildHypercuboid4D(dims: [number, number, number, number]): {
  name: string;
  subtitle: string;
  axes: Hyper4DAxis[];
  stickers: Hyper4DSticker[];
} {
  const d: [number, number, number, number] = [
    Math.max(1, Math.min(5, Math.round(dims[0]))),
    Math.max(1, Math.min(5, Math.round(dims[1]))),
    Math.max(1, Math.min(5, Math.round(dims[2]))),
    Math.max(1, Math.min(5, Math.round(dims[3]))),
  ];
  const maxD = Math.max(d[0], d[1], d[2], d[3]);
  const h: Vec4 = [d[0] / maxD, d[1] / maxD, d[2] / maxD, d[3] / maxD];

  const stickers: Hyper4DSticker[] = [];
  let nextId = 0;

  // 8 cubic/cuboid cells: a in 0..3, sign in {+1, -1}
  for (let a = 0; a < 4; a++) {
    const others = [0, 1, 2, 3].filter((k) => k !== a);
    const [b0, b1, b2] = others;

    for (const sign of [1, -1] as const) {
      const cellIndex = a * 2 + (sign > 0 ? 0 : 1);
      const cellName = `${sign > 0 ? '+' : '-'}${AXIS_LABELS[a]}`;
      const color = TESSERACT_CELL_COLORS[cellIndex];

      const normal: Vec4 = [0, 0, 0, 0];
      normal[a] = sign;
      const cellCenter: Vec4 = [0, 0, 0, 0];
      cellCenter[a] = sign * h[a];

      const step0 = (2 * h[b0]) / d[b0];
      const step1 = (2 * h[b1]) / d[b1];
      const step2 = (2 * h[b2]) / d[b2];

      for (let i0 = 0; i0 < d[b0]; i0++) {
        const min0 = -h[b0] + i0 * step0;
        const max0 = min0 + step0;
        const mid0 = (min0 + max0) * 0.5;

        for (let i1 = 0; i1 < d[b1]; i1++) {
          const min1 = -h[b1] + i1 * step1;
          const max1 = min1 + step1;
          const mid1 = (min1 + max1) * 0.5;

          for (let i2 = 0; i2 < d[b2]; i2++) {
            const min2 = -h[b2] + i2 * step2;
            const max2 = min2 + step2;
            const mid2 = (min2 + max2) * 0.5;

            const verts: Vec4[] = [];
            for (let mask = 0; mask < 8; mask++) {
              const v: Vec4 = [0, 0, 0, 0];
              v[a] = sign * h[a];
              v[b0] = (mask & 1) ? max0 : min0;
              v[b1] = (mask & 2) ? max1 : min1;
              v[b2] = (mask & 4) ? max2 : min2;
              verts.push(v);
            }

            const centroid: Vec4 = [0, 0, 0, 0];
            centroid[a] = sign * h[a];
            centroid[b0] = mid0;
            centroid[b1] = mid1;
            centroid[b2] = mid2;

            stickers.push(
              makeStickerFromData(
                nextId++,
                cellIndex,
                cellName,
                color,
                normal,
                cellCenter,
                centroid,
                verts,
                BOX_TRIS,
                BOX_EDGES,
              ),
            );
          }
        }
      }
    }
  }

  // 4 principal coordinate axes (X, Y, Z, W), each slicing into d[a] layers!
  const axes: Hyper4DAxis[] = [];
  for (let a = 0; a < 4; a++) {
    if (d[a] <= 1) continue;
    const normal: Vec4 = [0, 0, 0, 0];
    normal[a] = 1;

    const cuts: number[] = [];
    for (let k = 1; k < d[a]; k++) {
      cuts.push(-h[a] + (2 * h[a] * k) / d[a]);
    }

    const others = [0, 1, 2, 3].filter((k) => k !== a);
    const planes: Hyper4DPlane[] = [];
    for (let p = 0; p < others.length; p++) {
      for (let q = p + 1; q < others.length; q++) {
        const i = others[p];
        const j = others[q];
        const u: Vec4 = [0, 0, 0, 0];
        const v: Vec4 = [0, 0, 0, 0];
        u[i] = 1;
        v[j] = 1;
        const stepAngle = d[i] === d[j] ? Math.PI / 2 : Math.PI;
        planes.push({
          name: `${AXIS_LABELS[i]}${AXIS_LABELS[j]}`,
          u,
          v,
          stepAngle,
        });
      }
    }

    axes.push({
      index: axes.length,
      name: AXIS_LABELS[a],
      normal,
      cuts,
      planes,
    });
  }

  const isUniform = d[0] === d[1] && d[1] === d[2] && d[2] === d[3];
  const name = isUniform
    ? d[0] === 2
      ? '2⁴ Mini Tesseract'
      : d[0] === 3
        ? '3⁴ Magic Tesseract'
        : d[0] === 4
          ? '4⁴ Hyper-Revenge'
          : d[0] === 5
            ? '5⁴ Hyper-Professor'
            : `${d[0]}⁴ Tesseract`
    : `${d[0]}×${d[1]}×${d[2]}×${d[3]} Hypercuboid`;

  const subtitle = `4D · 8 cubic cells · ${stickers.length} 3D stickers`;
  return { name, subtitle, axes, stickers };
}

function buildSimplex5Cell4D(layersInput: number): {
  name: string;
  subtitle: string;
  axes: Hyper4DAxis[];
  stickers: Hyper4DSticker[];
} {
  const L = Math.max(2, Math.min(4, Math.round(layersInput)));
  const invSqrt5 = 1 / Math.sqrt(5);
  // 5 regular 4-simplex vertices on the unit 3-sphere (all pairwise dot products = -1/4)
  // Vertex 4 sits at +W so its opposite cell 4 has normal -W (sitting right in the inner center!)
  const rawVerts: Vec4[] = [
    norm4([0, 0, 0, 4 * invSqrt5]), // V0 = (0,0,0,+1) -> opposite Cell 0 has normal (0,0,0,-1) = Center!
    norm4([1, 1, 1, -invSqrt5]),
    norm4([1, -1, -1, -invSqrt5]),
    norm4([-1, 1, -1, -invSqrt5]),
    norm4([-1, -1, 1, -invSqrt5]),
  ];

  // Scale so projected 3D size fills the studio viewport boldly between the robot arms
  const R = 1.95;
  const verts4 = rawVerts.map((v) => scale4(v, R));
  const cellNormals = rawVerts.map((v) => scale4(v, -1)); // unit outward normals: n_k = -v_k

  // Along each cell normal n_m, the 4-simplex spans from -R (at vertex m) to +R/4 (at opposite cell m)
  const cuts: number[] = [];
  for (let r = 1; r < L; r++) {
    cuts.push(-R + ((5 * R) / 4) * (r / L));
  }

  const stickers: Hyper4DSticker[] = [];
  let nextId = 0;

  for (let k = 0; k < 5; k++) {
    const nK = cellNormals[k];
    const cellCenter = scale4(nK, R * 0.25);
    const basis = orthogonalComplement4D([nK]); // 3 orthonormal vectors in cell k's hyperplane
    const [e1, e2, e3] = basis;

    const projectToCell3D = (p: Vec4): V3 => {
      const rel = sub4(p, cellCenter);
      return [dot4(rel, e1), dot4(rel, e2), dot4(rel, e3)];
    };
    const embedFromCell3D = (q: V3): Vec4 =>
      add4(
        cellCenter,
        add4(scale4(e1, q[0]), add4(scale4(e2, q[1]), scale4(e3, q[2]))),
      );

    const otherVerts4 = [0, 1, 2, 3, 4].filter((i) => i !== k).map((i) => verts4[i]);
    const tet3D: [V3, V3, V3, V3] = [
      projectToCell3D(otherVerts4[0]),
      projectToCell3D(otherVerts4[1]),
      projectToCell3D(otherVerts4[2]),
      projectToCell3D(otherVerts4[3]),
    ];

    let pieces: V3[][][] = [buildTetrahedronFaces3D(tet3D)];

    // Slice this tetrahedral cell by the 4D cut hyperplanes of the OTHER 4 axes!
    for (let m = 0; m < 5; m++) {
      if (m === k) continue;
      const nM = cellNormals[m];
      // Hyperplane nM · p = c  ==>  nM · (cellCenter + x*e1 + y*e2 + z*e3) = c
      const nx = dot4(nM, e1);
      const ny = dot4(nM, e2);
      const nz = dot4(nM, e3);
      const baseDot = dot4(nM, cellCenter);
      for (const c of cuts) {
        const localD = c - baseDot;
        const nextPieces: V3[][][] = [];
        for (const poly of pieces) {
          const left = clipPoly3D(poly, nx, ny, nz, localD, -1);
          const right = clipPoly3D(poly, nx, ny, nz, localD, 1);
          if (left) nextPieces.push(left);
          if (right) nextPieces.push(right);
        }
        pieces = nextPieces;
      }
    }

    const cellName = k === 0 ? 'Center (-W)' : `Cell ${k + 1}`;
    const color = SIMPLEX5_COLORS[k];

    for (const poly of pieces) {
      const mesh = meshFromConvexFaces3D(poly, embedFromCell3D);
      if (mesh.verts.length < 4 || mesh.triangles.length < 4) continue;
      stickers.push(
        makeStickerFromData(
          nextId++,
          k,
          cellName,
          color,
          nK,
          cellCenter,
          mesh.centroid,
          mesh.verts,
          mesh.triangles,
          mesh.edges,
        ),
      );
    }
  }

  // 5 axes (one per cell normal n_k), each with 4 vertex-symmetry 120° rotation planes!
  const axes: Hyper4DAxis[] = [];
  for (let k = 0; k < 5; k++) {
    const nK = cellNormals[k];
    const planes: Hyper4DPlane[] = [];
    for (let j = 0; j < 5; j++) {
      if (j === k) continue;
      // 2D plane orthogonal to BOTH n_k and rawVerts[j]
      const uv = orthogonalComplement4D([nK, rawVerts[j]]);
      if (uv.length === 2) {
        planes.push({
          name: `V${j + 1}`,
          u: uv[0],
          v: uv[1],
          stepAngle: (Math.PI * 2) / 3,
        });
      }
    }
    axes.push({
      index: k,
      name: `C${k + 1}`,
      normal: nK,
      cuts,
      planes,
    });
  }

  return {
    name: L === 2 ? '5-Cell Simplex (4D Pyraminx)' : `Master 5-Cell (${L}-Layer)`,
    subtitle: `4D Simplex · 5 tetrahedral cells · ${stickers.length} 3D stickers`,
    axes,
    stickers,
  };
}

function buildOrthoplex16Cell4D(layersInput: number): {
  name: string;
  subtitle: string;
  axes: Hyper4DAxis[];
  stickers: Hyper4DSticker[];
} {
  const L = Math.max(2, Math.min(4, Math.round(layersInput)));
  const R = 1.78;
  // Cut thresholds along each coordinate axis (±0.5*R for 2-layer tips+core; ±1/3*R, ±2/3*R for 3-layer)
  const posCuts = L === 2 ? [0.5 * R] : [(1 / 3) * R, (2 / 3) * R];
  const axisCuts = [...posCuts.map((c) => -c).reverse(), 0, ...posCuts];

  const stickers: Hyper4DSticker[] = [];
  let nextId = 0;
  let cellIdx = 0;

  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      for (const sz of [1, -1]) {
        for (const sw of [1, -1]) {
          const nK = norm4([sx, sy, sz, sw]);
          const vX: Vec4 = [sx * R, 0, 0, 0];
          const vY: Vec4 = [0, sy * R, 0, 0];
          const vZ: Vec4 = [0, 0, sz * R, 0];
          const vW: Vec4 = [0, 0, 0, sw * R];
          const cellCenter: Vec4 = [sx * R * 0.25, sy * R * 0.25, sz * R * 0.25, sw * R * 0.25];

          const basis = orthogonalComplement4D([nK]);
          const [e1, e2, e3] = basis;
          const projectToCell3D = (p: Vec4): V3 => {
            const rel = sub4(p, cellCenter);
            return [dot4(rel, e1), dot4(rel, e2), dot4(rel, e3)];
          };
          const embedFromCell3D = (q: V3): Vec4 =>
            add4(
              cellCenter,
              add4(scale4(e1, q[0]), add4(scale4(e2, q[1]), scale4(e3, q[2]))),
            );

          let pieces: V3[][][] = [
            buildTetrahedronFaces3D([
              projectToCell3D(vX),
              projectToCell3D(vY),
              projectToCell3D(vZ),
              projectToCell3D(vW),
            ]),
          ];

          // Slice by positive cut planes along this cell's 4 signs
          const signs = [sx, sy, sz, sw];
          for (let a = 0; a < 4; a++) {
            const eAxis: Vec4 = [0, 0, 0, 0];
            eAxis[a] = 1;
            const nx = dot4(eAxis, e1);
            const ny = dot4(eAxis, e2);
            const nz = dot4(eAxis, e3);
            const baseDot = dot4(eAxis, cellCenter);

            for (const pc of posCuts) {
              const cutVal = signs[a] * pc;
              const localD = cutVal - baseDot;
              const nextPieces: V3[][][] = [];
              for (const poly of pieces) {
                const left = clipPoly3D(poly, nx, ny, nz, localD, -1);
                const right = clipPoly3D(poly, nx, ny, nz, localD, 1);
                if (left) nextPieces.push(left);
                if (right) nextPieces.push(right);
              }
              pieces = nextPieces;
            }
          }

          const cellName = `${sx > 0 ? '+' : '-'}${sy > 0 ? '+' : '-'}${sz > 0 ? '+' : '-'}${sw > 0 ? '+' : '-'}`;
          const color = ORTHOPLEX16_COLORS[cellIdx % ORTHOPLEX16_COLORS.length];

          for (const poly of pieces) {
            const mesh = meshFromConvexFaces3D(poly, embedFromCell3D);
            if (mesh.verts.length < 4 || mesh.triangles.length < 4) continue;
            stickers.push(
              makeStickerFromData(
                nextId++,
                cellIdx,
                cellName,
                color,
                nK,
                cellCenter,
                mesh.centroid,
                mesh.verts,
                mesh.triangles,
                mesh.edges,
              ),
            );
          }

          cellIdx++;
        }
      }
    }
  }

  // 4 coordinate axes (each has 2 opposite octahedral vertex caps ±e_a, rotating by 90°!)
  const axes: Hyper4DAxis[] = [];
  for (let a = 0; a < 4; a++) {
    const normal: Vec4 = [0, 0, 0, 0];
    normal[a] = 1;
    const others = [0, 1, 2, 3].filter((k) => k !== a);
    const planes: Hyper4DPlane[] = [];
    for (let p = 0; p < others.length; p++) {
      for (let q = p + 1; q < others.length; q++) {
        const i = others[p];
        const j = others[q];
        const u: Vec4 = [0, 0, 0, 0];
        const v: Vec4 = [0, 0, 0, 0];
        u[i] = 1;
        v[j] = 1;
        planes.push({
          name: `${AXIS_LABELS[i]}${AXIS_LABELS[j]}`,
          u,
          v,
          stepAngle: Math.PI / 2,
        });
      }
    }
    axes.push({
      index: a,
      name: AXIS_LABELS[a],
      normal,
      cuts: axisCuts,
      planes,
    });
  }

  return {
    name: L === 2 ? '16-Cell Orthoplex' : `16-Cell Orthoplex (${L}-Layer)`,
    subtitle: `4D Cross-Polytope · 16 tetrahedral cells · ${stickers.length} 3D stickers`,
    axes,
    stickers,
  };
}

// ============================================================================
// Unified Hyper4DEngine
// ============================================================================

export class Hyper4DEngine {
  readonly config: Hyper4DConfig;
  readonly name: string;
  readonly subtitle: string;
  readonly axes: Hyper4DAxis[];
  stickers: Hyper4DSticker[];

  constructor(config: Hyper4DConfig) {
    this.config = config;
    let built;
    if (config.family === 'tesseract') {
      const n = Math.max(2, Math.min(5, Math.round(config.n ?? 3)));
      built = buildHypercuboid4D([n, n, n, n]);
    } else if (config.family === 'hypercuboid') {
      built = buildHypercuboid4D(config.dims ?? [3, 3, 3, 2]);
    } else if (config.family === 'simplex5') {
      built = buildSimplex5Cell4D(config.layers ?? 2);
    } else if (config.family === 'orthoplex16') {
      built = buildOrthoplex16Cell4D(config.layers ?? 2);
    } else if (config.family === 'cell24') {
      built = buildCell24_4D(config.layers ?? 2);
    } else if (config.family === 'cell120') {
      built = buildCell120_4D();
    } else if (config.family === 'prism4d') {
      built = buildPolyhedralPrism4D(
        config.prismBase ?? 'tetra',
        config.layers ?? 2,
        config.prismWLayers ?? 2,
      );
    } else {
      built = buildDuoprism4D(config.duoP ?? 5, config.duoQ ?? 4, config.layers ?? 2);
    }
    this.name = built.name;
    this.subtitle = built.subtitle;
    this.axes = built.axes;
    this.stickers = built.stickers;
  }

  reset(): void {
    for (const st of this.stickers) {
      st.matrix = identityMat4();
      st.currentCellNormal = [...st.homeCellNormal] as Vec4;
      st.currentCellCenter = [...st.homeCellCenter] as Vec4;
      st.currentCentroid = [...st.homeCentroid] as Vec4;
    }
  }

  clone(): Hyper4DEngine {
    const copy = new Hyper4DEngine(this.config);
    for (let i = 0; i < this.stickers.length; i++) {
      const src = this.stickers[i];
      const dst = copy.stickers[i];
      dst.matrix = cloneMat4(src.matrix);
      dst.currentCellNormal = [...src.currentCellNormal] as Vec4;
      dst.currentCellCenter = [...src.currentCellCenter] as Vec4;
      dst.currentCentroid = [...src.currentCentroid] as Vec4;
    }
    return copy;
  }

  getLayerIndexForSticker(axisIdx: number, sticker: Hyper4DSticker): number {
    const axis = this.axes[axisIdx];
    const proj = dot4(sticker.currentCentroid, axis.normal);
    for (let i = 0; i < axis.cuts.length; i++) {
      if (proj < axis.cuts[i]) return i;
    }
    return axis.cuts.length;
  }

  getLayerStickerIds(axisIdx: number, layerIdx: number): Set<number> {
    const set = new Set<number>();
    const axis = this.axes[axisIdx];
    if (!axis) return set;
    for (const st of this.stickers) {
      if (this.getLayerIndexForSticker(axisIdx, st) === layerIdx) {
        set.add(st.id);
      }
    }
    return set;
  }

  formatNotation(axisIdx: number, layerIdx: number, planeIdx: number, steps: number): string {
    const axis = this.axes[axisIdx];
    const plane = axis.planes[planeIdx];
    const deg = Math.round((steps * plane.stepAngle * 180) / Math.PI);
    const sign = deg >= 0 ? '+' : '';
    const numLayers = axis.cuts.length + 1;
    const layerTag =
      layerIdx === numLayers - 1
        ? `+${axis.name}`
        : layerIdx === 0
          ? `-${axis.name}`
          : `${axis.name}[${layerIdx}]`;
    return `${layerTag}·${plane.name} ${sign}${deg}°`;
  }

  makeMove(
    axisIdx: number,
    layerIdx: number,
    planeIdx: number,
    steps: number,
    phaseLabel?: string,
  ): Hyper4DMove {
    const axis = this.axes[axisIdx];
    const plane = axis.planes[planeIdx];
    return {
      axisIdx,
      layerIdx,
      planeIdx,
      steps,
      angle: steps * plane.stepAngle,
      notation: this.formatNotation(axisIdx, layerIdx, planeIdx, steps),
      phaseLabel,
    };
  }

  invertMove(move: Hyper4DMove): Hyper4DMove {
    return this.makeMove(move.axisIdx, move.layerIdx, move.planeIdx, -move.steps);
  }

  applyMove(move: Hyper4DMove): boolean {
    const axis = this.axes[move.axisIdx];
    if (!axis) return false;
    const plane = axis.planes[move.planeIdx];
    if (!plane) return false;

    const affected = this.getLayerStickerIds(move.axisIdx, move.layerIdx);
    if (affected.size === 0) return false;

    const rot = makePlaneRotation4D(plane.u, plane.v, move.angle);
    for (const st of this.stickers) {
      if (!affected.has(st.id)) continue;
      st.matrix = orthonormalizeMat4(mulMat4(rot, st.matrix));
      st.currentCellNormal = norm4(mulMat4Vec4(st.matrix, st.homeCellNormal));
      st.currentCellCenter = mulMat4Vec4(st.matrix, st.homeCellCenter);
      st.currentCentroid = mulMat4Vec4(st.matrix, st.homeCentroid);
    }
    return true;
  }

  /**
   * Solved iff every sticker of each color shares the exact same outward 4D cell normal.
   */
  isSolved(): boolean {
    const colorDir = new Map<string, Vec4>();
    for (const st of this.stickers) {
      const prev = colorDir.get(st.color);
      if (!prev) {
        colorDir.set(st.color, st.currentCellNormal);
      } else if (dot4(prev, st.currentCellNormal) < 0.96) {
        return false;
      }
    }
    return colorDir.size > 0;
  }

  /**
   * Simplify redundant/cancelling consecutive moves on the exact same (axis, layer, plane)
   * and invert them for a clean auto-solve sequence.
   */
  computeSolveMoves(history: Hyper4DMove[]): Hyper4DMove[] {
    const simplified: Hyper4DMove[] = [];
    for (const m of history) {
      const axis = this.axes[m.axisIdx];
      const plane = axis?.planes[m.planeIdx];
      if (!axis || !plane) continue;
      const period = Math.max(2, Math.round((Math.PI * 2) / plane.stepAngle));
      const top = simplified[simplified.length - 1];
      if (
        top &&
        top.axisIdx === m.axisIdx &&
        top.layerIdx === m.layerIdx &&
        top.planeIdx === m.planeIdx
      ) {
        let sum = ((top.steps + m.steps) % period + period) % period;
        if (sum > period / 2) sum -= period;
        if (sum === 0) {
          simplified.pop();
        } else {
          simplified[simplified.length - 1] = this.makeMove(m.axisIdx, m.layerIdx, m.planeIdx, sum);
        }
      } else {
        let s = ((m.steps % period) + period) % period;
        if (s > period / 2) s -= period;
        if (s !== 0) {
          simplified.push(this.makeMove(m.axisIdx, m.layerIdx, m.planeIdx, s));
        }
      }
    }
    return simplified.reverse().map((m) => this.invertMove(m));
  }

  /**
   * Complexity-scaled, well-distributed 4D scrambler covering every axis, layer, and 2D rotation plane!
   */
  generateScramble(customCount?: number): Hyper4DMove[] {
    // Count actual movable slices and average 2D rotation planes across all 4D axes
    let movableSlices = 0;
    let totalPlanes = 0;
    for (let a = 0; a < this.axes.length; a++) {
      const axis = this.axes[a];
      totalPlanes += axis.planes.length;
      const numLayers = axis.cuts.length + 1;
      for (let l = 0; l < numLayers; l++) {
        if (numLayers === 2 && l === 1 && this.config.family === 'tesseract') continue;
        if (
          (this.config.family === 'cell24' || this.config.family === 'cell120') &&
          l === 1 &&
          numLayers === 3
        ) {
          continue;
        }
        if (
          (this.config.family === 'duoprism' || this.config.family === 'prism4d') &&
          numLayers === 2 &&
          l === 0 &&
          axis.cuts[0] > 0.05
        ) {
          continue;
        }
        movableSlices++;
      }
    }
    const avgPlanes = totalPlanes / Math.max(1, this.axes.length);
    const count =
      customCount ??
      Math.min(180, Math.max(24, Math.round(14 + movableSlices * 2.6 + avgPlanes * 3)));

    const moves: Hyper4DMove[] = [];
    const axisUsage = new Array<number>(this.axes.length).fill(0);
    const layerUsage = new Map<string, number>();
    let lastAxis = -1;

    for (let step = 0; step < count; step++) {
      const phaseLabel =
        step < Math.round(count * 0.65)
          ? 'Phase 1/2 · 4D Mixing'
          : 'Phase 2/2 · Hyper-Scramble';

      // Build weighted candidates preferring least-used axes and layers
      const candidates: { axisIdx: number; layerIdx: number; planeIdx: number; steps: number; w: number }[] = [];
      for (let a = 0; a < this.axes.length; a++) {
        if (this.axes.length > 1 && a === lastAxis) continue;
        const axis = this.axes[a];
        const numLayers = axis.cuts.length + 1;
        for (let l = 0; l < numLayers; l++) {
          // On a 2-layer tesseract axis, only need one half; on shallow-cut polychora/duoprisms, prefer outer caps!
          if (numLayers === 2 && l === 1 && this.config.family === 'tesseract') continue;
          if (
            (this.config.family === 'cell24' || this.config.family === 'cell120') &&
            l === 1 &&
            numLayers === 3
          ) {
            continue; // skip huge equatorial belt; twist the 24 / 120 outer cells!
          }
          if (
            (this.config.family === 'duoprism' || this.config.family === 'prism4d') &&
            numLayers === 2 &&
            l === 0 &&
            axis.cuts[0] > 0.05
          ) {
            continue; // skip bulk body on odd-sided duoprism/tetra; twist the outer cap!
          }
          const key = `${a}:${l}`;
          const lUse = layerUsage.get(key) ?? 0;
          const w = 1 / (1 + axisUsage[a] * 0.8 + lUse * 1.1);

          for (let p = 0; p < axis.planes.length; p++) {
            const plane = axis.planes[p];
            const period = Math.max(2, Math.round((Math.PI * 2) / plane.stepAngle));
            const stepOptions = period === 2 ? [1] : [1, -1];
            for (const s of stepOptions) {
              candidates.push({ axisIdx: a, layerIdx: l, planeIdx: p, steps: s, w });
            }
          }
        }
      }

      if (candidates.length === 0) break;
      const totalW = candidates.reduce((acc, c) => acc + c.w, 0);
      let r = Math.random() * totalW;
      let chosen = candidates[0];
      for (const c of candidates) {
        r -= c.w;
        if (r <= 0) {
          chosen = c;
          break;
        }
      }

      moves.push(this.makeMove(chosen.axisIdx, chosen.layerIdx, chosen.planeIdx, chosen.steps, phaseLabel));
      axisUsage[chosen.axisIdx]++;
      const key = `${chosen.axisIdx}:${chosen.layerIdx}`;
      layerUsage.set(key, (layerUsage.get(key) ?? 0) + 1);
      lastAxis = chosen.axisIdx;
    }

    return moves;
  }
}
