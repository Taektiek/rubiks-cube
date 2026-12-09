import {
  PCubesRawAxis,
  PCubesRawFace,
  PCubesRawPart,
  PCubesRawPuzzle,
} from './pcubesEngine';

export type V3 = [number, number, number];
export interface ColoredFace {
  verts: V3[];
  color: string | null;
}

export interface CutPlane {
  nx: number;
  ny: number;
  nz: number;
  d: number; // plane equation n·p = d
}

const INF = 1000;
const EPS = 1e-6;

export const PALETTE_12 = [
  '#f4f6f8', // White
  '#ffd500', // Yellow
  '#009b48', // Green
  '#0046ad', // Blue
  '#b71234', // Red
  '#ff5800', // Orange
  '#9333ea', // Purple
  '#06b6d4', // Cyan
  '#ec4899', // Pink
  '#84cc16', // Lime
  '#f59e0b', // Amber
  '#64748b', // Slate
];

export function dot3(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function norm3(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * Clip a colored convex polyhedron by half-space n·p <= d (keepSide = -1)
 * or n·p >= d (keepSide = +1). Returns null if empty/degenerate.
 */
export function clipColoredPoly(
  faces: ColoredFace[],
  plane: CutPlane,
  keepSide: -1 | 1,
): ColoredFace[] | null {
  const s = keepSide === -1 ? 1 : -1;
  const nx = plane.nx * s;
  const ny = plane.ny * s;
  const nz = plane.nz * s;
  const c = plane.d * s;

  const dist = (p: V3) => nx * p[0] + ny * p[1] + nz * p[2] - c;

  let hasInside = false;
  let hasOutside = false;
  for (const f of faces) {
    for (const p of f.verts) {
      const d = dist(p);
      if (d < -EPS) hasInside = true;
      else if (d > EPS) hasOutside = true;
    }
  }
  if (!hasInside) return null;
  if (!hasOutside) return faces;

  const newFaces: ColoredFace[] = [];
  const cutPts: V3[] = [];

  for (const f of faces) {
    const poly = f.verts;
    const n = poly.length;
    const out: V3[] = [];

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
        if (!cutPts.some((q) => Math.hypot(q[0] - inter[0], q[1] - inter[1], q[2] - inter[2]) < 1e-4)) {
          cutPts.push(inter);
        }
      } else if (Math.abs(da) <= EPS) {
        if (!cutPts.some((q) => Math.hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2]) < 1e-4)) {
          cutPts.push(a);
        }
      }
    }

    const cleaned: V3[] = [];
    for (const p of out) {
      const prev = cleaned[cleaned.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) > 1e-5) {
        cleaned.push(p);
      }
    }
    if (cleaned.length > 1) {
      const f0 = cleaned[0];
      const fl = cleaned[cleaned.length - 1];
      if (Math.hypot(f0[0] - fl[0], f0[1] - fl[1], f0[2] - fl[2]) < 1e-5) {
        cleaned.pop();
      }
    }
    if (cleaned.length >= 3) {
      newFaces.push({ verts: cleaned, color: f.color });
    }
  }

  // Build cap polygon on the cut plane
  if (cutPts.length >= 3) {
    const cx = cutPts.reduce((acc, p) => acc + p[0], 0) / cutPts.length;
    const cy = cutPts.reduce((acc, p) => acc + p[1], 0) / cutPts.length;
    const cz = cutPts.reduce((acc, p) => acc + p[2], 0) / cutPts.length;
    const ref: V3 = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const ux = ref[1] * nz - ref[2] * ny;
    const uy = ref[2] * nx - ref[0] * nz;
    const uz = ref[0] * ny - ref[1] * nx;
    const ul = Math.hypot(ux, uy, uz) || 1;
    const u: V3 = [ux / ul, uy / ul, uz / ul];
    const v: V3 = [ny * u[2] - nz * u[1], nz * u[0] - nx * u[2], nx * u[1] - ny * u[0]];

    cutPts.sort((a, b) => {
      const ax = (a[0] - cx) * u[0] + (a[1] - cy) * u[1] + (a[2] - cz) * u[2];
      const ay = (a[0] - cx) * v[0] + (a[1] - cy) * v[1] + (a[2] - cz) * v[2];
      const bx = (b[0] - cx) * u[0] + (b[1] - cy) * u[1] + (b[2] - cz) * u[2];
      const by = (b[0] - cx) * v[0] + (b[1] - cy) * v[1] + (b[2] - cz) * v[2];
      return Math.atan2(ay, ax) - Math.atan2(by, bx);
    });
    newFaces.push({ verts: cutPts, color: null });
  }

  return newFaces.length >= 4 ? newFaces : null;
}

