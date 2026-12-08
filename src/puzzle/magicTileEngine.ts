import { MagicTilePresetId } from './types';

export type MagicTileGeometry = 'hyperbolic' | 'euclidean';

export interface MagicTilePreset {
  id: MagicTilePresetId;
  name: string;
  schlafli: string;
  subtitle: string;
  badge: string;
  geometry: MagicTileGeometry;
  p: number;
  q: number;
  genus: number;
  faceCount: number;
}

export const MAGICTILE_PRESETS: MagicTilePreset[] = [
  {
    id: 'klein-7-3',
    name: 'Klein Quartic {7,3}',
    schlafli: '{7,3}',
    subtitle: '24 hyperbolic heptagons · Genus 3 · PSL(2,7)',
    badge: 'Iconic Hyperbolic',
    geometry: 'hyperbolic',
    p: 7,
    q: 3,
    genus: 3,
    faceCount: 24,
  },
  {
    id: 'dyck-8-3',
    name: 'Genus-2 Octagons {8,3}',
    schlafli: '{8,3}',
    subtitle: '6 hyperbolic octagons · Genus 2 · GL(2,3)',
    badge: '6-Color H²',
    geometry: 'hyperbolic',
    p: 8,
    q: 3,
    genus: 2,
    faceCount: 6,
  },
  {
    id: 'hyp-5-4',
    name: 'Hyperbolic Pentagons {5,4}',
    schlafli: '{5,4}',
    subtitle: '24 hyperbolic pentagons · 4 per vertex · Genus 4',
    badge: 'Hyperbolic',
    geometry: 'hyperbolic',
    p: 5,
    q: 4,
    genus: 4,
    faceCount: 24,
  },
  {
    id: 'hyp-4-5',
    name: 'Hyperbolic Squares {4,5}',
    schlafli: '{4,5}',
    subtitle: '30 hyperbolic squares · 5 per vertex · Genus 4',
    badge: 'Hyperbolic',
    geometry: 'hyperbolic',
    p: 4,
    q: 5,
    genus: 4,
    faceCount: 30,
  },
  {
    id: 'hyp-6-5',
    name: 'Hyperbolic Hexagons {6,5}',
    schlafli: '{6,5}',
    subtitle: '20 hyperbolic hexagons · 5 per vertex · Genus 7',
    badge: 'Deep H²',
    geometry: 'hyperbolic',
    p: 6,
    q: 5,
    genus: 7,
    faceCount: 20,
  },
  {
    id: 'torus-6-3-7',
    name: 'Heawood Torus {6,3}',
    schlafli: '{6,3}',
    subtitle: '7-color hex torus · every face touches all 6 others',
    badge: 'Torus Classic',
    geometry: 'euclidean',
    p: 6,
    q: 3,
    genus: 1,
    faceCount: 7,
  },
  {
    id: 'torus-4-4-9',
    name: "Rubik's Torus {4,4}",
    schlafli: '{4,4}',
    subtitle: '9-color 3×3 square torus · seamless wraparound',
    badge: 'Flat Torus',
    geometry: 'euclidean',
    p: 4,
    q: 4,
    genus: 1,
    faceCount: 9,
  },
  {
    id: 'torus-6-3-13',
    name: '13-Color Hex Torus {6,3}',
    schlafli: '{6,3}',
    subtitle: '13-color hexagonal torus · Eisenstein lattice',
    badge: 'Flat Torus',
    geometry: 'euclidean',
    p: 6,
    q: 3,
    genus: 1,
    faceCount: 13,
  },
];

// ============================================================================
// Complex Numbers & Exact PSU(1,1) Möbius Isometries (Hyperbolic Plane H²)
// ============================================================================

export interface C2 {
  re: number;
  im: number;
}

