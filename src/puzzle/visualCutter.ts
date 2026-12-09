/**
 * Intuitive Hover-to-Slice 3D Puzzle Sculptor & Live Non-Blocking Analyzer.
 *
 * Instead of abstract 3D normal math or confusing 2D line projection:
 *  - Hover directly on any Face, Corner, or Edge of the 3D solid.
 *  - Glowing 3D cutting planes align immediately to that feature at your chosen Depth
 *    (Center = 2x2, 1/3 = 3x3, 1/4 = 4x4, etc.).
 *  - A live mobility probe tests whether the resulting puzzle is NON-BLOCKING (emerald green)
 *    or BLOCKING/BANDAGED (amber) BEFORE you even click, explaining why in plain English!
 */

import * as THREE from 'three';
import { PCubesEngine } from './pcubesEngine';
import {
  CustomPuzzleDesign,
  DesignerAxisGroup,
  compilePCubesXml,
  designToPCubesXml,
} from './pcubesXmlEngine';
import { V3, dot3, norm3 } from './procedural3d';

export type CutFeatureKind = 'face' | 'corner' | 'edge';

export interface PreviewCutPlane {
  norm: V3;
  xmlDist: number;
  worldDist: number;
  isPrimary: boolean;
}

export type MobilityStatus = 'blank' | 'free' | 'blocking' | 'locked';

export interface DesignMobilityReport {
  status: MobilityStatus;
  title: string;
  detail: string;
  parts: number;
  axes: number;
  openAxes: number;
}

export interface HoverCutPreview {
  featureKind: CutFeatureKind;
  norm: V3;
  xmlDist: number;
  planes: PreviewCutPlane[];
  axisLabel: string;
  turnExpr: string;
  /** Live simulation of what the puzzle's mobility will be AFTER applying this cut */
  predictedMobility: DesignMobilityReport;
}

const PHI = (1 + Math.sqrt(5)) / 2;

const FACE_AXES: { norm: V3; label: string; turn: string }[] = [
  { norm: [1, 0, 0], label: 'X Face (Left / Right)', turn: 'Pi / 2' },
  { norm: [0, 1, 0], label: 'Y Face (Top / Bottom)', turn: 'Pi / 2' },
  { norm: [0, 0, 1], label: 'Z Face (Front / Back)', turn: 'Pi / 2' },
];

const CORNER_AXES: { norm: V3; label: string; turn: string }[] = [
  { norm: [1, 1, 1], label: 'Corner Axis (1,1,1)', turn: '2 * Pi / 3' },
  { norm: [1, -1, -1], label: 'Corner Axis (1,-1,-1)', turn: '2 * Pi / 3' },
  { norm: [-1, 1, -1], label: 'Corner Axis (-1,1,-1)', turn: '2 * Pi / 3' },
  { norm: [-1, -1, 1], label: 'Corner Axis (-1,-1,1)', turn: '2 * Pi / 3' },
];

const EDGE_AXES: { norm: V3; label: string; turn: string }[] = [
  { norm: [1, 1, 0], label: 'Edge Axis (XY+)', turn: 'Pi' },
  { norm: [1, -1, 0], label: 'Edge Axis (XY-)', turn: 'Pi' },
  { norm: [1, 0, 1], label: 'Edge Axis (XZ+)', turn: 'Pi' },
  { norm: [1, 0, -1], label: 'Edge Axis (XZ-)', turn: 'Pi' },
  { norm: [0, 1, 1], label: 'Edge Axis (YZ+)', turn: 'Pi' },
  { norm: [0, 1, -1], label: 'Edge Axis (YZ-)', turn: 'Pi' },
];

