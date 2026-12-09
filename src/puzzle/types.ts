export type Axis = 'x' | 'y' | 'z';

export type PuzzleMode = 'nxn' | 'mixup' | 'bagua' | 'pcubes' | 'hyper4d' | 'magictile';

export type MagicTilePresetId = string;

export type Hyper4DFamily =
  | 'tesseract'
  | 'hypercuboid'
  | 'simplex5'
  | 'orthoplex16'
  | 'cell24'
  | 'cell120'
  | 'prism4d'
  | 'duoprism';

export type Prism4DBase = 'tetra' | 'octa' | 'dodec' | 'icosa';

export interface Hyper4DConfig {
  family: Hyper4DFamily;
  /** For tesseract: n in 2..5 */
  n?: number;
  /** For hypercuboid: [ax, ay, az, aw] each in 1..4 */
  dims?: [number, number, number, number];
  /** For simplex5 / orthoplex16 / cell24 / duoprism / prism4d: 2..4 */
  layers?: number;
  /** For prism4d: base 3D Platonic solid */
  prismBase?: Prism4DBase;
  /** For prism4d: W-axis extrusion layers (2..4) */
  prismWLayers?: number;
  /** For duoprism {p} x {q}: polygon sides p, q in 3..10 */
  duoP?: number;
  duoQ?: number;
}

export type CubeStyle = 'classic' | 'stickerless';

export type HandsStyle = 'robot' | 'human' | 'cyborg' | 'skeleton';

export type UITheme = 'atelier' | 'hardware' | 'blueprint' | 'carbon';

export type FaceColor = 'W' | 'Y' | 'G' | 'B' | 'R' | 'O';

export const FACE_COLORS_HEX: Record<FaceColor, number> = {
  W: 0xf4f6f8, // Pure crisp white
  Y: 0xffd500, // Classic vibrant yellow
  G: 0x009b48, // Classic Rubik's green
  B: 0x0046ad, // Classic Rubik's blue
  R: 0xb71234, // Classic Rubik's red
  O: 0xff5800, // Classic Rubik's orange
};

export const FACE_COLORS_CSS: Record<FaceColor, string> = {
  W: '#f4f6f8',
  Y: '#ffd500',
  G: '#009b48',
  B: '#0046ad',
  R: '#b71234',
  O: '#ff5800',
};

export interface PuzzleMove {
  axis: Axis;
  layer: number;
  /**
   * Number of atomic angle steps:
   * - In NxN mode: 1 step = +90° (CCW looking from +axis)
   * - In Mixup mode: 1 step = +45° (outer layers always use even steps: ±2)
   */
  steps: number;
  notation: string;
  /** Optional scramble phase label shown during multi-phase scrambles */
  phaseLabel?: string;
}

export interface MoveCheckResult {
  allowed: boolean;
  pieceIds: number[];
  blockingIds: number[];
  stepAngleRad: number;
}

export interface StickerInfo {
  color: FaceColor;
  localNormal: [number, number, number];
  localCenter: [number, number, number];
  localTangentU: [number, number, number];
  localTangentV: [number, number, number];
  width: number;
  height: number;
}