export function cAdd(a: C2, b: C2): C2 {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: C2, b: C2): C2 {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: C2, b: C2): C2 {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

export function cDiv(a: C2, b: C2): C2 {
  const denom = b.re * b.re + b.im * b.im || 1e-12;
  return {
    re: (a.re * b.re + a.im * b.im) / denom,
    im: (a.im * b.re - a.re * b.im) / denom,
  };
}

export function cConj(a: C2): C2 {
  return { re: a.re, im: -a.im };
}

export function cAbsSq(a: C2): number {
  return a.re * a.re + a.im * a.im;
}

export function cAbs(a: C2): number {
  return Math.hypot(a.re, a.im);
}

/**
 * Orientation-preserving Möbius transformation in PSU(1,1):
 *   f(z) = (a*z + b) / (conj(b)*z + conj(a)),  |a|^2 - |b|^2 = 1.
 */
export interface Mobius {
  a: C2;
  b: C2;
}

export const MOBIUS_ID: Mobius = {
  a: { re: 1, im: 0 },
  b: { re: 0, im: 0 },
};

export function mobiusNormalize(m: Mobius): Mobius {
  const det = cAbsSq(m.a) - cAbsSq(m.b);
  const s = 1 / Math.sqrt(Math.max(1e-12, det));
  return {
    a: { re: m.a.re * s, im: m.a.im * s },
    b: { re: m.b.re * s, im: m.b.im * s },
  };
}

export function mobiusApply(m: Mobius, z: C2): C2 {
  const num = cAdd(cMul(m.a, z), m.b);
  const den = cAdd(cMul(cConj(m.b), z), cConj(m.a));
  return cDiv(num, den);
}

export function mobiusMul(m1: Mobius, m2: Mobius): Mobius {
  // [a1 b1; b1* a1*] * [a2 b2; b2* a2*]
  const a = cAdd(cMul(m1.a, m2.a), cMul(m1.b, cConj(m2.b)));
  const b = cAdd(cMul(m1.a, m2.b), cMul(m1.b, cConj(m2.a)));
  return mobiusNormalize({ a, b });
}

export function mobiusInv(m: Mobius): Mobius {
  return {
    a: cConj(m.a),
    b: { re: -m.b.re, im: -m.b.im },
  };
}

export function mobiusRot(theta: number): Mobius {
  const h = theta * 0.5;
  return {
    a: { re: Math.cos(h), im: Math.sin(h) },
    b: { re: 0, im: 0 },
  };
}

/**
 * Pure hyperbolic translation taking 0 -> w (for |w| < 1):
 *   T_w(z) = (z + w) / (conj(w)*z + 1).
 */
export function mobiusTranslate(w: C2): Mobius {
  const r2 = cAbsSq(w);
  const clamped = r2 >= 0.995 ? { re: w.re * 0.99 / Math.sqrt(r2), im: w.im * 0.99 / Math.sqrt(r2) } : w;
  const s = 1 / Math.sqrt(Math.max(1e-8, 1 - cAbsSq(clamped)));
  return {
    a: { re: s, im: 0 },
    b: { re: clamped.re * s, im: clamped.im * s },
  };
}

/**
 * 180-degree hyperbolic half-turn swapping 0 <-> c (for |c| < 1):
 *   H_c(z) = (c - z) / (1 - conj(c)*z) = (i*z - i*c) / (i*conj(c)*z - i).
 */
export function mobiusHalfTurn(c: C2): Mobius {
  const s = 1 / Math.sqrt(Math.max(1e-8, 1 - cAbsSq(c)));
  return {
    a: { re: 0, im: s },
    b: { re: c.im * s, im: -c.re * s },
  };
}

/**
 * Euclidean 2D rigid motion (for flat Torus tilings): f(z) = rot * z + trans.
 */
export interface Rigid2D {
  tx: number;
  ty: number;
  angle: number;
}

export function rigidApply(r: Rigid2D, z: C2): C2 {
  const c = Math.cos(r.angle);
  const s = Math.sin(r.angle);
  return {
    re: c * z.re - s * z.im + r.tx,
    im: s * z.re + c * z.im + r.ty,
  };
}

// ============================================================================
// Rich Distinct Color Palette (up to 30 vibrant, visually crisp colors)
// ============================================================================

const MAGIC_PALETTE: string[] = [
  '#f8fafc', // 0  White
  '#ef4444', // 1  Red
  '#facc15', // 2  Yellow
  '#10b981', // 3  Emerald
  '#2563eb', // 4  Blue
  '#f97316', // 5  Orange
  '#c026d3', // 6  Magenta
  '#06b6d4', // 7  Cyan
  '#84cc16', // 8  Lime
  '#8b5cf6', // 9  Violet
  '#ec4899', // 10 Pink
  '#14b8a6', // 11 Teal
  '#f59e0b', // 12 Amber
  '#3b82f6', // 13 Sky Blue
  '#fb7185', // 14 Rose
  '#4ade80', // 15 Mint
  '#a855f7', // 16 Purple
  '#fbbf24', // 17 Gold
  '#38bdf8', // 18 Ice Blue
  '#e11d48', // 19 Crimson
  '#22c55e', // 20 Forest
  '#f472b6', // 21 Blossom
  '#6366f1', // 22 Indigo
  '#fde047', // 23 Lemon
  '#2dd4bf', // 24 Turquoise
  '#fb923c', // 25 Peach
  '#c4b5fd', // 26 Lavender
  '#bef264', // 27 Chartreuse
  '#67e8f9', // 28 Aqua
  '#fda4af', // 29 Coral
];

// ============================================================================
// Oriented Regular Map {p, q} Topology Builder
// ============================================================================

interface DartMap {
  p: number;
  q: number;
  faceCount: number;
  /** neighbor[f][e] = { face: f', edge: e' } across edge e of face f */
  neighbor: { face: number; edge: number }[][];
}

function buildDartMapFromGroup<T>(
  p: number,
  q: number,
  idElem: T,
  genR: T,
  genH: T,
  mul: (a: T, b: T) => T,
  keyOf: (a: T) => string,
): DartMap {
  // BFS the finite group generated by R (order p) and H (order 2)
  const seen = new Map<string, T>();
  const elems: T[] = [];
  const queue: T[] = [idElem];
  seen.set(keyOf(idElem), idElem);
  elems.push(idElem);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const g of [genR, genH]) {
      const nxt = mul(cur, g);
      const k = keyOf(nxt);
      if (!seen.has(k)) {
        seen.set(k, nxt);
        elems.push(nxt);
        queue.push(nxt);
      }
    }
  }

  // Partition into left cosets g<R> -> each coset is one face f, with edge e = g * R^e!
  const dartInfo = new Map<string, { face: number; edge: number }>();
  const faceReps: T[] = [];

  for (const e of elems) {
    if (dartInfo.has(keyOf(e))) continue;
    const faceIdx = faceReps.length;
    faceReps.push(e);
    let cur = e;
    for (let edge = 0; edge < p; edge++) {
      dartInfo.set(keyOf(cur), { face: faceIdx, edge });
      cur = mul(cur, genR);
    }
  }

  const faceCount = faceReps.length;
  const neighbor: { face: number; edge: number }[][] = [];

  for (let f = 0; f < faceCount; f++) {
    const row: { face: number; edge: number }[] = [];
    let cur = faceReps[f];
    for (let edge = 0; edge < p; edge++) {
      const across = mul(cur, genH);
      const info = dartInfo.get(keyOf(across));
      if (!info) {
        throw new Error(`Broken dart map at face ${f}, edge ${edge}`);
      }
      row.push(info);
      cur = mul(cur, genR);
    }
    neighbor.push(row);
  }

  return { p, q, faceCount, neighbor };
}