const DODECA_AXES: { norm: V3; label: string; turn: string }[] = [
  { norm: [0, 1, PHI], label: 'Dodeca Face', turn: '2 * Pi / 5' },
  { norm: [0, -1, PHI], label: 'Dodeca Face', turn: '2 * Pi / 5' },
  { norm: [1, PHI, 0], label: 'Dodeca Face', turn: '2 * Pi / 5' },
  { norm: [-1, PHI, 0], label: 'Dodeca Face', turn: '2 * Pi / 5' },
  { norm: [PHI, 0, 1], label: 'Dodeca Face', turn: '2 * Pi / 5' },
  { norm: [-PHI, 0, 1], label: 'Dodeca Face', turn: '2 * Pi / 5' },
];

/**
 * Given a 3D hit point & surface normal on the puzzle, resolve the cleanest target cut axis
 * for the selected feature tool (`face`, `corner`, or `edge`).
 */
export function resolveHoveredFeatureAxis(
  hitPoint: THREE.Vector3,
  hitNormal: THREE.Vector3,
  featureKind: CutFeatureKind,
  baseSolid: CustomPuzzleDesign['baseSolid'],
): { norm: V3; label: string; turn: string; orbit: V3[]; hitSign: 1 | -1 } {
  const dirFromCenter = hitPoint.lengthSq() > 1e-4 ? hitPoint.clone().normalize() : hitNormal.clone().normalize();
  const hNorm: V3 = [hitNormal.x, hitNormal.y, hitNormal.z];
  const hDir: V3 = [dirFromCenter.x, dirFromCenter.y, dirFromCenter.z];

  // For Dodecahedron / Icosahedron in Face mode, snap to their true faces!
  if (featureKind === 'face' && baseSolid === 'dodecahedron') {
    let best = DODECA_AXES[0];
    let bestDot = -1;
    let bestSigned = 1;
    for (const ca of DODECA_AXES) {
      const sd = dot3(norm3(ca.norm), norm3(hNorm));
      const d = Math.abs(sd);
      if (d > bestDot) {
        bestDot = d;
        bestSigned = sd;
        best = ca;
      }
    }
    return {
      norm: best.norm,
      label: best.label,
      turn: best.turn,
      orbit: DODECA_AXES.map((a) => a.norm),
      hitSign: bestSigned >= 0 ? 1 : -1,
    };
  }

  if (featureKind === 'face' && (baseSolid === 'tetrahedron' || baseSolid === 'octahedron')) {
    let best = CORNER_AXES[0];
    let bestDot = -1;
    let bestSigned = 1;
    for (const ca of CORNER_AXES) {
      const sd = dot3(norm3(ca.norm), norm3(hNorm));
      const d = Math.abs(sd);
      if (d > bestDot) {
        bestDot = d;
        bestSigned = sd;
        best = ca;
      }
    }
    return {
      norm: best.norm,
      label: best.label.replace('Corner', 'Face'),
      turn: '2 * Pi / 3',
      orbit: CORNER_AXES.map((a) => a.norm),
      hitSign: bestSigned >= 0 ? 1 : -1,
    };
  }

  if (featureKind === 'face') {
    let best = FACE_AXES[0];
    let bestDot = -1;
    let bestSigned = 1;
    for (const ca of FACE_AXES) {
      const sd = dot3(norm3(ca.norm), norm3(hNorm));
      const d = Math.abs(sd);
      if (d > bestDot) {
        bestDot = d;
        bestSigned = sd;
        best = ca;
      }
    }
    return {
      norm: best.norm,
      label: best.label,
      turn: best.turn,
      orbit: FACE_AXES.map((a) => a.norm),
      hitSign: bestSigned >= 0 ? 1 : -1,
    };
  }

  if (featureKind === 'corner') {
    let best = CORNER_AXES[0];
    let bestDot = -1;
    let bestSigned = 1;
    for (const ca of CORNER_AXES) {
      const sd = dot3(norm3(ca.norm), norm3(hDir));
      const d = Math.abs(sd);
      if (d > bestDot) {
        bestDot = d;
        bestSigned = sd;
        best = ca;
      }
    }
    return {
      norm: best.norm,
      label: best.label,
      turn: best.turn,
      orbit: CORNER_AXES.map((a) => a.norm),
      hitSign: bestSigned >= 0 ? 1 : -1,
    };
  }

  // featureKind === 'edge'
  let best = EDGE_AXES[0];
  let bestDot = -1;
  let bestSigned = 1;
  for (const ca of EDGE_AXES) {
    const sd = dot3(norm3(ca.norm), norm3(hDir));
    const d = Math.abs(sd);
    if (d > bestDot) {
      bestDot = d;
      bestSigned = sd;
      best = ca;
    }
  }
  return {
    norm: best.norm,
    label: best.label,
    turn: best.turn,
    orbit: EDGE_AXES.map((a) => a.norm),
    hitSign: bestSigned >= 0 ? 1 : -1,
  };
}

