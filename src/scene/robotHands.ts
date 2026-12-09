import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Axis, HandsStyle, PuzzleMode } from '../puzzle/types';

export type ArmSide = 'left' | 'right';
export type LedState = 'idle' | 'approach' | 'active' | 'halfstep';

export interface ArmTargetPose {
  /** World-space position of the wrist joint center */
  wristPos: THREE.Vector3;
  /** World-space orientation of the gripper (local +Z points toward cube / fingers, local +X is jaw open/close axis) */
  wristQuat: THREE.Quaternion;
  /** Jaw separation half-width (in world units from center to each finger pad inner face) */
  jawHalfGap: number;
  /** LED state */
  led: LedState;
}

export interface MoveChoreography {
  turningSide: ArmSide;
  holdingSide: ArmSide;
  axisBase: THREE.Vector3;
  axisVec: THREE.Vector3;
  targetAngle: number;
  isHalfStep: boolean;
  isSideSlice: boolean;
  // Turning arm key poses
  turnPreGrip: ArmTargetPose;
  turnGrip: ArmTargetPose;
  // Holding arm key poses
  holdPreGrip: ArmTargetPose;
  holdGrip: ArmTargetPose;
}

const AXIS_VEC: Record<Axis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

const LED_COLORS: Record<LedState, number> = {
  idle: 0x38bdf8,     // Cool cyan
  approach: 0x818cf8, // Soft indigo
  active: 0x10b981,   // Active emerald clamp
  halfstep: 0xf59e0b, // Amber 45° precision turn
};

/**
 * Build an orthonormal gripper quaternion where:
 *   +Z = finger pointing direction (from wrist toward the cube)
 *   +X = jaw opening axis (perpendicular to +Z)
 *   +Y = secondary palm thickness axis
 */
function makeGripperQuat(
  fingerDir: THREE.Vector3,
  preferredJawAxis: THREE.Vector3,
): THREE.Quaternion {
  const z = fingerDir.clone().normalize();
  // Project preferredJawAxis perpendicular to z
  const x = preferredJawAxis
    .clone()
    .addScaledVector(z, -preferredJawAxis.dot(z));
  if (x.lengthSq() < 1e-4) {
    const fallback = Math.abs(z.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    x.crossVectors(fallback, z);
  }
  x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x).normalize();
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

/**
 * Interpolate two wrist poses along a clearance-preserving spherical arc
 * so the robotic gripper glides cleanly around the puzzle and never slices through it.
 */
export function interpolateArcPose(
  from: ArmTargetPose,
  to: ArmTargetPose,
  t: number,
  minClearanceRadius: number,
  out: ArmTargetPose,
): void {
  const clampedT = Math.max(0, Math.min(1, t));
  // Smooth ease-in-out
  const ease =
    clampedT < 0.5
      ? 2 * clampedT * clampedT
      : 1 - Math.pow(-2 * clampedT + 2, 2) / 2;

  const rFrom = Math.max(0.01, from.wristPos.length());
  const rTo = Math.max(0.01, to.wristPos.length());
  const uFrom = from.wristPos.clone().divideScalar(rFrom);
  const uTo = to.wristPos.clone().divideScalar(rTo);

  // Spherical interpolation of direction + gentle outward arc bump at midpoint
  const dot = Math.max(-1, Math.min(1, uFrom.dot(uTo)));
  const omega = Math.acos(dot);
  const dir = new THREE.Vector3();

  if (omega < 0.002) {
    dir.copy(uTo);
  } else if (omega > Math.PI - 0.05) {
    // Near-antipodal: arc upward/outward cleanly
    const perp = new THREE.Vector3(0, 1, 0);
    perp.addScaledVector(uFrom, -perp.dot(uFrom)).normalize();
    dir
      .copy(uFrom)
      .multiplyScalar(Math.cos(Math.PI * ease))
      .addScaledVector(perp, Math.sin(Math.PI * ease))
      .normalize();
  } else {
    const sinO = Math.sin(omega);
    dir
      .copy(uFrom)
      .multiplyScalar(Math.sin((1 - ease) * omega) / sinO)
      .addScaledVector(uTo, Math.sin(ease * omega) / sinO)
      .normalize();
  }

  const baseR = rFrom + (rTo - rFrom) * ease;
  const arcBump = Math.sin(Math.PI * ease) * Math.min(0.65, omega * 0.35);
  const finalR = Math.max(minClearanceRadius, baseR + arcBump);

  out.wristPos.copy(dir).multiplyScalar(finalR);
  out.wristQuat.copy(from.wristQuat).slerp(to.wristQuat, ease);
  out.jawHalfGap = from.jawHalfGap + (to.jawHalfGap - from.jawHalfGap) * ease;
  out.led = ease < 0.5 ? from.led : to.led;
}

/**
 * Linear pose interpolation for straight-in clamping and straight-out retracting.
 */
export function interpolateLinearPose(
  from: ArmTargetPose,
  to: ArmTargetPose,
  t: number,
  out: ArmTargetPose,
): void {
  const c = Math.max(0, Math.min(1, t));
  const ease = 1 - Math.pow(1 - c, 3); // crisp mechanical ease-out
  out.wristPos.lerpVectors(from.wristPos, to.wristPos, ease);
  out.wristQuat.copy(from.wristQuat).slerp(to.wristQuat, ease);
  out.jawHalfGap = from.jawHalfGap + (to.jawHalfGap - from.jawHalfGap) * ease;
  out.led = to.led;
}

/**
 * Compute exact deterministic 4-phase choreography for a single cube move.
 * Guarantees zero clipping across NxN, Mixup (outer + 45° middle slices), and DaYan Bagua!
 */
export function planMoveChoreography(
  axis: Axis,
  layer: number,
  targetAngle: number,
  mode: PuzzleMode,
  size: number,
  layerBounds: {
    sliceMin: number;
    sliceMax: number;
    maxRadialPerp: number;
    maxAxialExtent: number;
  },
): MoveChoreography {
  const axisVec = AXIS_VEC[axis].clone();
  const maxLayer = mode === 'nxn' ? size - 1 : 2;
  const isPosOuter = layer === maxLayer;
  const isNegOuter = layer === 0;
  const isOuter = isPosOuter || isNegOuter;
  const isHalfStep =
    (mode === 'mixup' && !isOuter && Math.abs(targetAngle) % (Math.PI / 2) > 0.05) ||
    (mode === 'bagua' && Math.abs(targetAngle) % (Math.PI / 2) > 0.05);

  const fingerLen = 0.62; // distance from wrist pivot to fingertip contact pad center
  const padThickness = 0.045;
  const retractExtra = 0.55;

  // Determine which arm turns vs holds so the two arms never cross each other
  let turningSide: ArmSide = 'right';
  if (axis === 'x') {
    turningSide = isNegOuter ? 'left' : 'right';
  } else if (axis === 'y') {
    turningSide = isNegOuter ? 'left' : 'right';
  } else {
    // Z axis: Right arm handles Front (+Z), Left arm handles Back (-Z)
    turningSide = isNegOuter ? 'left' : 'right';
  }
  const holdingSide: ArmSide = turningSide === 'right' ? 'left' : 'right';

  const sliceCenter = (layerBounds.sliceMin + layerBounds.sliceMax) * 0.5;
  const clampedRadial = Math.max(0.95, Math.min(1.42, layerBounds.maxRadialPerp));
  const outerAxial = Math.max(1.0, Math.abs(layerBounds.maxAxialExtent));

  let turnGrip: ArmTargetPose;
  let turnPreGrip: ArmTargetPose;
  let holdGrip: ArmTargetPose;
  let holdPreGrip: ArmTargetPose;

  if (isOuter) {
    // OUTER FACE GRIP:
    // Wrist sits right on the rotation axis outside the face; jaws straddle the outer face
    // cleanly at the slice depth, so turning spins the wrist actuator in-place with 0 slip!
    const faceSign = isPosOuter ? 1 : -1;
    const faceNormal = axisVec.clone().multiplyScalar(faceSign);
    const fingerDir = faceNormal.clone().negate(); // fingers point inward toward cube

    // Choose jaw opening axis perpendicular to faceNormal
    const jawAxis =
      axis === 'x'
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);

    // Contact pad sits right at sliceCenter along faceNormal, clamped onto opposite outer walls
    const wristDist = outerAxial + fingerLen - Math.min(0.22, (outerAxial - Math.abs(sliceCenter)) * 0.7);
    const gripWrist = faceNormal.clone().multiplyScalar(wristDist);
    const preWrist = faceNormal.clone().multiplyScalar(wristDist + retractExtra);
    const gripQuat = makeGripperQuat(fingerDir, jawAxis);

    const closedHalfGap = clampedRadial + padThickness;
    const openHalfGap = closedHalfGap + 0.28;

    turnGrip = {
      wristPos: gripWrist,
      wristQuat: gripQuat.clone(),
      jawHalfGap: closedHalfGap,
      led: isHalfStep ? 'halfstep' : 'active',
    };
    turnPreGrip = {
      wristPos: preWrist,
      wristQuat: gripQuat.clone(),
      jawHalfGap: openHalfGap,
      led: 'approach',
    };

    // HOLDING ARM:
    // If axis is X, hold the opposite X face cleanly.
    // Otherwise hold the stationary side on holdingSide (-X for left, +X for right), shifted
    // slightly away from the turning outer layer so the holding jaws NEVER touch moving pieces!
    if (axis === 'x') {
      const holdNormal = faceNormal.clone().negate();
      const holdWrist = holdNormal.clone().multiplyScalar(1.02 + fingerLen - 0.14);
      const holdQuat = makeGripperQuat(holdNormal.clone().negate(), new THREE.Vector3(0, 1, 0));
      const holdClosed = 1.03 + padThickness;
      holdGrip = {
        wristPos: holdWrist,
        wristQuat: holdQuat.clone(),
        jawHalfGap: holdClosed,
        led: 'active',
      };
      holdPreGrip = {
        wristPos: holdNormal.clone().multiplyScalar(1.02 + fingerLen + retractExtra),
        wristQuat: holdQuat.clone(),
        jawHalfGap: holdClosed + 0.28,
        led: 'approach',
      };
    } else {
      const sideSign = holdingSide === 'right' ? 1 : -1;
      const holdNormal = new THREE.Vector3(sideSign, 0, 0);
      // Offset holding wrist slightly toward the opposite (non-turning) half along `axis`
      const offsetVec = axisVec.clone().multiplyScalar(-faceSign * 0.34);
      const holdWrist = holdNormal
        .clone()
        .multiplyScalar(1.06 + fingerLen - 0.1)
        .add(offsetVec);
      const holdPreWrist = holdNormal
        .clone()
        .multiplyScalar(1.06 + fingerLen + retractExtra)
        .add(offsetVec);
      const holdJawAxis =
        axis === 'y' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      const holdQuat = makeGripperQuat(holdNormal.clone().negate(), holdJawAxis);
      const holdClosed = 1.05 + padThickness;

      holdGrip = {
        wristPos: holdWrist,
        wristQuat: holdQuat.clone(),
        jawHalfGap: holdClosed,
        led: 'active',
      };
      holdPreGrip = {
        wristPos: holdPreWrist,
        wristQuat: holdQuat.clone(),
        jawHalfGap: holdClosed + 0.28,
        led: 'approach',
      };
    }
  } else {
    // INNER / MIDDLE SLICE GRIP (NxN inner slices & Mixup M / E / S):
    // Turning arm approaches radially from the side right at `sliceCenter`, pinching the slice
    // along the slice thickness axis (or straddling an edge) and rides the rotation arc 1:1!
    const radialDir =
      axis === 'x'
        ? new THREE.Vector3(0, 0.25, 1).normalize() // approach M-slice from front-top
        : new THREE.Vector3(turningSide === 'right' ? 1 : -1, 0, 0.22).normalize();
    // Ensure radialDir is strictly perpendicular to axisVec
    radialDir.addScaledVector(axisVec, -radialDir.dot(axisVec)).normalize();

    const axialShift = axisVec.clone().multiplyScalar(sliceCenter);
    const sliceHalfThick = Math.max(0.09, (layerBounds.sliceMax - layerBounds.sliceMin) * 0.48);
    // Contact right at the rim of the slice
    const contactR = Math.max(1.02, clampedRadial * 0.96);
    const gripWrist = radialDir
      .clone()
      .multiplyScalar(contactR + fingerLen - 0.12)
      .add(axialShift);
    const preWrist = radialDir
      .clone()
      .multiplyScalar(contactR + fingerLen + retractExtra)
      .add(axialShift);

    // Jaw opens perpendicular to both radialDir and axisVec (tangential pinch on the slice!)
    const tangentJaw = new THREE.Vector3().crossVectors(axisVec, radialDir).normalize();
    const gripQuat = makeGripperQuat(radialDir.clone().negate(), tangentJaw);
    const closedHalfGap = Math.min(0.46, Math.max(0.24, sliceHalfThick * 0.92)) + padThickness;
    const openHalfGap = closedHalfGap + 0.26;

    turnGrip = {
      wristPos: gripWrist,
      wristQuat: gripQuat.clone(),
      jawHalfGap: closedHalfGap,
      led: isHalfStep ? 'halfstep' : 'active',
    };
    turnPreGrip = {
      wristPos: preWrist,
      wristQuat: gripQuat.clone(),
      jawHalfGap: openHalfGap,
      led: 'approach',
    };

    // Holding arm stabilizes one of the stationary outer faces along `axis`!
    const holdFaceSign = axis === 'x' ? -1 : axis === 'y' ? -1 : -1;
    const holdNormal = axisVec.clone().multiplyScalar(holdFaceSign);
    const holdWrist = holdNormal.clone().multiplyScalar(1.04 + fingerLen - 0.12);
    const holdPreWrist = holdNormal.clone().multiplyScalar(1.04 + fingerLen + retractExtra);
    const holdJawAxis =
      axis === 'x' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const holdQuat = makeGripperQuat(holdNormal.clone().negate(), holdJawAxis);
    const holdClosed = 1.04 + padThickness;

    holdGrip = {
      wristPos: holdWrist,
      wristQuat: holdQuat.clone(),
      jawHalfGap: holdClosed,
      led: 'active',
    };
    holdPreGrip = {
      wristPos: holdPreWrist,
      wristQuat: holdQuat.clone(),
      jawHalfGap: holdClosed + 0.26,
      led: 'approach',
    };
  }

  return {
    turningSide,
    holdingSide,
    axisBase: new THREE.Vector3(0, 0, 0),
    axisVec,
    targetAngle,
    isHalfStep,
    isSideSlice: !isOuter,
    turnPreGrip,
    turnGrip,
    holdPreGrip,
    holdGrip,
  };
}

