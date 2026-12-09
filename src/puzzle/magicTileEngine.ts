import { MagicTilePresetId } from './types';

export type MagicTileGeometry = 'hyperbolic' | 'euclidean' | 'spherical';

export type MagicTileCategory =
  | 'Hyperbolic {p,3}'
  | 'Hyperbolic {p,q}'
  | 'Flat Tori & Klein Bottles'
  | 'Spherical & Projective ℝP²';

export interface MagicTilePreset {
  id: MagicTilePresetId;
  name: string;
  schlafli: string;
  category: MagicTileCategory;
  subtitle: string;
  badge: string;
  geometry: MagicTileGeometry;
  p: number;
  q: number;
  genus: number;
  faceCount: number;
  /** True for non-orientable RP2 antipodal or Klein-bottle quotients */
  isProjective?: boolean;
  isKleinBottle?: boolean;
}

// Group specs for PGL(2, m) / GL(2, m) regular maps
interface PGLSpec {
  kind: 'pgl' | 'gl';
  mod: number;
  r: [number, number, number, number];
  h: [number, number, number, number];
}

interface TorusSpec {
  kind: 'sq-torus' | 'sq-klein' | 'hex-torus' | 'hex-grid-torus' | 'tri-torus';
  nx: number;
  ny?: number;
  w?: number;
}

type MapBuildSpec = PGLSpec | TorusSpec;

interface InternalPreset extends MagicTilePreset {
  spec: MapBuildSpec;
  /** For RP2 antipodal quotients: pairs opposite faces into faceCount / 2 colors */
  antipodalSteps?: number;
}