// 2x2 Matrix mod m helper (for PSL(2,7) and GL(2,3))
type M2 = [number, number, number, number];

function mulM2(A: M2, B: M2, mod: number): M2 {
  return [
    (((A[0] * B[0] + A[1] * B[2]) % mod) + mod) % mod,
    (((A[0] * B[1] + A[1] * B[3]) % mod) + mod) % mod,
    (((A[2] * B[0] + A[3] * B[2]) % mod) + mod) % mod,
    (((A[2] * B[1] + A[3] * B[3]) % mod) + mod) % mod,
  ];
}

function keyPSL(A: M2, mod: number): string {
  // Canonicalize A vs -A mod m
  const neg: M2 = [
    (mod - A[0]) % mod,
    (mod - A[1]) % mod,
    (mod - A[2]) % mod,
    (mod - A[3]) % mod,
  ];
  const s1 = A.join(',');
  const s2 = neg.join(',');
  return s1 < s2 ? s1 : s2;
}

// Permutation of {0..4} helper (for S_5 hyperbolic maps {5,4}, {4,5}, {6,5})
type Perm5 = [number, number, number, number, number];
function mulPerm5(a: Perm5, b: Perm5): Perm5 {
  return [a[b[0]], a[b[1]], a[b[2]], a[b[3]], a[b[4]]];
}