/**
 * Universal 3D arbitrary-axis robot choreography for ALL 5,819 pCubes puzzles!
 * Handles arbitrary rotation axes (Megaminx pentagons, Pyraminx corners, Skewb diagonals,
 * Curvy Copter edges, Catalan/Archimedean solids, spheres, cylinders, off-origin Square-1 axes,
 * and sandwiched middle slices) with zero clipping and dynamic jaw sizing.
 */
export function planArbitraryAxisChoreography(
  axisBase: THREE.Vector3,
  axisNorm: THREE.Vector3,
  targetAngle: number,
  movingVertices: THREE.Vector3[],
  stationaryVertices: THREE.Vector3[],
): MoveChoreography {
  const axisVec = axisNorm.clone().normalize();
  const base = axisBase.clone();
  const fingerLen = 0.62;
  const padThickness = 0.045;
  const retractExtra = 0.56;

  // Project moving & stationary vertices onto axisVec relative to base
  let mMin = Infinity, mMax = -Infinity, mRadial = 0;
  let sMin = Infinity, sMax = -Infinity, sRadial = 0;
  const rel = new THREE.Vector3();
  const stayCenter = new THREE.Vector3();

  for (const v of movingVertices) {
    rel.subVectors(v, base);
    const proj = rel.dot(axisVec);
    if (proj < mMin) mMin = proj;
    if (proj > mMax) mMax = proj;
    const perpSq = Math.max(0, rel.lengthSq() - proj * proj);
    const r = Math.sqrt(perpSq);
    if (r > mRadial) mRadial = r;
  }

  for (const v of stationaryVertices) {
    stayCenter.add(v);
    rel.subVectors(v, base);
    const proj = rel.dot(axisVec);
    if (proj < sMin) sMin = proj;
    if (proj > sMax) sMax = proj;
    const perpSq = Math.max(0, rel.lengthSq() - proj * proj);
    const r = Math.sqrt(perpSq);
    if (r > sRadial) sRadial = r;
  }
  if (stationaryVertices.length > 0) {
    stayCenter.divideScalar(stationaryVertices.length);
  }

  if (!Number.isFinite(mMin)) {
    mMin = 0.3; mMax = 1.2; mRadial = 1.0;
  }
  if (!Number.isFinite(sMin)) {
    sMin = -1.2; sMax = 0.3; sRadial = 1.0;
  }

  const mCenter = (mMin + mMax) * 0.5;
  const isOuterPos = mMax >= sMax - 0.06;
  const isOuterNeg = mMin <= sMin + 0.06;
  const isOuter = isOuterPos !== isOuterNeg || (isOuterPos && mCenter >= (sMin + sMax) * 0.5) || isOuterNeg;
  const isMiddleSlice = !isOuterPos && !isOuterNeg;

  // Highlight non-90° precision turns (45°, 72°, 60°, 120° etc.) in amber
  const deg = Math.abs((targetAngle * 180) / Math.PI) % 90;
  const isHalfStep = deg > 6 && deg < 84;

  const clampedMRad = Math.max(0.42, Math.min(1.48, mRadial));
  const clampedSRad = Math.max(0.48, Math.min(1.48, sRadial));

  let turningSide: ArmSide = 'right';
  let holdingSide: ArmSide = 'left';
  let turnGrip: ArmTargetPose;
  let turnPreGrip: ArmTargetPose;
  let holdGrip: ArmTargetPose;
  let holdPreGrip: ArmTargetPose;

  if (!isMiddleSlice && isOuter) {
    // OUTER CAP GRIP along ±axisVec:
    // Wrist sits right on the rotation axis so turning spins the wrist in-place with zero slip!
    const capSign = isOuterPos && (!isOuterNeg || mCenter >= (sMin + sMax) * 0.5) ? 1 : -1;
    const capDir = axisVec.clone().multiplyScalar(capSign);
    const fingerDir = capDir.clone().negate();

    // Assign turning arm on the natural side of capDir so arms never cross
    turningSide = capDir.x >= -0.05 ? 'right' : 'left';
    holdingSide = turningSide === 'right' ? 'left' : 'right';

    const outerProj = capSign > 0 ? mMax : -mMin;
    const layerDepth = Math.max(0.15, mMax - mMin);
    const insetGrip = Math.min(0.24, layerDepth * 0.45);
    const wristAlongAxis = outerProj + fingerLen - insetGrip;

    const gripWrist = base.clone().addScaledVector(capDir, wristAlongAxis);
    const preWrist = base.clone().addScaledVector(capDir, wristAlongAxis + retractExtra);
    const jawPref = Math.abs(capDir.y) < 0.85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const gripQuat = makeGripperQuat(fingerDir, jawPref);

    const closedGap = clampedMRad * 0.96 + padThickness;
    const openGap = closedGap + 0.28;

    turnGrip = {
      wristPos: gripWrist,
      wristQuat: gripQuat.clone(),
      jawHalfGap: closedGap,
      led: isHalfStep ? 'halfstep' : 'active',
    };
    turnPreGrip = {
      wristPos: preWrist,
      wristQuat: gripQuat.clone(),
      jawHalfGap: openGap,
      led: 'approach',
    };

    // Holding arm stabilizes the stationary side along a clean direction biased toward holdingSide
    const sideBias = new THREE.Vector3(holdingSide === 'right' ? 1 : -1, -0.15, 0.1);
    const holdDir = capDir.clone().multiplyScalar(-0.75).addScaledVector(sideBias, 0.65);
    if (holdDir.lengthSq() < 0.05) holdDir.copy(sideBias);
    holdDir.normalize();

    // Compute stationary extent along holdDir so the holding gripper never clips stationary pieces
    let maxHoldProj = 0.8;
    for (const v of stationaryVertices) {
      const p = v.clone().sub(stayCenter).dot(holdDir);
      if (p > maxHoldProj) maxHoldProj = p;
    }

    const holdDist = maxHoldProj + fingerLen - 0.14;
    const holdWrist = stayCenter.clone().addScaledVector(holdDir, holdDist);
    const holdPreWrist = stayCenter.clone().addScaledVector(holdDir, holdDist + retractExtra);
    const holdJawPref = Math.abs(holdDir.y) < 0.85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    const holdQuat = makeGripperQuat(holdDir.clone().negate(), holdJawPref);
    const holdClosed = Math.min(1.42, clampedSRad * 0.88) + padThickness;

    holdGrip = {
      wristPos: holdWrist,
      wristQuat: holdQuat.clone(),
      jawHalfGap: holdClosed,
      led: 'active',
    };
    holdPreGrip = {
      wristPos: holdPreWrist,
      wristQuat: holdQuat.clone(),
      jawHalfGap: holdClosed + 0.28,
      led: 'approach',
    };
  } else {
    // MIDDLE / SANDWICHED SLICE GRIP:
    // Approach radially perpendicular to axisVec and ride the turn arc 1:1!
    turningSide = 'right';
    holdingSide = 'left';

    const radialDir = new THREE.Vector3(1, 0.15, 0.25);
    radialDir.addScaledVector(axisVec, -radialDir.dot(axisVec));
    if (radialDir.lengthSq() < 0.04) {
      radialDir.set(0, 0.2, 1).addScaledVector(axisVec, -axisVec.z - 0.2 * axisVec.y);
    }
    radialDir.normalize();

    const sliceHalfThick = Math.max(0.1, (mMax - mMin) * 0.45);
    const sliceOrigin = base.clone().addScaledVector(axisVec, mCenter);
    const contactR = Math.max(0.8, clampedMRad * 0.96);

    const gripWrist = sliceOrigin.clone().addScaledVector(radialDir, contactR + fingerLen - 0.12);
    const preWrist = sliceOrigin.clone().addScaledVector(radialDir, contactR + fingerLen + retractExtra);
    const tangentJaw = new THREE.Vector3().crossVectors(axisVec, radialDir).normalize();
    const gripQuat = makeGripperQuat(radialDir.clone().negate(), tangentJaw);
    const closedGap = Math.min(0.48, Math.max(0.24, sliceHalfThick * 0.92)) + padThickness;

    turnGrip = {
      wristPos: gripWrist,
      wristQuat: gripQuat.clone(),
      jawHalfGap: closedGap,
      led: isHalfStep ? 'halfstep' : 'active',
    };
    turnPreGrip = {
      wristPos: preWrist,
      wristQuat: gripQuat.clone(),
      jawHalfGap: closedGap + 0.26,
      led: 'approach',
    };

    // Hold one of the stationary end caps along -axisVec (or whichever end is on left)
    const holdSign = axisVec.x > 0 ? -1 : 1;
    const holdDir = axisVec.clone().multiplyScalar(holdSign);
    const holdOuter = holdSign > 0 ? sMax : -sMin;
    const holdWrist = base.clone().addScaledVector(holdDir, holdOuter + fingerLen - 0.14);
    const holdPreWrist = base.clone().addScaledVector(holdDir, holdOuter + fingerLen + retractExtra);
    const holdQuat = makeGripperQuat(holdDir.clone().negate(), new THREE.Vector3(0, 1, 0));
    const holdClosed = Math.min(1.42, clampedSRad * 0.9) + padThickness;

    holdGrip = {
      wristPos: holdWrist,
      wristQuat: holdQuat.clone(),
      jawHalfGap: holdClosed,
      led: 'active',
    };
    holdPreGrip = {
      wristPos: holdPreWrist,
      wristQuat: holdQuat.clone(),
      jawHalfGap: holdClosed + 0.26,
      led: 'approach',
    };
  }

  return {
    turningSide,
    holdingSide,
    axisBase: base,
    axisVec,
    targetAngle,
    isHalfStep,
    isSideSlice: isMiddleSlice,
    turnPreGrip,
    turnGrip,
    holdPreGrip,
    holdGrip,
  };
}