const INTERNAL_PRESETS: InternalPreset[] = [
  // =========================================================================
  // 1. Hyperbolic {p, 3} & {3, q} Surfaces (Poincaré & Klein Disks)
  // =========================================================================
  {
    id: 'klein-7-3',
    name: 'Klein Quartic {7,3}',
    schlafli: '{7,3}',
    category: 'Hyperbolic {p,3}',
    subtitle: '24 hyperbolic heptagons · Genus 3 · PSL(2,7)',
    badge: 'Iconic H²',
    geometry: 'hyperbolic',
    p: 7,
    q: 3,
    genus: 3,
    faceCount: 24,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 3, 3], h: [0, 1, 5, 0] },
  },
  {
    id: 'klein-3-7',
    name: 'Klein Quartic Dual {3,7}',
    schlafli: '{3,7}',
    category: 'Hyperbolic {p,3}',
    subtitle: '56 hyperbolic triangles · 7 per vertex · Genus 3',
    badge: 'Klein Dual',
    geometry: 'hyperbolic',
    p: 3,
    q: 7,
    genus: 3,
    faceCount: 56,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 3, 2], h: [0, 1, 3, 0] },
  },
  {
    id: 'dyck-8-3',
    name: 'Genus-2 Octagons {8,3}',
    schlafli: '{8,3} (6)',
    category: 'Hyperbolic {p,3}',
    subtitle: '6 hyperbolic octagons · Genus 2 · GL(2,3)',
    badge: '6-Color H²',
    geometry: 'hyperbolic',
    p: 8,
    q: 3,
    genus: 2,
    faceCount: 6,
    spec: { kind: 'gl', mod: 3, r: [0, 1, 1, 1], h: [0, 1, 1, 0] },
  },
  {
    id: 'dyck-3-8',
    name: 'Genus-2 Triangles {3,8}',
    schlafli: '{3,8} (16)',
    category: 'Hyperbolic {p,3}',
    subtitle: '16 hyperbolic triangles · 8 per vertex · Genus 2',
    badge: 'Dual H²',
    geometry: 'hyperbolic',
    p: 3,
    q: 8,
    genus: 2,
    faceCount: 16,
    spec: { kind: 'gl', mod: 3, r: [1, 0, 1, 1], h: [0, 1, 1, 0] },
  },
  {
    id: 'large-8-3',
    name: '42-Octagon Surface {8,3}',
    schlafli: '{8,3} (42)',
    category: 'Hyperbolic {p,3}',
    subtitle: '42 hyperbolic octagons · Genus 8 · PGL(2,7)',
    badge: 'Deep H²',
    geometry: 'hyperbolic',
    p: 8,
    q: 3,
    genus: 8,
    faceCount: 42,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 1, 1], h: [0, 1, 2, 0] },
  },

  // =========================================================================
  // 2. Hyperbolic {p, q} Regular Maps (q >= 4)
  // =========================================================================
  {
    id: 'hyp-5-5',
    name: 'Great Dodecahedron {5,5}',
    schlafli: '{5,5}',
    category: 'Hyperbolic {p,q}',
    subtitle: '12 hyperbolic pentagons · 5 per vertex · Genus 4',
    badge: '12-Color H²',
    geometry: 'hyperbolic',
    p: 5,
    q: 5,
    genus: 4,
    faceCount: 12,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 1, 1], h: [0, 1, 1, 0] },
  },
  {
    id: 'hyp-5-4',
    name: 'Hyperbolic Pentagons {5,4}',
    schlafli: '{5,4}',
    category: 'Hyperbolic {p,q}',
    subtitle: '24 hyperbolic pentagons · 4 per vertex · Genus 4',
    badge: 'Classic H²',
    geometry: 'hyperbolic',
    p: 5,
    q: 4,
    genus: 4,
    faceCount: 24,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 1, 1], h: [0, 1, 2, 0] },
  },
  {
    id: 'hyp-4-5',
    name: 'Hyperbolic Squares {4,5}',
    schlafli: '{4,5}',
    category: 'Hyperbolic {p,q}',
    subtitle: '30 hyperbolic squares · 5 per vertex · Genus 4',
    badge: 'Dual {5,4}',
    geometry: 'hyperbolic',
    p: 4,
    q: 5,
    genus: 4,
    faceCount: 30,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 2, 1], h: [0, 1, 2, 0] },
  },
  {
    id: 'hyp-6-4',
    name: 'Hyperbolic Hexagons {6,4}',
    schlafli: '{6,4}',
    category: 'Hyperbolic {p,q}',
    subtitle: '20 hyperbolic hexagons · 4 per vertex · Genus 6',
    badge: 'Hyperbolic',
    geometry: 'hyperbolic',
    p: 6,
    q: 4,
    genus: 6,
    faceCount: 20,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 2, 2], h: [0, 1, 1, 0] },
  },
  {
    id: 'hyp-4-6',
    name: 'Hyperbolic Squares {4,6}',
    schlafli: '{4,6}',
    category: 'Hyperbolic {p,q}',
    subtitle: '30 hyperbolic squares · 6 per vertex · Genus 6',
    badge: 'Dual {6,4}',
    geometry: 'hyperbolic',
    p: 4,
    q: 6,
    genus: 6,
    faceCount: 30,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 2, 1], h: [1, 0, 0, 4] },
  },
  {
    id: 'hyp-6-5',
    name: 'Hyperbolic Hexagons {6,5}',
    schlafli: '{6,5}',
    category: 'Hyperbolic {p,q}',
    subtitle: '20 hyperbolic hexagons · 5 per vertex · Genus 7',
    badge: 'Hyperbolic',
    geometry: 'hyperbolic',
    p: 6,
    q: 5,
    genus: 7,
    faceCount: 20,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 2, 2], h: [0, 1, 2, 0] },
  },
  {
    id: 'hyp-5-6',
    name: 'Hyperbolic Pentagons {5,6}',
    schlafli: '{5,6}',
    category: 'Hyperbolic {p,q}',
    subtitle: '24 hyperbolic pentagons · 6 per vertex · Genus 7',
    badge: 'Dual {6,5}',
    geometry: 'hyperbolic',
    p: 5,
    q: 6,
    genus: 7,
    faceCount: 24,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 1, 1], h: [1, 1, 1, 4] },
  },
  {
    id: 'hyp-7-4',
    name: 'Hyperbolic Heptagons {7,4}',
    schlafli: '{7,4}',
    category: 'Hyperbolic {p,q}',
    subtitle: '24 hyperbolic heptagons · 4 per vertex · Genus 10',
    badge: 'Deep H²',
    geometry: 'hyperbolic',
    p: 7,
    q: 4,
    genus: 10,
    faceCount: 24,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 3, 3], h: [1, 1, 2, 6] },
  },
  {
    id: 'hyp-4-7',
    name: 'Hyperbolic Squares {4,7}',
    schlafli: '{4,7}',
    category: 'Hyperbolic {p,q}',
    subtitle: '42 hyperbolic squares · 7 per vertex · Genus 10',
    badge: 'Dual {7,4}',
    geometry: 'hyperbolic',
    p: 4,
    q: 7,
    genus: 10,
    faceCount: 42,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 3, 1], h: [0, 1, 3, 0] },
  },
  {
    id: 'hyp-8-4',
    name: 'Hyperbolic Octagons {8,4}',
    schlafli: '{8,4}',
    category: 'Hyperbolic {p,q}',
    subtitle: '42 hyperbolic octagons · 4 per vertex · Genus 22',
    badge: 'Extreme H²',
    geometry: 'hyperbolic',
    p: 8,
    q: 4,
    genus: 22,
    faceCount: 42,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 1, 1], h: [1, 0, 4, 6] },
  },
  {
    id: 'hyp-7-7',
    name: 'Self-Dual Heptagons {7,7}',
    schlafli: '{7,7}',
    category: 'Hyperbolic {p,q}',
    subtitle: '24 hyperbolic heptagons · 7 per vertex · Self-dual',
    badge: 'Self-Dual',
    geometry: 'hyperbolic',
    p: 7,
    q: 7,
    genus: 19,
    faceCount: 24,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 3, 3], h: [0, 1, 3, 0] },
  },
  {
    id: 'hyp-6-6',
    name: 'Self-Dual Hexagons {6,6}',
    schlafli: '{6,6}',
    category: 'Hyperbolic {p,q}',
    subtitle: '56 hyperbolic hexagons · 6 per vertex · Self-dual',
    badge: 'Self-Dual',
    geometry: 'hyperbolic',
    p: 6,
    q: 6,
    genus: 29,
    faceCount: 56,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 1, 2], h: [0, 1, 3, 0] },
  },
  {
    id: 'hyp-8-8',
    name: 'Self-Dual Octagons {8,8}',
    schlafli: '{8,8}',
    category: 'Hyperbolic {p,q}',
    subtitle: '42 hyperbolic octagons · 8 per vertex · Self-dual',
    badge: 'Extreme H²',
    geometry: 'hyperbolic',
    p: 8,
    q: 8,
    genus: 43,
    faceCount: 42,
    spec: { kind: 'pgl', mod: 7, r: [0, 1, 1, 1], h: [1, 1, 2, 6] },
  },

  // =========================================================================
  // 3. Euclidean Flat Tori (T²) & Klein Bottles (K²)
  // =========================================================================
  {
    id: 'torus-6-3-7',
    name: 'Heawood Torus {6,3} (7-Color)',
    schlafli: '{6,3} (7)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '7-color hex torus · every face touches all 6 others',
    badge: 'Torus Classic',
    geometry: 'euclidean',
    p: 6,
    q: 3,
    genus: 1,
    faceCount: 7,
    spec: { kind: 'hex-torus', nx: 7, w: 3 },
  },
  {
    id: 'torus-6-3-4',
    name: '4-Color Hex Torus {6,3}',
    schlafli: '{6,3} (2×2)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '4-color minimal hexagonal torus · starter',
    badge: 'Starter',
    geometry: 'euclidean',
    p: 6,
    q: 3,
    genus: 1,
    faceCount: 4,
    spec: { kind: 'hex-grid-torus', nx: 2, ny: 2 },
  },
  {
    id: 'torus-6-3-9',
    name: '9-Color Hex Torus {6,3}',
    schlafli: '{6,3} (3×3)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '9-color 3×3 hexagonal torus · clean symmetry',
    badge: 'Flat Torus',
    geometry: 'euclidean',
    p: 6,
    q: 3,
    genus: 1,
    faceCount: 9,
    spec: { kind: 'hex-grid-torus', nx: 3, ny: 3 },
  },
  {
    id: 'torus-6-3-12',
    name: '12-Color Hex Torus {6,3}',
    schlafli: '{6,3} (3×4)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '12-color rectangular hexagonal torus',
    badge: 'Flat Torus',
    geometry: 'euclidean',
    p: 6,
    q: 3,
    genus: 1,
    faceCount: 12,
    spec: { kind: 'hex-grid-torus', nx: 3, ny: 4 },
  },
  {
    id: 'torus-6-3-13',
    name: '13-Color Hex Torus {6,3}',
    schlafli: '{6,3} (13)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '13-color hexagonal torus · Eisenstein lattice',
    badge: 'Flat Torus',
    geometry: 'euclidean',
    p: 6,
    q: 3,
    genus: 1,
    faceCount: 13,
    spec: { kind: 'hex-torus', nx: 13, w: 4 },
  },
  {
    id: 'torus-6-3-19',
    name: '19-Color Hex Torus {6,3}',
    schlafli: '{6,3} (19)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '19-color large hexagonal torus · Z[ω]/(5-ω)',
    badge: 'Large Torus',
    geometry: 'euclidean',
    p: 6,
    q: 3,
    genus: 1,
    faceCount: 19,
    spec: { kind: 'hex-torus', nx: 19, w: 8 },
  },
  {
    id: 'torus-4-4-4',
    name: '2×2 Mini Torus {4,4}',
    schlafli: '{4,4} (2×2)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '4-color 2×2 square torus · super approachable',
    badge: 'Starter',
    geometry: 'euclidean',
    p: 4,
    q: 4,
    genus: 1,
    faceCount: 4,
    spec: { kind: 'sq-torus', nx: 2, ny: 2 },
  },
  {
    id: 'torus-4-4-9',
    name: "Rubik's Torus {4,4} (3×3)",
    schlafli: '{4,4} (3×3)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '9-color 3×3 square torus · seamless wraparound',
    badge: 'Iconic T²',
    geometry: 'euclidean',
    p: 4,
    q: 4,
    genus: 1,
    faceCount: 9,
    spec: { kind: 'sq-torus', nx: 3, ny: 3 },
  },
  {
    id: 'torus-4-4-12',
    name: '3×4 Rectangular Torus {4,4}',
    schlafli: '{4,4} (3×4)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '12-color asymmetric 3×4 square torus',
    badge: 'Flat Torus',
    geometry: 'euclidean',
    p: 4,
    q: 4,
    genus: 1,
    faceCount: 12,
    spec: { kind: 'sq-torus', nx: 3, ny: 4 },
  },
  {
    id: 'torus-4-4-16',
    name: '4×4 Big Torus {4,4}',
    schlafli: '{4,4} (4×4)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '16-color 4×4 square torus',
    badge: 'Flat Torus',
    geometry: 'euclidean',
    p: 4,
    q: 4,
    genus: 1,
    faceCount: 16,
    spec: { kind: 'sq-torus', nx: 4, ny: 4 },
  },
  {
    id: 'torus-4-4-25',
    name: '5×5 Giant Torus {4,4}',
    schlafli: '{4,4} (5×5)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '25-color 5×5 square torus',
    badge: 'Large Torus',
    geometry: 'euclidean',
    p: 4,
    q: 4,
    genus: 1,
    faceCount: 25,
    spec: { kind: 'sq-torus', nx: 5, ny: 5 },
  },
  {
    id: 'klein-bottle-3x3',
    name: '3×3 Klein Bottle {4,4}',
    schlafli: '{4,4} / K²',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '9-color non-orientable Klein bottle · flipped wrap',
    badge: 'Klein Bottle',
    geometry: 'euclidean',
    p: 4,
    q: 4,
    genus: 1,
    faceCount: 9,
    isKleinBottle: true,
    spec: { kind: 'sq-klein', nx: 3, ny: 3 },
  },
  {
    id: 'klein-bottle-4x4',
    name: '4×4 Klein Bottle {4,4}',
    schlafli: '{4,4} / K²',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '16-color non-orientable Klein bottle',
    badge: 'Klein Bottle',
    geometry: 'euclidean',
    p: 4,
    q: 4,
    genus: 1,
    faceCount: 16,
    isKleinBottle: true,
    spec: { kind: 'sq-klein', nx: 4, ny: 4 },
  },
  {
    id: 'torus-3-6-8',
    name: '8-Color Triangle Torus {3,6}',
    schlafli: '{3,6} (8)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '8 triangular faces · 6 triangles per vertex',
    badge: 'Tri Torus',
    geometry: 'euclidean',
    p: 3,
    q: 6,
    genus: 1,
    faceCount: 8,
    spec: { kind: 'tri-torus', nx: 2, ny: 2 },
  },
  {
    id: 'torus-3-6-18',
    name: '18-Color Triangle Torus {3,6}',
    schlafli: '{3,6} (18)',
    category: 'Flat Tori & Klein Bottles',
    subtitle: '18 triangular faces · 3×3 triangular lattice torus',
    badge: 'Tri Torus',
    geometry: 'euclidean',
    p: 3,
    q: 6,
    genus: 1,
    faceCount: 18,
    spec: { kind: 'tri-torus', nx: 3, ny: 3 },
  },

  // =========================================================================
  // 4. Spherical (S²) & Real Projective Plane (ℝP²) Surfaces
  // =========================================================================
  {
    id: 'sphere-3-3',
    name: 'Stereographic Tetrahedron {3,3}',
    schlafli: '{3,3} (S²)',
    category: 'Spherical & Projective ℝP²',
    subtitle: '4 spherical triangles · stereographic projection',
    badge: 'Spherical',
    geometry: 'spherical',
    p: 3,
    q: 3,
    genus: 0,
    faceCount: 4,
    spec: { kind: 'pgl', mod: 3, r: [0, 1, 2, 1], h: [0, 1, 2, 0] },
  },
  {
    id: 'sphere-4-3',
    name: 'Stereographic Cube {4,3}',
    schlafli: '{4,3} (S²)',
    category: 'Spherical & Projective ℝP²',
    subtitle: '6 spherical squares · Rubik’s Cube on S²',
    badge: 'Spherical',
    geometry: 'spherical',
    p: 4,
    q: 3,
    genus: 0,
    faceCount: 6,
    spec: { kind: 'pgl', mod: 3, r: [0, 1, 1, 1], h: [0, 1, 1, 0] },
  },
  {
    id: 'sphere-3-4',
    name: 'Stereographic Octahedron {3,4}',
    schlafli: '{3,4} (S²)',
    category: 'Spherical & Projective ℝP²',
    subtitle: '8 spherical triangles · Face-Turning Octahedron on S²',
    badge: 'Spherical',
    geometry: 'spherical',
    p: 3,
    q: 4,
    genus: 0,
    faceCount: 8,
    spec: { kind: 'pgl', mod: 3, r: [0, 1, 2, 1], h: [1, 0, 0, 2] },
  },
  {
    id: 'sphere-5-3',
    name: 'Stereographic Megaminx {5,3}',
    schlafli: '{5,3} (S²)',
    category: 'Spherical & Projective ℝP²',
    subtitle: '12 spherical pentagons · Dodecahedron on S²',
    badge: 'Spherical',
    geometry: 'spherical',
    p: 5,
    q: 3,
    genus: 0,
    faceCount: 12,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 1, 1], h: [1, 0, 0, 4] },
  },
  {
    id: 'sphere-3-5',
    name: 'Stereographic Icosahedron {3,5}',
    schlafli: '{3,5} (S²)',
    category: 'Spherical & Projective ℝP²',
    subtitle: '20 spherical triangles · 5 per vertex on S²',
    badge: 'Spherical',
    geometry: 'spherical',
    p: 3,
    q: 5,
    genus: 0,
    faceCount: 20,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 1, 2], h: [0, 1, 1, 0] },
  },
  {
    id: 'rp2-hemi-cube',
    name: 'Hemi-Cube {4,3}/2 (ℝP²)',
    schlafli: '{4,3}/2',
    category: 'Spherical & Projective ℝP²',
    subtitle: '3 colors on the Real Projective Plane · antipodal wrap',
    badge: 'Projective ℝP²',
    geometry: 'spherical',
    p: 4,
    q: 3,
    genus: 0,
    faceCount: 3,
    isProjective: true,
    spec: { kind: 'pgl', mod: 3, r: [0, 1, 1, 1], h: [0, 1, 1, 0] },
  },
  {
    id: 'rp2-hemi-octa',
    name: 'Hemi-Octahedron {3,4}/2 (ℝP²)',
    schlafli: '{3,4}/2',
    category: 'Spherical & Projective ℝP²',
    subtitle: '4 colors on the Real Projective Plane · antipodal wrap',
    badge: 'Projective ℝP²',
    geometry: 'spherical',
    p: 3,
    q: 4,
    genus: 0,
    faceCount: 4,
    isProjective: true,
    spec: { kind: 'pgl', mod: 3, r: [0, 1, 2, 1], h: [1, 0, 0, 2] },
  },
  {
    id: 'rp2-hemi-megaminx',
    name: 'Hemimegaminx {5,3}/2 (ℝP²)',
    schlafli: '{5,3}/2',
    category: 'Spherical & Projective ℝP²',
    subtitle: '6 pentagons on ℝP² · iconic MagicTile projective puzzle',
    badge: 'Iconic ℝP²',
    geometry: 'spherical',
    p: 5,
    q: 3,
    genus: 0,
    faceCount: 6,
    isProjective: true,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 1, 1], h: [1, 0, 0, 4] },
  },
  {
    id: 'rp2-hemi-icosa',
    name: 'Hemi-Icosahedron {3,5}/2 (ℝP²)',
    schlafli: '{3,5}/2',
    category: 'Spherical & Projective ℝP²',
    subtitle: '10 triangles on the Real Projective Plane · antipodal wrap',
    badge: 'Projective ℝP²',
    geometry: 'spherical',
    p: 3,
    q: 5,
    genus: 0,
    faceCount: 10,
    isProjective: true,
    spec: { kind: 'pgl', mod: 5, r: [0, 1, 1, 2], h: [0, 1, 1, 0] },
  },
];

