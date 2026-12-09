import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CubeStyle, HandsStyle } from '../puzzle/types';
import {
  PCubesEngine,
  PCubesMove,
  PCubesRawPuzzle,
  PCubesTurnCheck,
} from '../puzzle/pcubesEngine';
import { BuiltPCubesScene, buildPCubesVisuals } from '../puzzle/pcubesGeometry';
import {
  applyLivePCubesRotation,
  resolvePCubesDragAxis,
  syncPCubesMatrices,
} from '../puzzle/pcubesInteract';
import { soundEngine } from '../audio/soundEngine';
import {
  computeScrambleMoveDurationMs,
  SCRAMBLE_SOUND_MIN_INTERVAL_MS,
} from '../puzzle/scrambleTiming';
import {
  DualRobotHandsRig,
  MoveChoreography,
  planArbitraryAxisChoreography,
} from './robotHands';

export interface PCubesControllerRef {
  scramble: () => void;
  finishScrambleInstantly: () => void;
  startAutoSolve: () => number;
  togglePauseAutoSolve: () => boolean;
  stopAutoSolve: () => void;
  undoMove: (move: PCubesMove) => void;
  redoMove: (move: PCubesMove) => void;
  resetPuzzle: () => void;
  resetCamera: () => void;
  orbitBy: (yawRad: number, pitchRad: number) => void;
  isBusy: () => boolean;
}

interface PCubesViewportProps {
  rawPuzzle: PCubesRawPuzzle;
  style: CubeStyle;
  robotHands: boolean;
  handsStyle?: HandsStyle;
  robotSpeed: number;
  onMoveCommitted: (move: PCubesMove, solved: boolean, recordHistory: boolean) => void;
  onScrambleStarted: () => void;
  onScrambleProgress?: (info: { current: number; total: number; phase?: string } | null) => void;
  onScrambleFinished: () => void;
  onRobotSolveProgress?: (info: { current: number; total: number; paused: boolean } | null) => void;
  onSolvedChange: (solved: boolean) => void;
}

interface QueuedPCubesAnim {
  axisIdx: number;
  layersMask: boolean[];
  partIndices: number[];
  startAngle: number;
  targetAngle: number;
  elapsedMs: number;
  durationMs: number;
  recordHistory: boolean;
  silent: boolean;
  isScramble?: boolean;
  isLastScrambleMove?: boolean;
  scrambleIndex?: number;
  scrambleTotal?: number;
  phaseLabel?: string;
  isAutoSolve?: boolean;
  solveIndex?: number;
  solveTotal?: number;
  isCancel?: boolean;
  useRobot?: boolean;
  choreo?: MoveChoreography;
  turnSoundPlayed?: boolean;
  clearanceRadius?: number;
}

function easeOutCubic(t: number): number {
  const u = 1 - Math.min(1, Math.max(0, t));
  return 1 - u * u * u;
}