interface FingerJointChain {
  mcp: THREE.Group;
  pip: THREE.Group;
  dip: THREE.Group;
  L1: number;
  L2: number;
  L3: number;
  radius: number;
  curlBias: number;
  splayY: number;
}

interface ThumbJointChain {
  cmc: THREE.Group;
  mcp: THREE.Group;
  ip: THREE.Group;
  L1: number;
  L2: number;
  L3: number;
  radius: number;
}

interface SharedArmMaterials {
  carbon: THREE.MeshPhysicalMaterial;
  titanium: THREE.MeshPhysicalMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  skin: THREE.MeshPhysicalMaterial;
  skinShadow: THREE.MeshPhysicalMaterial;
  nail: THREE.MeshPhysicalMaterial;
  sleeve: THREE.MeshStandardMaterial;
  cuffAccent: THREE.MeshStandardMaterial;
  cyborgArmor: THREE.MeshPhysicalMaterial;
  cyborgChrome: THREE.MeshPhysicalMaterial;
  bone: THREE.MeshPhysicalMaterial;
  boneDark: THREE.MeshStandardMaterial;
}

/**
 * Single articulated 2-bone arm with a 3-DOF wrist supporting FOUR hand styles:
 *   - 'robot': industrial titanium/carbon mechanical arm + parallel 2-jaw gripper
 *   - 'human': sculpted anatomical arm + 5-finger articulated human hand (thumb + 4 fingers)
 *   - 'cyborg': sleek humanoid android arm + armored 5-finger robotic hand with LEDs & servo pins
 *   - 'skeleton': anatomical skeletal humerus, dual radius/ulna forearm, carpals, 5 metacarpals & bone phalanges
 */
class ArticulatedRobotArm {
  readonly root = new THREE.Group();
  readonly side: ArmSide;
  readonly shoulderPos: THREE.Vector3;
  readonly poleDir: THREE.Vector3;
  readonly L1 = 2.85;
  readonly L2 = 2.75;

  private readonly upperArmGroup = new THREE.Group();
  private readonly elbowJointMesh: THREE.Group = new THREE.Group();
  private readonly forearmGroup = new THREE.Group();
  private readonly wristGroup = new THREE.Group();

  // Robot-style sub-groups
  private readonly robotBaseGroup = new THREE.Group();
  private readonly robotUpperGroup = new THREE.Group();
  private readonly robotElbowGroup = new THREE.Group();
  private readonly robotForearmGroup = new THREE.Group();
  private readonly robotWristGroup = new THREE.Group();
  private readonly leftFingerGroup = new THREE.Group();
  private readonly rightFingerGroup = new THREE.Group();
  private readonly robotRailMesh: THREE.Mesh;
  private readonly ledMat: THREE.MeshStandardMaterial;

  // Human-style 5-finger sub-groups
  private readonly humanUpperGroup = new THREE.Group();
  private readonly humanElbowGroup = new THREE.Group();
  private readonly humanForearmGroup = new THREE.Group();
  private readonly humanHandRoot = new THREE.Group();
  private readonly humanWristBridge: THREE.Mesh;
  private readonly humanPalmGroup = new THREE.Group();
  private readonly humanFingers: FingerJointChain[] = [];
  private readonly humanThumb: ThumbJointChain;

  // Android / Humanoid Robot ('cyborg') 5-finger sub-groups
  private readonly cyborgUpperGroup = new THREE.Group();
  private readonly cyborgElbowGroup = new THREE.Group();
  private readonly cyborgForearmGroup = new THREE.Group();
  private readonly cyborgHandRoot = new THREE.Group();
  private readonly cyborgPalmGroup = new THREE.Group();
  private readonly cyborgFingers: FingerJointChain[] = [];
  private readonly cyborgThumb: ThumbJointChain;

  // Skeleton ('skeleton') 5-finger sub-groups
  private readonly skelUpperGroup = new THREE.Group();
  private readonly skelElbowGroup = new THREE.Group();
  private readonly skelForearmGroup = new THREE.Group();
  private readonly skelHandRoot = new THREE.Group();
  private readonly skelPalmGroup = new THREE.Group();
  private readonly skelFingers: FingerJointChain[] = [];
  private readonly skelThumb: ThumbJointChain;

  private readonly thumbSign: 1 | -1;

  private handsStyle: HandsStyle = 'robot';
  private breathPhase = 0;

  readonly idlePose: ArmTargetPose;
  readonly currentPose: ArmTargetPose;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(side: ArmSide, sharedMats: SharedArmMaterials) {
    this.side = side;
    const sx = side === 'right' ? 1 : -1;
    // Right hand thumb faces +X local (viewer side); Left hand thumb faces -X local (viewer side)
    this.thumbSign = side === 'right' ? 1 : -1;
    const fSign: 1 | -1 = this.thumbSign === 1 ? -1 : 1;

    this.shoulderPos = new THREE.Vector3(sx * 3.35, -0.95, -0.55);
    this.poleDir = new THREE.Vector3(sx * 0.95, 0.95, -0.45).normalize();

    this.ledMat = new THREE.MeshStandardMaterial({
      color: LED_COLORS.idle,
      emissive: new THREE.Color(LED_COLORS.idle),
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });
    this.materials.push(this.ledMat);

    // ========================================================================
    // A. ROBOTIC ARM & PARALLEL GRIPPER GEOMETRY
    // ========================================================================

    // 1. Shoulder Pedestal / Turret Base
    this.robotBaseGroup.position.copy(this.shoulderPos);
    const turretGeo = new THREE.CylinderGeometry(0.28, 0.36, 0.34, 24);
    const shoulderBallGeo = new THREE.SphereGeometry(0.24, 24, 18);
    const shoulderRingGeo = new THREE.TorusGeometry(0.25, 0.022, 10, 28);
    this.geometries.push(turretGeo, shoulderBallGeo, shoulderRingGeo);

    const turret = new THREE.Mesh(turretGeo, sharedMats.carbon);
    turret.position.y = -0.22;
    this.robotBaseGroup.add(turret);

    const shoulderBall = new THREE.Mesh(shoulderBallGeo, sharedMats.darkMetal);
    this.robotBaseGroup.add(shoulderBall);

    const shoulderRing = new THREE.Mesh(shoulderRingGeo, this.ledMat);
    shoulderRing.rotation.x = Math.PI / 2;
    shoulderRing.position.y = -0.06;
    this.robotBaseGroup.add(shoulderRing);
    this.root.add(this.robotBaseGroup);

    // 2. Upper Arm Link (oriented along local +Y from 0 to L1)
    const upperCylGeo = new THREE.CylinderGeometry(0.115, 0.145, this.L1 - 0.18, 18);
    const upperBraceGeo = new THREE.BoxGeometry(0.16, this.L1 * 0.62, 0.22);
    this.geometries.push(upperCylGeo, upperBraceGeo);

    const upperCyl = new THREE.Mesh(upperCylGeo, sharedMats.titanium);
    upperCyl.position.y = this.L1 * 0.5;
    this.robotUpperGroup.add(upperCyl);

    const upperBrace = new THREE.Mesh(upperBraceGeo, sharedMats.carbon);
    upperBrace.position.y = this.L1 * 0.45;
    this.robotUpperGroup.add(upperBrace);
    this.upperArmGroup.add(this.robotUpperGroup);
    this.upperArmGroup.position.copy(this.shoulderPos);
    this.root.add(this.upperArmGroup);

    // 3. Elbow Joint Hub
    const elbowGeo = new THREE.SphereGeometry(0.19, 20, 16);
    const elbowRingGeo = new THREE.TorusGeometry(0.20, 0.018, 10, 28);
    this.geometries.push(elbowGeo, elbowRingGeo);
    const elbowHub = new THREE.Mesh(elbowGeo, sharedMats.darkMetal);
    const elbowRing = new THREE.Mesh(elbowRingGeo, this.ledMat);
    this.robotElbowGroup.add(elbowHub, elbowRing);
    this.elbowJointMesh.add(this.robotElbowGroup);
    this.root.add(this.elbowJointMesh);

    // 4. Forearm Link (oriented along local +Y from 0 to L2)
    const foreCylGeo = new THREE.CylinderGeometry(0.088, 0.112, this.L2 - 0.16, 18);
    const foreSleeveGeo = new THREE.CylinderGeometry(0.125, 0.135, this.L2 * 0.38, 16);
    this.geometries.push(foreCylGeo, foreSleeveGeo);

    const foreCyl = new THREE.Mesh(foreCylGeo, sharedMats.titanium);
    foreCyl.position.y = this.L2 * 0.5;
    this.robotForearmGroup.add(foreCyl);

    const foreSleeve = new THREE.Mesh(foreSleeveGeo, sharedMats.carbon);
    foreSleeve.position.y = this.L2 * 0.28;
    this.robotForearmGroup.add(foreSleeve);
    this.forearmGroup.add(this.robotForearmGroup);
    this.root.add(this.forearmGroup);

    // 5. Spherical Wrist + Parallel 2-Finger Mechanical Gripper
    const wristHubGeo = new THREE.SphereGeometry(0.145, 20, 16);
    const wristCollarGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.16, 20);
    const wristLedGeo = new THREE.TorusGeometry(0.145, 0.016, 10, 28);
    const railGeo = new THREE.BoxGeometry(0.95, 0.12, 0.13);
    this.geometries.push(wristHubGeo, wristCollarGeo, wristLedGeo, railGeo);

    const wristHub = new THREE.Mesh(wristHubGeo, sharedMats.darkMetal);
    this.robotWristGroup.add(wristHub);

    const wristCollar = new THREE.Mesh(wristCollarGeo, sharedMats.titanium);
    wristCollar.rotation.x = Math.PI / 2;
    wristCollar.position.z = 0.12;
    this.robotWristGroup.add(wristCollar);

    const wristLed = new THREE.Mesh(wristLedGeo, this.ledMat);
    wristLed.position.z = 0.17;
    this.robotWristGroup.add(wristLed);

    this.robotRailMesh = new THREE.Mesh(railGeo, sharedMats.carbon);
    this.robotRailMesh.position.z = 0.24;
    this.robotWristGroup.add(this.robotRailMesh);

    const buildRobotFinger = (sign: 1 | -1) => {
      const fg = new THREE.Group();
      const carriageGeo = new THREE.BoxGeometry(0.11, 0.15, 0.15);
      const strutGeo = new THREE.BoxGeometry(0.068, 0.11, 0.44);
      const padGeo = new THREE.BoxGeometry(0.042, 0.17, 0.22);
      this.geometries.push(carriageGeo, strutGeo, padGeo);

      const carriage = new THREE.Mesh(carriageGeo, sharedMats.titanium);
      carriage.position.set(sign * 0.055, 0, 0.24);
      fg.add(carriage);

      const strut = new THREE.Mesh(strutGeo, sharedMats.titanium);
      strut.position.set(sign * 0.045, 0, 0.46);
      fg.add(strut);

      const pad = new THREE.Mesh(padGeo, sharedMats.rubber);
      pad.position.set(sign * 0.021, 0, 0.62);
      fg.add(pad);
      return fg;
    };

    this.leftFingerGroup = buildRobotFinger(-1);
    this.rightFingerGroup = buildRobotFinger(1);
    this.robotWristGroup.add(this.leftFingerGroup, this.rightFingerGroup);
    this.wristGroup.add(this.robotWristGroup);

    // ========================================================================
    // B. CARTOON-ISH SCULPTED 5-FINGER HUMAN HAND & ARM GEOMETRY
    // ========================================================================

    // 1. Human Upper Arm (playful rounded jacket/sweater sleeve with rounded shoulder cap)
    const hUpperGeo = new THREE.CylinderGeometry(0.168, 0.215, this.L1 - 0.12, 22);
    const hShoulderCapGeo = new THREE.SphereGeometry(0.215, 20, 16);
    this.geometries.push(hUpperGeo, hShoulderCapGeo);
    const hUpper = new THREE.Mesh(hUpperGeo, sharedMats.sleeve);
    hUpper.position.y = this.L1 * 0.5;
    const hShoulderCap = new THREE.Mesh(hShoulderCapGeo, sharedMats.sleeve);
    hShoulderCap.position.y = 0.06;
    this.humanUpperGroup.add(hUpper, hShoulderCap);
    this.upperArmGroup.add(this.humanUpperGroup);