export const MAGICTILE_PRESETS: MagicTilePreset[] = INTERNAL_PRESETS;

// ============================================================================
// Complex Numbers & Unified Möbius Isometries (PSU(1,1) for H², PSU(2) for S²)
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
 * Unified Möbius isometry:
 *   curv = -1 (Hyperbolic PSU(1,1)): f(z) = (a*z + b) / (+conj(b)*z + conj(a)), |a|^2 - |b|^2 = 1
 *   curv = +1 (Spherical PSU(2)):    f(z) = (a*z + b) / (-conj(b)*z + conj(a)), |a|^2 + |b|^2 = 1
 */
export interface Mobius {
  a: C2;
  b: C2;
}

export const MOBIUS_ID: Mobius = {
  a: { re: 1, im: 0 },
  b: { re: 0, im: 0 },
};

export function mobiusNormalize(m: Mobius, curv: -1 | 1 = -1): Mobius {
  const det = cAbsSq(m.a) + curv * cAbsSq(m.b);
  const s = 1 / Math.sqrt(Math.max(1e-12, det));
  return {
    a: { re: m.a.re * s, im: m.a.im * s },
    b: { re: m.b.re * s, im: m.b.im * s },
  };
}

export function mobiusApply(m: Mobius, z: C2, curv: -1 | 1 = -1): C2 {
  const num = cAdd(cMul(m.a, z), m.b);
  const cb = cConj(m.b);
  const den = cAdd(
    cMul({ re: -curv * cb.re, im: -curv * cb.im }, z),
    cConj(m.a),
  );
  return cDiv(num, den);
}

