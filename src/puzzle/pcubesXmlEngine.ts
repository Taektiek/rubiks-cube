/**
 * Client-Side pCubes Data_Version 2 XML Compiler, Polyhedral Solid Library & Visual Designer Serializer.
 *
 * Lets users design, edit, import, and export genuine pCubes-format XML twisty puzzles
 * directly in the browser — supporting <Interface>, <Script> (Pascal math expressions),
 * <Axes>/<Axis>, <Figure> (<LoadFrom>, <CutByPlane>, <Scale>, <Rotate>, <Circle>,
 * <SplitByAxes>, <SplitByCylinder>, <Connect>, <MergeByBox>, <RemoveByBox>,
 * <RemoveGrayParts>, <MonoColor>) with zero backend dependencies.
 */

import {
  PCubesRawAxis,
  PCubesRawFace,
  PCubesRawPart,
  PCubesRawPuzzle,
} from './pcubesEngine';
import {
  ColoredFace,
  PALETTE_12,
  V3,
  buildPolyhedronFromHalfSpaces,
  clipColoredPoly,
  dot3,
  norm3,
} from './procedural3d';

const INF = 1000;

// ============================================================================
// Named pCubes Colors
// ============================================================================

const PCUBES_COLORS: Record<string, string> = {
  clwhite: '#f4f6f8',
  clyellow: '#ffd500',
  clgreen: '#009b48',
  cllime: '#84cc16',
  clblue: '#0046ad',
  clnavy: '#1e3a8a',
  clred: '#b71234',
  clorange: '#ff5800',
  clpurple: '#9333ea',
  clfuchsia: '#d946ef',
  clmagenta: '#ec4899',
  clpink: '#f472b6',
  claqua: '#06b6d4',
  clcyan: '#06b6d4',
  clteal: '#0d9488',
  clsilver: '#cbd5e1',
  clgray: '#64748b',
  clgrey: '#64748b',
  clblack: '#1f2937',
  clgold: '#eab308',
  clmaroon: '#7f1d1d',
  clolive: '#65a30d',
  clbrown: '#92400e',
  clcream: '#fef3c7',
};

export function resolvePCubesColor(raw: string | undefined, fallback = '#f4f6f8'): string {
  if (!raw) return fallback;
  const s = raw.trim();
  if (!s) return fallback;
  if (s.startsWith('#')) return s;
  const named = PCUBES_COLORS[s.toLowerCase()];
  if (named) return named;
  // Delphi $BBGGRR hex literal support
  if (s.startsWith('$') && s.length === 7) {
    const bb = s.slice(1, 3);
    const gg = s.slice(3, 5);
    const rr = s.slice(5, 7);
    return `#${rr}${gg}${bb}`;
  }
  return fallback;
}

// ============================================================================
// Safe Recursive-Descent Math & Pascal <Script> Evaluator (No eval / Function!)
// ============================================================================

type Env = Map<string, number>;

interface Tok {
  kind: 'num' | 'id' | 'op' | 'lp' | 'rp' | 'comma' | 'eof';
  val: string;
}

function tokenizeMath(expr: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const n = expr.length;
  while (i < n) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < n && /[0-9.eE]/.test(expr[j])) {
        if ((expr[j] === 'e' || expr[j] === 'E') && (expr[j + 1] === '+' || expr[j + 1] === '-')) {
          j += 2;
        } else {
          j++;
        }
      }
      toks.push({ kind: 'num', val: expr.slice(i, j) });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < n && /[a-zA-Z0-9_]/.test(expr[j])) j++;
      toks.push({ kind: 'id', val: expr.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '(') {
      toks.push({ kind: 'lp', val: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      toks.push({ kind: 'rp', val: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      toks.push({ kind: 'comma', val: ',' });
      i++;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      toks.push({ kind: 'op', val: ch });
      i++;
      continue;
    }
    i++; // skip unknown punctuation safely
  }
  toks.push({ kind: 'eof', val: '' });
  return toks;
}

export function evalMathExpr(expr: string, env: Env): number {
  const toks = tokenizeMath(expr);
  let pos = 0;
  const peek = () => toks[pos];
  const consume = () => toks[pos++];

  const parseAdd = (): number => {
    let left = parseMul();
    while (peek().kind === 'op' && (peek().val === '+' || peek().val === '-')) {
      const op = consume().val;
      const right = parseMul();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseMul = (): number => {
    let left = parsePow();
    while (peek().kind === 'op' && (peek().val === '*' || peek().val === '/')) {
      const op = consume().val;
      const right = parsePow();
      left = op === '*' ? left * right : right === 0 ? 0 : left / right;
    }
    return left;
  };

  const parsePow = (): number => {
    let base = parseUnary();
    while (peek().kind === 'op' && peek().val === '^') {
      consume();
      const exp = parseUnary();
      base = Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek().kind === 'op' && peek().val === '-') {
      consume();
      return -parseUnary();
    }
    if (peek().kind === 'op' && peek().val === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const t = peek();
    if (t.kind === 'num') {
      consume();
      const v = Number(t.val);
      return Number.isFinite(v) ? v : 0;
    }
    if (t.kind === 'lp') {
      consume();
      const v = parseAdd();
      if (peek().kind === 'rp') consume();
      return v;
    }
    if (t.kind === 'id') {
      consume();
      const name = t.val.toLowerCase();
      if (peek().kind === 'lp') {
        consume();
        const args: number[] = [];
        if (peek().kind !== 'rp' && peek().kind !== 'eof') {
          args.push(parseAdd());
          while (peek().kind === 'comma') {
            consume();
            args.push(parseAdd());
          }
        }
        if (peek().kind === 'rp') consume();
        return evalBuiltinFn(name, args);
      }
      if (name === 'pi') return Math.PI;
      if (name === 'phi') return (1 + Math.sqrt(5)) / 2;
      if (name === 'sqrt2') return Math.SQRT2;
      if (name === 'sqrt3') return Math.sqrt(3);
      return env.get(name) ?? 0;
    }
    return 0;
  };

  const out = parseAdd();
  return Number.isFinite(out) ? out : 0;
}

function evalBuiltinFn(name: string, args: number[]): number {
  const a = args[0] ?? 0;
  const b = args[1] ?? 0;
  switch (name) {
    case 'sin':
      return Math.sin(a);
    case 'cos':
      return Math.cos(a);
    case 'tan':
      return Math.tan(a);
    case 'arcsin':
    case 'asin':
      return Math.asin(Math.max(-1, Math.min(1, a)));
    case 'arccos':
    case 'acos':
      return Math.acos(Math.max(-1, Math.min(1, a)));
    case 'arctan':
    case 'atan':
      return Math.atan(a);
    case 'arctan2':
    case 'atan2':
      return Math.atan2(a, b);
    case 'sqrt':
      return Math.sqrt(Math.max(0, a));
    case 'sqr':
      return a * a;
    case 'abs':
      return Math.abs(a);
    case 'degtorad':
    case 'rad':
      return (a * Math.PI) / 180;
    case 'radtodeg':
    case 'deg':
      return (a * 180) / Math.PI;
    case 'min':
      return Math.min(a, b);
    case 'max':
      return Math.max(a, b);
    case 'power':
    case 'pow':
      return Math.pow(a, b);
    case 'floor':
      return Math.floor(a);
    case 'ceil':
      return Math.ceil(a);
    case 'round':
      return Math.round(a);
    case 'ln':
    case 'log':
      return Math.log(Math.max(1e-9, a));
    case 'exp':
      return Math.exp(a);
    default:
      return a;
  }
}

function runPascalScript(scriptText: string, env: Env): void {
  // Strip // line comments and { ... } block comments
  const cleaned = scriptText
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\{[^}]*\}/g, '');
  const stmts = cleaned.split(';');
  for (const raw of stmts) {
    const s = raw.trim();
    if (!s) continue;
    const assignMatch = s.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:=\s*(.+)$/);
    if (assignMatch) {
      const varName = assignMatch[1].toLowerCase();
      const rhs = assignMatch[2].trim();
      env.set(varName, evalMathExpr(rhs, env));
    }
  }
}

function parseNumberList(raw: string | undefined, env: Env): number[] {
  if (!raw) return [];
  return raw
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => evalMathExpr(s, env));
}

function parseVec3(raw: string | undefined, env: Env, fallback: V3 = [0, 0, 0]): V3 {
  const nums = parseNumberList(raw, env);
  if (nums.length >= 3) return [nums[0], nums[1], nums[2]];
  return fallback;
}

// ============================================================================
// Pure-JS XML Parser (Works identically in Browser & Node!)
// ============================================================================

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function parseXmlDocument(xml: string): XmlNode {
  // Strip XML declaration and comments
  const src = xml
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const root: XmlNode = { tag: '__root__', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];

  const tagRegex = /<(\/?)([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(src)) !== null) {
    const textBefore = src.slice(lastIndex, match.index);
    if (textBefore && stack.length > 0) {
      stack[stack.length - 1].text += textBefore;
    }
    lastIndex = tagRegex.lastIndex;

    const isClose = match[1] === '/';
    const tagName = match[2];
    const attrStr = match[3] || '';
    const isSelfClose = match[4] === '/';

    if (isClose) {
      // Pop until matching tag (case-insensitive)
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag.toLowerCase() === tagName.toLowerCase()) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr)) !== null) {
      attrs[am[1].toLowerCase()] = am[2] ?? am[3] ?? '';
    }

    const node: XmlNode = { tag: tagName, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!isSelfClose) {
      stack.push(node);
    }
  }

  return root.children[0] ?? root;
}