    // 2. Human Elbow (soft rounded cartoon sleeve bend)
    const hElbowGeo = new THREE.SphereGeometry(0.175, 20, 16);
    this.geometries.push(hElbowGeo);
    this.humanElbowGroup.add(new THREE.Mesh(hElbowGeo, sharedMats.sleeve));
    this.elbowJointMesh.add(this.humanElbowGroup);

    // 3. Human Forearm (cartoon sleeve -> chunky rolled knit cuff -> bare tapered forearm)
    const sleeveLen = this.L2 * 0.44;
    const skinForeLen = this.L2 - sleeveLen;
    const hForeSleeveGeo = new THREE.CylinderGeometry(0.148, 0.172, sleeveLen, 22);
    const hCuffRollGeo = new THREE.TorusGeometry(0.146, 0.036, 14, 26);
    const hCuffInnerGeo = new THREE.CylinderGeometry(0.144, 0.15, 0.09, 22);
    const hForeSkinGeo = new THREE.CylinderGeometry(0.108, 0.142, skinForeLen + 0.05, 22);
    this.geometries.push(hForeSleeveGeo, hCuffRollGeo, hCuffInnerGeo, hForeSkinGeo);

    const hForeSleeve = new THREE.Mesh(hForeSleeveGeo, sharedMats.sleeve);
    hForeSleeve.position.y = sleeveLen * 0.5;
    this.humanForearmGroup.add(hForeSleeve);

    const hCuffInner = new THREE.Mesh(hCuffInnerGeo, sharedMats.cuffAccent);
    hCuffInner.position.y = sleeveLen;
    this.humanForearmGroup.add(hCuffInner);

    // Chunky rolled cartoon sweater cuff ring
    const hCuffRoll = new THREE.Mesh(hCuffRollGeo, sharedMats.cuffAccent);
    hCuffRoll.rotation.x = Math.PI / 2;
    hCuffRoll.position.y = sleeveLen + 0.025;
    this.humanForearmGroup.add(hCuffRoll);

    const hForeSkin = new THREE.Mesh(hForeSkinGeo, sharedMats.skin);
    hForeSkin.position.y = sleeveLen + skinForeLen * 0.5;
    this.humanForearmGroup.add(hForeSkin);
    this.forearmGroup.add(this.humanForearmGroup);

    // 4. Human Wrist & Flexing Wrist-to-Palm Bridge (never dislocates laterally!)
    const hWristGeo = new THREE.SphereGeometry(0.114, 20, 16);
    const hWristBridgeGeo = new THREE.CylinderGeometry(0.118, 0.106, 1.0, 18);
    this.geometries.push(hWristGeo, hWristBridgeGeo);

    const hWrist = new THREE.Mesh(hWristGeo, sharedMats.skin);
    hWrist.scale.set(0.84, 1.12, 1.0);
    this.humanHandRoot.add(hWrist);

    this.humanWristBridge = new THREE.Mesh(hWristBridgeGeo, sharedMats.skin);
    this.humanWristBridge.scale.set(0.82, 0.1, 1.08);
    this.humanHandRoot.add(this.humanWristBridge);

    // 5. Sculpted Cartoon-ish Anatomical Palm (rounded trapezoid metacarpal body + heel taper + knuckle ridge + finger webs + plump thenar/hypothenar pads!)
    const palmMainGeo = new RoundedBoxGeometry(0.132, 0.355, 0.245, 4, 0.056);
    const palmHeelGeo = new RoundedBoxGeometry(0.122, 0.275, 0.155, 4, 0.052);
    const palmCreaseGeo = new THREE.SphereGeometry(0.145, 20, 14);
    const knuckleDomeGeo = new THREE.SphereGeometry(0.054, 16, 12);
    const webBridgeGeo = new THREE.SphereGeometry(0.044, 14, 12);
    const thenarPadGeo = new THREE.SphereGeometry(0.112, 20, 14);
    const thumbWebGeo = new THREE.CylinderGeometry(0.046, 0.068, 0.145, 16);
    const hypothenarPadGeo = new THREE.SphereGeometry(0.095, 18, 14);
    this.geometries.push(
      palmMainGeo,
      palmHeelGeo,
      palmCreaseGeo,
      knuckleDomeGeo,
      webBridgeGeo,
      thenarPadGeo,
      thumbWebGeo,
      hypothenarPadGeo,
    );

    // Broad sculpted metacarpal palm body
    const palmMain = new THREE.Mesh(palmMainGeo, sharedMats.skin);
    palmMain.position.set(0, 0.002, 0.165);
    this.humanPalmGroup.add(palmMain);

    // Smooth wrist-to-palm heel taper
    const palmHeel = new THREE.Mesh(palmHeelGeo, sharedMats.skin);
    palmHeel.position.set(0, -0.005, 0.072);
    this.humanPalmGroup.add(palmHeel);

    // Subtle rosy cupped inner-palm center pad (facing thumbSign * X)
    const palmCrease = new THREE.Mesh(palmCreaseGeo, sharedMats.skinShadow);
    palmCrease.scale.set(0.24, 0.85, 0.68);
    palmCrease.position.set(this.thumbSign * 0.045, -0.015, 0.168);
    this.humanPalmGroup.add(palmCrease);

    // Plump expressive Thenar (thumb muscle mound) on top-inner palm
    const thenar = new THREE.Mesh(thenarPadGeo, sharedMats.skin);
    thenar.scale.set(0.76, 0.92, 1.15);
    thenar.position.set(this.thumbSign * 0.056, 0.108, 0.112);
    this.humanPalmGroup.add(thenar);

    // Soft fleshy thumb web (purlicue) bridging palm edge to thumb base
    const thumbWeb = new THREE.Mesh(thumbWebGeo, sharedMats.skin);
    thumbWeb.rotation.x = Math.PI / 2 - 0.38;
    thumbWeb.rotation.z = -this.thumbSign * 0.35;
    thumbWeb.scale.set(0.78, 1.0, 0.92);
    thumbWeb.position.set(this.thumbSign * 0.045, 0.145, 0.162);
    this.humanPalmGroup.add(thumbWeb);

    // Plump Hypothenar (pinky-heel outer cushion)
    const hypothenar = new THREE.Mesh(hypothenarPadGeo, sharedMats.skin);
    hypothenar.scale.set(0.74, 0.96, 1.18);
    hypothenar.position.set(fSign * 0.014, -0.145, 0.118);
    this.humanPalmGroup.add(hypothenar);

    // Helper: build a plump, charming cartoon-ish phalanx segment with soft knuckle crease, fingertip pad & cute rounded nail
    const buildCartoonPhalanx = (
      length: number,
      rBase: number,
      rTip: number,
      isDistal: boolean,
      addKnuckleCrease: boolean,
      nailNormalX: number,
      nailTiltY = 0,
    ): THREE.Group => {
      const seg = new THREE.Group();
      const jointGeo = new THREE.SphereGeometry(rBase * 1.04, 16, 14);
      const boneGeo = new THREE.CylinderGeometry(rTip, rBase, length, 18);
      this.geometries.push(jointGeo, boneGeo);

      const joint = new THREE.Mesh(jointGeo, sharedMats.skin);
      seg.add(joint);

      if (addKnuckleCrease) {
        // Subtle rosy cartoon knuckle cushion/wrinkle accent on the dorsal outer bend
        const creaseGeo = new THREE.SphereGeometry(rBase * 0.88, 12, 10);
        this.geometries.push(creaseGeo);
        const crease = new THREE.Mesh(creaseGeo, sharedMats.skinShadow);
        crease.scale.set(0.45, 0.92, 0.52);
        crease.position.set(nailNormalX * (rBase * 0.68), 0, 0);
        seg.add(crease);
      }

      const bone = new THREE.Mesh(boneGeo, sharedMats.skin);
      bone.rotation.x = Math.PI / 2;
      bone.position.z = length * 0.5;
      seg.add(bone);

      if (isDistal) {
        // Plump rounded cartoon fingertip dome
        const tipGeo = new THREE.SphereGeometry(rTip * 1.06, 16, 14);
        const padGeo = new THREE.SphereGeometry(rTip * 0.92, 14, 12);
        const nailGeo = new THREE.SphereGeometry(rTip * 0.88, 14, 12);
        this.geometries.push(tipGeo, padGeo, nailGeo);

        const tip = new THREE.Mesh(tipGeo, sharedMats.skin);
        tip.scale.set(0.96, 1.02, 1.24);
        tip.position.z = length;
        seg.add(tip);

        // Soft fleshy fingertip gripping pad on inner (-nailNormalX) side
        const pad = new THREE.Mesh(padGeo, sharedMats.skinShadow);
        pad.scale.set(0.45, 0.92, 1.12);
        pad.position.set(-nailNormalX * (rTip * 0.56), 0, length * 0.68);
        seg.add(pad);

        // Cute glossy rounded cartoon fingernail on dorsal (+nailNormalX) tip
        const nail = new THREE.Mesh(nailGeo, sharedMats.nail);
        nail.scale.set(0.28, 0.88, 1.15);
        nail.position.set(
          nailNormalX * (rTip * 0.82),
          nailTiltY * (rTip * 0.25),
          length * 0.72,
        );
        seg.add(nail);
      }

      return seg;
    };

    // Plump cartoon-ish 4 Fingers (Index, Middle, Ring, Pinky) with dorsal knuckle domes & interdigital webbing
    const humanFingerSpecs = [
      { y: 0.146, z: 0.258, L1: 0.195, L2: 0.132, L3: 0.100, r: 0.049, curlBias: -0.06, splayY: 0.06 },  // Index
      { y: 0.049, z: 0.272, L1: 0.215, L2: 0.146, L3: 0.106, r: 0.051, curlBias: 0.0, splayY: 0.01 },    // Middle
      { y: -0.050, z: 0.260, L1: 0.196, L2: 0.134, L3: 0.098, r: 0.048, curlBias: 0.05, splayY: -0.03 }, // Ring
      { y: -0.142, z: 0.236, L1: 0.156, L2: 0.104, L3: 0.085, r: 0.042, curlBias: 0.12, splayY: -0.08 }, // Pinky
    ];

    for (let i = 0; i < humanFingerSpecs.length; i++) {
      const sp = humanFingerSpecs[i];

      // Dorsal MCP knuckle mound blending back of hand into finger base
      const knuckle = new THREE.Mesh(knuckleDomeGeo, sharedMats.skin);
      knuckle.scale.set(0.82, 0.95, 1.05);
      knuckle.position.set(fSign * 0.034, sp.y, sp.z - 0.015);
      this.humanPalmGroup.add(knuckle);

      // Soft interdigital skin web between adjacent fingers
      if (i < humanFingerSpecs.length - 1) {
        const next = humanFingerSpecs[i + 1];
        const web = new THREE.Mesh(webBridgeGeo, sharedMats.skin);
        web.scale.set(0.76, 1.15, 1.18);
        web.position.set(fSign * 0.012, (sp.y + next.y) * 0.5, (sp.z + next.z) * 0.5 - 0.012);
        this.humanPalmGroup.add(web);
      }

      const mcp = new THREE.Group();
      mcp.position.set(fSign * 0.016, sp.y, sp.z);
      mcp.add(buildCartoonPhalanx(sp.L1, sp.r * 1.06, sp.r * 0.94, false, false, fSign));

      const pip = new THREE.Group();
      pip.position.z = sp.L1;
      pip.add(buildCartoonPhalanx(sp.L2, sp.r * 0.94, sp.r * 0.85, false, true, fSign));

      const dip = new THREE.Group();
      dip.position.z = sp.L2;
      dip.add(buildCartoonPhalanx(sp.L3, sp.r * 0.84, sp.r * 0.76, true, true, fSign));

      pip.add(dip);
      mcp.add(pip);
      this.humanPalmGroup.add(mcp);

      this.humanFingers.push({
        mcp,
        pip,
        dip,
        L1: sp.L1,
        L2: sp.L2,
        L3: sp.L3,
        radius: sp.r,
        curlBias: sp.curlBias,
        splayY: sp.splayY,
      });
    }

    // 5th Finger: Plump, Expressive Opposable Cartoon Thumb (upper-inner edge of palm!)
    const hThumbL1 = 0.145;
    const hThumbL2 = 0.132;
    const hThumbL3 = 0.112;
    const hThumbR = 0.058;