export function mobiusMul(m1: Mobius, m2: Mobius, curv: -1 | 1 = -1): Mobius {
  const b1cb2 = cMul(m1.b, cConj(m2.b));
  const a = cAdd(cMul(m1.a, m2.a), { re: -curv * b1cb2.re, im: -curv * b1cb2.im });
  const b = cAdd(cMul(m1.a, m2.b), cMul(m1.b, cConj(m2.a)));
  return mobiusNormalize({ a, b }, curv);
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

export function mobiusTranslate(w: C2, curv: -1 | 1 = -1): Mobius {
  let clamped = w;
  if (curv === -1) {
    const r2 = cAbsSq(w);
    if (r2 >= 0.995) {
      const k = 0.99 / Math.sqrt(r2);
      clamped = { re: w.re * k, im: w.im * k };
    }
  }
  const s = 1 / Math.sqrt(Math.max(1e-8, 1 + curv * cAbsSq(clamped)));
  return {
    a: { re: s, im: 0 },
    b: { re: clamped.re * s, im: clamped.im * s },
  };
}

export function mobiusHalfTurn(c: C2, curv: -1 | 1 = -1): Mobius {
  const s = 1 / Math.sqrt(Math.max(1e-8, 1 + curv * cAbsSq(c)));
  return {
    a: { re: 0, im: s },
    b: { re: c.im * s, im: -c.re * s },
  };
}

export interface Rigid2D {
  tx: number;
  ty: number;
  angle: number;
  /** Optional horizontal mirror flag for Klein bottle visualization */
  mirrorX?: boolean;
}

export function rigidApply(r: Rigid2D, z: C2): C2 {
  const zx = r.mirrorX ? -z.re : z.re;
  const c = Math.cos(r.angle);
  const s = Math.sin(r.angle);
  return {
    re: c * zx - s * z.im + r.tx,
    im: s * zx + c * z.im + r.ty,
  };
}

// ============================================================================
// Rich Distinct Color Palette (up to 60 crisp colors via golden-angle fallback)
// ============================================================================

const MAGIC_PALETTE: string[] = [
  '#f8fafc', '#ef4444', '#facc15', '#10b981', '#2563eb', '#f97316',
  '#c026d3', '#06b6d4', '#84cc16', '#8b5cf6', '#ec4899', '#14b8a6',
  '#f59e0b', '#3b82f6', '#fb7185', '#4ade80', '#a855f7', '#fbbf24',
  '#38bdf8', '#e11d48', '#22c55e', '#f472b6', '#6366f1', '#fde047',
  '#2dd4bf', '#fb923c', '#c4b5fd', '#bef264', '#67e8f9', '#fda4af',
];

function getMagicColor(i: number): string {
  if (i < MAGIC_PALETTE.length) return MAGIC_PALETTE[i];
  const hue = (i * 137.508) % 360;
  const light = 54 + ((i % 3) - 1) * 9;
  return `hsl(${Math.round(hue)}, 78%, ${light}%)`;
}

// ============================================================================
// Oriented Regular Map {p, q} Topology Builder
// ============================================================================

interface DartMap {
  p: number;
  q: number;
  faceCount: number;
  neighbor: { face: number; edge: number }[][];
}

type M2 = [number, number, number, number];

function mulM2(A: M2, B: M2, mod: number): M2 {
  return [
    (((A[0] * B[0] + A[1] * B[2]) % mod) + mod) % mod,
    (((A[0] * B[1] + A[1] * B[3]) % mod) + mod) % mod,
    (((A[2] * B[0] + A[3] * B[2]) % mod) + mod) % mod,
    (((A[2] * B[1] + A[3] * B[3]) % mod) + mod) % mod,
  ];
}

function keyPGL(A: M2, mod: number): string {
  for (let i = 0; i < 4; i++) {
    if (A[i] !== 0) {
      let inv = 1;
      for (let x = 1; x < mod; x++) {
        if ((A[i] * x) % mod === 1) {
          inv = x;
          break;
        }
      }
      return `${(A[0] * inv) % mod},${(A[1] * inv) % mod},${(A[2] * inv) % mod},${(A[3] * inv) % mod}`;
    }
  }
  return '0,0,0,0';
}

function buildDartMapFromGroup(
  p: number,
  q: number,
  spec: PGLSpec,
): DartMap {
  const { mod, r: genR, h: genH, kind } = spec;
  const idElem: M2 = [1, 0, 0, 1];
  const keyOf = (a: M2) => (kind === 'pgl' ? keyPGL(a, mod) : a.join(','));

  const seen = new Map<string, M2>();
  const elems: M2[] = [];
  const queue: M2[] = [idElem];
  seen.set(keyOf(idElem), idElem);
  elems.push(idElem);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const g of [genR, genH]) {
      const nxt = mulM2(cur, g, mod);
      const k = keyOf(nxt);
      if (!seen.has(k)) {
        seen.set(k, nxt);
        elems.push(nxt);
        queue.push(nxt);
      }
    }
  }

  const dartInfo = new Map<string, { face: number; edge: number }>();
  const faceReps: M2[] = [];

  for (const e of elems) {
    if (dartInfo.has(keyOf(e))) continue;
    const faceIdx = faceReps.length;
    faceReps.push(e);
    let cur = e;
    for (let edge = 0; edge < p; edge++) {
      dartInfo.set(keyOf(cur), { face: faceIdx, edge });
      cur = mulM2(cur, genR, mod);
    }
  }

  const faceCount = faceReps.length;
  const neighbor: { face: number; edge: number }[][] = [];

  for (let f = 0; f < faceCount; f++) {
    const row: { face: number; edge: number }[] = [];
    let cur = faceReps[f];
    for (let edge = 0; edge < p; edge++) {
      const across = mulM2(cur, genH, mod);
      const info = dartInfo.get(keyOf(across));
      if (!info) throw new Error(`Broken dart map at face ${f}, edge ${edge}`);
      row.push(info);
      cur = mulM2(cur, genR, mod);
    }
    neighbor.push(row);
  }

  return { p, q, faceCount, neighbor };
}