/**
 * Create a colored base convex polyhedron by intersecting half-spaces n_i · p <= d_i
 * starting from a large bounding box.
 */
export function buildPolyhedronFromHalfSpaces(
  planes: { normal: V3; dist: number; color: string }[],
): ColoredFace[] {
  const M = 4.0;
  let faces: ColoredFace[] = [
    { verts: [[M, -M, M], [M, -M, -M], [M, M, -M], [M, M, M]], color: null },
    { verts: [[-M, -M, -M], [-M, -M, M], [-M, M, M], [-M, M, -M]], color: null },
    { verts: [[-M, M, M], [M, M, M], [M, M, -M], [-M, M, -M]], color: null },
    { verts: [[-M, -M, -M], [M, -M, -M], [M, -M, M], [-M, -M, M]], color: null },
    { verts: [[-M, -M, M], [M, -M, M], [M, M, M], [-M, M, M]], color: null },
    { verts: [[M, -M, -M], [-M, -M, -M], [-M, M, -M], [M, M, -M]], color: null },
  ];

  for (const pl of planes) {
    const n = norm3(pl.normal);
    const next = clipColoredPoly(faces, { nx: n[0], ny: n[1], nz: n[2], d: pl.dist }, -1);
    if (!next) return [];
    // Color the newly created cap face (last face if its vertices all lie on the cut plane)
    const cap = next[next.length - 1];
    if (cap && cap.verts.every((pt) => Math.abs(dot3(pt, n) - pl.dist) < 1e-3)) {
      cap.color = pl.color;
    }
    faces = next;
  }
  return faces;
}

/**
 * Split a list of colored convex polyhedra by a series of cut planes and discard purely internal gray pieces.
 */
function splitByAxesAndExport(
  basePoly: ColoredFace[],
  axisSpecs: {
    norm: V3;
    distances: number[]; // ascending cut plane distances along norm
    stepAngle: number;   // atomic turn angle (e.g., Pi/2, 2*Pi/3, 2*Pi/5, Pi)
  }[],
  meta: { name: string; category: string },
): PCubesRawPuzzle {
  let pieces: ColoredFace[][] = [basePoly];

  for (const ax of axisSpecs) {
    const n = norm3(ax.norm);
    for (const d of ax.distances) {
      const nextPieces: ColoredFace[][] = [];
      for (const poly of pieces) {
        const neg = clipColoredPoly(poly, { nx: n[0], ny: n[1], nz: n[2], d }, -1);
        const pos = clipColoredPoly(poly, { nx: n[0], ny: n[1], nz: n[2], d }, 1);
        if (neg) nextPieces.push(neg);
        if (pos) nextPieces.push(pos);
      }
      pieces = nextPieces;
    }
  }

  // Filter out purely internal gray pieces (keep only visible exterior pieces with >= 1 colored face!)
  const visible = pieces.filter((poly) => poly.some((f) => f.color !== null));

  const rawParts: PCubesRawPart[] = visible.map((poly, idx) => {
    const verts: V3[] = [];
    const findOrAdd = (p: V3): number => {
      for (let i = 0; i < verts.length; i++) {
        if (Math.hypot(verts[i][0] - p[0], verts[i][1] - p[1], verts[i][2] - p[2]) < 1e-4) {
          return i;
        }
      }
      verts.push(p);
      return verts.length - 1;
    };

    const faces: PCubesRawFace[] = poly.map((f) => ({
      i: f.verts.map(findOrAdd),
      c: f.color,
    }));

    const flatV: number[] = [];
    for (const v of verts) flatV.push(v[0], v[1], v[2]);

    return { id: idx, v: flatV, f: faces };
  });

  const rawAxes: PCubesRawAxis[] = axisSpecs.map((ax) => {
    const n = norm3(ax.norm);
    const dists = [...ax.distances].sort((a, b) => a - b);
    const angles: number[] = [];
    const steps = Math.max(2, Math.round((Math.PI * 2) / ax.stepAngle));
    for (let k = 1; k < steps; k++) {
      angles.push((k * Math.PI * 2) / steps);
    }

    const layers = [];
    for (let i = 0; i <= dists.length; i++) {
      layers.push({
        from: i === 0 ? -INF : dists[i - 1],
        to: i === dists.length ? INF : dists[i],
        fixed: false,
        angle: 0,
        minAngle: -1e6,
        maxAngle: 1e6,
        angles,
      });
    }

    return {
      base: [0, 0, 0],
      norm: n,
      enabled: true,
      turnAxesWithLayer: -1,
      turnAxesWithPartNo: -1,
      connected: [],
      layers,
    };
  });

  return {
    ok: true,
    name: meta.name,
    menu: `3D Lab\\${meta.category}\\${meta.name}`,
    inventor: 'Cubix 3D Lab',
    checkSolvedProc: 0,
    axes: rawAxes,
    parts: rawParts,
  };
}