/**
 * Default feature axis for 1-click "Apply Cut" button when the cursor isn't hovering a mesh.
 */
export function getDefaultFeatureAxis(
  featureKind: CutFeatureKind,
  baseSolid: CustomPuzzleDesign['baseSolid'],
): { norm: V3; label: string; turn: string; orbit: V3[]; hitSign: 1 | -1 } {
  return resolveHoveredFeatureAxis(
    new THREE.Vector3(1, 0.4, 0.2),
    new THREE.Vector3(1, 0, 0),
    featureKind,
    baseSolid,
  );
}

/**
 * Apply a hover-cut (feature axis + depth + symmetry + mirrorPair + turnAngle) onto a design.
 */
export function applyFeatureCutToDesign(
  design: CustomPuzzleDesign,
  opts: {
    primaryNorm: V3;
    orbitNormals: V3[];
    xmlDist: number;
    allMatchingAxes: boolean;
    mirrorPair: boolean;
    turnExpr: string;
    labelPrefix: string;
  },
): CustomPuzzleDesign {
  const nextAxes: DesignerAxisGroup[] = design.axes.map((ax) => ({
    ...ax,
    norm: [...ax.norm] as V3,
    base: [...ax.base] as V3,
  }));

  const targetNormals = opts.allMatchingAxes ? opts.orbitNormals : [opts.primaryNorm];
  const absD = Number(Math.abs(opts.xmlDist).toFixed(3));
  const distsToAdd =
    opts.mirrorPair && absD > 0.015 ? [-absD, absD] : [Number(opts.xmlDist.toFixed(3))];

  for (const n of targetNormals) {
    const nu = norm3(n);
    const existing = nextAxes.find((ax) => Math.abs(dot3(norm3(ax.norm), nu)) > 0.985);
    if (existing) {
      const sign = dot3(norm3(existing.norm), nu) >= 0 ? 1 : -1;
      const curDists = existing.planes
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          if (s === 'D') return 0.5 / 3;
          if (s === '-D') return -0.5 / 3;
          const v = Number(s);
          return Number.isFinite(v) ? v : null;
        })
        .filter((v): v is number => v !== null);

      for (const d of distsToAdd) {
        const mapped = Number((d * sign).toFixed(3));
        if (!curDists.some((ex) => Math.abs(ex - mapped) < 0.018)) {
          curDists.push(mapped);
        }
      }
      curDists.sort((a, b) => a - b);
      existing.planes = curDists
        .map((v) => (Math.abs(v) < 1e-3 ? '0' : String(Number(v.toFixed(3)))))
        .join('; ');
    } else {
      const sorted = [...distsToAdd].sort((a, b) => a - b);
      const idx = nextAxes.length + 1;
      nextAxes.push({
        id: `cut-${Date.now()}-${idx}`,
        label: `${opts.labelPrefix} ${idx}`,
        norm: n,
        base: [0, 0, 0],
        planes: sorted.map((v) => (Math.abs(v) < 1e-3 ? '0' : String(Number(v.toFixed(3))))).join('; '),
        turningAngle: opts.turnExpr,
      });
    }
  }

  return { ...design, axes: nextAxes };
}