function buildDartMapForPreset(id: MagicTilePresetId): DartMap {
  switch (id) {
    case 'klein-7-3': {
      // PSL(2, 7): R = [1,1;0,1] (ord 7), H = [0,-1;1,0] (ord 2), RH has ord 3 -> 24 heptagons!
      const R: M2 = [1, 1, 0, 1];
      const H: M2 = [0, 6, 1, 0];
      return buildDartMapFromGroup<M2>(
        7,
        3,
        [1, 0, 0, 1],
        R,
        H,
        (a, b) => mulM2(a, b, 7),
        (a) => keyPSL(a, 7),
      );
    }

    case 'dyck-8-3': {
      // GL(2, 3): R = [0,1;1,1] (ord 8), H = [0,1;1,0] (ord 2), RH has ord 3 -> 6 octagons (Genus 2)!
      const R: M2 = [0, 1, 1, 1];
      const H: M2 = [0, 1, 1, 0];
      return buildDartMapFromGroup<M2>(
        8,
        3,
        [1, 0, 0, 1],
        R,
        H,
        (a, b) => mulM2(a, b, 3),
        (a) => a.join(','),
      );
    }

    case 'hyp-5-4': {
      // S_5: R = (0 1 2 3 4) (ord 5), H = (0 1) (ord 2), RH = (0 2 3 4) (ord 4) -> 24 pentagons!
      const R: Perm5 = [1, 2, 3, 4, 0];
      const H: Perm5 = [1, 0, 2, 3, 4];
      return buildDartMapFromGroup<Perm5>(
        5,
        4,
        [0, 1, 2, 3, 4],
        R,
        H,
        mulPerm5,
        (a) => a.join(','),
      );
    }

    case 'hyp-4-5': {
      // S_5: R = (0 2 3 4) (ord 4), H = (0 1) (ord 2), RH = (0 1 2 3 4) (ord 5) -> 30 squares!
      const R: Perm5 = [2, 1, 3, 4, 0];
      const H: Perm5 = [1, 0, 2, 3, 4];
      return buildDartMapFromGroup<Perm5>(
        4,
        5,
        [0, 1, 2, 3, 4],
        R,
        H,
        mulPerm5,
        (a) => a.join(','),
      );
    }

    case 'hyp-6-5': {
      // S_5: R = (0 1 2)(3 4) (ord 6), H = (0 3) (ord 2), RH = (0 4 3 1 2) (ord 5) -> 20 hexagons!
      const R: Perm5 = [1, 2, 0, 4, 3];
      const H: Perm5 = [3, 1, 2, 0, 4];
      return buildDartMapFromGroup<Perm5>(
        6,
        5,
        [0, 1, 2, 3, 4],
        R,
        H,
        mulPerm5,
        (a) => a.join(','),
      );
    }

    case 'torus-4-4-9': {
      // 3x3 Flat Square Torus: 9 faces (i, j) mod 3, 4 edges (0=E, 1=N, 2=W, 3=S)
      const dx = [1, 0, -1, 0];
      const dy = [0, 1, 0, -1];
      const neighbor: { face: number; edge: number }[][] = [];
      for (let j = 0; j < 3; j++) {
        for (let i = 0; i < 3; i++) {
          const row: { face: number; edge: number }[] = [];
          for (let e = 0; e < 4; e++) {
            const ni = (i + dx[e] + 3) % 3;
            const nj = (j + dy[e] + 3) % 3;
            row.push({ face: nj * 3 + ni, edge: (e + 2) % 4 });
          }
          neighbor.push(row);
        }
      }
      return { p: 4, q: 4, faceCount: 9, neighbor };
    }

    case 'torus-6-3-7':
    case 'torus-6-3-13': {
      // Exact Eisenstein Hexagonal Torus Z[ω] / I:
      // 7-color Heawood: N=7, ω=3 (3^2 - 3 + 1 = 7)
      // 13-color Hex:    N=13, ω=4 (4^2 - 4 + 1 = 13)
      const N = id === 'torus-6-3-7' ? 7 : 13;
      const w = id === 'torus-6-3-7' ? 3 : 4;
      const steps = [1, w, w - 1, -1, -w, -(w - 1)];
      const neighbor: { face: number; edge: number }[][] = [];
      for (let f = 0; f < N; f++) {
        const row: { face: number; edge: number }[] = [];
        for (let e = 0; e < 6; e++) {
          const nf = (((f + steps[e]) % N) + N) % N;
          row.push({ face: nf, edge: (e + 3) % 6 });
        }
        neighbor.push(row);
      }
      return { p: 6, q: 3, faceCount: N, neighbor };
    }
  }
}