// ============================================================================
// Built-In Base Polyhedra Solids (Figures\*.xml Library)
// ============================================================================

export type BaseSolidKind =
  | 'cube'
  | 'cuboid'
  | 'tetrahedron'
  | 'octahedron'
  | 'dodecahedron'
  | 'icosahedron'
  | 'cuboctahedron'
  | 'rhombicDodecahedron'
  | 'truncatedCube'
  | 'truncatedOctahedron'
  | 'prism'
  | 'sphere';

export function buildBaseSolid(kind: BaseSolidKind, env: Env): ColoredFace[] {
  const W = Math.max(0.1, env.get('w') ?? 0.5);
  const WX = Math.max(0.05, env.get('wx') ?? W);
  const WY = Math.max(0.05, env.get('wy') ?? W);
  const WZ = Math.max(0.05, env.get('wz') ?? W);
  const PHI = (1 + Math.sqrt(5)) / 2;

  switch (kind) {
    case 'cube':
      return buildPolyhedronFromHalfSpaces([
        { normal: [1, 0, 0], dist: W, color: PALETTE_12[4] },
        { normal: [-1, 0, 0], dist: W, color: PALETTE_12[5] },
        { normal: [0, 1, 0], dist: W, color: PALETTE_12[0] },
        { normal: [0, -1, 0], dist: W, color: PALETTE_12[1] },
        { normal: [0, 0, 1], dist: W, color: PALETTE_12[2] },
        { normal: [0, 0, -1], dist: W, color: PALETTE_12[3] },
      ]);

    case 'cuboid':
      return buildPolyhedronFromHalfSpaces([
        { normal: [1, 0, 0], dist: WX, color: PALETTE_12[4] },
        { normal: [-1, 0, 0], dist: WX, color: PALETTE_12[5] },
        { normal: [0, 1, 0], dist: WY, color: PALETTE_12[0] },
        { normal: [0, -1, 0], dist: WY, color: PALETTE_12[1] },
        { normal: [0, 0, 1], dist: WZ, color: PALETTE_12[2] },
        { normal: [0, 0, -1], dist: WZ, color: PALETTE_12[3] },
      ]);

    case 'tetrahedron': {
      const r = W * 0.88;
      const normals: V3[] = [
        norm3([1, 1, 1]),
        norm3([1, -1, -1]),
        norm3([-1, 1, -1]),
        norm3([-1, -1, 1]),
      ];
      return buildPolyhedronFromHalfSpaces(
        normals.map((normal, i) => ({ normal, dist: r, color: PALETTE_12[i] })),
      );
    }

    case 'octahedron': {
      const r = W * 1.15;
      const normals: V3[] = [];
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            normals.push(norm3([sx, sy, sz]));
          }
        }
      }
      return buildPolyhedronFromHalfSpaces(
        normals.map((normal, i) => ({ normal, dist: r, color: PALETTE_12[i % 8] })),
      );
    }

    case 'dodecahedron': {
      const r = W * 1.15;
      const normals: V3[] = [
        [0, 1, PHI], [0, -1, PHI], [0, 1, -PHI], [0, -1, -PHI],
        [1, PHI, 0], [-1, PHI, 0], [1, -PHI, 0], [-1, -PHI, 0],
        [PHI, 0, 1], [-PHI, 0, 1], [PHI, 0, -1], [-PHI, 0, -1],
      ].map((v) => norm3(v as V3));
      return buildPolyhedronFromHalfSpaces(
        normals.map((normal, i) => ({ normal, dist: r, color: PALETTE_12[i % 12] })),
      );
    }

    case 'icosahedron': {
      const r = W * 1.15;
      const invPhi = 1 / PHI;
      const normals: V3[] = [];
      // 8 (±1, ±1, ±1) faces + 12 cyclic (0, ±1/phi, ±phi) faces = 20 faces!
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            normals.push(norm3([sx, sy, sz]));
          }
        }
      }
      for (const s1 of [-1, 1]) {
        for (const s2 of [-1, 1]) {
          normals.push(norm3([0, s1 * invPhi, s2 * PHI]));
          normals.push(norm3([s1 * invPhi, s2 * PHI, 0]));
          normals.push(norm3([s2 * PHI, 0, s1 * invPhi]));
        }
      }
      return buildPolyhedronFromHalfSpaces(
        normals.map((normal, i) => ({ normal, dist: r, color: PALETTE_12[i % 12] })),
      );
    }

    case 'cuboctahedron': {
      const planes: { normal: V3; dist: number; color: string }[] = [
        { normal: [1, 0, 0], dist: W, color: PALETTE_12[4] },
        { normal: [-1, 0, 0], dist: W, color: PALETTE_12[5] },
        { normal: [0, 1, 0], dist: W, color: PALETTE_12[0] },
        { normal: [0, -1, 0], dist: W, color: PALETTE_12[1] },
        { normal: [0, 0, 1], dist: W, color: PALETTE_12[2] },
        { normal: [0, 0, -1], dist: W, color: PALETTE_12[3] },
      ];
      let idx = 6;
      const octDist = W * (2 / Math.sqrt(3));
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            planes.push({
              normal: norm3([sx, sy, sz]),
              dist: octDist * 0.99,
              color: PALETTE_12[idx++ % 12],
            });
          }
        }
      }
      return buildPolyhedronFromHalfSpaces(planes);
    }

    case 'rhombicDodecahedron': {
      const r = W * 1.12;
      const dirs: V3[] = [
        [1, 1, 0], [1, -1, 0], [-1, 1, 0], [-1, -1, 0],
        [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1],
        [0, 1, 1], [0, 1, -1], [0, -1, 1], [0, -1, -1],
      ].map((v) => norm3(v as V3));
      return buildPolyhedronFromHalfSpaces(
        dirs.map((normal, i) => ({ normal, dist: r, color: PALETTE_12[i % 12] })),
      );
    }

    case 'truncatedCube': {
      const planes: { normal: V3; dist: number; color: string }[] = [
        { normal: [1, 0, 0], dist: W, color: PALETTE_12[4] },
        { normal: [-1, 0, 0], dist: W, color: PALETTE_12[5] },
        { normal: [0, 1, 0], dist: W, color: PALETTE_12[0] },
        { normal: [0, -1, 0], dist: W, color: PALETTE_12[1] },
        { normal: [0, 0, 1], dist: W, color: PALETTE_12[2] },
        { normal: [0, 0, -1], dist: W, color: PALETTE_12[3] },
      ];
      const cutD = W * 1.38;
      let idx = 6;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            planes.push({ normal: norm3([sx, sy, sz]), dist: cutD, color: PALETTE_12[idx++ % 12] });
          }
        }
      }
      return buildPolyhedronFromHalfSpaces(planes);
    }

    case 'truncatedOctahedron': {
      const planes: { normal: V3; dist: number; color: string }[] = [];
      const octD = W * 1.15;
      let idx = 0;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            planes.push({ normal: norm3([sx, sy, sz]), dist: octD, color: PALETTE_12[idx++ % 12] });
          }
        }
      }
      const sqD = W * 1.32;
      const sqDirs: V3[] = [
        [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
      ];
      for (const n of sqDirs) {
        planes.push({ normal: n, dist: sqD, color: PALETTE_12[idx++ % 12] });
      }
      return buildPolyhedronFromHalfSpaces(planes);
    }

    case 'prism': {
      const sides = Math.max(3, Math.min(12, Math.round(env.get('n') ?? 6)));
      const h = Math.max(0.1, env.get('h') ?? W * 0.85);
      const planes: { normal: V3; dist: number; color: string }[] = [
        { normal: [0, 1, 0], dist: h, color: PALETTE_12[0] },
        { normal: [0, -1, 0], dist: h, color: PALETTE_12[1] },
      ];
      for (let i = 0; i < sides; i++) {
        const ang = (i * Math.PI * 2) / sides;
        planes.push({
          normal: [Math.cos(ang), 0, Math.sin(ang)],
          dist: W,
          color: PALETTE_12[2 + (i % 10)],
        });
      }
      return buildPolyhedronFromHalfSpaces(planes);
    }

    case 'sphere': {
      const r = W * 1.18;
      const dirs: V3[] = [];
      const golden = Math.PI * (3 - Math.sqrt(5));
      const count = 42;
      for (let i = 0; i < count; i++) {
        const y = 1 - (i / (count - 1)) * 2;
        const rad = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = golden * i;
        dirs.push(norm3([Math.cos(theta) * rad, y, Math.sin(theta) * rad]));
      }
      const poles: { normal: V3; color: string }[] = [
        { normal: [0, 1, 0], color: PALETTE_12[0] },
        { normal: [0, -1, 0], color: PALETTE_12[1] },
        { normal: [0, 0, 1], color: PALETTE_12[2] },
        { normal: [0, 0, -1], color: PALETTE_12[3] },
        { normal: [1, 0, 0], color: PALETTE_12[4] },
        { normal: [-1, 0, 0], color: PALETTE_12[5] },
      ];
      return buildPolyhedronFromHalfSpaces(
        dirs.map((normal) => {
          let bestCol = poles[0].color;
          let bestDot = -2;
          for (const p of poles) {
            const d = dot3(normal, p.normal);
            if (d > bestDot) {
              bestDot = d;
              bestCol = p.color;
            }
          }
          return { normal, dist: r, color: bestCol };
        }),
      );
    }
  }
}