/**
 * Evaluate whether a CustomPuzzleDesign is Non-Blocking (all axes stay free after turns),
 * Partially Blocking / Bandaged (shapeshifts or locks other axes), or Completely Locked.
 */
export function evaluateDesignMobility(design: CustomPuzzleDesign): DesignMobilityReport {
  if (design.axes.length === 0) {
    return {
      status: 'blank',
      title: 'Uncut Solid — Ready to Slice',
      detail: 'Hover a face on the cube and click to make your first cut (1/3 depth = classic 3×3!).',
      parts: 1,
      axes: 0,
      openAxes: 0,
    };
  }

  const xml = designToPCubesXml(design);
  const compiled = compilePCubesXml(xml);
  if (!compiled.ok) {
    return {
      status: 'locked',
      title: 'Invalid Cut Configuration',
      detail: compiled.error,
      parts: 0,
      axes: design.axes.length,
      openAxes: 0,
    };
  }

  const eng = new PCubesEngine(compiled.puzzle);
  const nAxes = eng.axes.length;
  const nParts = eng.parts.length;

  const countMobility = (e: PCubesEngine) => {
    let openAxes = 0;
    let openTurns = 0;
    for (let a = 0; a < e.axes.length; a++) {
      if (!e.axes[a].enabled) continue;
      let anyOnAxis = false;
      const seen = new Set<number>();
      for (let p = 0; p < e.parts.length; p++) {
        const pos = e.getPartPosition(a, p);
        if (seen.has(pos.iFrom)) continue;
        seen.add(pos.iFrom);
        if (e.checkTurnFromPart(a, p).allowed) {
          openTurns++;
          anyOnAxis = true;
        }
      }
      if (anyOnAxis) openAxes++;
    }
    return { openAxes, openTurns };
  };

  const baseMob = countMobility(eng);
  if (baseMob.openTurns === 0) {
    return {
      status: 'locked',
      title: 'Locked — No Free Turns',
      detail: 'Cuts or bandages block every rotation. Try Undo or click "Make Non-Blocking".',
      parts: nParts,
      axes: nAxes,
      openAxes: 0,
    };
  }

  // Probe representative turns on each axis to see if turning blocks other axes!
  let anyBlocking = false;
  let allTurnsBlock = true;
  let probedCount = 0;

  if (nParts <= 320) {
    for (let a = 0; a < nAxes && probedCount < 10; a++) {
      const seen = new Set<number>();
      for (let p = 0; p < nParts && probedCount < 10; p++) {
        const l0 = eng.getPartPosition(a, p).iFrom;
        if (seen.has(l0)) continue;
        seen.add(l0);
        const chk = eng.checkTurnFromPart(a, p);
        if (!chk.allowed || chk.validAngles.length === 0) continue;

        // Test the atomic turn angle (index 0)
        const probe = eng.clone();
        if (!probe.applyTurn(a, chk.layersMask, chk.validAngles[0])) continue;
        probedCount++;
        const after = countMobility(probe);
        if (after.openAxes < baseMob.openAxes || after.openTurns < baseMob.openTurns) {
          anyBlocking = true;
        } else {
          allTurnsBlock = false;
        }
        break; // 1 representative layer per axis keeps probe < 4ms
      }
    }
  } else {
    allTurnsBlock = false;
  }

  if (baseMob.openAxes < nAxes) {
    anyBlocking = true;
  }

  if (!anyBlocking) {
    return {
      status: 'free',
      title: `Non-Blocking · All ${nAxes} ${nAxes === 1 ? 'axis turns' : 'axes turn'} freely`,
      detail: 'Every cut aligns symmetrically — zero jamming or bandaging!',
      parts: nParts,
      axes: nAxes,
      openAxes: baseMob.openAxes,
    };
  }

  // Diagnose WHY it blocks so the user actually learns puzzle geometry!
  let reason = 'Asymmetric cuts or mixed axes cross each other after a turn.';
  if (design.bandagePreset !== 'none') {
    reason = 'Bandaged block fuses pieces across cut lines (classic bandaged puzzle).';
  } else if (Math.abs(design.ghostAngleDeg) > 0.5) {
    reason = 'Ghost twist offsets cuts — turns shapeshift cleanly like a Ghost Cube.';
  } else if (
    design.baseSolid === 'cuboid' ||
    Math.abs(design.scaleX - design.scaleY) > 0.05 ||
    Math.abs(design.scaleY - design.scaleZ) > 0.05
  ) {
    reason = 'Unequal side lengths with 90° turns cause shapeshift blocking (use 180° for non-blocking).';
  } else {
    // Check if an axis has asymmetric planes (e.g. only +0.167 without -0.167)
    const hasAsym = design.axes.some((ax) => {
      const vals = ax.planes
        .split(';')
        .map((s) => Number(s.trim()))
        .filter((v) => Number.isFinite(v));
      if (vals.length === 1 && Math.abs(vals[0]) > 0.02) return true;
      return false;
    });
    if (hasAsym) {
      reason = 'Single-sided cut lacks its ± mirror twin — enable ± Pair & All Axes for non-blocking.';
    } else if (design.axes.length > 3) {
      reason = 'Mixed axis families (e.g. Face + Corner/Edge) intersect and cause jumbling/blocking.';
    }
  }

  return {
    status: allTurnsBlock && baseMob.openAxes <= 1 ? 'locked' : 'blocking',
    title: 'Blocking / Bandaged Puzzle',
    detail: reason,
    parts: nParts,
    axes: nAxes,
    openAxes: baseMob.openAxes,
  };
}