// ============================================================================
// MagicTile State & Puzzle Engine
// ============================================================================

export interface MagicTileFaceState {
  center: number;
  edges: number[]; // length p
  corners: number[]; // length p (corner e sits at start of edge e)
}

export interface MagicTileMove {
  face: number;
  /** +1 = CCW by 2π/p, -1 = CW by 2π/p */
  dir: 1 | -1;
  notation: string;
  phaseLabel?: string;
}

export interface VisibleHyperTile {
  id: number;
  /** Quotient face index 0..faceCount-1 */
  face: number;
  /** Local edge offset: physical edge k of this tile corresponds to logical edge (k + edgeOffset) % p */
  edgeOffset: number;
  /** Hyperbolic Möbius transform (for H²) or Euclidean Rigid2D (for E²) mapping canonical unit tile -> this tile */
  mobius: Mobius;
  rigid: Rigid2D;
  /** Cached center in canonical universal cover */
  center: C2;
}

export class MagicTileEngine {
  readonly preset: MagicTilePreset;
  readonly p: number;
  readonly q: number;
  readonly faceCount: number;
  readonly dartMap: DartMap;
  readonly colors: string[];

  /** Precomputed hyperbolic geometry constants (for H² presets) */
  readonly hypVertexRadius: number;
  readonly hypNeighborDist: number;
  readonly hypEdgeHalfTurns: Mobius[];

  faces: MagicTileFaceState[] = [];

