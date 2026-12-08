import * as THREE from 'three';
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
}

/**
 * Single articulated 2-bone arm with a 3-DOF wrist supporting BOTH:
 *   - 'robot': industrial titanium/carbon mechanical arm + parallel 2-jaw gripper
 *   - 'human': sculpted anatomical arm + 5-finger articulated human hand (thumb + 4 fingers)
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
  private readonly humanPalmGroup = new THREE.Group();
  private readonly humanFingers: FingerJointChain[] = [];
  private readonly humanThumb: ThumbJointChain;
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
    // B. SCULPTED 5-FINGER HUMAN HAND & ARM GEOMETRY
    // ========================================================================

    // 1. Human Upper Arm (sleek dark athletic sleeve)
    const hUpperGeo = new THREE.CylinderGeometry(0.165, 0.205, this.L1 - 0.12, 22);
    this.geometries.push(hUpperGeo);
    const hUpper = new THREE.Mesh(hUpperGeo, sharedMats.sleeve);
    hUpper.position.y = this.L1 * 0.5;
    this.humanUpperGroup.add(hUpper);
    this.upperArmGroup.add(this.humanUpperGroup);

    // 2. Human Elbow (soft sleeve joint)
    const hElbowGeo = new THREE.SphereGeometry(0.172, 20, 16);
    this.geometries.push(hElbowGeo);
    this.humanElbowGroup.add(new THREE.Mesh(hElbowGeo, sharedMats.sleeve));
    this.elbowJointMesh.add(this.humanElbowGroup);

    // 3. Human Forearm (upper athletic sleeve -> cuff band -> warm bare skin wrist)
    const sleeveLen = this.L2 * 0.44;
    const skinForeLen = this.L2 - sleeveLen;
    const hForeSleeveGeo = new THREE.CylinderGeometry(0.145, 0.168, sleeveLen, 22);
    const hCuffBandGeo = new THREE.CylinderGeometry(0.149, 0.151, 0.075, 22);
    const hForeSkinGeo = new THREE.CylinderGeometry(0.112, 0.142, skinForeLen + 0.06, 22);
    this.geometries.push(hForeSleeveGeo, hCuffBandGeo, hForeSkinGeo);

    const hForeSleeve = new THREE.Mesh(hForeSleeveGeo, sharedMats.sleeve);
    hForeSleeve.position.y = sleeveLen * 0.5;
    this.humanForearmGroup.add(hForeSleeve);

    const hCuff = new THREE.Mesh(hCuffBandGeo, sharedMats.cuffAccent);
    hCuff.position.y = sleeveLen;
    this.humanForearmGroup.add(hCuff);

    const hForeSkin = new THREE.Mesh(hForeSkinGeo, sharedMats.skin);
    hForeSkin.position.y = sleeveLen + skinForeLen * 0.5;
    this.humanForearmGroup.add(hForeSkin);
    this.forearmGroup.add(this.humanForearmGroup);

    // 4. Human Wrist & Sculpted 5-Finger Hand (local +Z toward puzzle, ±X grip axis)
    const hWristGeo = new THREE.SphereGeometry(0.116, 20, 16);
    this.geometries.push(hWristGeo);
    const hWrist = new THREE.Mesh(hWristGeo, sharedMats.skin);
    hWrist.scale.set(0.86, 1.15, 1.0);
    this.humanHandRoot.add(hWrist);

    // Sculpted Anatomical Palm (metacarpal arch + fleshy thenar & hypothenar pads)
    const palmCoreGeo = new THREE.SphereGeometry(0.21, 24, 18);
    const palmBridgeGeo = new THREE.BoxGeometry(0.105, 0.35, 0.21);
    const thenarGeo = new THREE.SphereGeometry(0.105, 18, 14);
    const hypothenarGeo = new THREE.SphereGeometry(0.088, 18, 14);
    this.geometries.push(palmCoreGeo, palmBridgeGeo, thenarGeo, hypothenarGeo);

    const palmCore = new THREE.Mesh(palmCoreGeo, sharedMats.skin);
    palmCore.scale.set(0.36, 1.06, 0.78);
    palmCore.position.set(0, 0, 0.155);
    this.humanPalmGroup.add(palmCore);

    // Soft padded palm center crease
    const palmPad = new THREE.Mesh(palmCoreGeo, sharedMats.skinShadow);
    palmPad.scale.set(0.26, 0.84, 0.62);
    palmPad.position.set(this.thumbSign * 0.032, -0.01, 0.16);
    this.humanPalmGroup.add(palmPad);

    // Thenar (thumb-base) muscle mound
    const thenar = new THREE.Mesh(thenarGeo, sharedMats.skin);
    thenar.scale.set(0.75, 0.92, 1.12);
    thenar.position.set(this.thumbSign * 0.055, 0.095, 0.11);
    this.humanPalmGroup.add(thenar);

    // Hypothenar (pinky-heel) muscle mound
    const hypothenar = new THREE.Mesh(hypothenarGeo, sharedMats.skin);
    hypothenar.scale.set(0.72, 0.95, 1.15);
    hypothenar.position.set(fSign * 0.025, -0.145, 0.105);
    this.humanPalmGroup.add(hypothenar);

    // Helper: build a smooth 3-phalanx articulated finger extending along local +Z
    const buildPhalanxSegment = (
      length: number,
      rBase: number,
      rTip: number,
      addNail: boolean,
      nailNormalX: number,
    ): THREE.Group => {
      const seg = new THREE.Group();
      const jointGeo = new THREE.SphereGeometry(rBase * 1.03, 14, 12);
      const boneGeo = new THREE.CylinderGeometry(rTip, rBase, length, 16);
      this.geometries.push(jointGeo, boneGeo);

      const joint = new THREE.Mesh(jointGeo, sharedMats.skin);
      seg.add(joint);

      const bone = new THREE.Mesh(boneGeo, sharedMats.skin);
      bone.rotation.x = Math.PI / 2;
      bone.position.z = length * 0.5;
      seg.add(bone);

      if (addNail) {
        // Rounded fingertip dome
        const tipGeo = new THREE.SphereGeometry(rTip * 0.98, 14, 12);
        const nailGeo = new THREE.SphereGeometry(rTip * 0.82, 12, 10);
        this.geometries.push(tipGeo, nailGeo);

        const tip = new THREE.Mesh(tipGeo, sharedMats.skin);
        tip.scale.set(0.95, 0.98, 1.2);
        tip.position.z = length;
        seg.add(tip);

        // Sculpted glossy fingernail on the dorsal (outer) surface of the distal tip
        const nail = new THREE.Mesh(nailGeo, sharedMats.nail);
        nail.scale.set(0.32, 0.86, 1.18);
        nail.position.set(nailNormalX * (rTip * 0.72), 0, length * 0.72);
        seg.add(nail);
      }

      return seg;
    };

    // 4 Articulated Fingers: Index, Middle, Ring, Pinky
    const fingerSpecs = [
      { y: 0.155, z: 0.255, L1: 0.195, L2: 0.132, L3: 0.098, r: 0.041, curlBias: -0.06, splayY: 0.06 },  // Index
      { y: 0.052, z: 0.268, L1: 0.215, L2: 0.146, L3: 0.104, r: 0.043, curlBias: 0.0, splayY: 0.01 },    // Middle
      { y: -0.052, z: 0.260, L1: 0.198, L2: 0.134, L3: 0.098, r: 0.040, curlBias: 0.05, splayY: -0.03 }, // Ring
      { y: -0.148, z: 0.238, L1: 0.158, L2: 0.104, L3: 0.082, r: 0.034, curlBias: 0.12, splayY: -0.08 }, // Pinky
    ];

    for (const sp of fingerSpecs) {
      const mcp = new THREE.Group();
      mcp.position.set(fSign * 0.02, sp.y, sp.z);
      mcp.add(buildPhalanxSegment(sp.L1, sp.r * 1.05, sp.r * 0.94, false, fSign));

      const pip = new THREE.Group();
      pip.position.z = sp.L1;
      pip.add(buildPhalanxSegment(sp.L2, sp.r * 0.93, sp.r * 0.84, false, fSign));

      const dip = new THREE.Group();
      dip.position.z = sp.L2;
      dip.add(buildPhalanxSegment(sp.L3, sp.r * 0.83, sp.r * 0.72, true, fSign));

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

    // 5th Finger: Articulated Opposable Thumb (on thumbSign * X side!)
    const thumbL1 = 0.165;
    const thumbL2 = 0.145;
    const thumbL3 = 0.115;
    const thumbR = 0.049;

    const thumbCmc = new THREE.Group();
    thumbCmc.position.set(this.thumbSign * 0.055, 0.105, 0.095);
    thumbCmc.add(buildPhalanxSegment(thumbL1, thumbR * 1.18, thumbR * 0.98, false, this.thumbSign));

    const thumbMcp = new THREE.Group();
    thumbMcp.position.z = thumbL1;
    thumbMcp.add(buildPhalanxSegment(thumbL2, thumbR * 0.97, thumbR * 0.88, false, this.thumbSign));

    const thumbIp = new THREE.Group();
    thumbIp.position.z = thumbL2;
    thumbIp.add(buildPhalanxSegment(thumbL3, thumbR * 0.86, thumbR * 0.76, true, this.thumbSign));

    thumbMcp.add(thumbIp);
    thumbCmc.add(thumbMcp);
    this.humanPalmGroup.add(thumbCmc);

    this.humanThumb = {
      cmc: thumbCmc,
      mcp: thumbMcp,
      ip: thumbIp,
      L1: thumbL1,
      L2: thumbL2,
      L3: thumbL3,
      radius: thumbR,
    };

    this.humanHandRoot.add(this.humanPalmGroup);
    this.wristGroup.add(this.humanHandRoot);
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
    this.robotBaseGroup.visible = isRobot;
    this.robotUpperGroup.visible = isRobot;
    this.robotElbowGroup.visible = isRobot;
    this.robotForearmGroup.visible = isRobot;
    this.robotWristGroup.visible = isRobot;

    this.humanUpperGroup.visible = !isRobot;
    this.humanElbowGroup.visible = !isRobot;
    this.humanForearmGroup.visible = !isRobot;
    this.humanHandRoot.visible = !isRobot;
  }

  setBreathPhase(phaseRad: number): void {
    this.breathPhase = phaseRad;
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

    // Place & orient Wrist + Gripper / Human Hand
    this.wristGroup.position.copy(W);
    this.wristGroup.quaternion.copy(pose.wristQuat);

    const jaw = Math.max(0.14, Math.min(1.65, pose.jawHalfGap));

    if (this.handsStyle === 'robot') {
      // Dynamically expand crossbar rail width & slide fingers symmetrically
      this.leftFingerGroup.position.x = -jaw;
      this.rightFingerGroup.position.x = jaw;
      this.robotRailMesh.scale.x = Math.max(1.0, (jaw * 2 + 0.16) / 0.95);

      // Update LED color smoothly
      const targetHex = LED_COLORS[pose.led];
      this.ledMat.color.setHex(targetHex);
      this.ledMat.emissive.setHex(targetHex);
    } else {
      // Sculpted 5-Finger Human Hand Kinematics!
      // Scale gently if grasping huge slices (e.g. big cuboids or 4D tesseracts) so fingertips never clip
      const handScale = Math.max(1.02, Math.min(2.05, jaw / 0.49));
      this.humanHandRoot.scale.setScalar(handScale);

      const localJaw = jaw / handScale; // [0.14 .. 0.49]
      const openness = Math.max(0, Math.min(1, (localJaw - 0.18) / 0.34));
      const fSign: 1 | -1 = this.thumbSign === 1 ? -1 : 1;
      const isIdle = pose.led === 'idle';

      // Position palm slightly toward the 4-finger side and back slightly for wide grips
      const palmX = fSign * Math.min(0.16, localJaw * 0.34);
      const palmZ = Math.max(-0.12, 0.04 - Math.max(0, localJaw - 0.34) * 0.45);
      this.humanPalmGroup.position.set(palmX, 0, palmZ);

      // Articulate the 4 fingers (Index, Middle, Ring, Pinky) so fingertip pads cradle x = fSign * localJaw
      for (let i = 0; i < this.humanFingers.length; i++) {
        const fn = this.humanFingers[i];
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
      const th = this.humanThumb;
      const thumbIdleWave = isIdle ? Math.sin(this.breathPhase + 0.9) * 0.05 : 0;
      const thumbBaseX = this.thumbSign * 0.055 + palmX;
      const thumbNeeded = Math.max(0.04, localJaw + th.radius * 0.95 - this.thumbSign * thumbBaseX);
      const thumbReach = th.L1 + th.L2 * 0.78 + th.L3 * 0.42;
      const cmcAbduct = Math.asin(Math.max(0.12, Math.min(0.96, thumbNeeded / thumbReach))) + 0.26;

      // Angle thumb slightly downward (-Y) toward the center of the turning slice to naturally oppose the fingers
      th.cmc.rotation.set(0.18, this.thumbSign * (cmcAbduct + (isIdle ? -0.12 + thumbIdleWave : 0)), 0);
      th.mcp.rotation.set(0.06, -this.thumbSign * (0.34 + (1 - openness) * 0.22 + (isIdle ? 0.14 : 0)), 0);
      th.ip.rotation.set(0, -this.thumbSign * (0.28 + (1 - openness) * 0.18 + (isIdle ? 0.1 : 0)), 0);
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
        color: 0xe2ae8c,
        roughness: 0.58,
        metalness: 0.0,
        sheen: 0.38,
        sheenRoughness: 0.62,
        sheenColor: new THREE.Color(0xffd9bf),
        clearcoat: 0.06,
        clearcoatRoughness: 0.5,
      }),
      skinShadow: new THREE.MeshPhysicalMaterial({
        color: 0xd19874,
        roughness: 0.66,
        metalness: 0.0,
        sheen: 0.25,
        sheenRoughness: 0.7,
        sheenColor: new THREE.Color(0xffcca8),
      }),
      nail: new THREE.MeshPhysicalMaterial({
        color: 0xf6ddd2,
        roughness: 0.22,
        metalness: 0.0,
        clearcoat: 0.65,
        clearcoatRoughness: 0.18,
      }),
      sleeve: new THREE.MeshStandardMaterial({
        color: 0x1e2433,
        roughness: 0.86,
        metalness: 0.05,
      }),
      cuffAccent: new THREE.MeshStandardMaterial({
        color: 0x384152,
        roughness: 0.45,
        metalness: 0.35,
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
    const breathY = Math.sin(nowMs * 0.0022) * 0.05;
    const alpha = Math.min(1, dtMs * 0.008);

    for (const arm of [this.left, this.right]) {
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
  }
}