function buildTorusDartMap(spec: TorusSpec): DartMap {
  if (spec.kind === 'sq-torus' || spec.kind === 'sq-klein') {
    const nx = spec.nx;
    const ny = spec.ny ?? nx;
    const dx = [1, 0, -1, 0];
    const dy = [0, 1, 0, -1];
    const neighbor: { face: number; edge: number }[][] = [];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const row: { face: number; edge: number }[] = [];
        for (let e = 0; e < 4; e++) {
          let ni = i + dx[e];
          let nj = j + dy[e];
          if (spec.kind === 'sq-klein' && (nj < 0 || nj >= ny)) {
            // Klein bottle vertical wrap reverses horizontal coordinate i -> (nx - 1 - i)!
            ni = nx - 1 - ((ni % nx) + nx) % nx;
            nj = ((nj % ny) + ny) % ny;
          } else {
            ni = ((ni % nx) + nx) % nx;
            nj = ((nj % ny) + ny) % ny;
          }
          row.push({ face: nj * nx + ni, edge: (e + 2) % 4 });
        }
        neighbor.push(row);
      }
    }
    return { p: 4, q: 4, faceCount: nx * ny, neighbor };
  }

  if (spec.kind === 'hex-grid-torus') {
    const nx = spec.nx;
    const ny = spec.ny ?? nx;
    const dq = [1, 0, -1, -1, 0, 1];
    const dr = [0, 1, 1, 0, -1, -1];
    const neighbor: { face: number; edge: number }[][] = [];
    for (let r = 0; r < ny; r++) {
      for (let q = 0; q < nx; q++) {
        const row: { face: number; edge: number }[] = [];
        for (let e = 0; e < 6; e++) {
          const nq = ((q + dq[e]) % nx + nx) % nx;
          const nr = ((r + dr[e]) % ny + ny) % ny;
          row.push({ face: nr * nx + nq, edge: (e + 3) % 6 });
        }
        neighbor.push(row);
      }
    }
    return { p: 6, q: 3, faceCount: nx * ny, neighbor };
  }

  if (spec.kind === 'hex-torus') {
    const N = spec.nx;
    const w = spec.w ?? 3;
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

  // Triangular Torus {3, 6}: nx × ny parallelogram cells, each split into 2 triangles:
  // Up-triangle (2*(j*nx+i) + 0) and Down-triangle (2*(j*nx+i) + 1)
  // Up edges: 0=Bottom (meets Down at (i, j-1) edge 0), 1=Right (meets Down at (i, j) edge 1), 2=Left (meets Down at (i-1, j) edge 2)
  const nx = spec.nx;
  const ny = spec.ny ?? nx;
  const faceCount = 2 * nx * ny;
  const idxOf = (i: number, j: number, kind: 0 | 1) =>
    2 * ((((j % ny) + ny) % ny) * nx + (((i % nx) + nx) % nx)) + kind;
  const neighbor: { face: number; edge: number }[][] = new Array(faceCount);

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      // Up triangle (kind 0): edges 0=bottom, 1=right-slant, 2=left-slant (CCW)
      neighbor[idxOf(i, j, 0)] = [
        { face: idxOf(i, j - 1, 1), edge: 0 },
        { face: idxOf(i, j, 1), edge: 1 },
        { face: idxOf(i - 1, j, 1), edge: 2 },
      ];
      // Down triangle (kind 1): edges 0=top, 1=left-slant, 2=right-slant (CCW)
      neighbor[idxOf(i, j, 1)] = [
        { face: idxOf(i, j + 1, 0), edge: 0 },
        { face: idxOf(i, j, 0), edge: 1 },
        { face: idxOf(i + 1, j, 0), edge: 2 },
      ];
    }
  }
  return { p: 3, q: 6, faceCount, neighbor };
}