  constructor(presetId: MagicTilePresetId) {
    const found = MAGICTILE_PRESETS.find((p) => p.id === presetId) ?? MAGICTILE_PRESETS[0];
    this.preset = found;
    this.dartMap = buildDartMapForPreset(found.id);
    this.p = this.dartMap.p;
    this.q = this.dartMap.q;
    this.faceCount = this.dartMap.faceCount;
    this.colors = Array.from({ length: this.faceCount }, (_, i) => MAGIC_PALETTE[i % MAGIC_PALETTE.length]);

    if (found.geometry === 'hyperbolic') {
      const alpha = Math.PI / this.q;
      const beta = Math.PI / this.p;
      this.hypVertexRadius = Math.sqrt(Math.cos(alpha + beta) / Math.cos(alpha - beta));
      const D = (1 + this.hypVertexRadius * this.hypVertexRadius) / (2 * this.hypVertexRadius * Math.cos(beta));
      this.hypNeighborDist = 1 / D;
      // Edge e runs from vertex e (angle 2πe/p) to vertex e+1 (angle 2π(e+1)/p), midpoint angle = (2e+1)π/p
      this.hypEdgeHalfTurns = [];
      for (let e = 0; e < this.p; e++) {
        const phi = ((2 * e + 1) * Math.PI) / this.p;
        const c: C2 = {
          re: this.hypNeighborDist * Math.cos(phi),
          im: this.hypNeighborDist * Math.sin(phi),
        };
        this.hypEdgeHalfTurns.push(mobiusHalfTurn(c));
      }
    } else {
      this.hypVertexRadius = 0.5;
      this.hypNeighborDist = 1.0;
      this.hypEdgeHalfTurns = [];
    }

    this.reset();
  }

  reset(): void {
    this.faces = Array.from({ length: this.faceCount }, (_, f) => ({
      center: f,
      edges: new Array<number>(this.p).fill(f),
      corners: new Array<number>(this.p).fill(f),
    }));
  }

  clone(): MagicTileEngine {
    const copy = new MagicTileEngine(this.preset.id);
    copy.faces = this.faces.map((fs) => ({
      center: fs.center,
      edges: fs.edges.slice(),
      corners: fs.corners.slice(),
    }));
    return copy;
  }

  makeMove(face: number, dir: 1 | -1, phaseLabel?: string): MagicTileMove {
    const deg = Math.round((360 / this.p) * dir);
    const sign = deg >= 0 ? '+' : '';
    return {
      face,
      dir,
      notation: `F${face + 1} ${sign}${deg}°`,
      phaseLabel,
    };
  }

  invertMove(move: MagicTileMove): MagicTileMove {
    return this.makeMove(move.face, move.dir === 1 ? -1 : 1);
  }

  /**
   * Walk around vertex e (at start of edge e of face f) via (R ∘ H)^k.
   * Returns all (q - 1) surrounding neighbor corner slots touching vertex e of face f.
   */
  getVertexRingCorners(face: number, edge: number): { face: number; corner: number }[] {
    const out: { face: number; corner: number }[] = [];
    let curF = face;
    let curE = edge;
    for (let k = 1; k < this.q; k++) {
      const across = this.dartMap.neighbor[curF][curE];
      curF = across.face;
      curE = (across.edge + 1) % this.p;
      out.push({ face: curF, corner: curE });
    }
    return out;
  }

  /**
   * Apply a face twist on quotient face `move.face` by `move.dir` (+1 = CCW, -1 = CW).
   * Cycles the face's own p edges & p corners, all p adjacent neighbor edges,
   * and all (q-1)*p neighbor corners around every vertex of the face!
   */
  applyMove(move: MagicTileMove): boolean {
    const f = move.face;
    if (f < 0 || f >= this.faceCount) return false;
    const p = this.p;
    const shift = move.dir === 1 ? 1 : p - 1;

    // Take clean snapshot so multi-edge shared neighbors (like Genus-2 {8,3}) permute bijectively
    const snapEdges = this.faces.map((fs) => fs.edges.slice());
    const snapCorners = this.faces.map((fs) => fs.corners.slice());

    // 1. Rotate face f's own edges & corners
    for (let e = 0; e < p; e++) {
      const dst = (e + shift) % p;
      this.faces[f].edges[dst] = snapEdges[f][e];
      this.faces[f].corners[dst] = snapCorners[f][e];
    }

    // 2. Cycle the p adjacent neighbor edge stickers
    const nbrs = this.dartMap.neighbor[f];
    for (let e = 0; e < p; e++) {
      const srcN = nbrs[e];
      const dstN = nbrs[(e + shift) % p];
      this.faces[dstN.face].edges[dstN.edge] = snapEdges[srcN.face][srcN.edge];
    }

    // 3. Cycle all (q - 1) vertex-ring neighbor corners around every vertex e = 0..p-1
    const rings = Array.from({ length: p }, (_, e) => this.getVertexRingCorners(f, e));
    for (let e = 0; e < p; e++) {
      const srcRing = rings[e];
      const dstRing = rings[(e + shift) % p];
      for (let k = 0; k < srcRing.length; k++) {
        const s = srcRing[k];
        const d = dstRing[k];
        this.faces[d.face].corners[d.corner] = snapCorners[s.face][s.corner];
      }
    }

    return true;
  }