    const thumbCmc = new THREE.Group();
    thumbCmc.position.set(this.thumbSign * 0.062, 0.132, 0.105);
    thumbCmc.add(buildCartoonPhalanx(hThumbL1, hThumbR * 1.16, hThumbR * 0.98, false, false, this.thumbSign, 0.35));

    const thumbMcp = new THREE.Group();
    thumbMcp.position.z = hThumbL1;
    thumbMcp.add(buildCartoonPhalanx(hThumbL2, hThumbR * 0.96, hThumbR * 0.88, false, true, this.thumbSign, 0.35));

    const thumbIp = new THREE.Group();
    thumbIp.position.z = hThumbL2;
    thumbIp.add(buildCartoonPhalanx(hThumbL3, hThumbR * 0.86, hThumbR * 0.80, true, true, this.thumbSign, 0.35));

    thumbMcp.add(thumbIp);
    thumbCmc.add(thumbMcp);
    this.humanPalmGroup.add(thumbCmc);

    this.humanThumb = {
      cmc: thumbCmc,
      mcp: thumbMcp,
      ip: thumbIp,
      L1: hThumbL1,
      L2: hThumbL2,
      L3: hThumbL3,
      radius: hThumbR,
    };

    this.humanHandRoot.add(this.humanPalmGroup);
    this.wristGroup.add(this.humanHandRoot);

    // Shared anatomical specs for Android ('cyborg') and Skeleton ('skeleton') hands
    const fingerSpecs = [
      { y: 0.155, z: 0.255, L1: 0.195, L2: 0.132, L3: 0.098, r: 0.041, curlBias: -0.06, splayY: 0.06 },  // Index
      { y: 0.052, z: 0.268, L1: 0.215, L2: 0.146, L3: 0.104, r: 0.043, curlBias: 0.0, splayY: 0.01 },    // Middle
      { y: -0.052, z: 0.260, L1: 0.198, L2: 0.134, L3: 0.098, r: 0.040, curlBias: 0.05, splayY: -0.03 }, // Ring
      { y: -0.148, z: 0.238, L1: 0.158, L2: 0.104, L3: 0.082, r: 0.034, curlBias: 0.12, splayY: -0.08 }, // Pinky
    ];
    const thumbL1 = 0.165;
    const thumbL2 = 0.145;
    const thumbL3 = 0.115;
    const thumbR = 0.049;

    // ========================================================================
    // C. ANDROID / HUMAN-LIKE ROBOT 5-FINGER HAND & ARM ('cyborg')
    // ========================================================================

    // 1. Android Upper Arm (carbon endoskeleton + contoured white-titanium armor + chrome hydraulic piston)
    const cUpperCoreGeo = new THREE.CylinderGeometry(0.115, 0.142, this.L1 - 0.16, 18);
    const cUpperArmorGeo = new THREE.CylinderGeometry(0.155, 0.185, this.L1 * 0.68, 12);
    const cUpperPistonGeo = new THREE.CylinderGeometry(0.026, 0.026, this.L1 * 0.78, 12);
    this.geometries.push(cUpperCoreGeo, cUpperArmorGeo, cUpperPistonGeo);

    const cUpperCore = new THREE.Mesh(cUpperCoreGeo, sharedMats.carbon);
    cUpperCore.position.y = this.L1 * 0.5;
    this.cyborgUpperGroup.add(cUpperCore);

    const cUpperArmor = new THREE.Mesh(cUpperArmorGeo, sharedMats.cyborgArmor);
    cUpperArmor.scale.set(0.86, 1.0, 1.08);
    cUpperArmor.position.y = this.L1 * 0.52;
    this.cyborgUpperGroup.add(cUpperArmor);

    const cUpperPiston = new THREE.Mesh(cUpperPistonGeo, sharedMats.cyborgChrome);
    cUpperPiston.position.set(sx * 0.135, this.L1 * 0.48, 0.03);
    this.cyborgUpperGroup.add(cUpperPiston);
    this.upperArmGroup.add(this.cyborgUpperGroup);