/**
 * Find exact antipodal face pairing on a spherical Platonic map S² (for ℝP² Hemi-solids!).
 * Two faces on S² are antipodal iff they are at maximum graph BFS distance from each other.
 */
function computeAntipodalPairs(dartMap: DartMap): number[] {
  const n = dartMap.faceCount;
  const pair = new Array<number>(n).fill(-1);
  for (let start = 0; start < n; start++) {
    const dist = new Array<number>(n).fill(-1);
    dist[start] = 0;
    const q = [start];
    let farthest = start;
    while (q.length > 0) {
      const u = q.shift()!;
      farthest = u;
      for (const nb of dartMap.neighbor[u]) {
        if (dist[nb.face] === -1) {
          dist[nb.face] = dist[u] + 1;
          q.push(nb.face);
        }
      }
    }
    pair[start] = farthest;
  }
  return pair;
}

// ============================================================================
// MagicTile State & Puzzle Engine
// ============================================================================

export interface MagicTileFaceState {
  center: number;
  edges: number[];
  corners: number[];
}

export interface MagicTileMove {
  face: number;
  dir: 1 | -1;
  notation: string;
  phaseLabel?: string;
}

export interface VisibleHyperTile {
  id: number;
  /** Underlying map face index (0..dartMap.faceCount-1) */
  face: number;
  /** Display color/quotient group ID (matches face unless RP2 antipodal quotient!) */
  quotientFace: number;
  edgeOffset: number;
  mobius: Mobius;
  rigid: Rigid2D;
  center: C2;
}

export class MagicTileEngine {
  readonly preset: MagicTilePreset;
  readonly internalPreset: InternalPreset;
  readonly p: number;
  readonly q: number;
  readonly curvature: -1 | 0 | 1;
  readonly mapFaceCount: number;
  /** Number of distinct colors / logical faces (mapFaceCount / 2 for ℝP² Hemi-solids) */
  readonly faceCount: number;
  readonly dartMap: DartMap;
  readonly colors: string[];
  /** Maps underlying S² face -> antipodal partner face (only for ℝP² projective presets) */
  readonly antipodalOf: number[] | null;
  /** Maps underlying face -> logical color/quotient face ID */
  readonly faceToQuotient: number[];

  readonly tileVertexRadius: number;
  readonly tileNeighborDist: number;
  readonly edgeHalfTurns: Mobius[];

  faces: MagicTileFaceState[] = [];

  constructor(presetId: MagicTilePresetId) {
    const found = INTERNAL_PRESETS.find((p) => p.id === presetId) ?? INTERNAL_PRESETS[0];
    this.preset = found;
    this.internalPreset = found;
    const mapSpec = found.spec;
    this.dartMap =
      'mod' in mapSpec
        ? buildDartMapFromGroup(found.p, found.q, mapSpec)
        : buildTorusDartMap(mapSpec);

    this.p = this.dartMap.p;
    this.q = this.dartMap.q;
    this.mapFaceCount = this.dartMap.faceCount;
    this.curvature =
      found.geometry === 'hyperbolic' ? -1 : found.geometry === 'spherical' ? 1 : 0;

    if (found.isProjective) {
      this.antipodalOf = computeAntipodalPairs(this.dartMap);
      const qMap = new Array<number>(this.mapFaceCount).fill(-1);
      let nextQ = 0;
      for (let f = 0; f < this.mapFaceCount; f++) {
        if (qMap[f] !== -1) continue;
        const opp = this.antipodalOf[f];
        qMap[f] = nextQ;
        qMap[opp] = nextQ;
        nextQ++;
      }
      this.faceToQuotient = qMap;
      this.faceCount = nextQ;
    } else {
      this.antipodalOf = null;
      this.faceToQuotient = Array.from({ length: this.mapFaceCount }, (_, i) => i);
      this.faceCount = this.mapFaceCount;
    }

    this.colors = Array.from({ length: this.faceCount }, (_, i) => getMagicColor(i));

    if (this.curvature === -1) {
      const alpha = Math.PI / this.q;
      const beta = Math.PI / this.p;
      this.tileVertexRadius = Math.sqrt(Math.cos(alpha + beta) / Math.cos(alpha - beta));
      const D = (1 + this.tileVertexRadius * this.tileVertexRadius) / (2 * this.tileVertexRadius * Math.cos(beta));
      this.tileNeighborDist = 1 / D;
      this.edgeHalfTurns = Array.from({ length: this.p }, (_, e) => {
        const phi = ((2 * e + 1) * Math.PI) / this.p;
        return mobiusHalfTurn(
          { re: this.tileNeighborDist * Math.cos(phi), im: this.tileNeighborDist * Math.sin(phi) },
          -1,
        );
      });
    } else if (this.curvature === 1) {
      const alpha = Math.PI / this.q;
      const beta = Math.PI / this.p;
      this.tileVertexRadius = Math.sqrt(-Math.cos(alpha + beta) / Math.cos(alpha - beta));
      this.tileNeighborDist =
        (2 * this.tileVertexRadius * Math.cos(beta)) /
        Math.max(1e-6, 1 - this.tileVertexRadius * this.tileVertexRadius);
      this.edgeHalfTurns = Array.from({ length: this.p }, (_, e) => {
        const phi = ((2 * e + 1) * Math.PI) / this.p;
        return mobiusHalfTurn(
          { re: this.tileNeighborDist * Math.cos(phi), im: this.tileNeighborDist * Math.sin(phi) },
          1,
        );
      });
    } else {
      this.tileVertexRadius = 0.5;
      this.tileNeighborDist = 1.0;
      this.edgeHalfTurns = [];
    }

    this.reset();
  }