  isSolved(): boolean {
    for (let f = 0; f < this.faceCount; f++) {
      const fs = this.faces[f];
      const c = fs.center;
      for (let e = 0; e < this.p; e++) {
        if (fs.edges[e] !== c || fs.corners[e] !== c) return false;
      }
    }
    return true;
  }

  /**
   * Simplify consecutive moves on the same face modulo p, then invert for exact Auto-Solve.
   */
  computeSolveMoves(history: MagicTileMove[]): MagicTileMove[] {
    const simplified: { face: number; steps: number }[] = [];
    for (const m of history) {
      const top = simplified[simplified.length - 1];
      if (top && top.face === m.face) {
        let sum = (((top.steps + m.dir) % this.p) + this.p) % this.p;
        if (sum > this.p / 2) sum -= this.p;
        if (sum === 0) simplified.pop();
        else top.steps = sum;
      } else {
        simplified.push({ face: m.face, steps: m.dir });
      }
    }

    const out: MagicTileMove[] = [];
    for (let i = simplified.length - 1; i >= 0; i--) {
      const item = simplified[i];
      const invDir: 1 | -1 = item.steps > 0 ? -1 : 1;
      const count = Math.abs(item.steps);
      for (let k = 0; k < count; k++) {
        out.push(this.makeMove(item.face, invDir));
      }
    }
    return out;
  }

  /**
   * Deep well-distributed MagicTile scrambler across all faces of the surface!
   */
  generateScramble(customCount?: number): MagicTileMove[] {
    const count = customCount ?? Math.min(44, Math.max(22, Math.round(14 + this.faceCount * 1.15)));
    const moves: MagicTileMove[] = [];
    const usage = new Array<number>(this.faceCount).fill(0);
    let lastFace = -1;

    for (let step = 0; step < count; step++) {
      const phaseLabel =
        step < Math.round(count * 0.65)
          ? 'Phase 1/2 · Surface Mixing'
          : 'Phase 2/2 · Deep Scramble';

      const cands: { face: number; w: number }[] = [];
      for (let f = 0; f < this.faceCount; f++) {
        if (f === lastFace && this.faceCount > 1) continue;
        cands.push({ face: f, w: 1 / (1 + usage[f] * 0.9) });
      }
      const totalW = cands.reduce((s, c) => s + c.w, 0);
      let r = Math.random() * totalW;
      let chosen = cands[0].face;
      for (const c of cands) {
        r -= c.w;
        if (r <= 0) {
          chosen = c.face;
          break;
        }
      }
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      moves.push(this.makeMove(chosen, dir, phaseLabel));
      usage[chosen]++;
      lastFace = chosen;
    }
    return moves;
  }