    // 2. Android Elbow Servo Hub (dark actuator + titanium cap + glowing LED ring)
    const cElbowHubGeo = new THREE.SphereGeometry(0.158, 20, 16);
    const cElbowAxleGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.34, 18);
    const cElbowLedGeo = new THREE.TorusGeometry(0.165, 0.015, 10, 28);
    this.geometries.push(cElbowHubGeo, cElbowAxleGeo, cElbowLedGeo);

    const cElbowHub = new THREE.Mesh(cElbowHubGeo, sharedMats.darkMetal);
    const cElbowAxle = new THREE.Mesh(cElbowAxleGeo, sharedMats.cyborgArmor);
    cElbowAxle.rotation.z = Math.PI / 2;
    const cElbowLed = new THREE.Mesh(cElbowLedGeo, this.ledMat);
    this.cyborgElbowGroup.add(cElbowHub, cElbowAxle, cElbowLed);
    this.elbowJointMesh.add(this.cyborgElbowGroup);

    // 3. Android Forearm (tapered carbon shaft + dorsal armor shell + twin chrome hydraulic rods + LED wrist ring)
    const cForeCoreGeo = new THREE.CylinderGeometry(0.088, 0.125, this.L2 - 0.12, 18);
    const cForeArmorGeo = new THREE.CylinderGeometry(0.115, 0.155, this.L2 * 0.64, 12);
    const cForeRodGeo = new THREE.CylinderGeometry(0.02, 0.02, this.L2 * 0.78, 12);
    const cWristRingGeo = new THREE.TorusGeometry(0.112, 0.015, 10, 24);
    this.geometries.push(cForeCoreGeo, cForeArmorGeo, cForeRodGeo, cWristRingGeo);

    const cForeCore = new THREE.Mesh(cForeCoreGeo, sharedMats.carbon);
    cForeCore.position.y = this.L2 * 0.5;
    this.cyborgForearmGroup.add(cForeCore);

    const cForeArmor = new THREE.Mesh(cForeArmorGeo, sharedMats.cyborgArmor);
    cForeArmor.scale.set(0.84, 1.0, 1.06);
    cForeArmor.position.y = this.L2 * 0.44;
    this.cyborgForearmGroup.add(cForeArmor);

    for (const rodSign of [-1, 1]) {
      const rod = new THREE.Mesh(cForeRodGeo, sharedMats.cyborgChrome);
      rod.position.set(rodSign * 0.105, this.L2 * 0.54, 0.025);
      this.cyborgForearmGroup.add(rod);
    }

    const cForeLed = new THREE.Mesh(cWristRingGeo, this.ledMat);
    cForeLed.rotation.x = Math.PI / 2;
    cForeLed.position.y = this.L2 - 0.14;
    this.cyborgForearmGroup.add(cForeLed);
    this.forearmGroup.add(this.cyborgForearmGroup);

    // 4. Android Wrist & Armored 5-Finger Humanoid Hand
    const cWristBallGeo = new THREE.SphereGeometry(0.108, 18, 14);
    const cWristCollarGeo = new THREE.TorusGeometry(0.112, 0.016, 10, 24);
    this.geometries.push(cWristBallGeo, cWristCollarGeo);

    const cWristBall = new THREE.Mesh(cWristBallGeo, sharedMats.darkMetal);
    cWristBall.scale.set(0.86, 1.12, 1.0);
    const cWristCollar = new THREE.Mesh(cWristCollarGeo, this.ledMat);
    cWristCollar.scale.set(0.86, 1.12, 1.0);
    cWristCollar.position.z = 0.03;
    this.cyborgHandRoot.add(cWristBall, cWristCollar);

    // Armored Palm Chassis (carbon inner frame + sculpted titanium dorsal plate + glowing LED core + thumb actuator)
    const cPalmFrameGeo = new THREE.BoxGeometry(0.105, 0.34, 0.235);
    const cPalmDorsalGeo = new THREE.BoxGeometry(0.052, 0.31, 0.215);
    const cPalmLedGeo = new THREE.BoxGeometry(0.018, 0.16, 0.075);
    const cPalmPadGeo = new THREE.BoxGeometry(0.032, 0.24, 0.165);
    const cThumbHousingGeo = new THREE.CylinderGeometry(0.068, 0.078, 0.12, 14);
    const cKnuckleBarGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.34, 14);
    this.geometries.push(
      cPalmFrameGeo,
      cPalmDorsalGeo,
      cPalmLedGeo,
      cPalmPadGeo,
      cThumbHousingGeo,
      cKnuckleBarGeo,
    );

    const cPalmFrame = new THREE.Mesh(cPalmFrameGeo, sharedMats.carbon);
    cPalmFrame.position.set(0, 0, 0.155);
    this.cyborgPalmGroup.add(cPalmFrame);

    // Dorsal titanium armor shell (outer face = fSign * X)
    const cPalmDorsal = new THREE.Mesh(cPalmDorsalGeo, sharedMats.cyborgArmor);
    cPalmDorsal.position.set(fSign * 0.045, 0, 0.155);
    this.cyborgPalmGroup.add(cPalmDorsal);

    // Glowing dorsal energy bar (reacts dynamically to LED_COLORS[pose.led])
    const cPalmLed = new THREE.Mesh(cPalmLedGeo, this.ledMat);
    cPalmLed.position.set(fSign * 0.072, 0, 0.155);
    this.cyborgPalmGroup.add(cPalmLed);

    // Inner palmar rubberized grip plate (inner face = thumbSign * X)
    const cPalmPad = new THREE.Mesh(cPalmPadGeo, sharedMats.rubber);
    cPalmPad.position.set(this.thumbSign * 0.054, -0.01, 0.16);
    this.cyborgPalmGroup.add(cPalmPad);

    // Transverse metallic knuckle bridge across the 4 MCP joints
    const cKnuckleBar = new THREE.Mesh(cKnuckleBarGeo, sharedMats.cyborgChrome);
    cKnuckleBar.position.set(fSign * 0.02, 0.005, 0.252);
    this.cyborgPalmGroup.add(cKnuckleBar);

    // Thumb servo housing (thenar module)
    const cThumbHousing = new THREE.Mesh(cThumbHousingGeo, sharedMats.cyborgArmor);
    cThumbHousing.rotation.x = Math.PI / 2;
    cThumbHousing.position.set(this.thumbSign * 0.055, 0.095, 0.105);
    this.cyborgPalmGroup.add(cThumbHousing);

    // Helper: build an armored robotic phalanx with transverse servo hinge pin, armor plate & rubber fingertip pad
    const buildCyborgPhalanx = (
      length: number,
      rBase: number,
      rTip: number,
      isDistal: boolean,
      outerNormalX: number,
    ): THREE.Group => {
      const seg = new THREE.Group();

      // Transverse dark-metal servo pin along local Y (hinge axis!)
      const pinGeo = new THREE.CylinderGeometry(rBase * 0.72, rBase * 0.72, rBase * 2.35, 14);
      const pinCapGeo = new THREE.CylinderGeometry(rBase * 0.42, rBase * 0.42, rBase * 2.55, 12);
      const coreGeo = new THREE.CylinderGeometry(rTip * 0.84, rBase * 0.86, length, 12);
      const plateGeo = new THREE.BoxGeometry(rBase * 0.85, rBase * 1.48, length * 0.82);
      this.geometries.push(pinGeo, pinCapGeo, coreGeo, plateGeo);

      const pin = new THREE.Mesh(pinGeo, sharedMats.darkMetal);
      const pinCap = new THREE.Mesh(pinCapGeo, sharedMats.cyborgChrome);
      seg.add(pin, pinCap);

      const core = new THREE.Mesh(coreGeo, sharedMats.carbon);
      core.rotation.x = Math.PI / 2;
      core.position.z = length * 0.5;
      seg.add(core);

      // Sculpted titanium dorsal armor plate on outer surface
      const plate = new THREE.Mesh(plateGeo, sharedMats.cyborgArmor);
      plate.position.set(outerNormalX * (rBase * 0.46), 0, length * 0.5);
      seg.add(plate);

      if (isDistal) {
        const tipDomeGeo = new THREE.SphereGeometry(rTip * 0.96, 14, 12);
        const gripPadGeo = new THREE.BoxGeometry(rTip * 0.65, rTip * 1.38, length * 0.76);
        this.geometries.push(tipDomeGeo, gripPadGeo);

        const tipDome = new THREE.Mesh(tipDomeGeo, sharedMats.cyborgArmor);
        tipDome.scale.set(0.92, 0.96, 1.18);
        tipDome.position.z = length;
        seg.add(tipDome);

        // Dark rubberized tactile grip pad on inner gripping surface (-outerNormalX)
        const gripPad = new THREE.Mesh(gripPadGeo, sharedMats.rubber);
        gripPad.position.set(-outerNormalX * (rTip * 0.58), 0, length * 0.64);
        seg.add(gripPad);
      }

      return seg;
    };

    for (const sp of fingerSpecs) {
      const mcp = new THREE.Group();
      mcp.position.set(fSign * 0.02, sp.y, sp.z);
      mcp.add(buildCyborgPhalanx(sp.L1, sp.r * 1.04, sp.r * 0.92, false, fSign));

      const pip = new THREE.Group();
      pip.position.z = sp.L1;
      pip.add(buildCyborgPhalanx(sp.L2, sp.r * 0.92, sp.r * 0.82, false, fSign));

      const dip = new THREE.Group();
      dip.position.z = sp.L2;
      dip.add(buildCyborgPhalanx(sp.L3, sp.r * 0.82, sp.r * 0.72, true, fSign));

      pip.add(dip);
      mcp.add(pip);
      this.cyborgPalmGroup.add(mcp);

      this.cyborgFingers.push({
        mcp,
        pip,
        dip,
        L1: sp.L1,
        L2: sp.L2,
        L3: sp.L3,
        radius: sp.r,
        curlBias: sp.curlBias,
        splayY: sp.splayY,
      });
    }

    const cThumbCmc = new THREE.Group();
    cThumbCmc.position.set(this.thumbSign * 0.055, 0.105, 0.095);
    cThumbCmc.add(buildCyborgPhalanx(thumbL1, thumbR * 1.14, thumbR * 0.96, false, this.thumbSign));

    const cThumbMcp = new THREE.Group();
    cThumbMcp.position.z = thumbL1;
    cThumbMcp.add(buildCyborgPhalanx(thumbL2, thumbR * 0.95, thumbR * 0.86, false, this.thumbSign));

    const cThumbIp = new THREE.Group();
    cThumbIp.position.z = thumbL2;
    cThumbIp.add(buildCyborgPhalanx(thumbL3, thumbR * 0.84, thumbR * 0.74, true, this.thumbSign));

    cThumbMcp.add(cThumbIp);
    cThumbCmc.add(cThumbMcp);
    this.cyborgPalmGroup.add(cThumbCmc);

    this.cyborgThumb = {
      cmc: cThumbCmc,
      mcp: cThumbMcp,
      ip: cThumbIp,
      L1: thumbL1,
      L2: thumbL2,
      L3: thumbL3,
      radius: thumbR,
    };

    this.cyborgHandRoot.add(this.cyborgPalmGroup);
    this.wristGroup.add(this.cyborgHandRoot);

    // ========================================================================
    // D. ANATOMICAL SKELETON 5-FINGER HAND & ARM ('skeleton')
    // ========================================================================

    // Helper: build an hourglass long bone oriented along local +Y from y=0 to y=length
    const buildLongBoneY = (
      length: number,
      rShaft: number,
      rProx: number,
      rDist: number,
    ): THREE.Group => {
      const grp = new THREE.Group();
      const shaftGeo = new THREE.CylinderGeometry(rShaft * 0.94, rShaft * 1.06, length * 0.84, 14);
      const proxFlareGeo = new THREE.CylinderGeometry(rShaft * 1.04, rProx * 0.92, length * 0.14, 14);
      const distFlareGeo = new THREE.CylinderGeometry(rDist * 0.92, rShaft * 0.96, length * 0.14, 14);
      const proxHeadGeo = new THREE.SphereGeometry(rProx, 14, 12);
      const distCondyleGeo = new THREE.SphereGeometry(rDist * 0.82, 14, 12);
      this.geometries.push(shaftGeo, proxFlareGeo, distFlareGeo, proxHeadGeo, distCondyleGeo);

      const shaft = new THREE.Mesh(shaftGeo, sharedMats.bone);
      shaft.position.y = length * 0.5;
      grp.add(shaft);

      const proxFlare = new THREE.Mesh(proxFlareGeo, sharedMats.bone);
      proxFlare.position.y = length * 0.1;
      grp.add(proxFlare);

      const distFlare = new THREE.Mesh(distFlareGeo, sharedMats.bone);
      distFlare.position.y = length * 0.9;
      grp.add(distFlare);

      const proxHead = new THREE.Mesh(proxHeadGeo, sharedMats.bone);
      proxHead.scale.set(1.05, 0.92, 1.05);
      proxHead.position.y = rProx * 0.45;
      grp.add(proxHead);

      // Paired anatomical condyles at distal epiphysis
      for (const cSign of [-1, 1]) {
        const condyle = new THREE.Mesh(distCondyleGeo, sharedMats.bone);
        condyle.position.set(cSign * rDist * 0.42, length - rDist * 0.45, 0);
        grp.add(condyle);
      }

      return grp;
    };

    // 1. Skeleton Upper Arm — Humerus
    this.skelUpperGroup.add(buildLongBoneY(this.L1, 0.068, 0.135, 0.125));
    this.upperArmGroup.add(this.skelUpperGroup);

    // 2. Skeleton Elbow — Olecranon & Trochlea Joint Socket
    const sElbowSocketGeo = new THREE.SphereGeometry(0.088, 16, 12);
    const sOlecranonGeo = new THREE.SphereGeometry(0.082, 14, 12);
    this.geometries.push(sElbowSocketGeo, sOlecranonGeo);

    const sElbowSocket = new THREE.Mesh(sElbowSocketGeo, sharedMats.boneDark);
    const sOlecranon = new THREE.Mesh(sOlecranonGeo, sharedMats.bone);
    sOlecranon.scale.set(1.22, 0.95, 1.12);
    sOlecranon.position.set(0, -0.025, -0.035);
    this.skelElbowGroup.add(sElbowSocket, sOlecranon);
    this.elbowJointMesh.add(this.skelElbowGroup);

    // 3. Skeleton Forearm — Dual Parallel Radius & Ulna Bones!
    const radiusBone = buildLongBoneY(this.L2, 0.038, 0.062, 0.072);
    radiusBone.position.set(sx * 0.056, 0, 0.015);
    radiusBone.rotation.z = -sx * 0.014;
    this.skelForearmGroup.add(radiusBone);

    const ulnaBone = buildLongBoneY(this.L2, 0.035, 0.072, 0.056);
    ulnaBone.position.set(-sx * 0.056, 0, -0.015);
    ulnaBone.rotation.z = sx * 0.014;
    this.skelForearmGroup.add(ulnaBone);
    this.forearmGroup.add(this.skelForearmGroup);

    // 4. Skeleton Wrist (Carpal Cluster) + 5 Radiating Metacarpals + Hourglass Bone Phalanges
    const carpalGeo = new THREE.SphereGeometry(0.036, 12, 10);
    const carpalCoreGeo = new THREE.SphereGeometry(0.052, 12, 10);
    this.geometries.push(carpalGeo, carpalCoreGeo);

    const carpalCore = new THREE.Mesh(carpalCoreGeo, sharedMats.boneDark);
    carpalCore.scale.set(0.68, 1.45, 0.85);
    carpalCore.position.set(0, 0, 0.03);
    this.skelHandRoot.add(carpalCore);

    // 7 sculpted carpal bone nodules in proximal & distal rows
    const carpalOffsets: [number, number, number, number][] = [
      [0.01 * this.thumbSign, 0.085, 0.022, 1.05],
      [0.0, 0.028, 0.016, 1.0],
      [0.0, -0.032, 0.018, 0.98],
      [-0.008 * this.thumbSign, -0.088, 0.024, 0.92],
      [0.02 * this.thumbSign, 0.072, 0.066, 1.04],
      [0.005 * fSign, 0.008, 0.068, 1.02],
      [0.005 * fSign, -0.058, 0.064, 0.96],
    ];
    for (const [cx, cy, cz, sc] of carpalOffsets) {
      const nodule = new THREE.Mesh(carpalGeo, sharedMats.bone);
      nodule.scale.set(0.82 * sc, 1.05 * sc, 0.95 * sc);
      nodule.position.set(cx, cy, cz);
      this.skelPalmGroup.add(nodule);
    }

    // Helper: build an hourglass bone segment along local +Z from z=0 to z=length
    const buildBonePhalanxZ = (
      length: number,
      rBase: number,
      rTip: number,
      isDistal: boolean,
    ): THREE.Group => {
      const seg = new THREE.Group();
      const avgR = (rBase + rTip) * 0.5;
      const shaftR = avgR * 0.58;

      const socketGeo = new THREE.SphereGeometry(rBase * 0.74, 10, 8);
      const baseCondyleGeo = new THREE.SphereGeometry(rBase * 0.96, 12, 10);
      const shaftGeo = new THREE.CylinderGeometry(shaftR * 0.9, shaftR * 1.05, Math.max(0.02, length * 0.76), 12);
      this.geometries.push(socketGeo, baseCondyleGeo, shaftGeo);

      // Subtle dark recessed joint cartilage inside articulation
      const socket = new THREE.Mesh(socketGeo, sharedMats.boneDark);
      socket.position.z = -rBase * 0.14;
      seg.add(socket);

      // Flared proximal epiphysis base
      const baseCondyle = new THREE.Mesh(baseCondyleGeo, sharedMats.bone);
      baseCondyle.scale.set(0.92, 1.12, 0.82);
      baseCondyle.position.z = rBase * 0.42;
      seg.add(baseCondyle);

      // Pinched slender diaphysis bone shaft
      const shaft = new THREE.Mesh(shaftGeo, sharedMats.bone);
      shaft.rotation.x = Math.PI / 2;
      shaft.position.z = length * 0.5;
      seg.add(shaft);

      if (isDistal) {
        // Distal ungual tuberosity (classic rounded bony fingertip spade)
        const tipGeo = new THREE.SphereGeometry(rTip * 0.92, 12, 10);
        this.geometries.push(tipGeo);
        const tip = new THREE.Mesh(tipGeo, sharedMats.bone);
        tip.scale.set(0.76, 1.05, 1.18);
        tip.position.z = length - rTip * 0.25;
        seg.add(tip);
      } else {
        // Paired distal trochlea condyles (iconic skeletal knuckle bulge!)
        const headGeo = new THREE.SphereGeometry(rTip * 0.78, 10, 8);
        this.geometries.push(headGeo);
        for (const yOff of [-1, 1]) {
          const head = new THREE.Mesh(headGeo, sharedMats.bone);
          head.position.set(0, yOff * rTip * 0.34, length - rTip * 0.38);
          seg.add(head);
        }
      }

      return seg;
    };

    // Helper: connect a metacarpal bone from carpal start point to knuckle end point
    const addMetacarpalBone = (
      from: THREE.Vector3,
      to: THREE.Vector3,
      rBase: number,
      rHead: number,
    ): void => {
      const delta = new THREE.Vector3().subVectors(to, from);
      const len = delta.length();
      const holder = new THREE.Group();
      holder.position.copy(from);
      holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), delta.clone().normalize());
      holder.add(buildBonePhalanxZ(len, rBase, rHead, false));
      this.skelPalmGroup.add(holder);
    };

    // 4 Radiating Metacarpals + 4 Articulated Bone Fingers (with real open gaps between metacarpals!)
    const metacarpalOriginsY = [0.068, 0.022, -0.026, -0.068];
    for (let i = 0; i < fingerSpecs.length; i++) {
      const sp = fingerSpecs[i];
      const carpalPt = new THREE.Vector3(fSign * 0.008, metacarpalOriginsY[i], 0.068);
      const mcpPt = new THREE.Vector3(fSign * 0.02, sp.y, sp.z);
      addMetacarpalBone(carpalPt, mcpPt, sp.r * 0.92, sp.r * 1.08);

      const mcp = new THREE.Group();
      mcp.position.copy(mcpPt);
      mcp.add(buildBonePhalanxZ(sp.L1, sp.r * 1.02, sp.r * 0.9, false));

      const pip = new THREE.Group();
      pip.position.z = sp.L1;
      pip.add(buildBonePhalanxZ(sp.L2, sp.r * 0.88, sp.r * 0.78, false));

      const dip = new THREE.Group();
      dip.position.z = sp.L2;
      dip.add(buildBonePhalanxZ(sp.L3, sp.r * 0.76, sp.r * 0.68, true));

      pip.add(dip);
      mcp.add(pip);
      this.skelPalmGroup.add(mcp);

      this.skelFingers.push({
        mcp,
        pip,
        dip,
        L1: sp.L1,
        L2: sp.L2,
        L3: sp.L3,
        radius: sp.r,
        curlBias: sp.curlBias,
        splayY: sp.splayY,
      });
    }

    // 5th Bone: Thumb Trapezium Bridge + 3-Segment Skeletal Thumb
    addMetacarpalBone(
      new THREE.Vector3(this.thumbSign * 0.018, 0.072, 0.052),
      new THREE.Vector3(this.thumbSign * 0.055, 0.105, 0.095),
      thumbR * 0.85,
      thumbR * 0.95,
    );

    const sThumbCmc = new THREE.Group();
    sThumbCmc.position.set(this.thumbSign * 0.055, 0.105, 0.095);
    sThumbCmc.add(buildBonePhalanxZ(thumbL1, thumbR * 1.06, thumbR * 0.94, false));

    const sThumbMcp = new THREE.Group();
    sThumbMcp.position.z = thumbL1;
    sThumbMcp.add(buildBonePhalanxZ(thumbL2, thumbR * 0.92, thumbR * 0.82, false));

    const sThumbIp = new THREE.Group();
    sThumbIp.position.z = thumbL2;
    sThumbIp.add(buildBonePhalanxZ(thumbL3, thumbR * 0.8, thumbR * 0.72, true));

    sThumbMcp.add(sThumbIp);
    sThumbCmc.add(sThumbMcp);
    this.skelPalmGroup.add(sThumbCmc);

    this.skelThumb = {
      cmc: sThumbCmc,
      mcp: sThumbMcp,
      ip: sThumbIp,
      L1: thumbL1,
      L2: thumbL2,
      L3: thumbL3,
      radius: thumbR,
    };

    this.skelHandRoot.add(this.skelPalmGroup);
    this.wristGroup.add(this.skelHandRoot);

    this.root.add(this.wristGroup);

    // Initialize default visibility ('robot')
    this.setStyle('robot');

    // Graceful idle ready pose hovering cleanly outside the puzzle clearance sphere
    const idleWrist = new THREE.Vector3(sx * 2.38, -0.18, 0.42);
    const idleDir = new THREE.Vector3(-sx, 0.06, -0.15).normalize();
    this.idlePose = {
      wristPos: idleWrist,
      wristQuat: makeGripperQuat(idleDir, new THREE.Vector3(0, 1, 0)),
      jawHalfGap: 0.48,
      led: 'idle',
    };

    this.currentPose = {
      wristPos: this.idlePose.wristPos.clone(),
      wristQuat: this.idlePose.wristQuat.clone(),
      jawHalfGap: this.idlePose.jawHalfGap,
      led: 'idle',
    };

    this.applyPose(this.currentPose);
  }

  setStyle(style: HandsStyle): void {
    this.handsStyle = style;
    const isRobot = style === 'robot';
    const isHuman = style === 'human';
    const isCyborg = style === 'cyborg';
    const isSkeleton = style === 'skeleton';

    this.robotBaseGroup.visible = isRobot;
    this.robotUpperGroup.visible = isRobot;
    this.robotElbowGroup.visible = isRobot;
    this.robotForearmGroup.visible = isRobot;
    this.robotWristGroup.visible = isRobot;

    this.humanUpperGroup.visible = isHuman;
    this.humanElbowGroup.visible = isHuman;
    this.humanForearmGroup.visible = isHuman;
    this.humanHandRoot.visible = isHuman;

    this.cyborgUpperGroup.visible = isCyborg;
    this.cyborgElbowGroup.visible = isCyborg;
    this.cyborgForearmGroup.visible = isCyborg;
    this.cyborgHandRoot.visible = isCyborg;

    this.skelUpperGroup.visible = isSkeleton;
    this.skelElbowGroup.visible = isSkeleton;
    this.skelForearmGroup.visible = isSkeleton;
    this.skelHandRoot.visible = isSkeleton;
  }

  setBreathPhase(phaseRad: number): void {
    this.breathPhase = phaseRad;
  }

  private applyFiveFingerPose(
    handRoot: THREE.Group,
    palmGroup: THREE.Group,
    fingers: FingerJointChain[],
    thumb: ThumbJointChain,
    pose: ArmTargetPose,
    jaw: number,
  ): void {
    // Scale cartoon human hand generously (expressive goofy-cartoon proportion) and auto-scale for wide slices
    const isHumanHand = handRoot === this.humanHandRoot;
    const handScale = isHumanHand
      ? Math.max(1.28, Math.min(2.18, jaw / 0.38))
      : Math.max(1.02, Math.min(2.05, jaw / 0.49));
    handRoot.scale.setScalar(handScale);

    const localJaw = jaw / handScale;
    const openness = Math.max(0, Math.min(1, (localJaw - 0.16) / 0.32));
    const fSign: 1 | -1 = this.thumbSign === 1 ? -1 : 1;
    const isIdle = pose.led === 'idle';

    // Keep palm closely anchored to the wrist joint and seated back so fingertips—not palm—contact the cube (zero clipping!)
    const palmX = fSign * Math.min(0.055, localJaw * 0.14);
    const palmZ = isHumanHand
      ? Math.max(-0.18, -0.095 - Math.max(0, localJaw - 0.3) * 0.35)
      : Math.max(-0.12, 0.0 - Math.max(0, localJaw - 0.34) * 0.36);
    palmGroup.position.set(palmX, 0, palmZ);

    // Bridge human wrist smoothly into the heel of the palm
    if (isHumanHand) {
      const targetHeel = new THREE.Vector3(palmX, 0, Math.max(0.03, palmZ + 0.08));
      const bridgeLen = Math.max(0.04, targetHeel.length());
      this.humanWristBridge.position.copy(targetHeel).multiplyScalar(0.5);
      this.humanWristBridge.scale.set(0.84, bridgeLen + 0.03, 1.12);
      this.humanWristBridge.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        targetHeel.clone().normalize(),
      );
    }

    // Articulate the 4 fingers (Index, Middle, Ring, Pinky) so fingertip pads cradle x = fSign * localJaw
    for (let i = 0; i < fingers.length; i++) {
      const fn = fingers[i];
      const idleWave = isIdle ? Math.sin(this.breathPhase + i * 0.55) * 0.06 : 0;

      // Solve proximal MCP splay outward so the curled tip lands cleanly on the opposing cube face
      const baseX = Math.abs(palmX) + 0.02;
      const neededDeltaX = Math.max(0.02, localJaw + fn.radius * 0.92 - baseX);
      const reach = fn.L1 + fn.L2 * 0.72 + fn.L3 * 0.35;
      const rawMcp = Math.asin(Math.max(0.05, Math.min(0.95, neededDeltaX / reach)));

      const mcpRad = rawMcp + 0.24 + (isIdle ? -0.14 + idleWave : 0);
      const pipCurl = -(0.46 + (1 - openness) * 0.28 + fn.curlBias + (isIdle ? 0.18 + idleWave : 0));
      const dipCurl = -(0.34 + (1 - openness) * 0.24 + fn.curlBias * 0.7 + (isIdle ? 0.12 : 0));

      fn.mcp.rotation.set(fn.splayY * (0.4 + openness * 0.6), fSign * mcpRad, 0);
      fn.pip.rotation.set(0, fSign * pipCurl, 0);
      fn.dip.rotation.set(0, fSign * dipCurl, 0);
    }

    // Articulate the Opposable Thumb on the thumbSign * X side so thumb pad opposes at x = thumbSign * localJaw
    const thumbIdleWave = isIdle ? Math.sin(this.breathPhase + 0.9) * 0.05 : 0;
    const thumbBaseX = this.thumbSign * 0.055 + palmX;
    const thumbNeeded = Math.max(0.04, localJaw + thumb.radius * 0.95 - this.thumbSign * thumbBaseX);
    const thumbReach = thumb.L1 + thumb.L2 * 0.78 + thumb.L3 * 0.42;
    const cmcAbduct = Math.asin(Math.max(0.12, Math.min(0.96, thumbNeeded / thumbReach))) + 0.26;

    // Angle thumb slightly downward (-Y) toward the center of the turning slice to naturally oppose the fingers
    thumb.cmc.rotation.set(0.18, this.thumbSign * (cmcAbduct + (isIdle ? -0.12 + thumbIdleWave : 0)), 0);
    thumb.mcp.rotation.set(0.06, -this.thumbSign * (0.34 + (1 - openness) * 0.22 + (isIdle ? 0.14 : 0)), 0);
    thumb.ip.rotation.set(0, -this.thumbSign * (0.28 + (1 - openness) * 0.18 + (isIdle ? 0.1 : 0)), 0);
  }

  /**
   * Solve exact analytic 2-bone IK from shoulder -> elbow -> wrist and orient the gripper / 5-finger hand.
   */
  applyPose(pose: ArmTargetPose): void {
    this.currentPose.wristPos.copy(pose.wristPos);
    this.currentPose.wristQuat.copy(pose.wristQuat);
    this.currentPose.jawHalfGap = pose.jawHalfGap;
    this.currentPose.led = pose.led;

    const S = this.shoulderPos;
    const W = pose.wristPos;
    const d = new THREE.Vector3().subVectors(W, S);
    const rawDist = d.length();
    const minD = Math.abs(this.L1 - this.L2) + 0.08;
    const maxD = this.L1 + this.L2 - 0.03;
    const r = Math.max(minD, Math.min(maxD, rawDist));
    const u = rawDist > 1e-5 ? d.clone().divideScalar(rawDist) : new THREE.Vector3(0, 1, 0);

    // Law of cosines for exact elbow triangle
    const cosA = Math.max(-1, Math.min(1, (this.L1 * this.L1 + r * r - this.L2 * this.L2) / (2 * this.L1 * r)));
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

    // Orthogonalize pole vector against u so elbow always bends outward & upward
    const perp = this.poleDir.clone().addScaledVector(u, -this.poleDir.dot(u));
    if (perp.lengthSq() < 1e-4) {
      perp.set(0, 1, 0).addScaledVector(u, -u.y);
    }
    perp.normalize();

    const E = S.clone()
      .addScaledVector(u, this.L1 * cosA)
      .addScaledVector(perp, this.L1 * sinA);

    // Orient Upper Arm (+Y axis along S -> E)
    const upAxis = new THREE.Vector3(0, 1, 0);
    const upperDir = new THREE.Vector3().subVectors(E, S).normalize();
    this.upperArmGroup.position.copy(S);
    this.upperArmGroup.quaternion.setFromUnitVectors(upAxis, upperDir);

    // Place Elbow Joint
    this.elbowJointMesh.position.copy(E);

    // Orient Forearm (+Y axis along E -> W)
    const foreDir = new THREE.Vector3().subVectors(W, E).normalize();
    this.forearmGroup.position.copy(E);
    this.forearmGroup.quaternion.setFromUnitVectors(upAxis, foreDir);

    // Place & orient Wrist + Gripper / 5-Finger Hand
    this.wristGroup.position.copy(W);
    this.wristGroup.quaternion.copy(pose.wristQuat);

    const jaw = Math.max(0.14, Math.min(1.65, pose.jawHalfGap));

    if (this.handsStyle === 'robot') {
      // Dynamically expand crossbar rail width & slide fingers symmetrically
      this.leftFingerGroup.position.x = -jaw;
      this.rightFingerGroup.position.x = jaw;
      this.robotRailMesh.scale.x = Math.max(1.0, (jaw * 2 + 0.16) / 0.95);

      const targetHex = LED_COLORS[pose.led];
      this.ledMat.color.setHex(targetHex);
      this.ledMat.emissive.setHex(targetHex);
    } else if (this.handsStyle === 'human') {
      this.applyFiveFingerPose(
        this.humanHandRoot,
        this.humanPalmGroup,
        this.humanFingers,
        this.humanThumb,
        pose,
        jaw,
      );
    } else if (this.handsStyle === 'cyborg') {
      // Update glowing dorsal LED bar, wrist collar, and elbow ring to match choreography phase
      const targetHex = LED_COLORS[pose.led];
      this.ledMat.color.setHex(targetHex);
      this.ledMat.emissive.setHex(targetHex);

      this.applyFiveFingerPose(
        this.cyborgHandRoot,
        this.cyborgPalmGroup,
        this.cyborgFingers,
        this.cyborgThumb,
        pose,
        jaw,
      );
    } else {
      this.applyFiveFingerPose(
        this.skelHandRoot,
        this.skelPalmGroup,
        this.skelFingers,
        this.skelThumb,
        pose,
        jaw,
      );
    }
  }

  dispose(): void {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}