  reset(): void {
    this.faces = Array.from({ length: this.mapFaceCount }, (_, f) => {
      const c = this.faceToQuotient[f];
      return {
        center: c,
        edges: new Array<number>(this.p).fill(c),
        corners: new Array<number>(this.p).fill(c),
      };
    });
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
    const qf = this.faceToQuotient[face] ?? face;
    return {
      face,
      dir,
      notation: `F${qf + 1} ${sign}${deg}°`,
      phaseLabel,
    };
  }

  invertMove(move: MagicTileMove): MagicTileMove {
    return this.makeMove(move.face, move.dir === 1 ? -1 : 1);
  }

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

  private applySingleFaceTwist(f: number, dir: 1 | -1): void {
    const p = this.p;
    const shift = dir === 1 ? 1 : p - 1;
    const snapEdges = this.faces.map((fs) => fs.edges.slice());
    const snapCorners = this.faces.map((fs) => fs.corners.slice());

    for (let e = 0; e < p; e++) {
      const dst = (e + shift) % p;
      this.faces[f].edges[dst] = snapEdges[f][e];
      this.faces[f].corners[dst] = snapCorners[f][e];
    }

    const nbrs = this.dartMap.neighbor[f];
    for (let e = 0; e < p; e++) {
      const srcN = nbrs[e];
      const dstN = nbrs[(e + shift) % p];
      this.faces[dstN.face].edges[dstN.edge] = snapEdges[srcN.face][srcN.edge];
    }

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
  }

  applyMove(move: MagicTileMove): boolean {
    const f = move.face;
    if (f < 0 || f >= this.mapFaceCount) return false;
    this.applySingleFaceTwist(f, move.dir);
    // On Real Projective Plane ℝP², twisting face f simultaneously twists its antipodal twin
    // in the OPPOSITE orientation (antipodal map x -> -x on S² is orientation-reversing!)
    if (this.antipodalOf) {
      const opp = this.antipodalOf[f];
      if (opp !== f && opp >= 0) {
        this.applySingleFaceTwist(opp, move.dir === 1 ? -1 : 1);
      }
    }
    return true;
  }

  isSolved(): boolean {
    for (let f = 0; f < this.mapFaceCount; f++) {
      const fs = this.faces[f];
      const c = fs.center;
      for (let e = 0; e < this.p; e++) {
        if (fs.edges[e] !== c || fs.corners[e] !== c) return false;
      }
    }
    return true;
  }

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

  generateScramble(customCount?: number): MagicTileMove[] {
    const count =
      customCount ??
      Math.min(
        140,
        Math.max(24, Math.round(16 + this.faceCount * 2.5 + Math.max(0, this.p - 3) * 2.5)),
      );
    const moves: MagicTileMove[] = [];
    const usage = new Array<number>(this.faceCount).fill(0);
    // Pick one representative underlying face per quotient face
    const repForQuotient = new Array<number>(this.faceCount).fill(0);
    for (let f = this.mapFaceCount - 1; f >= 0; f--) {
      repForQuotient[this.faceToQuotient[f]] = f;
    }
    let lastQ = -1;
    let prevQ = -1;

    for (let step = 0; step < count; step++) {
      const phaseLabel =
        step < Math.round(count * 0.55)
          ? 'Phase 1/2 · Surface Coverage'
          : 'Phase 2/2 · Deep Mixing';
      const cands: { qf: number; w: number }[] = [];
      for (let qf = 0; qf < this.faceCount; qf++) {
        if (qf === lastQ && this.faceCount > 1) continue;
        const oscPenalty = qf === prevQ && this.faceCount > 2 ? 0.5 : 1.0;
        cands.push({ qf, w: oscPenalty / (1 + usage[qf] * 1.2) });
      }
      const totalW = cands.reduce((s, c) => s + c.w, 0);
      let r = Math.random() * totalW;
      let chosenQ = cands[0].qf;
      for (const c of cands) {
        r -= c.w;
        if (r <= 0) {
          chosenQ = c.qf;
          break;
        }
      }
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      moves.push(this.makeMove(repForQuotient[chosenQ], dir, phaseLabel));
      usage[chosenQ]++;
      prevQ = lastQ;
      lastQ = chosenQ;
    }
    return moves;
  }

  /**
   * Expand visible cover tiles for Hyperbolic (H²), Spherical (S²), or Euclidean (T² / K²).
   */
  buildCover(
    maxRadius = 0.982,
    maxTiles = 240,
    rootFace = 0,
    rootEdgeOffset = 0,
  ): VisibleHyperTile[] {
    if (this.curvature === -1) {
      return this.buildCurvedCover(-1, maxRadius, maxTiles, rootFace, rootEdgeOffset);
    }
    if (this.curvature === 1) {
      return this.buildCurvedCover(1, 50, this.mapFaceCount, rootFace, rootEdgeOffset);
    }
    return this.buildEuclideanCover(4);
  }