function mapFileToBaseSolid(fileAttr: string): BaseSolidKind {
  const f = fileAttr.toLowerCase();
  if (f.includes('cuboid')) return 'cuboid';
  if (f.includes('tetra')) return 'tetrahedron';
  if (f.includes('truncatedocta')) return 'truncatedOctahedron';
  if (f.includes('truncatedcube')) return 'truncatedCube';
  if (f.includes('cubocta')) return 'cuboctahedron';
  if (f.includes('rhombic')) return 'rhombicDodecahedron';
  if (f.includes('octa')) return 'octahedron';
  if (f.includes('icosa')) return 'icosahedron';
  if (f.includes('dodeca')) return 'dodecahedron';
  if (f.includes('prism')) return 'prism';
  if (f.includes('sphere') || f.includes('ball')) return 'sphere';
  return 'cube';
}

// ============================================================================
// Geometry Transforms & Compound Bandaging Helpers
// ============================================================================

function rotateVec3(p: V3, axis: V3, angle: number): V3 {
  const u = norm3(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ux = u[0], uy = u[1], uz = u[2];
  const dot = ux * p[0] + uy * p[1] + uz * p[2];
  const cx = uy * p[2] - uz * p[1];
  const cy = uz * p[0] - ux * p[2];
  const cz = ux * p[1] - uy * p[0];
  return [
    p[0] * c + cx * s + ux * dot * (1 - c),
    p[1] * c + cy * s + uy * dot * (1 - c),
    p[2] * c + cz * s + uz * dot * (1 - c),
  ];
}

function polyCentroid(poly: ColoredFace[]): V3 {
  let sx = 0, sy = 0, sz = 0, cnt = 0;
  for (const f of poly) {
    for (const v of f.verts) {
      sx += v[0];
      sy += v[1];
      sz += v[2];
      cnt++;
    }
  }
  return cnt > 0 ? [sx / cnt, sy / cnt, sz / cnt] : [0, 0, 0];
}

/**
 * Split pieces by a cylindrical approximation (12-gon prism shell) for Crazy / Circle puzzles!
 */
function splitPiecesByCylinder(
  pieces: ColoredFace[][],
  axis: V3,
  center: V3,
  radius: number,
  segments = 12,
): ColoredFace[][] {
  const n = norm3(axis);
  const ref: V3 = Math.abs(n[0]) < 0.85 ? [1, 0, 0] : [0, 1, 0];
  const u = norm3([
    ref[1] * n[2] - ref[2] * n[1],
    ref[2] * n[0] - ref[0] * n[2],
    ref[0] * n[1] - ref[1] * n[0],
  ]);
  const v: V3 = [
    n[1] * u[2] - n[2] * u[1],
    n[2] * u[0] - n[0] * u[2],
    n[0] * u[1] - n[1] * u[0],
  ];

  // Build tangent planes around the circle: each piece splits into "inside all planes" vs "outside"
  const planes: { nx: number; ny: number; nz: number; d: number }[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i * Math.PI * 2) / segments;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const nx = u[0] * ct + v[0] * st;
    const ny = u[1] * ct + v[1] * st;
    const nz = u[2] * ct + v[2] * st;
    const d = nx * center[0] + ny * center[1] + nz * center[2] + radius;
    planes.push({ nx, ny, nz, d });
  }

  const result: ColoredFace[][] = [];
  for (const poly of pieces) {
    let inside: ColoredFace[] | null = poly;
    const outsideShards: ColoredFace[][] = [];

    for (const pl of planes) {
      if (!inside) break;
      const outPart = clipColoredPoly(inside, pl, 1);
      const inPart = clipColoredPoly(inside, pl, -1);
      if (outPart) outsideShards.push(outPart);
      inside = inPart;
    }

    if (inside) result.push(inside);
    if (outsideShards.length > 0) {
      // Combine outside shards of this original piece back into one compound ring piece
      // so the outer ring behaves as a single solid piece!
      const merged: ColoredFace[] = [];
      for (const sh of outsideShards) {
        for (const f of sh) merged.push(f);
      }
      result.push(merged);
    }
  }
  return result;
}

// ============================================================================
// Main pCubes XML Compiler
// ============================================================================

export interface CompiledPCubesXml {
  ok: true;
  puzzle: PCubesRawPuzzle;
  warnings: string[];
}

export interface FailedPCubesXml {
  ok: false;
  error: string;
}

export type CompileXmlResult = CompiledPCubesXml | FailedPCubesXml;

interface ParsedAxisDef {
  base: V3;
  norm: V3;
  distances: number[];
  layerAngles: number[][]; // valid rotation angles per layer
  fixedLayers: Set<number>;
  turnAxesWithLayer: number;
}