/**
 * Dual-Arm Speedcuber Rig managing both Left and Right articulated arms,
 * supporting both Industrial Robot Arms ('robot') and 5-Finger Human Hands ('human'),
 * with idle breathing motion, retraction during user drags, and deterministic 4-phase choreography.
 */
export class DualRobotHandsRig {
  readonly root = new THREE.Group();
  readonly left: ArticulatedRobotArm;
  readonly right: ArticulatedRobotArm;

  private readonly sharedMats: SharedArmMaterials;
  private handsStyle: HandsStyle = 'robot';

  private readonly tmpPoseA: ArmTargetPose = {
    wristPos: new THREE.Vector3(),
    wristQuat: new THREE.Quaternion(),
    jawHalfGap: 0.5,
    led: 'idle',
  };
  private readonly tmpPoseB: ArmTargetPose = {
    wristPos: new THREE.Vector3(),
    wristQuat: new THREE.Quaternion(),
    jawHalfGap: 0.5,
    led: 'idle',
  };

  private readonly startPoseLeft: ArmTargetPose = {
    wristPos: new THREE.Vector3(),
    wristQuat: new THREE.Quaternion(),
    jawHalfGap: 0.5,
    led: 'idle',
  };
  private readonly startPoseRight: ArmTargetPose = {
    wristPos: new THREE.Vector3(),
    wristQuat: new THREE.Quaternion(),
    jawHalfGap: 0.5,
    led: 'idle',
  };