  private buildCurvedCover(
    curv: -1 | 1,
    maxRadius: number,
    maxTiles: number,
    rootFace: number,
    rootEdgeOffset: number,
  ): VisibleHyperTile[] {
    const p = this.p;
    const out: VisibleHyperTile[] = [];
    const visited = new Set<string>();

    // For S² (curv = +1), deduplicate by logical face index (since S² has finite exact faces!)
    // For H² (curv = -1), deduplicate by quantized Poincaré disk center coordinates!
    const quantKey = (face: number, c: C2) =>
      curv === 1 ? `f:${face}` : `${Math.round(c.re * 900)},${Math.round(c.im * 900)}`;

    const root: VisibleHyperTile = {
      id: 0,
      face: rootFace,
      quotientFace: this.faceToQuotient[rootFace],
      edgeOffset: rootEdgeOffset,
      mobius: MOBIUS_ID,
      rigid: { tx: 0, ty: 0, angle: 0 },
      center: { re: 0, im: 0 },
    };
    visited.add(quantKey(root.face, root.center));
    out.push(root);

    let head = 0;
    while (head < out.length && out.length < maxTiles) {
      const cur = out[head++];
      for (let physE = 0; physE < p; physE++) {
        if (out.length >= maxTiles) break;
        const nextMob = mobiusMul(cur.mobius, this.edgeHalfTurns[physE], curv);
        const nextCenter = mobiusApply(nextMob, { re: 0, im: 0 }, curv);
        if (curv === -1 && cAbs(nextCenter) > maxRadius) continue;

        const logE = (physE + cur.edgeOffset) % p;
        const across = this.dartMap.neighbor[cur.face][logE];
        const key = quantKey(across.face, nextCenter);
        if (visited.has(key)) continue;
        visited.add(key);

        const nextEdgeOffset = (((across.edge - physE) % p) + p) % p;
        out.push({
          id: out.length,
          face: across.face,
          quotientFace: this.faceToQuotient[across.face],
          edgeOffset: nextEdgeOffset,
          mobius: nextMob,
          rigid: { tx: 0, ty: 0, angle: 0 },
          center: nextCenter,
        });
      }
    }

    return out;
  }

  buildEuclideanCover(gridRadius = 4): VisibleHyperTile[] {
    if (this.curvature !== 0) return [];
    const spec = this.internalPreset.spec as TorusSpec;
    const out: VisibleHyperTile[] = [];

    if (spec.kind === 'sq-torus' || spec.kind === 'sq-klein') {
      const nx = spec.nx;
      const ny = spec.ny ?? nx;
      for (let j = -gridRadius; j <= gridRadius; j++) {
        const wrapY = Math.floor(j / ny);
        const flipped = spec.kind === 'sq-klein' && (Math.abs(wrapY) % 2 === 1);
        const fj = ((j % ny) + ny) % ny;
        for (let i = -gridRadius; i <= gridRadius; i++) {
          let fi = ((i % nx) + nx) % nx;
          if (flipped) fi = nx - 1 - fi;
          const face = fj * nx + fi;
          out.push({
            id: out.length,
            face,
            quotientFace: face,
            edgeOffset: 0,
            mobius: MOBIUS_ID,
            rigid: { tx: i, ty: j, angle: 0, mirrorX: flipped },
            center: { re: i, im: j },
          });
        }
      }
      return out;
    }

    if (spec.kind === 'hex-grid-torus') {
      const nx = spec.nx;
      const ny = spec.ny ?? nx;
      const sqrt3_2 = Math.sqrt(3) / 2;
      for (let r = -gridRadius; r <= gridRadius; r++) {
        const fr = ((r % ny) + ny) % ny;
        for (let q = -gridRadius; q <= gridRadius; q++) {
          const tx = q + r * 0.5;
          const ty = r * sqrt3_2;
          if (Math.hypot(tx, ty) > gridRadius * 1.08) continue;
          const fq = ((q % nx) + nx) % nx;
          const face = fr * nx + fq;
          out.push({
            id: out.length,
            face,
            quotientFace: face,
            edgeOffset: 0,
            mobius: MOBIUS_ID,
            rigid: { tx, ty, angle: 0 },
            center: { re: tx, im: ty },
          });
        }
      }
      return out;
    }

    if (spec.kind === 'hex-torus') {
      const N = spec.nx;
      const w = spec.w ?? 3;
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
            quotientFace: face,
            edgeOffset: 0,
            mobius: MOBIUS_ID,
            rigid: { tx, ty, angle: 0 },
            center: { re: tx, im: ty },
          });
        }
      }
      return out;
    }

    // Triangular Torus {3, 6}
    const nx = spec.nx;
    const ny = spec.ny ?? nx;
    const h = Math.sqrt(3) / 2;
    const rad = Math.min(gridRadius, 4);
    for (let j = -rad; j <= rad; j++) {
      const fj = ((j % ny) + ny) % ny;
      for (let i = -rad; i <= rad; i++) {
        const fi = ((i % nx) + nx) % nx;
        const bx = i + j * 0.5;
        const by = j * h;
        if (Math.hypot(bx, by) > rad * 1.15) continue;

        // Up-triangle (centroid at (bx + 0.5, by + h/3))
        const fUp = 2 * (fj * nx + fi);
        out.push({
          id: out.length,
          face: fUp,
          quotientFace: fUp,
          edgeOffset: 0,
          mobius: MOBIUS_ID,
          rigid: { tx: bx + 0.5, ty: by + h / 3, angle: 0 },
          center: { re: bx + 0.5, im: by + h / 3 },
        });
        // Down-triangle (rotated 180°, centroid at (bx + 1.0, by + 2*h/3))
        const fDown = fUp + 1;
        out.push({
          id: out.length,
          face: fDown,
          quotientFace: fDown,
          edgeOffset: 0,
          mobius: MOBIUS_ID,
          rigid: { tx: bx + 1.0, ty: by + (2 * h) / 3, angle: Math.PI },
          center: { re: bx + 1.0, im: by + (2 * h) / 3 },
        });
      }
    }
    return out;
  }

  // Backward-compatible alias
  buildHyperbolicCover(maxRadius = 0.982, maxTiles = 240, rootFace = 0, rootEdgeOffset = 0): VisibleHyperTile[] {
    return this.buildCover(maxRadius, maxTiles, rootFace, rootEdgeOffset);
  }
}