/**
 * One-click "Make Non-Blocking" auto-fixer:
 *  - Clears bandages & ghost twist,
 *  - Symmetrizes cut depths (±d) across the primary axis family,
 *  - Ensures compatible turn angles (180° on rectangular axes, 90° on square cubic, 120° on corners).
 */
export function makeDesignNonBlocking(design: CustomPuzzleDesign): CustomPuzzleDesign {
  const cleanBase: CustomPuzzleDesign = {
    ...design,
    bandagePreset: 'none',
    ghostAngleDeg: 0,
    crazyCircle: false,
  };

  if (cleanBase.axes.length === 0) return cleanBase;

  // Determine the dominant symmetry family from the first axis
  const firstU = norm3(cleanBase.axes[0].norm);
  const abs = [Math.abs(firstU[0]), Math.abs(firstU[1]), Math.abs(firstU[2])].sort((a, b) => a - b);

  // Extract clean symmetric depths from the first axis
  const rawDists = cleanBase.axes[0].planes
    .split(';')
    .map((s) => {
      const t = s.trim();
      if (t === 'D') return 0.167;
      if (t === '-D') return -0.167;
      return Number(t);
    })
    .filter((v) => Number.isFinite(v));

  const symSet: number[] = [];
  for (const d of rawDists) {
    const ad = Number(Math.abs(d).toFixed(3));
    if (ad < 0.015) {
      if (!symSet.some((x) => Math.abs(x) < 0.015)) symSet.push(0);
    } else {
      if (!symSet.some((x) => Math.abs(x - ad) < 0.015)) symSet.push(ad);
      if (!symSet.some((x) => Math.abs(x + ad) < 0.015)) symSet.push(-ad);
    }
  }
  symSet.sort((a, b) => a - b);
  const planeStr = symSet.length > 0 ? symSet.join('; ') : '-0.167; 0.167';

  // Dodecahedron -> 6 symmetric 72° face axes
  if (cleanBase.baseSolid === 'dodecahedron') {
    return {
      ...cleanBase,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      axes: DODECA_AXES.map((da, i) => ({
        id: `nb-d-${i}`,
        label: `Face ${i + 1}`,
        norm: da.norm,
        base: [0, 0, 0],
        planes: planeStr,
        turningAngle: da.turn,
      })),
    };
  }

  // If corner-diagonal dominant -> 4 symmetric corner axes (Skewb/Pyraminx non-blocking!)
  if (
    cleanBase.baseSolid === 'tetrahedron' ||
    cleanBase.baseSolid === 'octahedron' ||
    (abs[0] > 0.42 && abs[2] - abs[0] < 0.22)
  ) {
    return {
      ...cleanBase,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      axes: CORNER_AXES.map((ca, i) => ({
        id: `nb-c-${i}`,
        label: `Corner ${i + 1}`,
        norm: ca.norm,
        base: [0, 0, 0],
        planes: symSet.some((v) => Math.abs(v) < 0.015) ? '0' : planeStr,
        turningAngle: '2 * Pi / 3',
      })),
    };
  }

  // Edge-diagonal dominant -> 6 symmetric 180° edge axes (Helicopter/Dino non-blocking!)
  if (abs[0] < 0.15 && abs[1] > 0.55) {
    return {
      ...cleanBase,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      axes: EDGE_AXES.map((ea, i) => ({
        id: `nb-e-${i}`,
        label: `Edge ${i + 1}`,
        norm: ea.norm,
        base: [0, 0, 0],
        planes: planeStr,
        turningAngle: 'Pi',
      })),
    };
  }

  // Otherwise make a clean 3-axis symmetric cubic/cuboid puzzle (180° on rectangular faces!)
  const sx = cleanBase.scaleX;
  const sy = cleanBase.scaleY;
  const sz = cleanBase.scaleZ;
  const xTurn = Math.abs(sy - sz) < 0.04 ? 'Pi / 2' : 'Pi';
  const yTurn = Math.abs(sx - sz) < 0.04 ? 'Pi / 2' : 'Pi';
  const zTurn = Math.abs(sx - sy) < 0.04 ? 'Pi / 2' : 'Pi';

  return {
    ...cleanBase,
    axes: [
      { id: 'nb-x', label: 'X Axis', norm: [1, 0, 0], base: [0, 0, 0], planes: planeStr, turningAngle: xTurn },
      { id: 'nb-y', label: 'Y Axis', norm: [0, 1, 0], base: [0, 0, 0], planes: planeStr, turningAngle: yTurn },
      { id: 'nb-z', label: 'Z Axis', norm: [0, 0, 1], base: [0, 0, 0], planes: planeStr, turningAngle: zTurn },
    ],
  };
}

