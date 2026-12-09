import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Axis, CubeStyle, HandsStyle, PuzzleMode, PuzzleMove } from '../puzzle/types';
import { NxNEngine } from '../puzzle/nxnEngine';
import {
  MixupEngine,
  MixupStatus,
  formatMixupShortNotation,
} from '../puzzle/mixupEngine';
import { BaguaEngine, formatBaguaNotation } from '../puzzle/baguaEngine';
import {
  computeScrambleMoveDurationMs,
  SCRAMBLE_SOUND_MIN_INTERVAL_MS,
} from '../puzzle/scrambleTiming';
import {
  BuiltPuzzleScene,
  MaterialPalette,
  buildBaguaVisuals,
  buildMixupVisuals,
  buildNxNVisuals,
  createMaterialPalette,
} from '../puzzle/geometry';
import { soundEngine } from '../audio/soundEngine';
import { computeSolveSequence } from '../puzzle/solver';
import {
  DualRobotHandsRig,
  MoveChoreography,
  planMoveChoreography,
} from './robotHands';

const AXIS_VEC: Record<Axis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

export interface CubeControllerRef {
  enqueueMove: (
    axis: Axis,
    layer: number,
    steps: number,
    opts?: { durationMs?: number; recordHistory?: boolean; silent?: boolean },
  ) => boolean;
  enqueueMoves: (
    moves: PuzzleMove[],
    opts?: { durationMs?: number; recordHistory?: boolean; isScramble?: boolean },
  ) => void;
  executeRelativeMove: (
    face: 'R' | 'L' | 'U' | 'D' | 'F' | 'B' | 'M' | 'E' | 'S',
    direction: 1 | -1,
    halfStep?: boolean,
  ) => boolean;
  generateScramble: () => PuzzleMove[];
  finishScrambleInstantly: () => void;
  startAutoSolve: () => number;
  togglePauseAutoSolve: () => boolean;
  stopAutoSolve: () => void;
  resetCube: () => void;
  resetCamera: () => void;
  orbitBy: (yawRad: number, pitchRad: number) => void;
  isBusy: () => boolean;
}

interface CubeViewportProps {
  mode: PuzzleMode;
  size: number;
  style: CubeStyle;
  robotHands: boolean;
  handsStyle?: HandsStyle;
  robotSpeed: number;
  onMoveCommitted: (move: PuzzleMove, solved: boolean, recordHistory: boolean) => void;
  onScramblePhaseChange?: (phaseLabel: string | null) => void;
  onScrambleProgress?: (info: { current: number; total: number; phase?: string } | null) => void;
  onScrambleFinished: () => void;
  onRobotSolveProgress?: (info: { current: number; total: number; paused: boolean } | null) => void;
  onBlockedMove: (message: string) => void;
  onMixupStatusChange: (status: MixupStatus) => void;
  onSolvedChange: (solved: boolean) => void;
}

interface QueuedAnim {
  axis: Axis;
  layer: number;
  engineSteps: number;
  targetAngle: number;
  startAngle: number;
  durationMs: number;
  elapsedMs: number;
  pieceIds: number[];
  recordHistory: boolean;
  silent: boolean;
  isScramble?: boolean;
  isLastScrambleMove?: boolean;
  scrambleIndex?: number;
  scrambleTotal?: number;
  isAutoSolve?: boolean;
  solveIndex?: number;
  solveTotal?: number;
  phaseLabel?: string;
  alreadyAttached?: boolean;
  isCancel?: boolean;
  useRobot?: boolean;
  choreo?: MoveChoreography;
  turnSoundPlayed?: boolean;
  clearanceRadius?: number;
}

interface DragState {
  phase: 'idle' | 'orbit' | 'pending-turn' | 'dragging-turn' | 'blocked-turn';
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  // Hit info
  pieceId: number;
  hitPoint: THREE.Vector3;
  hitNormal: THREE.Vector3;
  // Locked turn info
  axis: Axis;
  layer: number;
  screenDirX: number;
  screenDirY: number;
  stepAngleRad: number;
  pieceIds: number[];
  currentAngle: number;
  velRadPerSec: number;
  lastDetent: number;
}

function easeOutCubic(t: number): number {
  const u = 1 - Math.min(1, Math.max(0, t));
  return 1 - u * u * u;
}

function easeInOutQuad(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

/** Default 3/4 isometric studio view showing White (top), Green (front), Red (right) */
function makeDefaultCameraQuat(): THREE.Quaternion {
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.62);
  const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.46);
  return qYaw.multiply(qPitch).normalize();
}

function createSoftShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.16)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export const CubeViewport = forwardRef<CubeControllerRef, CubeViewportProps>(
  function CubeViewport(
    {
      mode,
      size,
      style,
      robotHands,
      handsStyle = 'robot',
      robotSpeed,
      onMoveCommitted,
      onScramblePhaseChange,
      onScrambleProgress,
      onScrambleFinished,
      onRobotSolveProgress,
      onBlockedMove,
      onMixupStatusChange,
      onSolvedChange,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [dragHudLabel, setDragHudLabel] = useState<string | null>(null);
    const [cursorMode, setCursorMode] = useState<'default' | 'grab' | 'grabbing'>('default');

    // Keep latest callbacks in refs so Three.js loop never goes stale
    const callbacksRef = useRef({
      onMoveCommitted,
      onScramblePhaseChange,
      onScrambleProgress,
      onScrambleFinished,
      onRobotSolveProgress,
      onBlockedMove,
      onMixupStatusChange,
      onSolvedChange,
    });
    callbacksRef.current = {
      onMoveCommitted,
      onScramblePhaseChange,
      onScrambleProgress,
      onScrambleFinished,
      onRobotSolveProgress,
      onBlockedMove,
      onMixupStatusChange,
      onSolvedChange,
    };

    // Core mutable simulation state
    const simRef = useRef<{
      mode: PuzzleMode;
      size: number;
      style: CubeStyle;
      robotHands: boolean;
      robotSpeed: number;
      autoSolvePaused: boolean;
      solveStack: PuzzleMove[];
      robotRig: DualRobotHandsRig | null;
      nxn: NxNEngine | null;
      mixup: MixupEngine | null;
      bagua: BaguaEngine | null;
      scene: THREE.Scene | null;
      camera: THREE.PerspectiveCamera | null;
      renderer: THREE.WebGLRenderer | null;
      palette: MaterialPalette | null;
      blockedMat: THREE.MeshPhysicalMaterial | null;
      puzzleScene: BuiltPuzzleScene | null;
      pivotGroup: THREE.Group;
      camQuat: THREE.Quaternion;
      camTargetQuat: THREE.Quaternion | null;
      camDistance: number;
      camTargetDistance: number;
      animQueue: QueuedAnim[];
      activeAnim: QueuedAnim | null;
      drag: DragState;
      blockedPulse: { ids: number[]; until: number } | null;
    }>({
      mode,
      size,
      style,
      robotHands,
      robotSpeed,
      autoSolvePaused: false,
      solveStack: [],
      robotRig: null,
      nxn: null,
      mixup: null,
      bagua: null,
      scene: null,
      camera: null,
      renderer: null,
      palette: null,
      blockedMat: null,
      puzzleScene: null,
      pivotGroup: new THREE.Group(),
      camQuat: makeDefaultCameraQuat(),
      camTargetQuat: null,
      camDistance: robotHands ? 8.3 : mode === 'nxn' ? 6.1 : 7.0,
      camTargetDistance: robotHands ? 8.3 : mode === 'nxn' ? 6.1 : 7.0,
      animQueue: [],
      activeAnim: null,
      drag: {
        phase: 'idle',
        pointerId: -1,
        startX: 0,
        startY: 0,
        lastX: 0,
        lastY: 0,
        lastTime: 0,
        pieceId: -1,
        hitPoint: new THREE.Vector3(),
        hitNormal: new THREE.Vector3(),
        axis: 'y',
        layer: 0,
        screenDirX: 1,
        screenDirY: 0,
        stepAngleRad: Math.PI / 2,
        pieceIds: [],
        currentAngle: 0,
        velRadPerSec: 0,
        lastDetent: 0,
      },
      blockedPulse: null,
    });

    const syncAllMeshesFromEngine = () => {
      const sim = simRef.current;
      const ps = sim.puzzleScene;
      if (!ps) return;

      sim.pivotGroup.rotation.set(0, 0, 0);
      sim.pivotGroup.quaternion.identity();

      if (ps.isInstanced && ps.syncInstances) {
        ps.syncInstances(null, null, true);
        return;
      }

      // Ensure pivot is cleared and all pieces are parented to root
      for (const grp of ps.pieceGroups.values()) {
        if (grp.parent !== ps.root) {
          ps.root.attach(grp);
        }
      }

      if (sim.mode === 'nxn' && sim.nxn) {
        for (const cubie of sim.nxn.cubies) {
          const grp = ps.pieceGroups.get(cubie.id);
          if (!grp) continue;
          sim.nxn.getCubiePosition(cubie, grp.position);
          sim.nxn.getCubieQuaternion(cubie, grp.quaternion);
        }
      } else if (sim.mode === 'mixup' && sim.mixup) {
        for (const piece of sim.mixup.pieces) {
          const grp = ps.pieceGroups.get(piece.id);
          if (!grp) continue;
          grp.position.set(0, 0, 0);
          grp.quaternion.copy(piece.quat);
        }
      } else if (sim.mode === 'bagua' && sim.bagua) {
        for (const piece of sim.bagua.pieces) {
          const grp = ps.pieceGroups.get(piece.id);
          if (!grp) continue;
          grp.position.set(0, 0, 0);
          grp.quaternion.copy(piece.quat);
        }
      }
    };

    const flashBlockedPieces = (ids: number[]) => {
      const sim = simRef.current;
      const ps = sim.puzzleScene;
      if (!ps || !sim.blockedMat || !sim.palette) return;

      // Restore any previous pulse first
      if (sim.blockedPulse) {
        for (const id of sim.blockedPulse.ids) {
          const grp = ps.pieceGroups.get(id);
          grp?.traverse((obj) => {
            if (obj instanceof THREE.Mesh && !obj.userData.isSticker) {
              obj.material = sim.palette!.plastic;
            }
          });
        }
      }

      if (ids.length === 0) return;
      for (const id of ids) {
        const grp = ps.pieceGroups.get(id);
        grp?.traverse((obj) => {
          if (obj instanceof THREE.Mesh && !obj.userData.isSticker) {
            obj.material = sim.blockedMat!;
          }
        });
      }
      sim.blockedPulse = { ids: [...ids], until: performance.now() + 520 };
    };

    const finishActiveAnimationImmediately = () => {
      const sim = simRef.current;
      const anim = sim.activeAnim;
      if (!anim) return;

      if (!anim.isCancel && anim.engineSteps !== 0) {
        let committed: PuzzleMove | null = null;
        if (sim.mode === 'nxn' && sim.nxn) {
          committed = sim.nxn.applyMove(anim.axis, anim.layer, anim.engineSteps);
        } else if (sim.mode === 'mixup' && sim.mixup) {
          committed = sim.mixup.applyMove(anim.axis, anim.layer, anim.engineSteps);
        } else if (sim.mode === 'bagua' && sim.bagua) {
          committed = sim.bagua.applyMove(anim.axis, anim.layer, anim.engineSteps);
        }
        syncAllMeshesFromEngine();

        if (committed) {
          const solved =
            sim.mode === 'nxn'
              ? sim.nxn!.isSolved()
              : sim.mode === 'mixup'
                ? sim.mixup!.isSolved()
                : sim.bagua!.isSolved();

          if (solved) {
            sim.solveStack.length = 0;
          } else {
            sim.solveStack.push(committed);
          }

          if (sim.mode === 'mixup' && sim.mixup) {
            callbacksRef.current.onMixupStatusChange(sim.mixup.getStatus());
          } else if (sim.mode === 'bagua' && sim.bagua) {
            callbacksRef.current.onMixupStatusChange(sim.bagua.getStatus());
          }
          callbacksRef.current.onMoveCommitted(committed, solved, anim.recordHistory);
          callbacksRef.current.onSolvedChange(solved);
        }
      } else {
        syncAllMeshesFromEngine();
      }

      if (anim.isLastScrambleMove) {
        callbacksRef.current.onScramblePhaseChange?.(null);
        callbacksRef.current.onScrambleProgress?.(null);
        callbacksRef.current.onScrambleFinished();
      }
      if (anim.isAutoSolve && anim.solveIndex === anim.solveTotal) {
        sim.autoSolvePaused = false;
        callbacksRef.current.onRobotSolveProgress?.(null);
      }
      sim.activeAnim = null;
    };

    const computeLayerBoundsForRobot = (axis: Axis, pieceIds: number[]) => {
      const sim = simRef.current;
      let sliceMin = Infinity;
      let sliceMax = -Infinity;
      let maxRadialPerp = 1.0;
      let maxAxialExtent = 1.0;

      if (sim.mode === 'nxn' && sim.nxn) {
        const half = sim.nxn.cubieSpan * 0.5;
        const pos = new THREE.Vector3();
        for (const id of pieceIds) {
          const c = sim.nxn.cubies[id];
          if (!c) continue;
          sim.nxn.getCubiePosition(c, pos);
          const a = axis === 'x' ? pos.x : axis === 'y' ? pos.y : pos.z;
          sliceMin = Math.min(sliceMin, a - half);
          sliceMax = Math.max(sliceMax, a + half);
          maxAxialExtent = Math.max(maxAxialExtent, Math.abs(a) + half);
        }
        maxRadialPerp = 1.0;
      } else {
        const tmp = new THREE.Vector3();
        const pieces = sim.mode === 'mixup' ? sim.mixup!.pieces : sim.bagua!.pieces;
        for (const id of pieceIds) {
          const p = pieces[id];
          if (!p) continue;
          for (const lv of p.localVertices) {
            tmp.copy(lv).applyQuaternion(p.quat);
            const a = axis === 'x' ? tmp.x : axis === 'y' ? tmp.y : tmp.z;
            const p1 = axis === 'x' ? tmp.y : tmp.x;
            const p2 = axis === 'z' ? tmp.y : tmp.z;
            sliceMin = Math.min(sliceMin, a);
            sliceMax = Math.max(sliceMax, a);
            maxAxialExtent = Math.max(maxAxialExtent, Math.abs(a));
            maxRadialPerp = Math.max(maxRadialPerp, Math.max(Math.abs(p1), Math.abs(p2)));
          }
        }
      }

      if (!Number.isFinite(sliceMin)) {
        sliceMin = -0.5;
        sliceMax = 0.5;
      }
      return { sliceMin, sliceMax, maxRadialPerp, maxAxialExtent };
    };

    const startNextQueuedAnimation = () => {
      const sim = simRef.current;
      if (sim.activeAnim || sim.animQueue.length === 0 || !sim.puzzleScene) return;
      if (sim.autoSolvePaused && sim.animQueue[0]?.isAutoSolve) return;

      while (sim.animQueue.length > 0) {
        const next = sim.animQueue.shift()!;
        if (next.alreadyAttached) {
          sim.activeAnim = next;
          return;
        }

        const check =
          sim.mode === 'nxn'
            ? sim.nxn!.checkMove(next.axis, next.layer)
            : sim.mode === 'mixup'
              ? sim.mixup!.checkMove(next.axis, next.layer)
              : sim.bagua!.checkMove(next.axis, next.layer);

        if (!check.allowed) {
          if (!next.isScramble) {
            flashBlockedPieces(check.blockingIds);
            soundEngine.playBlocked();
            callbacksRef.current.onBlockedMove(
              sim.mode === 'bagua'
                ? 'Face blocked — align adjacent 45° layer first'
                : 'Layer blocked — align the middle slice first',
            );
          }
          if (next.isLastScrambleMove) {
            callbacksRef.current.onScramblePhaseChange?.(null);
            callbacksRef.current.onScrambleFinished();
          }
          if (next.isAutoSolve && next.solveIndex === next.solveTotal) {
            callbacksRef.current.onRobotSolveProgress?.(null);
          }
          continue;
        }

        next.pieceIds = check.pieceIds;
        sim.pivotGroup.rotation.set(0, 0, 0);
        sim.pivotGroup.quaternion.identity();
        for (const id of next.pieceIds) {
          const grp = sim.puzzleScene.pieceGroups.get(id);
          if (grp) sim.pivotGroup.attach(grp);
        }

        const shouldUseRobot =
          Boolean(sim.robotRig && (sim.robotHands || next.isAutoSolve || next.isScramble)) &&
          !next.alreadyAttached &&
          !next.isCancel;

        if (shouldUseRobot && sim.robotRig) {
          sim.robotRig.root.visible = true;
          sim.robotRig.snapshotStartPoses();
          const bounds = computeLayerBoundsForRobot(next.axis, next.pieceIds);
          next.useRobot = true;
          next.choreo = planMoveChoreography(
            next.axis,
            next.layer,
            next.targetAngle,
            sim.mode,
            sim.size,
            bounds,
          );
          next.clearanceRadius = Math.max(2.05, bounds.maxRadialPerp + 0.85);
          if (next.isScramble) {
            // Constant-time scramble pacing (~4.6s total at 1x regardless of move count!)
            next.durationMs = computeScrambleMoveDurationMs(
              next.scrambleTotal ?? 30,
              sim.robotSpeed,
              {
                hasHands: true,
                isDoubleTurn: Math.abs(next.targetAngle) > Math.PI * 0.6,
              },
            );
          } else {
            const baseRobotMs = Math.abs(next.targetAngle) > Math.PI * 0.6 ? 680 : 560;
            next.durationMs = Math.max(140, baseRobotMs / Math.max(0.25, sim.robotSpeed));
          }
          next.turnSoundPlayed = false;
        } else if (!next.silent) {
          const isHalf =
            (sim.mode === 'mixup' && next.layer === 1 && Math.abs(next.engineSteps) % 2 === 1) ||
            (sim.mode === 'bagua' && Math.abs(next.engineSteps) % 2 === 1);
          soundEngine.playTurn(isHalf);
        }

        if (next.phaseLabel) {
          callbacksRef.current.onScramblePhaseChange?.(next.phaseLabel);
        }
        if (next.isScramble && next.scrambleIndex && next.scrambleTotal) {
          callbacksRef.current.onScrambleProgress?.({
            current: next.scrambleIndex,
            total: next.scrambleTotal,
            phase: next.phaseLabel,
          });
        }
        if (next.isAutoSolve && next.solveIndex && next.solveTotal) {
          callbacksRef.current.onRobotSolveProgress?.({
            current: next.solveIndex,
            total: next.solveTotal,
            paused: false,
          });
        }

        sim.activeAnim = next;
        return;
      }
    };

    const enqueueSingleMove = (
      axis: Axis,
      layer: number,
      steps: number,
      opts?: { durationMs?: number; recordHistory?: boolean; silent?: boolean },
    ): boolean => {
      const sim = simRef.current;
      if (steps === 0) return false;

      // Only do instant legality check if idle; if queued, startNextQueuedAnimation checks in sequence
      if (!sim.activeAnim && sim.animQueue.length === 0) {
        const check =
          sim.mode === 'nxn'
            ? sim.nxn!.checkMove(axis, layer)
            : sim.mode === 'mixup'
              ? sim.mixup!.checkMove(axis, layer)
              : sim.bagua!.checkMove(axis, layer);
        if (!check.allowed) {
          flashBlockedPieces(check.blockingIds);
          soundEngine.playBlocked();
          callbacksRef.current.onBlockedMove(
            sim.mode === 'bagua'
              ? 'Face blocked — align adjacent 45° layer first'
              : 'Layer blocked — align the middle slice first',
          );
          return false;
        }
      }

      const unitAngle = sim.mode === 'nxn' ? Math.PI / 2 : Math.PI / 4;
      const engineSteps =
        sim.mode === 'mixup' && layer !== 1 && Math.abs(steps) % 2 !== 0
          ? steps * 2
          : steps;

      sim.animQueue.push({
        axis,
        layer,
        engineSteps,
        startAngle: 0,
        targetAngle: engineSteps * unitAngle,
        durationMs: opts?.durationMs ?? (Math.abs(engineSteps * unitAngle) > Math.PI * 0.6 ? 210 : 155),
        elapsedMs: 0,
        pieceIds: [],
        recordHistory: opts?.recordHistory ?? true,
        silent: opts?.silent ?? false,
      });

      startNextQueuedAnimation();
      return true;
    };

    // Map camera-relative face letter (R/L/U/D/F/B/M/E/S) to current world (axis, layer, sign)
    const executeRelativeMove = (
      face: 'R' | 'L' | 'U' | 'D' | 'F' | 'B' | 'M' | 'E' | 'S',
      direction: 1 | -1, // 1 = clockwise looking at face, -1 = counter-clockwise
      halfStep = false,
    ): boolean => {
      const sim = simRef.current;
      const cam = sim.camera;
      if (!cam) return false;

      // Camera basis in world coordinates
      const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(sim.camQuat).normalize();
      const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(sim.camQuat).normalize();
      const camOut = new THREE.Vector3(0, 0, 1).applyQuaternion(sim.camQuat).normalize(); // points toward viewer

      const cardinals: { axis: Axis; sign: 1 | -1; vec: THREE.Vector3 }[] = [
        { axis: 'x', sign: 1, vec: new THREE.Vector3(1, 0, 0) },
        { axis: 'x', sign: -1, vec: new THREE.Vector3(-1, 0, 0) },
        { axis: 'y', sign: 1, vec: new THREE.Vector3(0, 1, 0) },
        { axis: 'y', sign: -1, vec: new THREE.Vector3(0, -1, 0) },
        { axis: 'z', sign: 1, vec: new THREE.Vector3(0, 0, 1) },
        { axis: 'z', sign: -1, vec: new THREE.Vector3(0, 0, -1) },
      ];

      const pickClosest = (target: THREE.Vector3, excludeAxes: Axis[]) => {
        let best = cardinals[0];
        let bestDot = -Infinity;
        for (const c of cardinals) {
          if (excludeAxes.includes(c.axis)) continue;
          const d = c.vec.dot(target);
          if (d > bestDot) {
            bestDot = d;
            best = c;
          }
        }
        return best;
      };

      const front = pickClosest(camOut, []);
      const up = pickClosest(camUp, [front.axis]);
      const right = pickClosest(camRight, [front.axis, up.axis]);

      const maxLayer = sim.mode === 'nxn' ? sim.size - 1 : 2;
      const midLayer = sim.mode === 'nxn' ? Math.floor(sim.size / 2) : 1;

      if (sim.mode === 'bagua' && (face === 'M' || face === 'E' || face === 'S')) {
        return false;
      }

      // Helper: for a face pointing along `dir`, clockwise looking from outside `dir` is `-dir.sign` around `dir.axis`
      const resolveFace = (
        dir: { axis: Axis; sign: 1 | -1 },
        isMiddle = false,
      ): { axis: Axis; layer: number; cwSign: 1 | -1 } => {
        const layer = isMiddle ? midLayer : dir.sign > 0 ? maxLayer : 0;
        const cwSign = (dir.sign > 0 ? -1 : 1) as 1 | -1;
        return { axis: dir.axis, layer, cwSign };
      };

      let resolved: { axis: Axis; layer: number; cwSign: 1 | -1 };
      switch (face) {
        case 'F': resolved = resolveFace(front); break;
        case 'B': resolved = resolveFace({ axis: front.axis, sign: (-front.sign) as 1 | -1 }); break;
        case 'U': resolved = resolveFace(up); break;
        case 'D': resolved = resolveFace({ axis: up.axis, sign: (-up.sign) as 1 | -1 }); break;
        case 'R': resolved = resolveFace(right); break;
        case 'L': resolved = resolveFace({ axis: right.axis, sign: (-right.sign) as 1 | -1 }); break;
        case 'M': resolved = resolveFace({ axis: right.axis, sign: (-right.sign) as 1 | -1 }, true); break;
        case 'E': resolved = resolveFace({ axis: up.axis, sign: (-up.sign) as 1 | -1 }, true); break;
        case 'S': resolved = resolveFace(front, true); break;
      }

      // Even NxN cubes have no single center slice for M/E/S
      if (sim.mode === 'nxn' && (face === 'M' || face === 'E' || face === 'S') && sim.size % 2 === 0) {
        // Turn inner right/down/front slice cleanly
        resolved.layer = Math.floor(sim.size / 2);
      }

      const isMixupMiddle = sim.mode === 'mixup' && resolved.layer === 1;
      const magnitude =
        sim.mode === 'nxn'
          ? 1
          : sim.mode === 'bagua'
            ? halfStep
              ? 1
              : 2
            : isMixupMiddle && halfStep
              ? 1
              : 2;
      const steps = resolved.cwSign * direction * magnitude;

      return enqueueSingleMove(resolved.axis, resolved.layer, steps);
    };

    useImperativeHandle(ref, () => ({
      enqueueMove: enqueueSingleMove,
      enqueueMoves: (moves, opts) => {
        const sim = simRef.current;
        const unitAngle = sim.mode === 'nxn' ? Math.PI / 2 : Math.PI / 4;
        const duration = opts?.isScramble
          ? computeScrambleMoveDurationMs(moves.length, sim.robotSpeed, { hasHands: sim.robotHands })
          : (opts?.durationMs ?? 85);
        moves.forEach((m, idx) => {
          sim.animQueue.push({
            axis: m.axis,
            layer: m.layer,
            engineSteps: m.steps,
            startAngle: 0,
            targetAngle: m.steps * unitAngle,
            durationMs: duration,
            elapsedMs: 0,
            pieceIds: [],
            recordHistory: opts?.recordHistory ?? false,
            silent: idx % 2 === 1 && Boolean(opts?.isScramble),
            isScramble: opts?.isScramble,
            isLastScrambleMove: Boolean(opts?.isScramble) && idx === moves.length - 1,
            scrambleIndex: opts?.isScramble ? idx + 1 : undefined,
            scrambleTotal: opts?.isScramble ? moves.length : undefined,
            phaseLabel: m.phaseLabel,
          });
        });
        startNextQueuedAnimation();
      },
      executeRelativeMove,
      generateScramble: () => {
        const sim = simRef.current;
        if (sim.mode === 'nxn' && sim.nxn) {
          return sim.nxn.generateScramble();
        }
        if (sim.mode === 'mixup' && sim.mixup) {
          return sim.mixup.generateScramble();
        }
        if (sim.mode === 'bagua' && sim.bagua) {
          return sim.bagua.generateScramble();
        }
        return [];
      },
      finishScrambleInstantly: () => {
        const sim = simRef.current;
        if (sim.activeAnim?.isScramble) {
          finishActiveAnimationImmediately();
        }
        while (sim.animQueue.length > 0 && sim.animQueue[0].isScramble) {
          const m = sim.animQueue.shift()!;
          let committed: PuzzleMove | null = null;
          if (sim.mode === 'nxn' && sim.nxn) {
            committed = sim.nxn.applyMove(m.axis, m.layer, m.engineSteps);
          } else if (sim.mode === 'mixup' && sim.mixup) {
            committed = sim.mixup.applyMove(m.axis, m.layer, m.engineSteps);
          } else if (sim.mode === 'bagua' && sim.bagua) {
            committed = sim.bagua.applyMove(m.axis, m.layer, m.engineSteps);
          }
          if (committed) {
            sim.solveStack.push(committed);
          }
        }
        syncAllMeshesFromEngine();
        if (sim.mode === 'mixup' && sim.mixup) {
          callbacksRef.current.onMixupStatusChange(sim.mixup.getStatus());
          callbacksRef.current.onSolvedChange(sim.mixup.isSolved());
        } else if (sim.mode === 'bagua' && sim.bagua) {
          callbacksRef.current.onMixupStatusChange(sim.bagua.getStatus());
          callbacksRef.current.onSolvedChange(sim.bagua.isSolved());
        } else if (sim.mode === 'nxn' && sim.nxn) {
          callbacksRef.current.onSolvedChange(sim.nxn.isSolved());
        }
        callbacksRef.current.onScramblePhaseChange?.(null);
        callbacksRef.current.onScrambleProgress?.(null);
        callbacksRef.current.onScrambleFinished();
      },
      startAutoSolve: () => {
        const sim = simRef.current;
        if (sim.activeAnim) {
          finishActiveAnimationImmediately();
        }
        sim.animQueue.length = 0;
        sim.autoSolvePaused = false;

        const solveMoves = computeSolveSequence(sim.solveStack, sim.mode, sim.size);
        if (solveMoves.length === 0) return 0;

        const unitAngle = sim.mode === 'nxn' ? Math.PI / 2 : Math.PI / 4;
        solveMoves.forEach((m, idx) => {
          sim.animQueue.push({
            axis: m.axis,
            layer: m.layer,
            engineSteps: m.steps,
            startAngle: 0,
            targetAngle: m.steps * unitAngle,
            durationMs: 560,
            elapsedMs: 0,
            pieceIds: [],
            recordHistory: true,
            silent: false,
            isAutoSolve: true,
            solveIndex: idx + 1,
            solveTotal: solveMoves.length,
            useRobot: true,
          });
        });

        startNextQueuedAnimation();
        return solveMoves.length;
      },
      togglePauseAutoSolve: () => {
        const sim = simRef.current;
        sim.autoSolvePaused = !sim.autoSolvePaused;
        const active = sim.activeAnim;
        const queued = sim.animQueue[0];
        const refMove = active?.isAutoSolve ? active : queued?.isAutoSolve ? queued : null;
        if (refMove && refMove.solveIndex && refMove.solveTotal) {
          callbacksRef.current.onRobotSolveProgress?.({
            current: refMove.solveIndex,
            total: refMove.solveTotal,
            paused: sim.autoSolvePaused,
          });
        }
        if (!sim.autoSolvePaused && !sim.activeAnim) {
          startNextQueuedAnimation();
        }
        return sim.autoSolvePaused;
      },
      stopAutoSolve: () => {
        const sim = simRef.current;
        sim.autoSolvePaused = false;
        sim.animQueue = sim.animQueue.filter((a) => !a.isAutoSolve);
        if (sim.activeAnim?.isAutoSolve) {
          finishActiveAnimationImmediately();
        }
        callbacksRef.current.onRobotSolveProgress?.(null);
      },
      resetCube: () => {
        const sim = simRef.current;
        sim.animQueue.length = 0;
        sim.activeAnim = null;
        sim.autoSolvePaused = false;
        sim.solveStack.length = 0;
        callbacksRef.current.onRobotSolveProgress?.(null);
        if (sim.mode === 'nxn' && sim.nxn) {
          sim.nxn.reset();
        } else if (sim.mode === 'mixup' && sim.mixup) {
          sim.mixup.reset();
          callbacksRef.current.onMixupStatusChange(sim.mixup.getStatus());
        } else if (sim.mode === 'bagua' && sim.bagua) {
          sim.bagua.reset();
          callbacksRef.current.onMixupStatusChange(sim.bagua.getStatus());
        }
        syncAllMeshesFromEngine();
        callbacksRef.current.onSolvedChange(true);
      },
      resetCamera: () => {
        const sim = simRef.current;
        sim.camTargetQuat = makeDefaultCameraQuat();
        sim.camTargetDistance = sim.robotHands ? 8.3 : sim.mode === 'nxn' ? 6.1 : 7.0;
      },
      orbitBy: (yawRad: number, pitchRad: number) => {
        const sim = simRef.current;
        sim.camTargetQuat = null;
        const localUp = new THREE.Vector3(0, 1, 0).applyQuaternion(sim.camQuat);
        const localRight = new THREE.Vector3(1, 0, 0).applyQuaternion(sim.camQuat);
        const qYaw = new THREE.Quaternion().setFromAxisAngle(localUp, yawRad);
        const qPitch = new THREE.Quaternion().setFromAxisAngle(localRight, pitchRad);
        sim.camQuat.premultiply(qYaw).premultiply(qPitch).normalize();
      },
      isBusy: () => {
        const sim = simRef.current;
        return Boolean(sim.activeAnim) || sim.animQueue.length > 0;
      },
    }));

    // Initialize WebGL scene once
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const sim = simRef.current;
      const scene = new THREE.Scene();

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
      // Shift framing slightly upward so the cube clears the floating bottom dock cleanly
      camera.setViewOffset(width, height, 0, Math.round(height * 0.055), width, height);
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(width, height);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      container.appendChild(renderer.domElement);

      // Studio environment reflections (softboxes without external HDRI)
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const envRT = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envRT.texture;
      roomEnv.dispose();
      pmrem.dispose();

      // Balanced 3-point studio lighting
      const ambient = new THREE.AmbientLight(0xffffff, 0.35);
      scene.add(ambient);

      const keyLight = new THREE.DirectionalLight(0xfffaf2, 1.35);
      keyLight.position.set(5, 7.5, 6);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.65);
      fillLight.position.set(-6, 2, 4);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xe0e7ff, 0.55);
      rimLight.position.set(0, -5, -6);
      scene.add(rimLight);

      // Subtle floating contact shadow plane beneath the cube
      const shadowTex = createSoftShadowTexture();
      const shadowPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(3.8, 3.8),
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          depthWrite: false,
          opacity: 0.65,
        }),
      );
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = -2.15;
      scene.add(shadowPlane);

      // Blocked highlight plastic material
      const blockedMat = new THREE.MeshPhysicalMaterial({
        color: 0x3b1313,
        emissive: new THREE.Color(0xff4522),
        emissiveIntensity: 0.65,
        roughness: 0.3,
        clearcoat: 0.4,
      });

      // Dual articulated robot hands rig
      const robotRig = new DualRobotHandsRig(handsStyle);
      robotRig.root.visible = sim.robotHands;
      scene.add(robotRig.root);

      sim.scene = scene;
      sim.camera = camera;
      sim.renderer = renderer;
      sim.blockedMat = blockedMat;
      sim.robotRig = robotRig;

      const updateCameraTransform = () => {
        const pos = new THREE.Vector3(0, 0, sim.camDistance).applyQuaternion(sim.camQuat);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(sim.camQuat);
        camera.position.copy(pos);
        camera.up.copy(up);
        camera.lookAt(0, 0, 0);
      };
      updateCameraTransform();

      // Resize observer
      const resizeObserver = new ResizeObserver(() => {
        if (!container) return;
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w <= 0 || h <= 0) return;
        camera.aspect = w / h;
        camera.setViewOffset(w, h, 0, Math.round(h * 0.055), w, h);
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      resizeObserver.observe(container);

      // Pointer & raycasting interaction
      const raycaster = new THREE.Raycaster();
      const ndc = new THREE.Vector2();

      const getPointerNDC = (clientX: number, clientY: number) => {
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        return rect;
      };

      const projectWorldToPixels = (worldPt: THREE.Vector3, rect: DOMRect): [number, number] => {
        const p = worldPt.clone().project(camera);
        return [
          ((p.x + 1) * 0.5) * rect.width,
          ((1 - p.y) * 0.5) * rect.height,
        ];
      };

      const raycastPuzzle = (clientX: number, clientY: number) => {
        if (!sim.puzzleScene) return null;
        getPointerNDC(clientX, clientY);
        raycaster.setFromCamera(ndc, camera);

        // O(1) instant proxy raycast for GPU-instanced high-N cubes (N = 9..32)
        if (sim.puzzleScene.isInstanced && sim.mode === 'nxn' && sim.nxn) {
          const proxy = sim.puzzleScene.root.children.find((c) => c.userData?.isNxNProxy);
          if (!proxy) return null;
          const hits = raycaster.intersectObject(proxy, false);
          const h = hits[0];
          if (!h || !h.face) return null;
          const normalMatrix = new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld);
          const worldNormal = h.face.normal.clone().applyMatrix3(normalMatrix).normalize();
          const n = sim.nxn.size;
          const span = sim.nxn.cubieSpan;
          // Step slightly inside the hit face so the surface coordinate snaps cleanly to 0 or n-1
          const px = h.point.x - worldNormal.x * (span * 0.15);
          const py = h.point.y - worldNormal.y * (span * 0.15);
          const pz = h.point.z - worldNormal.z * (span * 0.15);
          const ix = Math.max(0, Math.min(n - 1, Math.floor((px + 1.0) / span)));
          const iy = Math.max(0, Math.min(n - 1, Math.floor((py + 1.0) / span)));
          const iz = Math.max(0, Math.min(n - 1, Math.floor((pz + 1.0) / span)));
          const cubie = sim.nxn.cubies.find((c) => c.ix === ix && c.iy === iy && c.iz === iz);
          if (!cubie) return null;
          return {
            pieceId: cubie.id,
            point: h.point.clone(),
            normal: worldNormal,
          };
        }

        const hits = raycaster.intersectObjects(sim.puzzleScene.root.children, true);
        for (const h of hits) {
          const pieceId = h.object.userData?.pieceId;
          if (typeof pieceId === 'number' && h.face) {
            const normalMatrix = new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld);
            const worldNormal = h.face.normal.clone().applyMatrix3(normalMatrix).normalize();
            return {
              pieceId,
              point: h.point.clone(),
              normal: worldNormal,
            };
          }
        }
        return null;
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button === 2 || e.button === 1) {
          // Right / middle click always orbits
          e.preventDefault();
          sim.camTargetQuat = null;
          sim.drag.phase = 'orbit';
          sim.drag.pointerId = e.pointerId;
          sim.drag.startX = sim.drag.lastX = e.clientX;
          sim.drag.startY = sim.drag.lastY = e.clientY;
          renderer.domElement.setPointerCapture(e.pointerId);
          setCursorMode('grabbing');
          return;
        }
        if (e.button !== 0) return;

        // If a scramble or robot auto-solve is running, allow free 3D camera orbit without interrupting
        const isAutomated =
          Boolean(sim.activeAnim?.isScramble) ||
          Boolean(sim.activeAnim?.isAutoSolve) ||
          sim.animQueue.some((a) => a.isScramble || a.isAutoSolve);

        const hit = isAutomated ? null : raycastPuzzle(e.clientX, e.clientY);

        if (hit) {
          // Snap-finish any non-scramble active turn so rapid speedcubing feels immediate
          if (sim.activeAnim && !sim.activeAnim.isScramble) {
            finishActiveAnimationImmediately();
          }
          sim.drag.phase = 'pending-turn';
          sim.drag.pointerId = e.pointerId;
          sim.drag.startX = sim.drag.lastX = e.clientX;
          sim.drag.startY = sim.drag.lastY = e.clientY;
          sim.drag.lastTime = performance.now();
          sim.drag.pieceId = hit.pieceId;
          sim.drag.hitPoint.copy(hit.point);
          sim.drag.hitNormal.copy(hit.normal);
          sim.drag.currentAngle = 0;
          sim.drag.velRadPerSec = 0;
          sim.drag.lastDetent = 0;
          renderer.domElement.setPointerCapture(e.pointerId);
          setCursorMode('grabbing');
        } else {
          sim.camTargetQuat = null;
          sim.drag.phase = 'orbit';
          sim.drag.pointerId = e.pointerId;
          sim.drag.startX = sim.drag.lastX = e.clientX;
          sim.drag.startY = sim.drag.lastY = e.clientY;
          renderer.domElement.setPointerCapture(e.pointerId);
          setCursorMode('grabbing');
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const d = sim.drag;

        if (d.phase === 'idle') {
          const hit = raycastPuzzle(e.clientX, e.clientY);
          setCursorMode(hit ? 'grab' : 'default');
          return;
        }
        if (e.pointerId !== d.pointerId) return;

        if (d.phase === 'orbit') {
          const dx = e.clientX - d.lastX;
          const dy = e.clientY - d.lastY;
          d.lastX = e.clientX;
          d.lastY = e.clientY;

          const localUp = new THREE.Vector3(0, 1, 0).applyQuaternion(sim.camQuat);
          const localRight = new THREE.Vector3(1, 0, 0).applyQuaternion(sim.camQuat);
          const qYaw = new THREE.Quaternion().setFromAxisAngle(localUp, -dx * 0.0072);
          const qPitch = new THREE.Quaternion().setFromAxisAngle(localRight, -dy * 0.0072);
          sim.camQuat.premultiply(qYaw).premultiply(qPitch).normalize();
          return;
        }

        const totalDx = e.clientX - d.startX;
        const totalDy = e.clientY - d.startY;
        const dist = Math.hypot(totalDx, totalDy);

        if (d.phase === 'pending-turn') {
          if (dist < 7) return;

          const rect = renderer.domElement.getBoundingClientRect();
          const dragUx = totalDx / dist;
          const dragUy = totalDy / dist;

          // Score each world axis by projecting instantaneous rotation velocity at hitPoint into screen space
          const axes: Axis[] = ['x', 'y', 'z'];
          let bestScore = -1;
          let bestAxis: Axis = 'y';
          let bestLayer = 0;
          let bestScreenUx = 1;
          let bestScreenUy = 0;

          const [p0x, p0y] = projectWorldToPixels(d.hitPoint, rect);

          const evaluateAxes = (allowParallelToNormal: boolean) => {
            for (const axis of axes) {
              const layer =
                sim.mode === 'nxn'
                  ? sim.nxn!.getPieceLayer(d.pieceId, axis)
                  : sim.mode === 'mixup'
                    ? sim.mixup!.getPieceLayer(d.pieceId, axis)
                    : sim.bagua!.getPieceLayer(d.pieceId, axis);
              if (layer < 0) continue;

              // Exclude axis nearly parallel to clicked face normal unless fallback pass
              const normalAlign = Math.abs(d.hitNormal.dot(AXIS_VEC[axis]));
              if (!allowParallelToNormal && normalAlign > 0.88) continue;

              // Tangential velocity of hitPoint under +rotation around axis
              const vel = new THREE.Vector3().crossVectors(AXIS_VEC[axis], d.hitPoint);
              if (vel.lengthSq() < 0.015) continue;
              vel.normalize().multiplyScalar(0.25);

              const [p1x, p1y] = projectWorldToPixels(d.hitPoint.clone().add(vel), rect);
              const sx = p1x - p0x;
              const sy = p1y - p0y;
              const slen = Math.hypot(sx, sy);
              if (slen < 1.5) continue;

              const sux = sx / slen;
              const suy = sy / slen;
              const align = Math.abs(sux * dragUx + suy * dragUy);
              // Weight slightly by projected length to avoid foreshortened axes
              const score = align * Math.min(1, slen / 12);

              if (score > bestScore) {
                bestScore = score;
                bestAxis = axis;
                bestLayer = layer;
                bestScreenUx = sux;
                bestScreenUy = suy;
              }
            }
          };

          evaluateAxes(false);
          // On Bagua octagonal centers / center triangles, allow twisting the face directly
          if (bestScore < 0.15 && sim.mode === 'bagua') {
            evaluateAxes(true);
          }

          if (bestScore < 0.15) {
            // Fallback to orbit if drag couldn't resolve cleanly
            d.phase = 'orbit';
            d.lastX = e.clientX;
            d.lastY = e.clientY;
            return;
          }

          const check =
            sim.mode === 'nxn'
              ? sim.nxn!.checkMove(bestAxis, bestLayer)
              : sim.mode === 'mixup'
                ? sim.mixup!.checkMove(bestAxis, bestLayer)
                : sim.bagua!.checkMove(bestAxis, bestLayer);

          d.axis = bestAxis;
          d.layer = bestLayer;
          d.screenDirX = bestScreenUx;
          d.screenDirY = bestScreenUy;
          d.stepAngleRad = check.stepAngleRad;
          d.pieceIds = check.pieceIds;

          if (!check.allowed) {
            d.phase = 'blocked-turn';
            flashBlockedPieces(check.blockingIds);
            soundEngine.playBlocked();
            callbacksRef.current.onBlockedMove(
              sim.mode === 'bagua'
                ? 'Face blocked — align adjacent 45° layer first'
                : 'Layer blocked — align the middle slice first',
            );
            // Attach non-blocking pieces in that half just for tiny tactile nudge
            if (sim.puzzleScene && check.pieceIds.length > 0) {
              sim.pivotGroup.rotation.set(0, 0, 0);
              sim.pivotGroup.quaternion.identity();
              for (const id of check.pieceIds) {
                const grp = sim.puzzleScene.pieceGroups.get(id);
                if (grp) sim.pivotGroup.attach(grp);
              }
            }
            return;
          }

          // Attach layer pieces to pivotGroup for live interactive rotation
          if (sim.puzzleScene) {
            sim.pivotGroup.rotation.set(0, 0, 0);
            sim.pivotGroup.quaternion.identity();
            for (const id of check.pieceIds) {
              const grp = sim.puzzleScene.pieceGroups.get(id);
              if (grp) sim.pivotGroup.attach(grp);
            }
          }
          d.phase = 'dragging-turn';
        }

        if (d.phase === 'blocked-turn') {
          const proj = totalDx * d.screenDirX + totalDy * d.screenDirY;
          const wiggle = Math.tanh(proj * 0.012) * 0.055;
          d.currentAngle = wiggle;
          sim.pivotGroup.setRotationFromAxisAngle(AXIS_VEC[d.axis], wiggle);
          return;
        }

        if (d.phase === 'dragging-turn') {
          const now = performance.now();
          const dtSec = Math.max(0.004, (now - d.lastTime) / 1000);
          const proj = totalDx * d.screenDirX + totalDy * d.screenDirY;
          // ~70px for 45°, ~140px for 90° — feels super natural & accurate
          const newAngle = proj * 0.0114;
          const instVel = (newAngle - d.currentAngle) / dtSec;
          d.velRadPerSec = d.velRadPerSec * 0.6 + instVel * 0.4;
          d.currentAngle = newAngle;
          d.lastX = e.clientX;
          d.lastY = e.clientY;
          d.lastTime = now;

          sim.pivotGroup.setRotationFromAxisAngle(AXIS_VEC[d.axis], newAngle);
          if (sim.puzzleScene?.isInstanced && sim.puzzleScene.syncInstances) {
            sim.puzzleScene.syncInstances(d.pieceIds, sim.pivotGroup.quaternion);
          }

          // Magnetic detent feedback & HUD badge when dragging 45°-capable slices/faces
          if ((sim.mode === 'mixup' && d.layer === 1) || sim.mode === 'bagua') {
            const detent = Math.round(newAngle / (Math.PI / 4));
            if (detent !== d.lastDetent) {
              d.lastDetent = detent;
              soundEngine.playDetent();
            }
            if (detent === 0) {
              setDragHudLabel('0° (aligned)');
            } else {
              const label =
                sim.mode === 'bagua'
                  ? formatBaguaNotation(d.axis, d.layer, detent)
                  : formatMixupShortNotation(d.axis, d.layer, detent);
              const deg = detent * 45;
              setDragHudLabel(`${label}  (${deg > 0 ? '+' : ''}${deg}°)`);
            }
          }
        }
      };

      const finishDrag = (e: PointerEvent) => {
        const d = sim.drag;
        if (d.phase === 'idle' || e.pointerId !== d.pointerId) return;
        try {
          renderer.domElement.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }

        setDragHudLabel(null);
        setCursorMode('default');

        if (d.phase === 'blocked-turn') {
          const startAngle = d.currentAngle;
          d.phase = 'idle';
          if (Math.abs(startAngle) > 0.001) {
            sim.activeAnim = {
              axis: d.axis,
              layer: d.layer,
              engineSteps: 0,
              startAngle,
              targetAngle: 0,
              durationMs: 110,
              elapsedMs: 0,
              pieceIds: d.pieceIds,
              recordHistory: false,
              silent: true,
              alreadyAttached: true,
              isCancel: true,
            };
          } else {
            syncAllMeshesFromEngine();
          }
          return;
        }

        if (d.phase === 'dragging-turn') {
          const angle = d.currentAngle;
          const stepRad = d.stepAngleRad;
          const rawSteps = angle / stepRad;

          let targetSteps = Math.round(rawSteps);
          if (targetSteps === 0) {
            // Quick flick or drag past ~9° commits 1 step!
            if (Math.abs(angle) >= 0.16 || Math.abs(d.velRadPerSec) >= 2.0) {
              targetSteps = Math.sign(angle !== 0 ? angle : d.velRadPerSec);
            }
          }

          const engineSteps =
            sim.mode === 'mixup' && d.layer !== 1 ? targetSteps * 2 : targetSteps;
          const targetAngle = targetSteps * stepRad;
          const remainingRad = Math.abs(targetAngle - angle);
          const durationMs = Math.max(65, Math.min(165, remainingRad * 115));

          d.phase = 'idle';

          if (targetSteps !== 0) {
            const isHalf =
              (sim.mode === 'mixup' && d.layer === 1 && Math.abs(engineSteps) % 2 === 1) ||
              (sim.mode === 'bagua' && Math.abs(engineSteps) % 2 === 1);
            soundEngine.playTurn(isHalf);
          }

          sim.activeAnim = {
            axis: d.axis,
            layer: d.layer,
            engineSteps,
            startAngle: angle,
            targetAngle,
            durationMs,
            elapsedMs: 0,
            pieceIds: d.pieceIds,
            recordHistory: targetSteps !== 0,
            silent: true,
            alreadyAttached: true,
            isCancel: targetSteps === 0,
          };
          return;
        }

        d.phase = 'idle';
      };

      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const delta = e.deltaY * 0.0032;
        sim.camTargetDistance = Math.max(3.8, Math.min(11.5, sim.camTargetDistance + delta));
      };

      const onDoubleClick = (e: MouseEvent) => {
        const hit = raycastPuzzle(e.clientX, e.clientY);
        if (!hit) {
          sim.camTargetQuat = makeDefaultCameraQuat();
          sim.camTargetDistance = sim.robotHands ? 8.3 : sim.mode === 'nxn' ? 6.1 : 7.0;
        }
      };

      const onContextMenu = (e: MouseEvent) => e.preventDefault();

      const dom = renderer.domElement;
      dom.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
      dom.addEventListener('wheel', onWheel, { passive: false });
      dom.addEventListener('dblclick', onDoubleClick);
      dom.addEventListener('contextmenu', onContextMenu);

      // Render & animation loop
      let rafId = 0;
      let prevTime = performance.now();
      let lastScrambleSoundMs = 0;

      const tick = (now: number) => {
        rafId = requestAnimationFrame(tick);
        const dtMs = Math.min(50, now - prevTime);
        prevTime = now;

        // Smooth camera zoom & reset slerp
        sim.camDistance += (sim.camTargetDistance - sim.camDistance) * Math.min(1, dtMs * 0.014);
        if (sim.camTargetQuat) {
          sim.camQuat.slerp(sim.camTargetQuat, Math.min(1, dtMs * 0.012));
          if (sim.camQuat.angleTo(sim.camTargetQuat) < 0.002) {
            sim.camQuat.copy(sim.camTargetQuat);
            sim.camTargetQuat = null;
          }
        }
        updateCameraTransform();

        // Update blocked piece pulse fade
        if (sim.blockedPulse && sim.blockedMat && sim.palette && sim.puzzleScene) {
          const remaining = sim.blockedPulse.until - now;
          if (remaining <= 0) {
            for (const id of sim.blockedPulse.ids) {
              const grp = sim.puzzleScene.pieceGroups.get(id);
              grp?.traverse((obj) => {
                if (obj instanceof THREE.Mesh && !obj.userData.isSticker) {
                  obj.material = sim.palette!.plastic;
                }
              });
            }
            sim.blockedPulse = null;
          } else {
            sim.blockedMat.emissiveIntensity = 0.75 * (remaining / 520);
          }
        }

        // Advance active layer animation (supports multi-move carry-over for constant-time giant scrambles!)
        let robotDrivenThisFrame = false;
        let remainingDt = dtMs;
        let stepSafety = 0;
        while (sim.activeAnim && stepSafety++ < 10) {
          const a = sim.activeAnim;
          const paused = Boolean(a.isAutoSolve && sim.autoSolvePaused);
          if (!paused) {
            a.elapsedMs += remainingDt;
          }
          const progress = Math.min(1, a.elapsedMs / Math.max(1, a.durationMs));

          if (a.useRobot && a.choreo && sim.robotRig) {
            robotDrivenThisFrame = true;
            let angle = a.startAngle;
            if (progress < 0.4) {
              angle = a.startAngle;
            } else if (progress < 0.78) {
              if (!a.turnSoundPlayed && !a.silent) {
                a.turnSoundPlayed = true;
                if (!a.isScramble || now - lastScrambleSoundMs >= SCRAMBLE_SOUND_MIN_INTERVAL_MS) {
                  if (a.isScramble) lastScrambleSoundMs = now;
                  soundEngine.playTurn(a.choreo.isHalfStep);
                }
              }
              const turnT = (progress - 0.4) / 0.38;
              angle = a.startAngle + (a.targetAngle - a.startAngle) * easeInOutQuad(turnT);
            } else {
              angle = a.targetAngle;
            }

            sim.pivotGroup.setRotationFromAxisAngle(AXIS_VEC[a.axis], angle);
            if (sim.puzzleScene?.isInstanced && sim.puzzleScene.syncInstances) {
              sim.puzzleScene.syncInstances(a.pieceIds, sim.pivotGroup.quaternion);
            }
            sim.robotRig.updateChoreography(
              a.choreo,
              progress,
              angle,
              a.clearanceRadius ?? 2.15,
            );
          } else {
            const eased = a.alreadyAttached ? easeOutCubic(progress) : easeInOutQuad(progress);
            const angle = a.startAngle + (a.targetAngle - a.startAngle) * eased;
            sim.pivotGroup.setRotationFromAxisAngle(AXIS_VEC[a.axis], angle);
            if (sim.puzzleScene?.isInstanced && sim.puzzleScene.syncInstances) {
              sim.puzzleScene.syncInstances(a.pieceIds, sim.pivotGroup.quaternion);
            }
          }

          if (progress >= 1 && !paused) {
            const overflow = Math.max(0, a.elapsedMs - a.durationMs);
            const wasScramble = Boolean(a.isScramble);
            finishActiveAnimationImmediately();
            startNextQueuedAnimation();
            if (wasScramble && overflow > 0.5 && sim.activeAnim?.isScramble) {
              remainingDt = overflow;
              continue;
            }
          }
          break;
        }

        // Smooth idle breathing / retracting for robot arms when not executing a choreographed turn
        if (sim.robotRig && sim.robotRig.root.visible && !robotDrivenThisFrame) {
          const userInteracting =
            sim.drag.phase === 'dragging-turn' ||
            sim.drag.phase === 'pending-turn' ||
            Boolean(sim.activeAnim?.isScramble);
          sim.robotRig.updateIdle(now, dtMs, userInteracting);
        }

        renderer.render(scene, camera);
      };
      rafId = requestAnimationFrame(tick);

      return () => {
        cancelAnimationFrame(rafId);
        resizeObserver.disconnect();
        dom.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        dom.removeEventListener('wheel', onWheel);
        dom.removeEventListener('dblclick', onDoubleClick);
        dom.removeEventListener('contextmenu', onContextMenu);

        if (sim.puzzleScene) {
          scene.remove(sim.puzzleScene.root);
          sim.puzzleScene.dispose();
          sim.puzzleScene = null;
        }
        if (sim.palette) {
          sim.palette.dispose();
          sim.palette = null;
        }
        if (sim.robotRig) {
          scene.remove(sim.robotRig.root);
          sim.robotRig.dispose();
          sim.robotRig = null;
        }
        blockedMat.dispose();
        shadowTex.dispose();
        envRT.dispose();
        renderer.dispose();
        if (dom.parentNode === container) {
          container.removeChild(dom);
        }
      };
    }, []);

    // Sync robot hands visibility & speed without resetting puzzle state
    useEffect(() => {
      const sim = simRef.current;
      const changedVis = sim.robotHands !== robotHands;
      sim.robotHands = robotHands;
      sim.robotSpeed = robotSpeed;
      if (sim.robotRig) {
        sim.robotRig.root.visible = robotHands;
        sim.robotRig.setStyle(handsStyle);
      }
      if (changedVis) {
        sim.camTargetDistance = robotHands ? 8.3 : sim.mode === 'nxn' ? 6.1 : 7.0;
      }
    }, [robotHands, handsStyle, robotSpeed]);

    // Rebuild puzzle engine & meshes when mode, size, or style changes
    useEffect(() => {
      const sim = simRef.current;
      const scene = sim.scene;
      if (!scene) return;

      const preserveState =
        sim.mode === mode &&
        sim.size === size &&
        sim.style !== style &&
        (sim.nxn !== null || sim.mixup !== null || sim.bagua !== null);

      // Clear animations cleanly
      if (sim.activeAnim) {
        finishActiveAnimationImmediately();
      }
      sim.animQueue.length = 0;

      // Remove old meshes & materials
      if (sim.puzzleScene) {
        scene.remove(sim.puzzleScene.root);
        sim.puzzleScene.dispose();
        sim.puzzleScene = null;
      }
      if (sim.palette) {
        sim.palette.dispose();
        sim.palette = null;
      }

      sim.mode = mode;
      sim.size = size;
      sim.style = style;

      if (!preserveState) {
        sim.solveStack.length = 0;
        sim.autoSolvePaused = false;
        callbacksRef.current.onRobotSolveProgress?.(null);
        if (mode === 'nxn') {
          sim.nxn = new NxNEngine(size);
          sim.mixup = null;
          sim.bagua = null;
        } else if (mode === 'mixup') {
          sim.mixup = new MixupEngine();
          sim.nxn = null;
          sim.bagua = null;
        } else {
          sim.bagua = new BaguaEngine();
          sim.nxn = null;
          sim.mixup = null;
        }
        sim.camTargetDistance = sim.robotHands ? 8.3 : mode === 'nxn' ? 6.1 : 7.0;
      }

      const palette = createMaterialPalette(style);
      sim.palette = palette;

      const built =
        mode === 'nxn'
          ? buildNxNVisuals(sim.nxn!, palette, style)
          : mode === 'mixup'
            ? buildMixupVisuals(sim.mixup!, palette, style)
            : buildBaguaVisuals(sim.bagua!, palette, style);

      sim.pivotGroup = new THREE.Group();
      built.root.add(sim.pivotGroup);
      scene.add(built.root);
      sim.puzzleScene = built;

      if (!preserveState) {
        if (mode === 'mixup' && sim.mixup) {
          callbacksRef.current.onMixupStatusChange(sim.mixup.getStatus());
        } else if (mode === 'bagua' && sim.bagua) {
          callbacksRef.current.onMixupStatusChange(sim.bagua.getStatus());
        }
        callbacksRef.current.onSolvedChange(true);
      }
    }, [mode, size, style]);

    return (
      <div
        ref={containerRef}
        className="viewport-canvas-wrap"
        style={{
          cursor: cursorMode,
        }}
      >
        {dragHudLabel && (
          <div className="drag-angle-pill" aria-live="polite">
            <span className="drag-angle-dot" />
            <span>{dragHudLabel}</span>
          </div>
        )}
      </div>
    );
  },
);