  /**
   * Expand visible hyperbolic tiles in the Poincaré disk via BFS around (rootFace, rootEdgeOffset).
   * Supports infinite seamless hyperbolic panning by re-anchoring whenever a neighbor enters the center!
   */
  buildHyperbolicCover(
    maxRadius = 0.982,
    maxTiles = 240,
    rootFace = 0,
    rootEdgeOffset = 0,
  ): VisibleHyperTile[] {
    if (this.preset.geometry !== 'hyperbolic') return [];
    const p = this.p;
    const out: VisibleHyperTile[] = [];
    const visited = new Set<string>();

    const quantKey = (c: C2) => `${Math.round(c.re * 900)},${Math.round(c.im * 900)}`;

    const root: VisibleHyperTile = {
      id: 0,
      face: rootFace,
      edgeOffset: rootEdgeOffset,
      mobius: MOBIUS_ID,
      rigid: { tx: 0, ty: 0, angle: 0 },
      center: { re: 0, im: 0 },
    };
    visited.add(quantKey(root.center));
    out.push(root);

    let head = 0;
    while (head < out.length && out.length < maxTiles) {
      const cur = out[head++];
      for (let physE = 0; physE < p; physE++) {
        if (out.length >= maxTiles) break;
        // Crossing physical edge physE via half-turn swaps physE -> physE in neighbor's frame!
        const nextMob = mobiusMul(cur.mobius, this.hypEdgeHalfTurns[physE]);
        const nextCenter = mobiusApply(nextMob, { re: 0, im: 0 });
        if (cAbs(nextCenter) > maxRadius) continue;

        const key = quantKey(nextCenter);
        if (visited.has(key)) continue;
        visited.add(key);

        // Logical edge on cur is (physE + cur.edgeOffset) % p
        const logE = (physE + cur.edgeOffset) % p;
        const across = this.dartMap.neighbor[cur.face][logE];
        // On next tile, physical edge `physE` IS logical edge `across.edge`!
        // Because (physE + nextEdgeOffset) % p === across.edge:
        const nextEdgeOffset = (((across.edge - physE) % p) + p) % p;

        out.push({
          id: out.length,
          face: across.face,
          edgeOffset: nextEdgeOffset,
          mobius: nextMob,
          rigid: { tx: 0, ty: 0, angle: 0 },
          center: nextCenter,
        });
      }
    }

    return out;
  }

  /**
   * Expand visible Euclidean flat Torus tiles around the origin (panning wraps cleanly in renderer!).
   */
  buildEuclideanCover(gridRadius = 4): VisibleHyperTile[] {
    if (this.preset.geometry !== 'euclidean') return [];
    const out: VisibleHyperTile[] = [];

    if (this.preset.id === 'torus-4-4-9') {
      for (let j = -gridRadius; j <= gridRadius; j++) {
        for (let i = -gridRadius; i <= gridRadius; i++) {
          const fi = ((i % 3) + 3) % 3;
          const fj = ((j % 3) + 3) % 3;
          const face = fj * 3 + fi;
          out.push({
            id: out.length,
            face,
            edgeOffset: 0,
            mobius: MOBIUS_ID,
            rigid: { tx: i, ty: j, angle: 0 },
            center: { re: i, im: j },
          });
        }
      }
      return out;
    }

    // Hexagonal Torus (7-color Heawood or 13-color Hex):
    // Axial basis e1 = (1, 0), e2 = (1/2, sqrt(3)/2) -> tile center distance = 1!
    const N = this.preset.id === 'torus-6-3-7' ? 7 : 13;
    const w = this.preset.id === 'torus-6-3-7' ? 3 : 4;
    const sqrt3_2 = Math.sqrt(3) / 2;

    for (let r = -gridRadius; r <= gridRadius; r++) {
      for (let q = -gridRadius; q <= gridRadius; q++) {
        const tx = q + r * 0.5;
        const ty = r * sqrt3_2;
        if (Math.hypot(tx, ty) > gridRadius * 1.08) continue;
        const face = (((q + r * w) % N) + N) % N;
        out.push({
          id: out.length,
          face,
          edgeOffset: 0,
          mobius: MOBIUS_ID,
          rigid: { tx, ty, angle: 0 },
          center: { re: tx, im: ty },
        });
      }
    }
    return out;
  }
}