/**
 * Build 3D preview planes for the currently hovered feature axis & depth.
 */
export function buildHoverPreviewPlanes(opts: {
  primaryNorm: V3;
  orbitNormals: V3[];
  xmlDist: number;
  allMatchingAxes: boolean;
  mirrorPair: boolean;
  scaleFactor: number;
  centerOffset: THREE.Vector3;
}): PreviewCutPlane[] {
  const normals = opts.allMatchingAxes ? opts.orbitNormals : [opts.primaryNorm];
  const absXml = Math.abs(opts.xmlDist);
  const planes: PreviewCutPlane[] = [];

  normals.forEach((n, idx) => {
    const u = norm3(n);
    const cProj = opts.centerOffset.x * u[0] + opts.centerOffset.y * u[1] + opts.centerOffset.z * u[2];
    if (opts.mirrorPair && absXml > 0.015) {
      planes.push({
        norm: n,
        xmlDist: absXml,
        worldDist: absXml * opts.scaleFactor - cProj,
        isPrimary: idx === 0 && opts.xmlDist >= 0,
      });
      planes.push({
        norm: n,
        xmlDist: -absXml,
        worldDist: -absXml * opts.scaleFactor - cProj,
        isPrimary: idx === 0 && opts.xmlDist < 0,
      });
    } else {
      const d = idx === 0 ? opts.xmlDist : absXml;
      planes.push({
        norm: n,
        xmlDist: d,
        worldDist: d * opts.scaleFactor - cProj,
        isPrimary: idx === 0,
      });
    }
  });

  return planes;
}