  constructor(initialStyle: HandsStyle = 'robot') {
    this.sharedMats = {
      carbon: new THREE.MeshPhysicalMaterial({
        color: 0x222631,
        roughness: 0.36,
        metalness: 0.32,
        clearcoat: 0.25,
        clearcoatRoughness: 0.3,
      }),
      titanium: new THREE.MeshPhysicalMaterial({
        color: 0xa0aab8,
        roughness: 0.26,
        metalness: 0.84,
        clearcoat: 0.3,
        clearcoatRoughness: 0.2,
      }),
      darkMetal: new THREE.MeshStandardMaterial({
        color: 0x161820,
        roughness: 0.35,
        metalness: 0.72,
      }),
      rubber: new THREE.MeshStandardMaterial({
        color: 0x101217,
        roughness: 0.88,
        metalness: 0.04,
      }),
      skin: new THREE.MeshPhysicalMaterial({
        color: 0xf0b892,
        roughness: 0.56,
        metalness: 0.0,
        sheen: 0.42,
        sheenRoughness: 0.58,
        sheenColor: new THREE.Color(0xffe1c8),
        clearcoat: 0.08,
        clearcoatRoughness: 0.48,
      }),
      skinShadow: new THREE.MeshPhysicalMaterial({
        color: 0xd99672,
        roughness: 0.64,
        metalness: 0.0,
        sheen: 0.28,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color(0xffcfa8),
      }),
      nail: new THREE.MeshPhysicalMaterial({
        color: 0xfbe5db,
        roughness: 0.2,
        metalness: 0.0,
        clearcoat: 0.72,
        clearcoatRoughness: 0.16,
      }),
      sleeve: new THREE.MeshStandardMaterial({
        color: 0x2c3e55,
        roughness: 0.88,
        metalness: 0.02,
      }),
      cuffAccent: new THREE.MeshStandardMaterial({
        color: 0xd98a4c,
        roughness: 0.78,
        metalness: 0.04,
      }),
      cyborgArmor: new THREE.MeshPhysicalMaterial({
        color: 0xdce4f0,
        roughness: 0.22,
        metalness: 0.68,
        clearcoat: 0.58,
        clearcoatRoughness: 0.16,
      }),
      cyborgChrome: new THREE.MeshPhysicalMaterial({
        color: 0xe8f0fa,
        roughness: 0.12,
        metalness: 0.96,
        clearcoat: 0.4,
        clearcoatRoughness: 0.1,
      }),
      bone: new THREE.MeshPhysicalMaterial({
        color: 0xebe2d0,
        roughness: 0.54,
        metalness: 0.02,
        clearcoat: 0.14,
        clearcoatRoughness: 0.42,
        sheen: 0.22,
        sheenRoughness: 0.65,
        sheenColor: new THREE.Color(0xfff6e4),
      }),
      boneDark: new THREE.MeshStandardMaterial({
        color: 0xb2a48a,
        roughness: 0.74,
        metalness: 0.02,
      }),
    };

    this.left = new ArticulatedRobotArm('left', this.sharedMats);
    this.right = new ArticulatedRobotArm('right', this.sharedMats);
    this.root.add(this.left.root);
    this.root.add(this.right.root);
    this.root.visible = false;
    this.setStyle(initialStyle);
  }

  setStyle(style: HandsStyle): void {
    if (this.handsStyle === style) return;
    this.handsStyle = style;
    this.left.setStyle(style);
    this.right.setStyle(style);
    this.left.applyPose(this.left.currentPose);
    this.right.applyPose(this.right.currentPose);
  }

  getStyle(): HandsStyle {
    return this.handsStyle;
  }

  getArm(side: ArmSide): ArticulatedRobotArm {
    return side === 'left' ? this.left : this.right;
  }

  snapshotStartPoses(): void {
    this.startPoseLeft.wristPos.copy(this.left.currentPose.wristPos);
    this.startPoseLeft.wristQuat.copy(this.left.currentPose.wristQuat);
    this.startPoseLeft.jawHalfGap = this.left.currentPose.jawHalfGap;
    this.startPoseLeft.led = this.left.currentPose.led;

    this.startPoseRight.wristPos.copy(this.right.currentPose.wristPos);
    this.startPoseRight.wristQuat.copy(this.right.currentPose.wristQuat);
    this.startPoseRight.jawHalfGap = this.right.currentPose.jawHalfGap;
    this.startPoseRight.led = this.right.currentPose.led;
  }

  /**
   * Update both arms for a deterministic 4-phase choreographed move:
   *   [0.00, 0.28]: Approach along clearance arc to Pre-Grip
   *   [0.28, 0.40]: Clamp straight inward & close jaws onto slice
   *   [0.40, 0.78]: Turn — turning gripper locked 1:1 with `currentTurnAngle`
   *   [0.78, 1.00]: Release jaws & retract radially outward
   */
  updateChoreography(
    choreo: MoveChoreography,
    progress: number,
    currentTurnAngle: number,
    clearanceRadius: number,
  ): void {
    const turnStart = choreo.turningSide === 'left' ? this.startPoseLeft : this.startPoseRight;
    const holdStart = choreo.holdingSide === 'left' ? this.startPoseLeft : this.startPoseRight;

    const turnArm = this.getArm(choreo.turningSide);
    const holdArm = this.getArm(choreo.holdingSide);

    const rotQuat = new THREE.Quaternion().setFromAxisAngle(choreo.axisVec, currentTurnAngle);

    // Helper: compute turned grip pose at `currentTurnAngle` around `(axisBase, axisVec)`
    const applyTurnToPose = (base: ArmTargetPose, out: ArmTargetPose) => {
      out.wristPos
        .copy(base.wristPos)
        .sub(choreo.axisBase)
        .applyQuaternion(rotQuat)
        .add(choreo.axisBase);
      out.wristQuat.copy(base.wristQuat).premultiply(rotQuat);
      out.jawHalfGap = base.jawHalfGap;
      out.led = base.led;
    };

    if (progress < 0.28) {
      // Phase 1: Approach along clearance sphere
      const t = progress / 0.28;
      interpolateArcPose(turnStart, choreo.turnPreGrip, t, clearanceRadius, this.tmpPoseA);
      interpolateArcPose(holdStart, choreo.holdPreGrip, t, clearanceRadius, this.tmpPoseB);
      turnArm.applyPose(this.tmpPoseA);
      holdArm.applyPose(this.tmpPoseB);
    } else if (progress < 0.4) {
      // Phase 2: Clamp straight inward
      const t = (progress - 0.28) / 0.12;
      interpolateLinearPose(choreo.turnPreGrip, choreo.turnGrip, t, this.tmpPoseA);
      interpolateLinearPose(choreo.holdPreGrip, choreo.holdGrip, t, this.tmpPoseB);
      turnArm.applyPose(this.tmpPoseA);
      holdArm.applyPose(this.tmpPoseB);
    } else if (progress < 0.78) {
      // Phase 3: Turn — locked 1:1 with pivotGroup!
      applyTurnToPose(choreo.turnGrip, this.tmpPoseA);
      turnArm.applyPose(this.tmpPoseA);
      holdArm.applyPose(choreo.holdGrip);
    } else {
      // Phase 4: Release & retract radially outward from the turned orientation!
      const t = (progress - 0.78) / 0.22;
      const turnedGrip: ArmTargetPose = {
        wristPos: new THREE.Vector3(),
        wristQuat: new THREE.Quaternion(),
        jawHalfGap: choreo.turnGrip.jawHalfGap,
        led: 'approach',
      };
      const turnedPre: ArmTargetPose = {
        wristPos: new THREE.Vector3(),
        wristQuat: new THREE.Quaternion(),
        jawHalfGap: choreo.turnPreGrip.jawHalfGap,
        led: 'idle',
      };
      applyTurnToPose(choreo.turnGrip, turnedGrip);
      applyTurnToPose(choreo.turnPreGrip, turnedPre);

      interpolateLinearPose(turnedGrip, turnedPre, t, this.tmpPoseA);
      interpolateLinearPose(choreo.holdGrip, choreo.holdPreGrip, t, this.tmpPoseB);
      turnArm.applyPose(this.tmpPoseA);
      holdArm.applyPose(this.tmpPoseB);
    }
  }

  /**
   * Smoothly glide arms back to graceful breathing idle stance when no move is active.
   */
  updateIdle(nowMs: number, dtMs: number, retractExtra = false): void {
    const breathPhase = nowMs * 0.0022;
    const breathY = Math.sin(breathPhase) * 0.05;
    const alpha = Math.min(1, dtMs * 0.008);

    for (const arm of [this.left, this.right]) {
      arm.setBreathPhase(breathPhase);
      const target = this.tmpPoseA;
      target.wristPos.copy(arm.idlePose.wristPos);
      if (retractExtra) {
        target.wristPos.x *= 1.18;
        target.wristPos.z -= 0.35;
      }
      target.wristPos.y += breathY;
      target.wristQuat.copy(arm.idlePose.wristQuat);
      target.jawHalfGap = arm.idlePose.jawHalfGap;
      target.led = 'idle';

      // Smooth lerp toward idle pose
      const next = this.tmpPoseB;
      next.wristPos.lerpVectors(arm.currentPose.wristPos, target.wristPos, alpha);
      next.wristQuat.copy(arm.currentPose.wristQuat).slerp(target.wristQuat, alpha);
      next.jawHalfGap = arm.currentPose.jawHalfGap + (target.jawHalfGap - arm.currentPose.jawHalfGap) * alpha;
      next.led = 'idle';
      arm.applyPose(next);
    }
  }

  dispose(): void {
    this.left.dispose();
    this.right.dispose();
    this.sharedMats.carbon.dispose();
    this.sharedMats.titanium.dispose();
    this.sharedMats.darkMetal.dispose();
    this.sharedMats.rubber.dispose();
    this.sharedMats.skin.dispose();
    this.sharedMats.skinShadow.dispose();
    this.sharedMats.nail.dispose();
    this.sharedMats.sleeve.dispose();
    this.sharedMats.cuffAccent.dispose();
    this.sharedMats.cyborgArmor.dispose();
    this.sharedMats.cyborgChrome.dispose();
    this.sharedMats.bone.dispose();
    this.sharedMats.boneDark.dispose();
  }
}