function easeInOutQuad(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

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

function simplifyPCubesReverse(stack: PCubesMove[]): PCubesMove[] {
  const inverted: PCubesMove[] = [];
  for (let i = stack.length - 1; i >= 0; i--) {
    const m = stack[i];
    inverted.push({
      axisIdx: m.axisIdx,
      layersMask: [...m.layersMask],
      angle: -m.angle,
      notation: m.notation,
    });
  }

  // Safely merge adjacent moves on the exact same (axisIdx, layersMask)
  const out: PCubesMove[] = [];
  const sameMask = (a: boolean[], b: boolean[]) =>
    a.length === b.length && a.every((v, idx) => v === b[idx]);

  for (const m of inverted) {
    const prev = out[out.length - 1];
    if (prev && prev.axisIdx === m.axisIdx && sameMask(prev.layersMask, m.layersMask)) {
      let sum = (prev.angle + m.angle) % (Math.PI * 2);
      if (sum > Math.PI) sum -= Math.PI * 2;
      if (sum < -Math.PI) sum += Math.PI * 2;
      if (Math.abs(sum) < 1e-3) {
        out.pop();
      } else {
        prev.angle = sum;
      }
    } else {
      out.push(m);
    }
  }
  return out;
}

export const PCubesViewport = forwardRef<PCubesControllerRef, PCubesViewportProps>(
  function PCubesViewport(
    {
      rawPuzzle,
      style,
      robotHands,
      handsStyle = 'robot',
      robotSpeed,
      onMoveCommitted,
      onScrambleStarted,
      onScrambleProgress,
      onScrambleFinished,
      onRobotSolveProgress,
      onSolvedChange,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [dragHudLabel, setDragHudLabel] = useState<string | null>(null);
    const [cursorMode, setCursorMode] = useState<'default' | 'grab' | 'grabbing'>('default');

    const cbRef = useRef({
      onMoveCommitted,
      onScrambleStarted,
      onScrambleProgress,
      onScrambleFinished,
      onRobotSolveProgress,
      onSolvedChange,
    });
    cbRef.current = {
      onMoveCommitted,
      onScrambleStarted,
      onScrambleProgress,
      onScrambleFinished,
      onRobotSolveProgress,
      onSolvedChange,
    };

    const simRef = useRef<{
      raw: PCubesRawPuzzle | null;
      style: CubeStyle;
      robotHands: boolean;
      robotSpeed: number;
      autoSolvePaused: boolean;
      solveStack: PCubesMove[];
      robotRig: DualRobotHandsRig | null;
      engine: PCubesEngine | null;
      scene: THREE.Scene | null;
      camera: THREE.PerspectiveCamera | null;
      renderer: THREE.WebGLRenderer | null;
      visuals: BuiltPCubesScene | null;
      camQuat: THREE.Quaternion;
      camTargetQuat: THREE.Quaternion | null;
      camDistance: number;
      camTargetDistance: number;
      animQueue: QueuedPCubesAnim[];
      activeAnim: QueuedPCubesAnim | null;
      drag: {
        phase: 'idle' | 'orbit' | 'pending-turn' | 'dragging-turn';
        pointerId: number;
        startX: number;
        startY: number;
        lastX: number;
        lastY: number;
        lastTime: number;
        partIdx: number;
        hitPoint: THREE.Vector3;
        hitNormal: THREE.Vector3;
        check: PCubesTurnCheck | null;
        screenDirX: number;
        screenDirY: number;
        currentAngle: number;
        velRadPerSec: number;
      };
    }>({
      raw: null,
      style,
      robotHands,
      robotSpeed,
      autoSolvePaused: false,
      solveStack: [],
      robotRig: null,
      engine: null,
      scene: null,
      camera: null,
      renderer: null,
      visuals: null,
      camQuat: makeDefaultCameraQuat(),
      camTargetQuat: null,
      camDistance: robotHands ? 8.5 : 7.1,
      camTargetDistance: robotHands ? 8.5 : 7.1,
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
        partIdx: -1,
        hitPoint: new THREE.Vector3(),
        hitNormal: new THREE.Vector3(),
        check: null,
        screenDirX: 1,
        screenDirY: 0,
        currentAngle: 0,
        velRadPerSec: 0,
      },
    });

    const finishActiveAnimImmediately = () => {
      const sim = simRef.current;
      const a = sim.activeAnim;
      if (!a || !sim.engine || !sim.visuals) return;

      if (!a.isCancel && Math.abs(a.targetAngle) > 1e-4) {
        const committed = sim.engine.applyTurn(a.axisIdx, a.layersMask, a.targetAngle);
        syncPCubesMatrices(sim.engine, sim.visuals.partGroups);
        if (committed) {
          const solved = sim.engine.isSolved();
          if (solved) {
            sim.solveStack.length = 0;
          } else {
            sim.solveStack.push(committed);
          }
          cbRef.current.onMoveCommitted(committed, solved, a.recordHistory);
          cbRef.current.onSolvedChange(solved);
        }
      } else {
        syncPCubesMatrices(sim.engine, sim.visuals.partGroups);
      }

      if (a.isLastScrambleMove) {
        cbRef.current.onScrambleProgress?.(null);
        cbRef.current.onScrambleFinished();
      }
      if (a.isAutoSolve && a.solveIndex === a.solveTotal) {
        sim.autoSolvePaused = false;
        cbRef.current.onRobotSolveProgress?.(null);
      }
      sim.activeAnim = null;
    };

    const startNextQueued = () => {
      const sim = simRef.current;
      if (sim.activeAnim || sim.animQueue.length === 0 || !sim.engine || !sim.visuals) return;
      if (sim.autoSolvePaused && sim.animQueue[0]?.isAutoSolve) return;

      while (sim.animQueue.length > 0) {
        const next = sim.animQueue.shift()!;
        if (next.partIndices.length === 0) {
          const chk = sim.engine.checkTurnByMask(next.axisIdx, next.layersMask);
          if (!chk.allowed && !next.isCancel) {
            if (next.isLastScrambleMove) cbRef.current.onScrambleFinished();
            if (next.isAutoSolve && next.solveIndex === next.solveTotal) {
              cbRef.current.onRobotSolveProgress?.(null);
            }
            continue;
          }
          next.partIndices = chk.partIndices;
        }

        const shouldUseRobot =
          Boolean(sim.robotRig && (sim.robotHands || next.isAutoSolve || next.isScramble)) &&
          !next.isCancel &&
          next.startAngle === 0;

        if (shouldUseRobot && sim.robotRig) {
          sim.robotRig.root.visible = true;
          sim.robotRig.snapshotStartPoses();
          const axis = sim.engine.axes[next.axisIdx];
          if (axis) {
            const movingSet = new Set(next.partIndices);
            const movingVerts: THREE.Vector3[] = [];
            const stationaryVerts: THREE.Vector3[] = [];
            for (const p of sim.engine.parts) {
              const targetArr = movingSet.has(p.index) ? movingVerts : stationaryVerts;
              const step = p.vertices.length > 24 ? 2 : 1;
              for (let vi = 0; vi < p.vertices.length; vi += step) {
                targetArr.push(p.vertices[vi]);
              }
            }
            next.useRobot = true;
            next.choreo = planArbitraryAxisChoreography(
              axis.base,
              axis.norm,
              next.targetAngle,
              movingVerts,
              stationaryVerts,
            );
            next.clearanceRadius = 2.28;
            if (next.isScramble) {
              // Constant-time scramble pacing (~4.6s total at 1x regardless of puzzle complexity!)
              next.durationMs = computeScrambleMoveDurationMs(
                next.scrambleTotal ?? 40,
                sim.robotSpeed,
                {
                  hasHands: true,
                  isDoubleTurn: Math.abs(next.targetAngle) > Math.PI * 0.6,
                },
              );
            } else {
              const baseMs = Math.abs(next.targetAngle) > Math.PI * 0.6 ? 680 : 560;
              next.durationMs = Math.max(145, baseMs / Math.max(0.25, sim.robotSpeed));
            }
            next.turnSoundPlayed = false;
          }
        } else if (!next.silent) {
          soundEngine.playTurn(Math.abs(next.targetAngle) < Math.PI / 2 - 0.1);
        }

        if (next.isScramble && next.scrambleIndex && next.scrambleTotal) {
          cbRef.current.onScrambleProgress?.({
            current: next.scrambleIndex,
            total: next.scrambleTotal,
            phase: next.phaseLabel,
          });
        }

        if (next.isAutoSolve && next.solveIndex && next.solveTotal) {
          cbRef.current.onRobotSolveProgress?.({
            current: next.solveIndex,
            total: next.solveTotal,
            paused: false,
          });
        }

        sim.activeAnim = next;
        return;
      }
    };

    useImperativeHandle(ref, () => ({
      scramble: () => {
        const sim = simRef.current;
        if (!sim.engine || sim.activeAnim || sim.animQueue.length > 0) return;
        const moves = sim.engine.generateScramble();
        if (moves.length === 0) return;
        cbRef.current.onScrambleStarted();
        const perMoveMs = computeScrambleMoveDurationMs(moves.length, sim.robotSpeed, {
          hasHands: sim.robotHands,
        });
        moves.forEach((m, idx) => {
          sim.animQueue.push({
            axisIdx: m.axisIdx,
            layersMask: m.layersMask,
            partIndices: [],
            startAngle: 0,
            targetAngle: m.angle,
            elapsedMs: 0,
            durationMs: perMoveMs,
            recordHistory: false,
            silent: idx % 2 === 1,
            isScramble: true,
            isLastScrambleMove: idx === moves.length - 1,
            scrambleIndex: idx + 1,
            scrambleTotal: moves.length,
            phaseLabel: m.phaseLabel,
          });
        });
        startNextQueued();
      },
      finishScrambleInstantly: () => {
        const sim = simRef.current;
        if (!sim.engine || !sim.visuals) return;
        if (sim.activeAnim?.isScramble) {
          finishActiveAnimImmediately();
        }
        while (sim.animQueue.length > 0 && sim.animQueue[0].isScramble) {
          const m = sim.animQueue.shift()!;
          const committed = sim.engine.applyTurn(m.axisIdx, m.layersMask, m.targetAngle);
          if (committed) sim.solveStack.push(committed);
        }
        syncPCubesMatrices(sim.engine, sim.visuals.partGroups);
        cbRef.current.onSolvedChange(sim.engine.isSolved());
        cbRef.current.onScrambleProgress?.(null);
        cbRef.current.onScrambleFinished();
      },
      startAutoSolve: () => {
        const sim = simRef.current;
        if (sim.activeAnim) finishActiveAnimImmediately();
        sim.animQueue.length = 0;
        sim.autoSolvePaused = false;

        const solveMoves = simplifyPCubesReverse(sim.solveStack);
        if (solveMoves.length === 0) return 0;

        solveMoves.forEach((m, idx) => {
          sim.animQueue.push({
            axisIdx: m.axisIdx,
            layersMask: m.layersMask,
            partIndices: [],
            startAngle: 0,
            targetAngle: m.angle,
            elapsedMs: 0,
            durationMs: 560,
            recordHistory: true,
            silent: false,
            isAutoSolve: true,
            solveIndex: idx + 1,
            solveTotal: solveMoves.length,
            useRobot: true,
          });
        });

        startNextQueued();
        return solveMoves.length;
      },
      togglePauseAutoSolve: () => {
        const sim = simRef.current;
        sim.autoSolvePaused = !sim.autoSolvePaused;
        const active = sim.activeAnim;
        const queued = sim.animQueue[0];
        const refMove = active?.isAutoSolve ? active : queued?.isAutoSolve ? queued : null;
        if (refMove && refMove.solveIndex && refMove.solveTotal) {
          cbRef.current.onRobotSolveProgress?.({
            current: refMove.solveIndex,
            total: refMove.solveTotal,
            paused: sim.autoSolvePaused,
          });
        }
        if (!sim.autoSolvePaused && !sim.activeAnim) {
          startNextQueued();
        }
        return sim.autoSolvePaused;
      },
      stopAutoSolve: () => {
        const sim = simRef.current;
        sim.autoSolvePaused = false;
        sim.animQueue = sim.animQueue.filter((a) => !a.isAutoSolve);
        if (sim.activeAnim?.isAutoSolve) {
          finishActiveAnimImmediately();
        }
        cbRef.current.onRobotSolveProgress?.(null);
      },
      undoMove: (move) => {
        const sim = simRef.current;
        if (!sim.engine) return;
        sim.animQueue.push({
          axisIdx: move.axisIdx,
          layersMask: move.layersMask,
          partIndices: [],
          startAngle: 0,
          targetAngle: -move.angle,
          elapsedMs: 0,
          durationMs: 135,
          recordHistory: false,
          silent: false,
        });
        startNextQueued();
      },
      redoMove: (move) => {
        const sim = simRef.current;
        if (!sim.engine) return;
        sim.animQueue.push({
          axisIdx: move.axisIdx,
          layersMask: move.layersMask,
          partIndices: [],
          startAngle: 0,
          targetAngle: move.angle,
          elapsedMs: 0,
          durationMs: 135,
          recordHistory: false,
          silent: false,
        });
        startNextQueued();
      },
      resetPuzzle: () => {
        const sim = simRef.current;
        sim.animQueue.length = 0;
        sim.activeAnim = null;
        sim.autoSolvePaused = false;
        sim.solveStack.length = 0;
        cbRef.current.onRobotSolveProgress?.(null);
        if (sim.engine && sim.visuals) {
          sim.engine.reset();
          syncPCubesMatrices(sim.engine, sim.visuals.partGroups);
          cbRef.current.onSolvedChange(true);
        }
      },
      resetCamera: () => {
        const sim = simRef.current;
        sim.camTargetQuat = makeDefaultCameraQuat();
        sim.camTargetDistance = sim.robotHands ? 8.5 : 7.1;
      },
      orbitBy: (yawRad, pitchRad) => {
        const sim = simRef.current;
        sim.camTargetQuat = null;
        const localUp = new THREE.Vector3(0, 1, 0).applyQuaternion(sim.camQuat);
        const localRight = new THREE.Vector3(1, 0, 0).applyQuaternion(sim.camQuat);
        sim.camQuat
          .premultiply(new THREE.Quaternion().setFromAxisAngle(localUp, yawRad))
          .premultiply(new THREE.Quaternion().setFromAxisAngle(localRight, pitchRad))
          .normalize();
      },
      isBusy: () => {
        const sim = simRef.current;
        return Boolean(sim.activeAnim) || sim.animQueue.length > 0;
      },
    }));

    // Initialize WebGL studio scene once
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const sim = simRef.current;
      const scene = new THREE.Scene();
      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
      camera.setViewOffset(width, height, 0, Math.round(height * 0.045), width, height);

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

      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const envRT = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envRT.texture;
      roomEnv.dispose();
      pmrem.dispose();

      scene.add(new THREE.AmbientLight(0xffffff, 0.38));
      const key = new THREE.DirectionalLight(0xfffaf2, 1.35);
      key.position.set(5, 7.5, 6);
      scene.add(key);
      const fill = new THREE.DirectionalLight(0xdbeafe, 0.65);
      fill.position.set(-6, 2, 4);
      scene.add(fill);
      const rim = new THREE.DirectionalLight(0xe0e7ff, 0.55);
      rim.position.set(0, -5, -6);
      scene.add(rim);

      const shadowTex = createSoftShadowTexture();
      const shadowPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(4.0, 4.0),
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          depthWrite: false,
          opacity: 0.62,
        }),
      );
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = -2.15;
      scene.add(shadowPlane);

      const robotRig = new DualRobotHandsRig(handsStyle);
      robotRig.root.visible = sim.robotHands;
      scene.add(robotRig.root);

      sim.scene = scene;
      sim.camera = camera;
      sim.renderer = renderer;
      sim.robotRig = robotRig;

      const updateCam = () => {
        const pos = new THREE.Vector3(0, 0, sim.camDistance).applyQuaternion(sim.camQuat);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(sim.camQuat);
        camera.position.copy(pos);
        camera.up.copy(up);
        camera.lookAt(0, 0, 0);
      };
      updateCam();

      const ro = new ResizeObserver(() => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w <= 0 || h <= 0) return;
        camera.aspect = w / h;
        camera.setViewOffset(w, h, 0, Math.round(h * 0.045), w, h);
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      ro.observe(container);

      const raycaster = new THREE.Raycaster();
      const ndc = new THREE.Vector2();

      const raycastPuzzle = (clientX: number, clientY: number) => {
        if (!sim.visuals) return null;
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(sim.visuals.root.children, true);
        for (const h of hits) {
          if (h.object.userData?.isInstancedPartBody && typeof h.instanceId === 'number' && h.face) {
            const inst = h.object as THREE.InstancedMesh;
            const instMat = new THREE.Matrix4();
            inst.getMatrixAt(h.instanceId, instMat);
            instMat.premultiply(inst.matrixWorld);
            const nm = new THREE.Matrix3().getNormalMatrix(instMat);
            const normal = h.face.normal.clone().applyMatrix3(nm).normalize();
            return { partIdx: h.instanceId, point: h.point.clone(), normal };
          }
          const pid = h.object.userData?.pieceId;
          if (typeof pid === 'number' && h.face) {
            const nm = new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld);
            const normal = h.face.normal.clone().applyMatrix3(nm).normalize();
            return { partIdx: pid, point: h.point.clone(), normal };
          }
        }
        return null;
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button === 2 || e.button === 1) {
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

        const isAutomated =
          Boolean(sim.activeAnim?.isScramble) ||
          Boolean(sim.activeAnim?.isAutoSolve) ||
          sim.animQueue.some((a) => a.isScramble || a.isAutoSolve);
        const hit = isAutomated ? null : raycastPuzzle(e.clientX, e.clientY);

        if (hit) {
          if (sim.activeAnim && !sim.activeAnim.isScramble && !sim.activeAnim.isAutoSolve) {
            finishActiveAnimImmediately();
          }
          sim.drag.phase = 'pending-turn';
          sim.drag.pointerId = e.pointerId;
          sim.drag.startX = sim.drag.lastX = e.clientX;
          sim.drag.startY = sim.drag.lastY = e.clientY;
          sim.drag.lastTime = performance.now();
          sim.drag.partIdx = hit.partIdx;
          sim.drag.hitPoint.copy(hit.point);
          sim.drag.hitNormal.copy(hit.normal);
          sim.drag.check = null;
          sim.drag.currentAngle = 0;
          sim.drag.velRadPerSec = 0;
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
          sim.camQuat
            .premultiply(new THREE.Quaternion().setFromAxisAngle(localUp, -dx * 0.0072))
            .premultiply(new THREE.Quaternion().setFromAxisAngle(localRight, -dy * 0.0072))
            .normalize();
          return;
        }

        const totalDx = e.clientX - d.startX;
        const totalDy = e.clientY - d.startY;
        const dist = Math.hypot(totalDx, totalDy);

        if (d.phase === 'pending-turn') {
          if (dist < 7 || !sim.engine) return;
          const rect = renderer.domElement.getBoundingClientRect();
          const resolved = resolvePCubesDragAxis(
            sim.engine,
            camera,
            rect,
            d.partIdx,
            d.hitPoint,
            d.hitNormal,
            totalDx,
            totalDy,
          );
          if (!resolved) {
            d.phase = 'orbit';
            d.lastX = e.clientX;
            d.lastY = e.clientY;
            return;
          }
          d.check = resolved.check;
          d.screenDirX = resolved.screenDirX;
          d.screenDirY = resolved.screenDirY;
          d.phase = 'dragging-turn';
        }

        if (d.phase === 'dragging-turn' && d.check && sim.engine && sim.visuals) {
          const now = performance.now();
          const dtSec = Math.max(0.004, (now - d.lastTime) / 1000);
          const proj = totalDx * d.screenDirX + totalDy * d.screenDirY;
          const angle = Math.max(
            d.check.minAngle - 0.12,
            Math.min(d.check.maxAngle + 0.12, proj * 0.0115),
          );
          d.velRadPerSec = d.velRadPerSec * 0.6 + ((angle - d.currentAngle) / dtSec) * 0.4;
          d.currentAngle = angle;
          d.lastX = e.clientX;
          d.lastY = e.clientY;
          d.lastTime = now;

          applyLivePCubesRotation(
            sim.engine,
            sim.visuals.partGroups,
            d.check.axisIdx,
            d.check.partIndices,
            angle,
          );

          const snap = sim.engine.snapAngleForTurn(d.check, angle, 0);
          const deg = Math.round((snap * 180) / Math.PI);
          setDragHudLabel(deg === 0 ? '0°' : `Axis ${d.check.axisIdx + 1} (${deg > 0 ? '+' : ''}${deg}°)`);
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        const d = sim.drag;
        if (d.phase === 'idle' || e.pointerId !== d.pointerId) return;
        try {
          renderer.domElement.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        setDragHudLabel(null);
        setCursorMode('default');

        if (d.phase === 'dragging-turn' && d.check && sim.engine) {
          const snap = sim.engine.snapAngleForTurn(d.check, d.currentAngle, d.velRadPerSec);
          if (Math.abs(snap) > 1e-3) {
            soundEngine.playTurn(Math.abs(snap) < Math.PI / 2 - 0.1);
          }
          sim.activeAnim = {
            axisIdx: d.check.axisIdx,
            layersMask: d.check.layersMask,
            partIndices: d.check.partIndices,
            startAngle: d.currentAngle,
            targetAngle: snap,
            elapsedMs: 0,
            durationMs: Math.max(65, Math.min(165, Math.abs(snap - d.currentAngle) * 115)),
            recordHistory: Math.abs(snap) > 1e-3,
            silent: true,
            isCancel: Math.abs(snap) < 1e-3,
          };
        }
        d.phase = 'idle';
      };

      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        sim.camTargetDistance = Math.max(3.8, Math.min(12.0, sim.camTargetDistance + e.deltaY * 0.0032));
      };

      const onDoubleClick = (e: MouseEvent) => {
        if (!raycastPuzzle(e.clientX, e.clientY)) {
          sim.camTargetQuat = makeDefaultCameraQuat();
          sim.camTargetDistance = sim.robotHands ? 8.5 : 7.1;
        }
      };

      const onContextMenu = (e: MouseEvent) => e.preventDefault();

      const dom = renderer.domElement;
      dom.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
      dom.addEventListener('wheel', onWheel, { passive: false });
      dom.addEventListener('dblclick', onDoubleClick);
      dom.addEventListener('contextmenu', onContextMenu);

      let rafId = 0;
      let prevTime = performance.now();
      let lastScrambleSoundMs = 0;

      const tick = (now: number) => {
        rafId = requestAnimationFrame(tick);
        const dtMs = Math.min(50, now - prevTime);
        prevTime = now;

        sim.camDistance += (sim.camTargetDistance - sim.camDistance) * Math.min(1, dtMs * 0.014);
        if (sim.camTargetQuat) {
          sim.camQuat.slerp(sim.camTargetQuat, Math.min(1, dtMs * 0.012));
          if (sim.camQuat.angleTo(sim.camTargetQuat) < 0.002) {
            sim.camQuat.copy(sim.camTargetQuat);
            sim.camTargetQuat = null;
          }
        }
        updateCam();

        let robotDriven = false;
        let remainingDt = dtMs;
        let stepSafety = 0;
        while (sim.activeAnim && sim.engine && sim.visuals && stepSafety++ < 10) {
          const a = sim.activeAnim;
          const paused = Boolean(a.isAutoSolve && sim.autoSolvePaused);
          if (!paused) {
            a.elapsedMs += remainingDt;
          }
          const p = Math.min(1, a.elapsedMs / Math.max(1, a.durationMs));

          if (a.useRobot && a.choreo && sim.robotRig) {
            robotDriven = true;
            let angle = a.startAngle;
            if (p < 0.4) {
              angle = a.startAngle;
            } else if (p < 0.78) {
              if (!a.turnSoundPlayed && !a.silent) {
                a.turnSoundPlayed = true;
                if (!a.isScramble || now - lastScrambleSoundMs >= SCRAMBLE_SOUND_MIN_INTERVAL_MS) {
                  if (a.isScramble) lastScrambleSoundMs = now;
                  soundEngine.playTurn(a.choreo.isHalfStep);
                }
              }
              const turnT = (p - 0.4) / 0.38;
              angle = a.startAngle + (a.targetAngle - a.startAngle) * easeInOutQuad(turnT);
            } else {
              angle = a.targetAngle;
            }

            applyLivePCubesRotation(sim.engine, sim.visuals.partGroups, a.axisIdx, a.partIndices, angle);
            sim.robotRig.updateChoreography(a.choreo, p, angle, a.clearanceRadius ?? 2.28);
          } else {
            const eased = a.startAngle !== 0 ? easeOutCubic(p) : easeInOutQuad(p);
            const angle = a.startAngle + (a.targetAngle - a.startAngle) * eased;
            applyLivePCubesRotation(sim.engine, sim.visuals.partGroups, a.axisIdx, a.partIndices, angle);
          }

          if (p >= 1 && !paused) {
            const overflow = Math.max(0, a.elapsedMs - a.durationMs);
            const wasScramble = Boolean(a.isScramble);
            finishActiveAnimImmediately();
            startNextQueued();
            if (wasScramble && overflow > 0.5 && sim.activeAnim?.isScramble) {
              remainingDt = overflow;
              continue;
            }
          }
          break;
        }

        if (sim.robotRig && sim.robotRig.root.visible && !robotDriven) {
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
        ro.disconnect();
        dom.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        dom.removeEventListener('wheel', onWheel);
        dom.removeEventListener('dblclick', onDoubleClick);
        dom.removeEventListener('contextmenu', onContextMenu);

        if (sim.visuals) {
          scene.remove(sim.visuals.root);
          sim.visuals.dispose();
          sim.visuals = null;
        }
        if (sim.robotRig) {
          scene.remove(sim.robotRig.root);
          sim.robotRig.dispose();
          sim.robotRig = null;
        }
        shadowTex.dispose();
        envRT.dispose();
        renderer.dispose();
        if (dom.parentNode === container) container.removeChild(dom);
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
        sim.camTargetDistance = robotHands ? 8.5 : 7.1;
      }
    }, [robotHands, handsStyle, robotSpeed]);

    // Rebuild puzzle engine & visuals when puzzle or style changes
    useEffect(() => {
      const sim = simRef.current;
      const scene = sim.scene;
      if (!scene) return;

      const preserveState = sim.raw === rawPuzzle && sim.engine !== null;
      if (sim.activeAnim) finishActiveAnimImmediately();
      sim.animQueue.length = 0;

      if (sim.visuals) {
        scene.remove(sim.visuals.root);
        sim.visuals.dispose();
        sim.visuals = null;
      }

      sim.raw = rawPuzzle;
      sim.style = style;

      if (!preserveState) {
        sim.solveStack.length = 0;
        sim.autoSolvePaused = false;
        cbRef.current.onRobotSolveProgress?.(null);
        sim.engine = new PCubesEngine(rawPuzzle);
        sim.camTargetDistance = sim.robotHands ? 8.5 : 7.1;
      }

      const visuals = buildPCubesVisuals(sim.engine!, style, { isPreview: false });
      scene.add(visuals.root);
      sim.visuals = visuals;

      if (!preserveState) {
        cbRef.current.onSolvedChange(true);
      }
    }, [rawPuzzle, style]);

    return (
      <div
        ref={containerRef}
        className="viewport-canvas-wrap"
        style={{ cursor: cursorMode }}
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