function linspaceCuts(minVal: number, maxVal: number, layers: number): number[] {
  const cuts: number[] = [];
  for (let i = 1; i < layers; i++) {
    cuts.push(minVal + ((maxVal - minVal) * i) / layers);
  }
  return cuts;
}

// ============================================================================
// Public Parametric 3D Puzzle Generators
// ============================================================================

export type ProceduralKind =
  | 'cuboid'
  | 'prism'
  | 'tetrahedron'
  | 'octahedron'
  | 'dodecahedron'
  | 'skewb'
  | 'sphere';

export interface ProceduralParams {
  kind: ProceduralKind;
  // Cuboid A×B×C
  cuboidA: number;
  cuboidB: number;
  cuboidC: number;
  cuboidShapeshift: boolean;
  // Prism
  prismSides: number;
  prismLayers: number;
  // Platonic / Sphere layers
  layers: number;
  // Cut depth ratio (0.25 .. 0.85) for dodecahedron / skewb / tetra
  cutDepth: number;
  // Skewb / Vertex / Edge variant
  modVariant: 'skewb' | 'dino' | 'helicopter';
  // Sphere symmetry
  sphereSymmetry: 'cubic' | 'octahedral' | 'dodecahedral';
}

export const DEFAULT_PROCEDURAL_PARAMS: ProceduralParams = {
  kind: 'cuboid',
  cuboidA: 3,
  cuboidB: 3,
  cuboidC: 5,
  cuboidShapeshift: true,
  prismSides: 6,
  prismLayers: 3,
  layers: 3,
  cutDepth: 0.62,
  modVariant: 'skewb',
  sphereSymmetry: 'cubic',
};