export function compilePCubesXml(xmlText: string): CompileXmlResult {
  try {
    const trimmed = xmlText.trim();
    if (!trimmed) {
      return { ok: false, error: 'XML input is empty.' };
    }
    const root = parseXmlDocument(trimmed);
    if (!root || root.tag === '__root__') {
      return { ok: false, error: 'Could not find root <xml> element.' };
    }

    const warnings: string[] = [];
    const env: Env = new Map<string, number>();
    env.set('w', 0.5);
    env.set('pi', Math.PI);

    // 1. Metadata (<Interface>)
    let name = 'Custom XML Puzzle';
    let menu = '3D Lab\\Custom XML\\Custom XML Puzzle';
    let inventor = 'Cubix Designer';

    const iface = root.children.find((c) => c.tag.toLowerCase() === 'interface');
    if (iface) {
      for (const child of iface.children) {
        const t = child.tag.toLowerCase();
        const txt = child.text.trim();
        if (t === 'name' && txt) name = txt;
        else if (t === 'menu' && txt) menu = txt;
        else if (t === 'inventor' && txt) inventor = txt;
      }
    }

    // 2. Run all <Script> blocks in order
    for (const child of root.children) {
      if (child.tag.toLowerCase() === 'script') {
        runPascalScript(child.text, env);
      }
    }

    // 3. Parse all <Axes> groups & <Axis> elements
    const parsedAxes: ParsedAxisDef[] = [];

    const buildAnglesForStep = (stepAngle: number): number[] => {
      const absStep = Math.abs(stepAngle);
      if (absStep < 1e-4) return [];
      const count = Math.max(2, Math.min(24, Math.round((Math.PI * 2) / absStep)));
      const out: number[] = [];
      for (let k = 1; k < count; k++) {
        out.push((k * Math.PI * 2) / count);
      }
      return out;
    };

    for (const child of root.children) {
      if (child.tag.toLowerCase() !== 'axes') continue;
      const groupDist = parseNumberList(child.attrs['planedistances'], env);
      const groupAnglesRaw = parseNumberList(child.attrs['turningangles'], env);
      const groupFixed = new Set<number>(
        parseNumberList(child.attrs['fixedlayers'] ?? child.attrs['fixedlayers1'], env).map((x) =>
          Math.round(x),
        ),
      );
      const groupTurnAxesWith =
        child.attrs['turnaxeswithlayer'] !== undefined
          ? Math.round(evalMathExpr(child.attrs['turnaxeswithlayer'], env))
          : -1;

      for (const axNode of child.children) {
        if (axNode.tag.toLowerCase() !== 'axis') continue;
        const normVec = norm3(parseVec3(axNode.attrs['normvector'], env, [0, 1, 0]));
        const baseVec = parseVec3(axNode.attrs['basevector'], env, [0, 0, 0]);
        const dists = (
          axNode.attrs['planedistances'] !== undefined
            ? parseNumberList(axNode.attrs['planedistances'], env)
            : [...groupDist]
        ).sort((a, b) => a - b);

        const angList =
          axNode.attrs['turningangles'] !== undefined
            ? parseNumberList(axNode.attrs['turningangles'], env)
            : groupAnglesRaw;

        const fixedSet =
          axNode.attrs['fixedlayers'] !== undefined || axNode.attrs['fixedlayers1'] !== undefined
            ? new Set(
                parseNumberList(
                  axNode.attrs['fixedlayers'] ?? axNode.attrs['fixedlayers1'],
                  env,
                ).map((x) => Math.round(x)),
              )
            : new Set(groupFixed);

        const turnAxesWithLayer =
          axNode.attrs['turnaxeswithlayer'] !== undefined
            ? Math.round(evalMathExpr(axNode.attrs['turnaxeswithlayer'], env))
            : groupTurnAxesWith;

        const numLayers = dists.length + 1;
        const layerAngles: number[][] = [];
        for (let l = 0; l < numLayers; l++) {
          const stepAng =
            angList.length === 0
              ? Math.PI / 2
              : angList.length === 1
                ? angList[0]
                : angList[Math.min(l, angList.length - 1)];
          if (Math.abs(stepAng) < 1e-4) {
            fixedSet.add(l);
            layerAngles.push([]);
          } else {
            layerAngles.push(buildAnglesForStep(stepAng));
          }
        }

        parsedAxes.push({
          base: baseVec,
          norm: normVec,
          distances: dists,
          layerAngles,
          fixedLayers: fixedSet,
          turnAxesWithLayer,
        });
      }
    }

    // Allow 0 axes so users can start with a blank uncut solid and sculpt visually in Slice Mode!
    if (parsedAxes.length === 0) {
      warnings.push('No rotation axes yet — swipe across the 3D solid to add cut planes.');
    }

    // 4. Execute <Figure> operations sequentially
    let pieces: ColoredFace[][] = [];
    const figureNode = root.children.find((c) => c.tag.toLowerCase() === 'figure');
    if (!figureNode) {
      return { ok: false, error: 'Missing <Figure> section in XML.' };
    }

    let didSplit = false;
    const MAX_PIECES_SAFE = 1200;

    for (const op of figureNode.children) {
      const tag = op.tag.toLowerCase();

      if (tag === 'loadfrom') {
        const solidKind = mapFileToBaseSolid(op.attrs['file'] ?? 'Cube.xml');
        const solid = buildBaseSolid(solidKind, env);
        if (solid.length > 0) pieces.push(solid);
      } else if (tag === 'cutbyplane') {
        const n = norm3(parseVec3(op.attrs['normvector'], env, [1, 1, 1]));
        const dist = evalMathExpr(op.attrs['distance'] ?? '0.5', env);
        const col = op.attrs['color'] ? resolvePCubesColor(op.attrs['color']) : null;
        const next: ColoredFace[][] = [];
        for (const poly of pieces) {
          const clipped = clipColoredPoly(poly, { nx: n[0], ny: n[1], nz: n[2], d: dist }, -1);
          if (clipped) {
            if (col) {
              const cap = clipped[clipped.length - 1];
              if (cap && cap.verts.every((pt) => Math.abs(dot3(pt, n) - dist) < 1e-3)) {
                cap.color = col;
              }
            }
            next.push(clipped);
          }
        }
        pieces = next;
      } else if (tag === 'scale') {
        const sx = evalMathExpr(op.attrs['x'] ?? '1', env) || 1;
        const sy = evalMathExpr(op.attrs['y'] ?? '1', env) || 1;
        const sz = evalMathExpr(op.attrs['z'] ?? '1', env) || 1;
        pieces = pieces.map((poly) =>
          poly.map((f) => ({
            color: f.color,
            verts: f.verts.map((p): V3 => [p[0] * sx, p[1] * sy, p[2] * sz]),
          })),
        );
      } else if (tag === 'rotate') {
        const ax = parseVec3(op.attrs['axis'], env, [0, 1, 0]);
        const ang = evalMathExpr(op.attrs['angle'] ?? '0', env);
        pieces = pieces.map((poly) =>
          poly.map((f) => ({
            color: f.color,
            verts: f.verts.map((p) => rotateVec3(p, ax, ang)),
          })),
        );
      } else if (tag === 'circle') {
        // Crazy / Circle face disk: adds a cylindrical cut perpendicular to center vector
        const radius = evalMathExpr(op.attrs['radius'] ?? '0.32', env);
        const center = parseVec3(op.attrs['center'], env, [0, 0, 0.5]);
        const axisDir = norm3(
          op.attrs['axis'] ? parseVec3(op.attrs['axis'], env) : center,
        );
        const segs = Math.max(8, Math.min(18, Math.round(evalMathExpr(op.attrs['segments'] ?? '12', env))));
        if (radius > 0.02 && pieces.length > 0 && pieces.length < 300) {
          pieces = splitPiecesByCylinder(pieces, axisDir, center, radius, segs);
        }
        if (op.attrs['color']) {
          const col = resolvePCubesColor(op.attrs['color']);
          // Tint outer faces inside the circle radius on the matching face normal
          for (const poly of pieces) {
            for (const f of poly) {
              if (!f.color) continue;
              const c = polyCentroid([f]);
              const projN = dot3(
                [c[0] - center[0], c[1] - center[1], c[2] - center[2]],
                axisDir,
              );
              if (Math.abs(projN) < 0.06) {
                const dx = c[0] - center[0] - projN * axisDir[0];
                const dy = c[1] - center[1] - projN * axisDir[1];
                const dz = c[2] - center[2] - projN * axisDir[2];
                if (Math.hypot(dx, dy, dz) < radius * 0.98) {
                  f.color = col;
                }
              }
            }
          }
        }
      } else if (tag === 'splitbycylinder') {
        const radius = evalMathExpr(op.attrs['radius'] ?? '0.32', env);
        const axisDir = norm3(parseVec3(op.attrs['axis'], env, [0, 0, 1]));
        const center = parseVec3(op.attrs['center'], env, [0, 0, 0]);
        const segs = Math.max(8, Math.min(18, Math.round(evalMathExpr(op.attrs['segments'] ?? '12', env))));
        if (radius > 0.02 && pieces.length < 300) {
          pieces = splitPiecesByCylinder(pieces, axisDir, center, radius, segs);
        }
      } else if (tag === 'splitbyaxes') {
        didSplit = true;
        for (const ax of parsedAxes) {
          const baseProj = dot3(ax.norm, ax.base);
          for (const d of ax.distances) {
            const worldD = baseProj + d;
            const nextPieces: ColoredFace[][] = [];
            for (const poly of pieces) {
              if (nextPieces.length >= MAX_PIECES_SAFE) {
                nextPieces.push(poly);
                continue;
              }
              const neg = clipColoredPoly(
                poly,
                { nx: ax.norm[0], ny: ax.norm[1], nz: ax.norm[2], d: worldD },
                -1,
              );
              const pos = clipColoredPoly(
                poly,
                { nx: ax.norm[0], ny: ax.norm[1], nz: ax.norm[2], d: worldD },
                1,
              );
              if (neg) nextPieces.push(neg);
              if (pos) nextPieces.push(pos);
            }
            pieces = nextPieces;
          }
        }
      } else if (tag === 'removegrayparts') {
        pieces = pieces.filter((poly) => poly.some((f) => f.color !== null));
      } else if (tag === 'removebybox') {
        const minV = parseVec3(op.attrs['min'], env, [-0.18, -0.18, -0.18]);
        const maxV = parseVec3(op.attrs['max'], env, [0.18, 0.18, 0.18]);
        pieces = pieces.filter((poly) => {
          const c = polyCentroid(poly);
          const inside =
            c[0] >= minV[0] && c[0] <= maxV[0] &&
            c[1] >= minV[1] && c[1] <= maxV[1] &&
            c[2] >= minV[2] && c[2] <= maxV[2];
          return !inside;
        });
      } else if (tag === 'mergebybox' || tag === 'bandage') {
        const minV = parseVec3(op.attrs['min'], env, [0, 0, 0]);
        const maxV = parseVec3(op.attrs['max'], env, [1, 1, 1]);
        const toMerge: ColoredFace[][] = [];
        const rest: ColoredFace[][] = [];
        for (const poly of pieces) {
          const c = polyCentroid(poly);
          const inside =
            c[0] >= minV[0] && c[0] <= maxV[0] &&
            c[1] >= minV[1] && c[1] <= maxV[1] &&
            c[2] >= minV[2] && c[2] <= maxV[2];
          if (inside) toMerge.push(poly);
          else rest.push(poly);
        }
        if (toMerge.length >= 2) {
          const fused: ColoredFace[] = [];
          for (const poly of toMerge) {
            for (const f of poly) fused.push(f);
          }
          rest.push(fused);
          pieces = rest;
        }
      } else if (tag === 'monocolor' || tag === 'recolor') {
        const col = resolvePCubesColor(op.attrs['color'] ?? 'clSilver', '#cbd5e1');
        for (const poly of pieces) {
          for (const f of poly) {
            if (f.color !== null) f.color = col;
          }
        }
      }
    }

    if (pieces.length === 0) {
      return { ok: false, error: 'Figure produced 0 pieces. Ensure <LoadFrom File="Figures\\Cube.xml"/> is present.' };
    }

    if (!didSplit) {
      warnings.push('No <SplitByAxes/> found — added automatic split.');
    }

    // Remove purely internal pieces if not already stripped
    const visiblePieces = pieces.filter((poly) => poly.some((f) => f.color !== null));
    const finalPieces = visiblePieces.length > 0 ? visiblePieces : pieces;

    // 5. Export to PCubesRawPuzzle
    const rawParts: PCubesRawPart[] = finalPieces.map((poly, idx) => {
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

    const rawAxes: PCubesRawAxis[] = parsedAxes.map((ax) => {
      const layers = [];
      for (let i = 0; i <= ax.distances.length; i++) {
        layers.push({
          from: i === 0 ? -INF : ax.distances[i - 1],
          to: i === ax.distances.length ? INF : ax.distances[i],
          fixed: ax.fixedLayers.has(i),
          angle: 0,
          minAngle: -1e6,
          maxAngle: 1e6,
          angles: ax.layerAngles[i] ?? [],
        });
      }
      return {
        base: ax.base,
        norm: ax.norm,
        enabled: true,
        turnAxesWithLayer: ax.turnAxesWithLayer,
        turnAxesWithPartNo: -1,
        connected: [],
        layers,
      };
    });

    return {
      ok: true,
      warnings,
      puzzle: {
        ok: true,
        name,
        menu,
        inventor,
        checkSolvedProc: 0,
        axes: rawAxes,
        parts: rawParts,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to parse pCubes XML.',
    };
  }
}

// ============================================================================
// Visual Custom Puzzle Designer Model -> pCubes XML Serializer
// ============================================================================

export interface DesignerAxisGroup {
  id: string;
  label: string;
  norm: V3;
  base: V3;
  planes: string;      // e.g. "-0.167; 0.167"
  turningAngle: string; // e.g. "Pi / 2" or "Pi/2; Pi/4; Pi/2"
}

export interface CustomPuzzleDesign {
  name: string;
  inventor: string;
  baseSolid: BaseSolidKind;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  prismSides: number;
  ghostAngleDeg: number;
  voidCenter: boolean;
  monoMirror: boolean;
  monoColor: string;
  crazyCircle: boolean;
  crazyRadius: number;
  bandagePreset: 'none' | '2x2x2' | 'bar' | 'bicube';
  axes: DesignerAxisGroup[];
}

export const DEFAULT_CUSTOM_DESIGN: CustomPuzzleDesign = {
  name: 'My Custom Twisty Puzzle',
  inventor: 'Cubix Maker',
  baseSolid: 'cube',
  scaleX: 1,
  scaleY: 1,
  scaleZ: 1,
  prismSides: 6,
  ghostAngleDeg: 0,
  voidCenter: false,
  monoMirror: false,
  monoColor: 'clSilver',
  crazyCircle: false,
  crazyRadius: 0.34,
  bandagePreset: 'none',
  axes: [
    { id: 'ax-x', label: 'X Axis', norm: [1, 0, 0], base: [0, 0, 0], planes: '-D; D', turningAngle: 'Pi / 2' },
    { id: 'ax-y', label: 'Y Axis', norm: [0, 1, 0], base: [0, 0, 0], planes: '-D; D', turningAngle: 'Pi / 2' },
    { id: 'ax-z', label: 'Z Axis', norm: [0, 0, 1], base: [0, 0, 0], planes: '-D; D', turningAngle: 'Pi / 2' },
  ],
};

function solidToFigureFile(kind: BaseSolidKind): string {
  switch (kind) {
    case 'cube': return 'Figures\\Cube.xml';
    case 'cuboid': return 'Figures\\Cuboid.xml';
    case 'tetrahedron': return 'Figures\\Tetrahedron.xml';
    case 'octahedron': return 'Figures\\Octahedron.xml';
    case 'dodecahedron': return 'Figures\\Dodecahedron.xml';
    case 'icosahedron': return 'Figures\\Icosahedron.xml';
    case 'cuboctahedron': return 'Figures\\Cuboctahedron.xml';
    case 'rhombicDodecahedron': return 'Figures\\RhombicDodecahedron.xml';
    case 'truncatedCube': return 'Figures\\TruncatedCube.xml';
    case 'truncatedOctahedron': return 'Figures\\TruncatedOctahedron.xml';
    case 'prism': return 'Figures\\Prism.xml';
    case 'sphere': return 'Figures\\Sphere.xml';
  }
}

export function designToPCubesXml(d: CustomPuzzleDesign): string {
  const safeName = d.name.trim() || 'Custom Puzzle';
  const safeInv = d.inventor.trim() || 'Cubix Designer';
  const wx = (0.5 * d.scaleX).toFixed(3);
  const wy = (0.5 * d.scaleY).toFixed(3);
  const wz = (0.5 * d.scaleZ).toFixed(3);

  const scriptLines = [
    `        W := 0.5;`,
    `        D := W / 3;`,
  ];
  if (d.baseSolid === 'cuboid') {
    scriptLines.push(`        WX := ${wx};`);
    scriptLines.push(`        WY := ${wy};`);
    scriptLines.push(`        WZ := ${wz};`);
  }
  if (d.baseSolid === 'prism') {
    scriptLines.push(`        N := ${d.prismSides};`);
    scriptLines.push(`        H := W * 0.85;`);
  }

  const axesXml = d.axes
    .map((ax) => {
      const hasBase = Math.hypot(ax.base[0], ax.base[1], ax.base[2]) > 1e-4;
      const baseAttr = hasBase
        ? ` BaseVector = "${ax.base[0]}; ${ax.base[1]}; ${ax.base[2]}"`
        : '';
      return [
        `    <Axes TurningAngles = "${ax.turningAngle}" PlaneDistances = "${ax.planes}" >`,
        `        <Axis NormVector = "${ax.norm[0]}; ${ax.norm[1]}; ${ax.norm[2]}"${baseAttr} />`,
        `    </Axes>`,
      ].join('\n');
    })
    .join('\n\n');

  const figOps: string[] = [`        <LoadFrom File = "${solidToFigureFile(d.baseSolid)}" />`];

  if (
    d.baseSolid !== 'cuboid' &&
    (Math.abs(d.scaleX - 1) > 1e-3 || Math.abs(d.scaleY - 1) > 1e-3 || Math.abs(d.scaleZ - 1) > 1e-3)
  ) {
    figOps.push(
      `        <Scale X = "${d.scaleX.toFixed(2)}" Y = "${d.scaleY.toFixed(2)}" Z = "${d.scaleZ.toFixed(2)}" />`,
    );
  }

  if (Math.abs(d.ghostAngleDeg) > 0.5) {
    figOps.push(
      `        <Rotate Axis = "0.6; 1; 0.4" Angle = "DegToRad(${d.ghostAngleDeg.toFixed(0)})" />`,
    );
  }

  if (d.crazyCircle) {
    const r = d.crazyRadius.toFixed(3);
    figOps.push(`        <Circle Radius = "${r}" Center = "0; 0; 0.5" />`);
    figOps.push(`        <Circle Radius = "${r}" Center = "0; 0; -0.5" />`);
  }

  figOps.push(`        <SplitByAxes />`);
  figOps.push(`        <RemoveGrayParts />`);

  if (d.voidCenter) {
    figOps.push(`        <RemoveByBox Min = "-0.16; -0.16; -0.6" Max = "0.16; 0.16; 0.6" />`);
    figOps.push(`        <RemoveByBox Min = "-0.6; -0.16; -0.16" Max = "0.6; 0.16; 0.16" />`);
    figOps.push(`        <RemoveByBox Min = "-0.16; -0.6; -0.16" Max = "0.16; 0.6; 0.16" />`);
  }

  if (d.bandagePreset === '2x2x2') {
    figOps.push(`        <MergeByBox Min = "0; 0; 0" Max = "0.6; 0.6; 0.6" />`);
  } else if (d.bandagePreset === 'bar') {
    figOps.push(`        <MergeByBox Min = "0.16; 0.16; -0.6" Max = "0.6; 0.6; 0.6" />`);
  } else if (d.bandagePreset === 'bicube') {
    figOps.push(`        <MergeByBox Min = "0; 0; 0" Max = "0.6; 0.6; 0.6" />`);
    figOps.push(`        <MergeByBox Min = "-0.6; -0.6; -0.6" Max = "0; 0; 0" />`);
  }

  if (d.monoMirror) {
    figOps.push(`        <MonoColor Color = "${d.monoColor}" />`);
  }

  return [
    `<?xml version = "1.0" encoding = "UTF-8"?>`,
    `<xml Data_Version = "2" >`,
    ``,
    `    <Interface>`,
    `        <Name>${safeName}</Name>`,
    `        <Menu>3D Lab\\Custom XML\\${safeName}</Menu>`,
    `        <Inventor>${safeInv}</Inventor>`,
    `    </Interface>`,
    ``,
    `    <Script>`,
    ...scriptLines,
    `    </Script>`,
    ``,
    axesXml,
    ``,
    `    <Figure>`,
    ...figOps,
    `    </Figure>`,
    `</xml>`,
  ].join('\n');
}

// ============================================================================
// Curated Starter pCubes XML Snippets (Learn & Remix Real pCubes Formats!)
// ============================================================================

export interface AxisSymmetryPreset {
  id: string;
  label: string;
  axes: () => DesignerAxisGroup[];
}

export const AXIS_SYMMETRY_PRESETS: AxisSymmetryPreset[] = [
  {
    id: 'cubic-3',
    label: 'Cubic 3-Axis (3×3)',
    axes: () => [
      { id: 'ax-x', label: 'X Axis', norm: [1, 0, 0], base: [0, 0, 0], planes: '-D; D', turningAngle: 'Pi / 2' },
      { id: 'ax-y', label: 'Y Axis', norm: [0, 1, 0], base: [0, 0, 0], planes: '-D; D', turningAngle: 'Pi / 2' },
      { id: 'ax-z', label: 'Z Axis', norm: [0, 0, 1], base: [0, 0, 0], planes: '-D; D', turningAngle: 'Pi / 2' },
    ],
  },
  {
    id: 'mixup-3',
    label: 'Mixup (45° Middle)',
    axes: () => [
      { id: 'ax-x', label: 'X Axis', norm: [1, 0, 0], base: [0, 0, 0], planes: '-0.207; 0.207', turningAngle: 'Pi/2; Pi/4; Pi/2' },
      { id: 'ax-y', label: 'Y Axis', norm: [0, 1, 0], base: [0, 0, 0], planes: '-0.207; 0.207', turningAngle: 'Pi/2; Pi/4; Pi/2' },
      { id: 'ax-z', label: 'Z Axis', norm: [0, 0, 1], base: [0, 0, 0], planes: '-0.207; 0.207', turningAngle: 'Pi/2; Pi/4; Pi/2' },
    ],
  },
  {
    id: 'bump-3',
    label: 'Mirror Bump (Offset Core)',
    axes: () => [
      { id: 'ax-x', label: 'X Axis', norm: [1, 0, 0], base: [-0.12, -0.05, 0.09], planes: '-0.18; 0.18', turningAngle: 'Pi / 2' },
      { id: 'ax-y', label: 'Y Axis', norm: [0, 1, 0], base: [-0.12, -0.05, 0.09], planes: '-0.18; 0.18', turningAngle: 'Pi / 2' },
      { id: 'ax-z', label: 'Z Axis', norm: [0, 0, 1], base: [-0.12, -0.05, 0.09], planes: '-0.18; 0.18', turningAngle: 'Pi / 2' },
    ],
  },
  {
    id: 'skewb-4',
    label: 'Vertex 4-Axis (Skewb)',
    axes: () => [
      { id: 'ax-v1', label: 'Corner 1', norm: [1, 1, 1], base: [0, 0, 0], planes: '0', turningAngle: '2 * Pi / 3' },
      { id: 'ax-v2', label: 'Corner 2', norm: [1, -1, -1], base: [0, 0, 0], planes: '0', turningAngle: '2 * Pi / 3' },
      { id: 'ax-v3', label: 'Corner 3', norm: [-1, 1, -1], base: [0, 0, 0], planes: '0', turningAngle: '2 * Pi / 3' },
      { id: 'ax-v4', label: 'Corner 4', norm: [-1, -1, 1], base: [0, 0, 0], planes: '0', turningAngle: '2 * Pi / 3' },
    ],
  },
  {
    id: 'edge-6',
    label: 'Edge 6-Axis (Helicopter)',
    axes: () => [
      { id: 'ax-e1', label: 'Edge XY+', norm: [1, 1, 0], base: [0, 0, 0], planes: '-0.29; 0.29', turningAngle: 'Pi' },
      { id: 'ax-e2', label: 'Edge XY-', norm: [1, -1, 0], base: [0, 0, 0], planes: '-0.29; 0.29', turningAngle: 'Pi' },
      { id: 'ax-e3', label: 'Edge XZ+', norm: [1, 0, 1], base: [0, 0, 0], planes: '-0.29; 0.29', turningAngle: 'Pi' },
      { id: 'ax-e4', label: 'Edge XZ-', norm: [1, 0, -1], base: [0, 0, 0], planes: '-0.29; 0.29', turningAngle: 'Pi' },
      { id: 'ax-e5', label: 'Edge YZ+', norm: [0, 1, 1], base: [0, 0, 0], planes: '-0.29; 0.29', turningAngle: 'Pi' },
      { id: 'ax-e6', label: 'Edge YZ-', norm: [0, 1, -1], base: [0, 0, 0], planes: '-0.29; 0.29', turningAngle: 'Pi' },
    ],
  },
  {
    id: 'dodeca-6',
    label: 'Dodeca 6-Axis (Megaminx)',
    axes: () => [
      { id: 'ax-d1', label: 'Dodeca 1', norm: [0, 1, 1.618], base: [0, 0, 0], planes: '-0.34; 0.34', turningAngle: '2 * Pi / 5' },
      { id: 'ax-d2', label: 'Dodeca 2', norm: [0, -1, 1.618], base: [0, 0, 0], planes: '-0.34; 0.34', turningAngle: '2 * Pi / 5' },
      { id: 'ax-d3', label: 'Dodeca 3', norm: [1, 1.618, 0], base: [0, 0, 0], planes: '-0.34; 0.34', turningAngle: '2 * Pi / 5' },
      { id: 'ax-d4', label: 'Dodeca 4', norm: [-1, 1.618, 0], base: [0, 0, 0], planes: '-0.34; 0.34', turningAngle: '2 * Pi / 5' },
      { id: 'ax-d5', label: 'Dodeca 5', norm: [1.618, 0, 1], base: [0, 0, 0], planes: '-0.34; 0.34', turningAngle: '2 * Pi / 5' },
      { id: 'ax-d6', label: 'Dodeca 6', norm: [-1.618, 0, 1], base: [0, 0, 0], planes: '-0.34; 0.34', turningAngle: '2 * Pi / 5' },
    ],
  },
];

export const BASE_SOLID_OPTIONS: Array<{ id: BaseSolidKind; label: string }> = [
  { id: 'cube', label: 'Cube' },
  { id: 'cuboid', label: 'Cuboid' },
  { id: 'tetrahedron', label: 'Tetrahedron' },
  { id: 'octahedron', label: 'Octahedron' },
  { id: 'dodecahedron', label: 'Dodecahedron' },
  { id: 'icosahedron', label: 'Icosahedron' },
  { id: 'cuboctahedron', label: 'Cuboctahedron' },
  { id: 'rhombicDodecahedron', label: 'Rhombic Dodeca' },
  { id: 'truncatedCube', label: 'Truncated Cube' },
  { id: 'truncatedOctahedron', label: 'Truncated Octa' },
  { id: 'prism', label: 'N-gon Prism' },
  { id: 'sphere', label: 'Geodesic Sphere' },
];

export interface XmlStarterSnippet {
  id: string;
  label: string;
  badge: string;
  xml: string;
}

export const PCUBES_XML_SNIPPETS: XmlStarterSnippet[] = [
  {
    id: 'classic-3x3',
    label: 'Classic 3×3×3',
    badge: 'Cubic',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Custom 3×3×3 Cube</Name>
        <Menu>3D Lab\\Custom XML\\Custom 3x3x3</Menu>
        <Inventor>Ernő Rubik / You</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := W / 3;
    </Script>

    <Axes TurningAngles = "Pi / 2" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 0; 0" />
        <Axis NormVector = "0; 1; 0" />
        <Axis NormVector = "0; 0; 1" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Cube.xml" />
        <SplitByAxes />
        <RemoveGrayParts />
    </Figure>
</xml>`,
  },
  {
    id: 'mirror-bump',
    label: 'Mirror Bump 3×3',
    badge: 'Offset Core',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Mirror Bump 3×3</Name>
        <Menu>3D Lab\\Custom XML\\Mirror Bump 3x3</Menu>
        <Inventor>Hidetoshi Takeji (Inspired)</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := 0.18;
    </Script>

    <Axes TurningAngles = "Pi / 2" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 0; 0" BaseVector = "-0.12; -0.05; 0.09" />
        <Axis NormVector = "0; 1; 0" BaseVector = "-0.12; -0.05; 0.09" />
        <Axis NormVector = "0; 0; 1" BaseVector = "-0.12; -0.05; 0.09" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Cube.xml" />
        <SplitByAxes />
        <RemoveGrayParts />
        <MonoColor Color = "clGold" />
    </Figure>
</xml>`,
  },
  {
    id: 'mixup-45',
    label: 'Oskar Mixup (45°)',
    badge: 'Shapeshift',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Custom Mixup 3×3 (45° Middle)</Name>
        <Menu>3D Lab\\Custom XML\\Custom Mixup</Menu>
        <Inventor>Oskar van Deventer (Inspired)</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := W * (Sqrt(2) - 1);
    </Script>

    <Axes TurningAngles = "Pi / 2; Pi / 4; Pi / 2" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 0; 0" />
        <Axis NormVector = "0; 1; 0" />
        <Axis NormVector = "0; 0; 1" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Cube.xml" />
        <SplitByAxes />
        <RemoveGrayParts />
    </Figure>
</xml>`,
  },
  {
    id: 'ghost-cube',
    label: 'Ghost Cube',
    badge: 'Twisted',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Custom Ghost Cube</Name>
        <Menu>3D Lab\\Custom XML\\Custom Ghost Cube</Menu>
        <Inventor>Adam G. Cowan (Inspired)</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := 0.17;
    </Script>

    <Axes TurningAngles = "Pi / 2" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 0; 0" />
        <Axis NormVector = "0; 1; 0" />
        <Axis NormVector = "0; 0; 1" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Cube.xml" />
        <Rotate Axis = "0.55; 1; 0.35" Angle = "DegToRad(26)" />
        <SplitByAxes />
        <RemoveGrayParts />
        <MonoColor Color = "clSilver" />
    </Figure>
</xml>`,
  },
  {
    id: 'bandaged-222',
    label: 'Bandaged 2×2×2 Block',
    badge: 'Bandaged',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Bandaged 2×2×2 Block Cube</Name>
        <Menu>3D Lab\\Custom XML\\Bandaged 2x2x2</Menu>
        <Inventor>Cubix Maker</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := W / 3;
    </Script>

    <Axes TurningAngles = "Pi / 2" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 0; 0" />
        <Axis NormVector = "0; 1; 0" />
        <Axis NormVector = "0; 0; 1" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Cube.xml" />
        <SplitByAxes />
        <RemoveGrayParts />
        <MergeByBox Min = "0; 0; 0" Max = "0.6; 0.6; 0.6" />
    </Figure>
</xml>`,
  },
  {
    id: 'void-cube',
    label: 'Void Cube',
    badge: 'Hollow',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Void 3×3×3 Cube</Name>
        <Menu>3D Lab\\Custom XML\\Void Cube</Menu>
        <Inventor>Katsuhiko Okamoto (Inspired)</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := W / 3;
    </Script>

    <Axes TurningAngles = "Pi / 2" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 0; 0" />
        <Axis NormVector = "0; 1; 0" />
        <Axis NormVector = "0; 0; 1" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Cube.xml" />
        <SplitByAxes />
        <RemoveGrayParts />
        <RemoveByBox Min = "-0.15; -0.15; -0.6" Max = "0.15; 0.15; 0.6" />
        <RemoveByBox Min = "-0.6; -0.15; -0.15" Max = "0.6; 0.15; 0.15" />
        <RemoveByBox Min = "-0.15; -0.6; -0.15" Max = "0.15; 0.6; 0.15" />
    </Figure>
</xml>`,
  },
  {
    id: 'crazy-circle',
    label: 'Crazy Circle 3×3',
    badge: 'Circle',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Crazy Circle 3×3</Name>
        <Menu>3D Lab\\Custom XML\\Crazy Circle</Menu>
        <Inventor>Cubix Maker</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := W / 3;
        R := 0.34;
    </Script>

    <Axes TurningAngles = "Pi / 2" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 0; 0" />
        <Axis NormVector = "0; 1; 0" />
        <Axis NormVector = "0; 0; 1" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Cube.xml" />
        <Circle Radius = "R" Center = "0; 0; 0.5" Color = "clCyan" />
        <Circle Radius = "R" Center = "0; 0; -0.5" Color = "clPink" />
        <SplitByAxes />
        <RemoveGrayParts />
    </Figure>
</xml>`,
  },
  {
    id: 'curvy-copter',
    label: 'Curvy Copter (Jumble)',
    badge: 'Edge-Turn',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Curvy Copter (Edge Jumbling)</Name>
        <Menu>3D Lab\\Custom XML\\Curvy Copter</Menu>
        <Inventor>Tom van der Zanden (Inspired)</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := 0.29;
    </Script>

    <Axes TurningAngles = "Pi" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 1; 0" />
        <Axis NormVector = "1; -1; 0" />
        <Axis NormVector = "1; 0; 1" />
        <Axis NormVector = "1; 0; -1" />
        <Axis NormVector = "0; 1; 1" />
        <Axis NormVector = "0; 1; -1" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Cube.xml" />
        <SplitByAxes />
        <RemoveGrayParts />
    </Figure>
</xml>`,
  },
  {
    id: 'rhombic-dodeca',
    label: 'Rhombic Dodecahedron',
    badge: '12-Face',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Rhombic Dodecahedron Cube</Name>
        <Menu>3D Lab\\Custom XML\\Rhombic Dodecahedron</Menu>
        <Inventor>Cubix Maker</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := 0.24;
    </Script>

    <Axes TurningAngles = "Pi / 2" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 0; 0" />
        <Axis NormVector = "0; 1; 0" />
        <Axis NormVector = "0; 0; 1" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\RhombicDodecahedron.xml" />
        <SplitByAxes />
        <RemoveGrayParts />
    </Figure>
</xml>`,
  },
  {
    id: 'icosahedron',
    label: 'Face-Turn Icosahedron',
    badge: '20-Face',
    xml: `<?xml version = "1.0" encoding = "UTF-8"?>
<xml Data_Version = "2" >
    <Interface>
        <Name>Face-Turning Icosahedron</Name>
        <Menu>3D Lab\\Custom XML\\Icosahedron</Menu>
        <Inventor>Cubix Maker</Inventor>
    </Interface>

    <Script>
        W := 0.5;
        D := 0.34;
        InvPhi := 1 / Phi;
    </Script>

    <Axes TurningAngles = "2 * Pi / 3" PlaneDistances = "-D; D" >
        <Axis NormVector = "1; 1; 1" />
        <Axis NormVector = "1; 1; -1" />
        <Axis NormVector = "1; -1; 1" />
        <Axis NormVector = "-1; 1; 1" />
        <Axis NormVector = "0; InvPhi; Phi" />
        <Axis NormVector = "0; -InvPhi; Phi" />
        <Axis NormVector = "InvPhi; Phi; 0" />
        <Axis NormVector = "-InvPhi; Phi; 0" />
        <Axis NormVector = "Phi; 0; InvPhi" />
        <Axis NormVector = "Phi; 0; -InvPhi" />
    </Axes>

    <Figure>
        <LoadFrom File = "Figures\\Icosahedron.xml" />
        <SplitByAxes />
        <RemoveGrayParts />
    </Figure>
</xml>`,
  },
];

// ============================================================================
// Reverse-Engineer Eligible Library PCubesRawPuzzle -> Editable Lab Design
// ============================================================================

function formatNiceAngleExpr(rad: number): string {
  const abs = Math.abs(rad);
  if (abs < 1e-4) return '0';
  const known: [number, string][] = [
    [Math.PI / 6, 'Pi / 6'],
    [Math.PI / 5, 'Pi / 5'],
    [Math.PI / 4, 'Pi / 4'],
    [Math.PI / 3, 'Pi / 3'],
    [(2 * Math.PI) / 5, '2 * Pi / 5'],
    [Math.PI / 2, 'Pi / 2'],
    [(2 * Math.PI) / 3, '2 * Pi / 3'],
    [Math.PI, 'Pi'],
  ];
  for (const [val, expr] of known) {
    if (Math.abs(abs - val) < 0.035) return expr;
  }
  const deg = Math.round((abs * 180) / Math.PI);
  return `DegToRad(${deg})`;
}

function prettifyAxisNormal(n: V3): V3 {
  const u = norm3(n);
  // Snap near-standard vectors (cubic, edge-diagonal, corner-diagonal) for clean Designer inputs
  const candidates: V3[] = [
    [1, 0, 0], [0, 1, 0], [0, 0, 1],
    [1, 1, 0], [1, -1, 0], [1, 0, 1], [1, 0, -1], [0, 1, 1], [0, 1, -1],
    [1, 1, 1], [1, 1, -1], [1, -1, 1], [-1, 1, 1],
  ];
  for (const c of candidates) {
    const cu = norm3(c);
    const d = dot3(u, cu);
    if (Math.abs(d) > 0.996) {
      return d >= 0 ? c : ([-c[0], -c[1], -c[2]] as V3);
    }
  }
  return [
    Number(u[0].toFixed(3)),
    Number(u[1].toFixed(3)),
    Number(u[2].toFixed(3)),
  ];
}

function formatNumClean(v: number): string {
  const r = Math.abs(v) < 1e-3 ? 0 : Number(v.toFixed(3));
  return String(r);
}

/**
 * Inspects a static pCubes library puzzle and determines whether it can be cleanly
 * edited in the 3D Generator Lab (Visual Designer + pCubes XML).
 * Returns a pre-populated `CustomPuzzleDesign` if eligible, or `null` for complex
 * non-convex / custom-mesh / multi-compound puzzles that aren't representable by a
 * single base polyhedron + plane cuts.
 */
export function inferEditableDesignFromPCubes(raw: PCubesRawPuzzle): CustomPuzzleDesign | null {
  if (!raw || !raw.ok || !Array.isArray(raw.parts) || !Array.isArray(raw.axes)) return null;
  if (raw.parts.length < 4 || raw.parts.length > 650) return null;

  const enabledAxes = raw.axes.filter((ax) => ax.enabled && ax.layers.length >= 2);
  if (enabledAxes.length === 0 || enabledAxes.length > 16) return null;

  // Reject compound/connected-gear puzzles or complex multi-part curves
  if (enabledAxes.some((ax) => ax.connected && ax.connected.length > 0)) return null;

  // Compute overall bounding box & collect clustered outer colored face normals
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  const faceNormals: V3[] = [];
  const uniqueColors = new Set<string>();
  let totalColoredFaces = 0;

  for (const part of raw.parts) {
    const v = part.v;
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    for (const f of part.f) {
      if (!f.c || f.i.length < 3) continue;
      totalColoredFaces++;
      uniqueColors.add(f.c.toLowerCase());

      const i0 = f.i[0] * 3;
      const i1 = f.i[1] * 3;
      const i2 = f.i[2] * 3;
      const ax = v[i1] - v[i0], ay = v[i1 + 1] - v[i0 + 1], az = v[i1 + 2] - v[i0 + 2];
      const bx = v[i2] - v[i0], by = v[i2 + 1] - v[i0 + 1], bz = v[i2 + 2] - v[i0 + 2];
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-6) continue;
      const n: V3 = [nx / len, ny / len, nz / len];

      // Cluster parallel normals
      let matched = false;
      for (let k = 0; k < faceNormals.length; k++) {
        if (dot3(faceNormals[k], n) > 0.985) {
          matched = true;
          break;
        }
      }
      if (!matched) {
        faceNormals.push(n);
        if (faceNormals.length > 64) break;
      }
    }
  }

  if (totalColoredFaces === 0) return null;
  const extentX = maxX - minX;
  const extentY = maxY - minY;
  const extentZ = maxZ - minZ;
  const maxExtent = Math.max(extentX, extentY, extentZ);
  if (maxExtent < 1e-4) return null;

  // Normalize puzzle scale to standard pCubes W = 0.5 (diameter = 1.0)
  const normScale = 1.0 / maxExtent;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  // Classify outer base polyhedron from clustered face normals
  let baseSolid: BaseSolidKind | null = null;
  let prismSides = 6;
  let scaleX = 1;
  let scaleY = 1;
  let scaleZ = 1;

  const isAxisAligned = (n: V3) =>
    Math.abs(n[0]) > 0.985 || Math.abs(n[1]) > 0.985 || Math.abs(n[2]) > 0.985;
  const isCornerDiag = (n: V3) =>
    Math.abs(Math.abs(n[0]) - Math.abs(n[1])) < 0.08 &&
    Math.abs(Math.abs(n[1]) - Math.abs(n[2])) < 0.08 &&
    Math.abs(n[0]) > 0.5;
  const isEdgeDiag = (n: V3) => {
    const a = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])].sort((p, q) => p - q);
    return a[0] < 0.08 && Math.abs(a[1] - a[2]) < 0.08 && a[2] > 0.65;
  };

  const fCount = faceNormals.length;
  const alignedCount = faceNormals.filter(isAxisAligned).length;
  const diagCount = faceNormals.filter(isCornerDiag).length;
  const edgeCount = faceNormals.filter(isEdgeDiag).length;

  if (fCount === 6 && alignedCount === 6) {
    const rx = extentX / maxExtent;
    const ry = extentY / maxExtent;
    const rz = extentZ / maxExtent;
    const isCube = Math.abs(rx - 1) < 0.04 && Math.abs(ry - 1) < 0.04 && Math.abs(rz - 1) < 0.04;
    baseSolid = isCube ? 'cube' : 'cuboid';
    scaleX = Number(rx.toFixed(2));
    scaleY = Number(ry.toFixed(2));
    scaleZ = Number(rz.toFixed(2));
  } else if (fCount === 4) {
    baseSolid = 'tetrahedron';
  } else if (fCount === 8 && diagCount >= 6) {
    baseSolid = 'octahedron';
  } else if (fCount === 12 && edgeCount >= 10) {
    baseSolid = 'rhombicDodecahedron';
  } else if (fCount === 12) {
    baseSolid = 'dodecahedron';
  } else if (fCount === 14 && alignedCount === 6 && diagCount === 8) {
    baseSolid = 'cuboctahedron';
  } else if (fCount === 20) {
    baseSolid = 'icosahedron';
  } else if (fCount >= 5 && fCount <= 14) {
    // Check if N-gon prism (2 antipodal polar caps + N equatorial normals orthogonal to cap!)
    const yCaps = faceNormals.filter((n) => Math.abs(n[1]) > 0.98).length;
    const eqSides = faceNormals.filter((n) => Math.abs(n[1]) < 0.06).length;
    if (yCaps === 2 && eqSides === fCount - 2 && eqSides >= 3 && eqSides <= 12) {
      baseSolid = 'prism';
      prismSides = eqSides;
    }
  } else if (fCount >= 26) {
    baseSolid = 'sphere';
  }

  if (!baseSolid) return null;

  // Extract clean DesignerAxisGroup entries from raw.axes
  const designerAxes: DesignerAxisGroup[] = [];
  for (let i = 0; i < enabledAxes.length; i++) {
    const ax = enabledAxes[i];
    const origNorm = norm3(ax.norm);
    const prettyNorm = prettifyAxisNormal(origNorm);
    const signFlip = dot3(origNorm, prettyNorm) < 0 ? -1 : 1;

    // Shift base relative to puzzle center and scale into W=0.5 space
    const relBase: V3 = [
      (ax.base[0] - cx) * normScale,
      (ax.base[1] - cy) * normScale,
      (ax.base[2] - cz) * normScale,
    ];
    const cleanBase: V3 = [
      Math.abs(relBase[0]) < 0.01 ? 0 : Number(relBase[0].toFixed(3)),
      Math.abs(relBase[1]) < 0.01 ? 0 : Number(relBase[1].toFixed(3)),
      Math.abs(relBase[2]) < 0.01 ? 0 : Number(relBase[2].toFixed(3)),
    ];

    // Cut plane distances between consecutive layers
    const rawCuts: number[] = [];
    for (let l = 0; l < ax.layers.length - 1; l++) {
      const cutD = ax.layers[l].to;
      if (Number.isFinite(cutD) && Math.abs(cutD) < 500) {
        rawCuts.push(cutD * normScale * signFlip);
      }
    }
    rawCuts.sort((a, b) => a - b);
    if (rawCuts.length === 0) continue;

    // Turning angles per layer
    const orderedLayers = signFlip >= 0 ? ax.layers : [...ax.layers].reverse();
    const layerAngleExprs = orderedLayers.map((l) => {
      if (l.fixed || !l.angles || l.angles.length === 0) return '0';
      // Atomic positive step angle is the smallest positive value in l.angles
      let minPos = Math.PI * 2;
      for (const a of l.angles) {
        const pos = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        if (pos > 0.02 && pos < minPos) minPos = pos;
      }
      return formatNiceAngleExpr(minPos > Math.PI * 1.99 ? Math.PI / 2 : minPos);
    });

    const allSameAngle = layerAngleExprs.every((e) => e === layerAngleExprs[0]);
    const turningAngle = allSameAngle ? layerAngleExprs[0] : layerAngleExprs.join('; ');

    designerAxes.push({
      id: `imp-ax-${i}`,
      label: `Axis ${i + 1}`,
      norm: prettyNorm,
      base: cleanBase,
      planes: rawCuts.map(formatNumClean).join('; '),
      turningAngle,
    });
  }

  if (designerAxes.length === 0) return null;

  const isMono = uniqueColors.size === 1;
  const monoColor = isMono ? Array.from(uniqueColors)[0] : 'clSilver';

  return {
    name: `${raw.name} (Lab)`,
    inventor: raw.inventor || 'Cubix Remix',
    baseSolid,
    scaleX,
    scaleY,
    scaleZ,
    prismSides,
    ghostAngleDeg: 0,
    voidCenter: false,
    monoMirror: isMono,
    monoColor,
    crazyCircle: false,
    crazyRadius: 0.34,
    bandagePreset: 'none',
    axes: designerAxes,
  };
}