export function generateProcedural3DPuzzle(params: ProceduralParams): PCubesRawPuzzle {
  switch (params.kind) {
    case 'cuboid': {
      const a = Math.max(1, Math.min(32, Math.round(params.cuboidA)));
      const b = Math.max(1, Math.min(32, Math.round(params.cuboidB)));
      const c = Math.max(1, Math.min(32, Math.round(params.cuboidC)));
      const maxDim = Math.max(a, b, c);
      const hx = a / maxDim;
      const hy = b / maxDim;
      const hz = c / maxDim;

      const xStep = params.cuboidShapeshift || b === c ? Math.PI / 2 : Math.PI;
      const yStep = params.cuboidShapeshift || a === c ? Math.PI / 2 : Math.PI;
      const zStep = params.cuboidShapeshift || a === b ? Math.PI / 2 : Math.PI;

      const axisSpecs: { norm: V3; distances: number[]; stepAngle: number }[] = [];
      if (a > 1) axisSpecs.push({ norm: [1, 0, 0], distances: linspaceCuts(-hx, hx, a), stepAngle: xStep });
      if (b > 1) axisSpecs.push({ norm: [0, 1, 0], distances: linspaceCuts(-hy, hy, b), stepAngle: yStep });
      if (c > 1) axisSpecs.push({ norm: [0, 0, 1], distances: linspaceCuts(-hz, hz, c), stepAngle: zStep });

      // Direct O(AB + BC + CA) outer-shell cuboid builder (instant even at 32×32×32!)
      const dx = (2 * hx) / a;
      const dy = (2 * hy) / b;
      const dz = (2 * hz) / c;
      const rawParts: PCubesRawPart[] = [];
      let id = 0;

      for (let ix = 0; ix < a; ix++) {
        const isMinX = ix === 0;
        const isMaxX = ix === a - 1;
        const x0 = -hx + ix * dx;
        const x1 = x0 + dx;
        for (let iy = 0; iy < b; iy++) {
          const isMinY = iy === 0;
          const isMaxY = iy === b - 1;
          const y0 = -hy + iy * dy;
          const y1 = y0 + dy;
          for (let iz = 0; iz < c; iz++) {
            const isMinZ = iz === 0;
            const isMaxZ = iz === c - 1;
            if (!isMinX && !isMaxX && !isMinY && !isMaxY && !isMinZ && !isMaxZ) {
              continue;
            }
            const z0 = -hz + iz * dz;
            const z1 = z0 + dz;
            rawParts.push({
              id: id++,
              v: [
                x0, y0, z0,
                x1, y0, z0,
                x1, y1, z0,
                x0, y1, z0,
                x0, y0, z1,
                x1, y0, z1,
                x1, y1, z1,
                x0, y1, z1,
              ],
              f: [
                { i: [1, 2, 6, 5], c: isMaxX ? PALETTE_12[4] : '' },
                { i: [0, 4, 7, 3], c: isMinX ? PALETTE_12[5] : '' },
                { i: [3, 7, 6, 2], c: isMaxY ? PALETTE_12[0] : '' },
                { i: [0, 1, 5, 4], c: isMinY ? PALETTE_12[1] : '' },
                { i: [4, 5, 6, 7], c: isMaxZ ? PALETTE_12[2] : '' },
                { i: [0, 3, 2, 1], c: isMinZ ? PALETTE_12[3] : '' },
              ],
            });
          }
        }
      }

      const INF = 1e6;
      const rawAxes: PCubesRawAxis[] = axisSpecs.map((ax) => {
        const n = norm3(ax.norm);
        const dists = [...ax.distances].sort((p, q) => p - q);
        const angles: number[] = [];
        const steps = Math.max(2, Math.round((Math.PI * 2) / ax.stepAngle));
        for (let k = 1; k < steps; k++) {
          angles.push((k * Math.PI * 2) / steps);
        }
        const layers = [];
        for (let i = 0; i <= dists.length; i++) {
          layers.push({
            from: i === 0 ? -INF : dists[i - 1],
            to: i === dists.length ? INF : dists[i],
            fixed: false,
            angle: 0,
            minAngle: -1e6,
            maxAngle: 1e6,
            angles,
          });
        }
        return {
          base: [0, 0, 0],
          norm: n,
          enabled: true,
          turnAxesWithLayer: -1,
          turnAxesWithPartNo: -1,
          connected: [],
          layers,
        };
      });

      const title =
        a === b && b === c
          ? `${a}×${b}×${c} Cube`
          : `${a}×${b}×${c} ${params.cuboidShapeshift ? 'Shapeshift ' : ''}Cuboid`;

      return {
        ok: true,
        name: title,
        menu: `3D Lab\\Cuboid Generator\\${title}`,
        inventor: 'Cubix 3D Lab',
        checkSolvedProc: 0,
        axes: rawAxes,
        parts: rawParts,
      };
    }

    case 'prism': {
      const n = Math.max(3, Math.min(10, Math.round(params.prismSides)));
      const L = Math.max(2, Math.min(5, Math.round(params.prismLayers)));
      const h = 0.78;
      const planes: { normal: V3; dist: number; color: string }[] = [
        { normal: [0, 1, 0], dist: h, color: PALETTE_12[0] },
        { normal: [0, -1, 0], dist: h, color: PALETTE_12[1] },
      ];
      const sideNormals: V3[] = [];
      for (let i = 0; i < n; i++) {
        const ang = (i * Math.PI * 2) / n;
        const nv: V3 = [Math.cos(ang), 0, Math.sin(ang)];
        sideNormals.push(nv);
        planes.push({ normal: nv, dist: 1.0, color: PALETTE_12[2 + (i % 10)] });
      }
      const base = buildPolyhedronFromHalfSpaces(planes);

      const axes: { norm: V3; distances: number[]; stepAngle: number }[] = [
        { norm: [0, 1, 0], distances: linspaceCuts(-h, h, L), stepAngle: (Math.PI * 2) / n },
      ];

      // Side face axes: pair antipodal sides when N is even, individual when N is odd
      const cutDist = Math.max(0.32, 1.0 - 0.45 * Math.cos(Math.PI / n));
      if (n % 2 === 0) {
        for (let i = 0; i < n / 2; i++) {
          axes.push({
            norm: sideNormals[i],
            distances: [-cutDist, cutDist],
            stepAngle: n === 4 ? Math.PI / 2 : Math.PI,
          });
        }
      } else {
        for (let i = 0; i < n; i++) {
          axes.push({
            norm: sideNormals[i],
            distances: [cutDist],
            stepAngle: Math.PI,
          });
        }
      }

      return splitByAxesAndExport(base, axes, {
        name: `${n}-gon ${L}-Layer Prism`,
        category: 'Prism Generator',
      });
    }

    case 'tetrahedron': {
      const L = Math.max(2, Math.min(5, Math.round(params.layers)));
      const normals: V3[] = [
        norm3([1, 1, 1]),
        norm3([1, -1, -1]),
        norm3([-1, 1, -1]),
        norm3([-1, -1, 1]),
      ];
      const base = buildPolyhedronFromHalfSpaces(
        normals.map((n, i) => ({ normal: n, dist: 0.65, color: PALETTE_12[i + 1] })),
      );
      // Regular tetrahedron vertices lie at projection -1.95 (opposite apex) to +0.65 (face)
      const axes = normals.map((n) => ({
        norm: n,
        distances: linspaceCuts(-1.95, 0.65, L),
        stepAngle: (Math.PI * 2) / 3,
      }));
      return splitByAxesAndExport(base, axes, {
        name: `${L}-Layer Pyraminx`,
        category: 'Platonic Generator',
      });
    }

    case 'octahedron': {
      const L = Math.max(2, Math.min(4, Math.round(params.layers)));
      const allNormals: V3[] = [];
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            allNormals.push(norm3([sx, sy, sz]));
          }
        }
      }
      const base = buildPolyhedronFromHalfSpaces(
        allNormals.map((n, i) => ({ normal: n, dist: 0.85, color: PALETTE_12[i] })),
      );
      const axisNormals: V3[] = [
        norm3([1, 1, 1]),
        norm3([1, 1, -1]),
        norm3([1, -1, 1]),
        norm3([-1, 1, 1]),
      ];
      const axes = axisNormals.map((n) => ({
        norm: n,
        distances: linspaceCuts(-0.85, 0.85, L),
        stepAngle: (Math.PI * 2) / 3,
      }));
      return splitByAxesAndExport(base, axes, {
        name: `${L}-Layer Face-Turning Octahedron`,
        category: 'Platonic Generator',
      });
    }

    case 'dodecahedron': {
      const phi = (1 + Math.sqrt(5)) / 2;
      const halfPairs: V3[] = [
        norm3([0, 1, phi]),
        norm3([0, -1, phi]),
        norm3([1, phi, 0]),
        norm3([-1, phi, 0]),
        norm3([phi, 0, 1]),
        norm3([phi, 0, -1]),
      ];
      const allNormals: V3[] = [];
      for (const n of halfPairs) {
        allNormals.push(n);
        allNormals.push([-n[0], -n[1], -n[2]]);
      }
      const base = buildPolyhedronFromHalfSpaces(
        allNormals.map((n, i) => ({ normal: n, dist: 1.0, color: PALETTE_12[i % 12] })),
      );

      // Cut depth slider controls Megaminx (0.62) -> Pyraminx Crystal deep cut (0.36) -> Kilominx (0.76)!
      const d = Math.max(0.32, Math.min(0.84, params.cutDepth));
      const isDeep = d < 0.5;
      const L = Math.max(2, Math.min(3, Math.round(params.layers)));
      const cuts = L === 3 ? [-d, -(d + 1) * 0.5, (d + 1) * 0.5, d] : [-d, d];

      const axes = halfPairs.map((n) => ({
        norm: n,
        distances: cuts,
        stepAngle: (Math.PI * 2) / 5,
      }));

      const title =
        L === 3
          ? 'Gigaminx-Style 3-Layer Dodecahedron'
          : isDeep
            ? `Deep-Cut Starminx (${d.toFixed(2)})`
            : `Custom Megaminx (${d.toFixed(2)})`;

      return splitByAxesAndExport(base, axes, {
        name: title,
        category: 'Platonic Generator',
      });
    }

    case 'skewb': {
      const base = buildPolyhedronFromHalfSpaces([
        { normal: [1, 0, 0], dist: 1, color: PALETTE_12[4] },
        { normal: [-1, 0, 0], dist: 1, color: PALETTE_12[5] },
        { normal: [0, 1, 0], dist: 1, color: PALETTE_12[0] },
        { normal: [0, -1, 0], dist: 1, color: PALETTE_12[1] },
        { normal: [0, 0, 1], dist: 1, color: PALETTE_12[2] },
        { normal: [0, 0, -1], dist: 1, color: PALETTE_12[3] },
      ]);

      if (params.modVariant === 'helicopter') {
        const edgeAxes: V3[] = [
          norm3([1, 1, 0]),
          norm3([1, -1, 0]),
          norm3([1, 0, 1]),
          norm3([1, 0, -1]),
          norm3([0, 1, 1]),
          norm3([0, 1, -1]),
        ];
        const d = Math.max(0.45, Math.min(1.05, params.cutDepth * 1.15));
        const axes = edgeAxes.map((n) => ({
          norm: n,
          distances: [-d, d],
          stepAngle: Math.PI,
        }));
        return splitByAxesAndExport(base, axes, {
          name: `Custom Helicopter Cube (${d.toFixed(2)})`,
          category: 'Vertex & Edge Mods',
        });
      }

      const diagAxes: V3[] = [
        norm3([1, 1, 1]),
        norm3([1, 1, -1]),
        norm3([1, -1, 1]),
        norm3([-1, 1, 1]),
      ];

      if (params.modVariant === 'dino') {
        const d = Math.max(0.35, Math.min(0.95, params.cutDepth));
        const axes = diagAxes.map((n) => ({
          norm: n,
          distances: [-d, d],
          stepAngle: (Math.PI * 2) / 3,
        }));
        return splitByAxesAndExport(base, axes, {
          name: `Dino / Redi Vertex Cube (${d.toFixed(2)})`,
          category: 'Vertex & Edge Mods',
        });
      }

      // Skewb (through origin + optional extra shallow cuts for Master Skewb)
      const L = Math.max(2, Math.min(3, Math.round(params.layers)));
      const d = Math.max(0.45, Math.min(1.05, params.cutDepth));
      const cuts = L >= 3 ? [-d, 0, d] : [0];
      const axes = diagAxes.map((n) => ({
        norm: n,
        distances: cuts,
        stepAngle: (Math.PI * 2) / 3,
      }));
      return splitByAxesAndExport(base, axes, {
        name: L >= 3 ? 'Master Skewb (Custom)' : 'Classic Skewb',
        category: 'Vertex & Edge Mods',
      });
    }

    case 'sphere': {
      // Build a smooth 32-facet spherical polyhedron (truncated icosahedron / geodesic sphere)
      // colored cleanly by nearest symmetry pole!
      const phi = (1 + Math.sqrt(5)) / 2;
      const dodecDirs: V3[] = [
        norm3([0, 1, phi]), norm3([0, -1, phi]), norm3([0, 1, -phi]), norm3([0, -1, -phi]),
        norm3([1, phi, 0]), norm3([-1, phi, 0]), norm3([1, -phi, 0]), norm3([-1, -phi, 0]),
        norm3([phi, 0, 1]), norm3([phi, 0, -1]), norm3([-phi, 0, 1]), norm3([-phi, 0, -1]),
      ];
      const icoDirs: V3[] = [];
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) icoDirs.push(norm3([sx, sy, sz]));
      for (const s1 of [-1, 1]) for (const s2 of [-1, 1]) {
        icoDirs.push(norm3([0, s1 / phi, s2 * phi]));
        icoDirs.push(norm3([s1 / phi, s2 * phi, 0]));
        icoDirs.push(norm3([s2 * phi, 0, s1 / phi]));
      }
      const spherePlanes: V3[] = [...dodecDirs, ...icoDirs];

      let colorPoles: V3[];
      let axes: { norm: V3; distances: number[]; stepAngle: number }[];
      const L = Math.max(2, Math.min(4, Math.round(params.layers)));

      if (params.sphereSymmetry === 'cubic') {
        colorPoles = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
        axes = [
          { norm: [1, 0, 0], distances: linspaceCuts(-1, 1, L), stepAngle: Math.PI / 2 },
          { norm: [0, 1, 0], distances: linspaceCuts(-1, 1, L), stepAngle: Math.PI / 2 },
          { norm: [0, 0, 1], distances: linspaceCuts(-1, 1, L), stepAngle: Math.PI / 2 },
        ];
      } else if (params.sphereSymmetry === 'octahedral') {
        colorPoles = [];
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) colorPoles.push(norm3([sx, sy, sz]));
        const octAxes: V3[] = [norm3([1, 1, 1]), norm3([1, 1, -1]), norm3([1, -1, 1]), norm3([-1, 1, 1])];
        axes = octAxes.map((n) => ({
          norm: n,
          distances: linspaceCuts(-1, 1, Math.min(3, L)),
          stepAngle: (Math.PI * 2) / 3,
        }));
      } else {
        colorPoles = dodecDirs;
        const halfDodec = dodecDirs.filter((v) => v[2] > 0.01 || (Math.abs(v[2]) <= 0.01 && v[1] > 0.01));
        axes = halfDodec.slice(0, 6).map((n) => ({
          norm: n,
          distances: [-0.58, 0.58],
          stepAngle: (Math.PI * 2) / 5,
        }));
      }

      const halfSpaces = spherePlanes.map((n) => {
        let bestIdx = 0;
        let bestDot = -Infinity;
        for (let i = 0; i < colorPoles.length; i++) {
          const d = dot3(n, colorPoles[i]);
          if (d > bestDot) {
            bestDot = d;
            bestIdx = i;
          }
        }
        return { normal: n, dist: 1.0, color: PALETTE_12[bestIdx % PALETTE_12.length] };
      });

      const base = buildPolyhedronFromHalfSpaces(halfSpaces);
      const symLabel =
        params.sphereSymmetry === 'cubic'
          ? `${L}×${L}×${L} Cubic Sphere`
          : params.sphereSymmetry === 'octahedral'
            ? 'Octahedral Geodesic Sphere'
            : 'Spherical Megaminx';
      return splitByAxesAndExport(base, axes, {
        name: symLabel,
        category: 'Spherical Generator',
      });
    }
  }
}
