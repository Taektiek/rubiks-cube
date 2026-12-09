import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Eye, Layers, Move3d, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react';
import { HandsStyle, Hyper4DConfig } from '../puzzle/types';
import {
  computeScrambleMoveDurationMs,
  SCRAMBLE_SOUND_MIN_INTERVAL_MS,
} from '../puzzle/scrambleTiming';
import {
  Hyper4DEngine,
  Hyper4DMove,
  Mat4,
  Vec4,
  cloneMat4,
  computeAlignmentPlane4D,
  identityMat4,
  makeAxisPlaneRotation4D,
  makePlaneRotation4D,
  mulMat4,
  mulMat4Vec4,
  orthonormalizeMat4,
} from '../puzzle/hyper4dEngine';
import {
  Hyper4DVisuals,
  OuterCellMode,
  createHyper4DVisuals,
  estimate4DMove3DFrame,
  project4Dto3D,
  resolveHyper4DDrag,
  updateHyper4DVisuals,
} from '../puzzle/hyper4dRender';
import { soundEngine } from '../audio/soundEngine';
import {
  DualRobotHandsRig,
  MoveChoreography,
  planArbitraryAxisChoreography,
} from './robotHands';

export interface Hyper4DControllerRef {
  scramble: () => void;
  finishScrambleInstantly: () => void;
  startAutoSolve: () => number;
  togglePauseAutoSolve: () => boolean;
  stopAutoSolve: () => void;
  undoMove: (move: Hyper4DMove) => void;
  redoMove: (move: Hyper4DMove) => void;
  resetPuzzle: () => void;
  resetCamera: () => void;
  orbitBy: (yawRad: number, pitchRad: number) => void;
  isBusy: () => boolean;
}

interface Hyper4DViewportProps {
  config: Hyper4DConfig;
  robotHands: boolean;
  handsStyle?: HandsStyle;
  robotSpeed: number;
  onMoveCommitted: (move: Hyper4DMove, solved: boolean, recordHistory: boolean) => void;
  onScrambleStarted: () => void;
  onScrambleProgress?: (info: { current: number; total: number; phase?: string } | null) => void;
  onScrambleFinished: () => void;
  onRobotSolveProgress?: (info: { current: number; total: number; paused: boolean } | null) => void;
  onSolvedChange: (solved: boolean) => void;
}

interface Queued4DAnim {
  move: Hyper4DMove;
  stickerIds: Set<number>;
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
}

interface View4DAnim {
  startMat: Mat4;
  u: Vec4;
  v: Vec4;
  totalAngle: number;
  elapsedMs: number;
  durationMs: number;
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
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.56);
  const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.42);
  return qYaw.multiply(qPitch).normalize();
}

export const Hyper4DViewport = forwardRef<Hyper4DControllerRef, Hyper4DViewportProps>(
  function Hyper4DViewport(
    {
      config,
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
    const mountRef = useRef<HTMLDivElement | null>(null);
    const engineRef = useRef<Hyper4DEngine>(new Hyper4DEngine(config));
    const visualsRef = useRef<Hyper4DVisuals | null>(null);
    const puzzleRootRef = useRef<THREE.Group | null>(null);
    const robotRigRef = useRef<DualRobotHandsRig | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

    const view4DRef = useRef<Mat4>(identityMat4());
    const view4DAnimRef = useRef<View4DAnim | null>(null);
    const camQuatRef = useRef<THREE.Quaternion>(makeDefaultCameraQuat());
    const camDistRef = useRef<number>(7.1);
    const historyRef = useRef<Hyper4DMove[]>([]);

    const animQueueRef = useRef<Queued4DAnim[]>([]);
    const activeAnimRef = useRef<Queued4DAnim | null>(null);
    const isScramblingRef = useRef(false);
    const isAutoSolvingRef = useRef(false);
    const isAutoSolvePausedRef = useRef(false);

    // Interactive 4D viewing controls
    const [outerCellMode, setOuterCellMode] = useState<OuterCellMode>('hide');
    const [sliceFilter, setSliceFilter] = useState<'outer' | 'inner'>('outer');
    const [drag4DMode, setDrag4DMode] = useState(false);
    const [cellShrink, setCellShrink] = useState(0.76);
    const [stickerShrink, setStickerShrink] = useState(0.84);
    const [projDist, setProjDist] = useState(3.15);
    const [show4DSettings, setShow4DSettings] = useState(false);
    const [hoverHint, setHoverHint] = useState<string | null>(null);
    const [hasInnerLayers, setHasInnerLayers] = useState(true);

    const outerCellModeRef = useRef(outerCellMode);
    const sliceFilterRef = useRef(sliceFilter);
    const drag4DModeRef = useRef(drag4DMode);
    const cellShrinkRef = useRef(cellShrink);
    const stickerShrinkRef = useRef(stickerShrink);
    const projDistRef = useRef(projDist);
    const hoveredStickerIdRef = useRef<number | null>(null);
    const dirtyVisualsRef = useRef(true);
    const cellCycleIndexRef = useRef(0);

    outerCellModeRef.current = outerCellMode;
    sliceFilterRef.current = sliceFilter;
    drag4DModeRef.current = drag4DMode;
    cellShrinkRef.current = cellShrink;
    stickerShrinkRef.current = stickerShrink;
    projDistRef.current = projDist;

    const robotHandsRef = useRef(robotHands);
    const handsStyleRef = useRef<HandsStyle>(handsStyle);
    const robotSpeedRef = useRef(robotSpeed);
    robotHandsRef.current = robotHands;
    handsStyleRef.current = handsStyle;
    robotSpeedRef.current = robotSpeed;

    useEffect(() => {
      if (robotRigRef.current) {
        robotRigRef.current.setStyle(handsStyle);
      }
    }, [handsStyle]);

    const callbacksRef = useRef({
      onMoveCommitted,
      onScrambleStarted,
      onScrambleProgress,
      onScrambleFinished,
      onRobotSolveProgress,
      onSolvedChange,
    });
    callbacksRef.current = {
      onMoveCommitted,
      onScrambleStarted,
      onScrambleProgress,
      onScrambleFinished,
      onRobotSolveProgress,
      onSolvedChange,
    };

    const dragStateRef = useRef<{
      pointerId: number;
      mode: 'orbit3d' | 'rotate4d' | 'sticker-pending' | 'sticker-twist';
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
      stickerId?: number;
      resolved?: {
        axisIdx: number;
        layerIdx: number;
        planeIdx: number;
        sign: 1 | -1;
        stepAngle: number;
        screenTangent: THREE.Vector2;
      };
      stickerIds?: Set<number>;
      liveAngle: number;
    } | null>(null);

    // Mark visuals dirty whenever any 4D view slider changes
    useEffect(() => {
      dirtyVisualsRef.current = true;
    }, [outerCellMode, cellShrink, stickerShrink, projDist]);

    // Helper: smoothly rotate a 4D cell normal into the -W inner center!
    const centerCellNormal4D = useCallback((worldCellNormal: Vec4) => {
      const viewNorm = mulMat4Vec4(view4DRef.current, worldCellNormal);
      const target: Vec4 = [0, 0, 0, -1];
      const plane = computeAlignmentPlane4D(viewNorm, target);
      if (!plane) return;
      view4DAnimRef.current = {
        startMat: cloneMat4(view4DRef.current),
        u: plane.u,
        v: plane.v,
        totalAngle: plane.angle,
        elapsedMs: 0,
        durationMs: 420,
      };
    }, []);

    // Helper: cycle through the puzzle's cells and glide the next one into the center
    const cycleNextCellToCenter = useCallback(() => {
      const engine = engineRef.current;
      // Gather unique current cell normals
      const cellNormals: Vec4[] = [];
      const seen = new Set<number>();
      for (const st of engine.stickers) {
        if (seen.has(st.cellIndex)) continue;
        seen.add(st.cellIndex);
        cellNormals.push(st.currentCellNormal);
      }
      if (cellNormals.length === 0) return;
      cellCycleIndexRef.current = (cellCycleIndexRef.current + 1) % cellNormals.length;
      centerCellNormal4D(cellNormals[cellCycleIndexRef.current]);
    }, [centerCellNormal4D]);

    const buildChoreoFor4DMove = useCallback((move: Hyper4DMove, ids: Set<number>): MoveChoreography => {
      const engine = engineRef.current;
      const v4 = view4DRef.current;
      const pd = projDistRef.current;
      const cs = cellShrinkRef.current;
      const { center, axis3D } = estimate4DMove3DFrame(
        engine,
        move.axisIdx,
        move.layerIdx,
        move.planeIdx,
        v4,
        pd,
        cs,
      );

      const movingVerts: THREE.Vector3[] = [];
      const stayVerts: THREE.Vector3[] = [];
      const tmp = new THREE.Vector3();

      for (const st of engine.stickers) {
        const vn = mulMat4Vec4(v4, st.currentCellNormal);
        if (vn[3] > 0.72) continue;
        const sh: Vec4 = [
          st.currentCellCenter[0] + cs * (st.currentCentroid[0] - st.currentCellCenter[0]),
          st.currentCellCenter[1] + cs * (st.currentCentroid[1] - st.currentCellCenter[1]),
          st.currentCellCenter[2] + cs * (st.currentCentroid[2] - st.currentCellCenter[2]),
          st.currentCellCenter[3] + cs * (st.currentCentroid[3] - st.currentCellCenter[3]),
        ];
        project4Dto3D(mulMat4Vec4(v4, sh), pd, tmp);
        if (ids.has(st.id)) movingVerts.push(tmp.clone());
        else stayVerts.push(tmp.clone());
      }

      if (movingVerts.length === 0) {
        movingVerts.push(
          center.clone().add(new THREE.Vector3(0.45, 0, 0)),
          center.clone().add(new THREE.Vector3(-0.45, 0, 0)),
          center.clone().add(new THREE.Vector3(0, 0.45, 0)),
        );
      }
      if (stayVerts.length === 0) {
        stayVerts.push(
          new THREE.Vector3(0.9, 0.9, 0.9),
          new THREE.Vector3(-0.9, -0.9, -0.9),
        );
      }

      return planArbitraryAxisChoreography(center, axis3D, move.angle, movingVerts, stayVerts);
    }, []);

    // Rebuild 4D puzzle when config changes
    const configKey = JSON.stringify(config);
    useEffect(() => {
      const engine = new Hyper4DEngine(config);
      engineRef.current = engine;
      historyRef.current = [];
      animQueueRef.current = [];
      activeAnimRef.current = null;
      isScramblingRef.current = false;
      isAutoSolvingRef.current = false;
      isAutoSolvePausedRef.current = false;
      hoveredStickerIdRef.current = null;
      view4DRef.current = identityMat4();
      view4DAnimRef.current = null;
      cellCycleIndexRef.current = 0;

      const hasInner = engine.axes.some((ax) => ax.cuts.length >= 2);
      setHasInnerLayers(hasInner);
      setSliceFilter('outer');
      setOuterCellMode('hide');

      const root = puzzleRootRef.current;
      if (root) {
        if (visualsRef.current) {
          root.remove(visualsRef.current.group);
          visualsRef.current.dispose();
        }
        const visuals = createHyper4DVisuals(engine);
        visualsRef.current = visuals;
        root.add(visuals.group);
        dirtyVisualsRef.current = true;
      }

      if (robotRigRef.current) {
        robotRigRef.current.snapshotStartPoses();
      }
      callbacksRef.current.onScrambleProgress?.(null);
      callbacksRef.current.onRobotSolveProgress?.(null);
      callbacksRef.current.onSolvedChange(true);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [configKey]);

    // Mount Three.js Studio Scene + Animation Loop
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const scene = new THREE.Scene();

      const camera = new THREE.PerspectiveCamera(
        38,
        Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
        0.1,
        100,
      );
      camera.position.set(0, 0, camDistRef.current);
      cameraRef.current = camera;

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      container.appendChild(renderer.domElement);

      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;

      // Studio lighting
      scene.add(new THREE.AmbientLight(0xdbeafe, 0.52));
      const keyLight = new THREE.DirectionalLight(0xffffff, 1.55);
      keyLight.position.set(5.5, 7.5, 6.5);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xa5b4fc, 0.65);
      fillLight.position.set(-6, -3, 5);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
      rimLight.position.set(0, 6, -7);
      scene.add(rimLight);

      // Puzzle root (3D trackball orbit)
      const puzzleRoot = new THREE.Group();
      puzzleRoot.quaternion.copy(camQuatRef.current);
      scene.add(puzzleRoot);
      puzzleRootRef.current = puzzleRoot;

      const visuals = createHyper4DVisuals(engineRef.current);
      visualsRef.current = visuals;
      puzzleRoot.add(visuals.group);
      dirtyVisualsRef.current = true;

      // Dual Robot / Human Hands Rig
      const robotRig = new DualRobotHandsRig(handsStyleRef.current);
      robotRig.root.visible = robotHandsRef.current;
      puzzleRoot.add(robotRig.root);
      robotRigRef.current = robotRig;

      const raycaster = new THREE.Raycaster();
      const pointerNDC = new THREE.Vector2();

      const pickStickerAt = (clientX: number, clientY: number): number | null => {
        const vis = visualsRef.current;
        if (!vis) return null;
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNDC, camera);
        const hits = raycaster.intersectObject(vis.solidMesh, false);
        if (hits.length === 0) return null;
        const fIdx = hits[0].faceIndex;
        if (fIdx == null || fIdx < 0 || fIdx >= vis.triToStickerId.length) return null;
        const stId = vis.triToStickerId[fIdx];
        return stId >= 0 ? stId : null;
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button === 1) return;
        renderer.domElement.setPointerCapture(e.pointerId);

        const is4DRot = e.button === 2 || e.shiftKey || drag4DModeRef.current;
        if (is4DRot) {
          view4DAnimRef.current = null;
          dragStateRef.current = {
            pointerId: e.pointerId,
            mode: 'rotate4d',
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY,
            liveAngle: 0,
          };
          return;
        }

        // Only allow sticker twisting when idle
        if (!activeAnimRef.current && animQueueRef.current.length === 0) {
          const stId = pickStickerAt(e.clientX, e.clientY);
          if (stId !== null) {
            dragStateRef.current = {
              pointerId: e.pointerId,
              mode: 'sticker-pending',
              startX: e.clientX,
              startY: e.clientY,
              lastX: e.clientX,
              lastY: e.clientY,
              stickerId: stId,
              liveAngle: 0,
            };
            return;
          }
        }

        dragStateRef.current = {
          pointerId: e.pointerId,
          mode: 'orbit3d',
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          liveAngle: 0,
        };
      };

      const onPointerMove = (e: PointerEvent) => {
        const drag = dragStateRef.current;
        if (!drag) {
          // Hover highlight when idle
          if (!activeAnimRef.current && !isScramblingRef.current && !isAutoSolvingRef.current) {
            const stId = pickStickerAt(e.clientX, e.clientY);
            if (stId !== hoveredStickerIdRef.current) {
              hoveredStickerIdRef.current = stId;
              dirtyVisualsRef.current = true;
              if (stId !== null) {
                const st = engineRef.current.stickers[stId];
                setHoverHint(
                  st
                    ? `Cell ${st.cellName} · Drag to twist in 4D · Double-click to center`
                    : null,
                );
              } else {
                setHoverHint(null);
              }
            }
          }
          return;
        }

        if (drag.pointerId !== e.pointerId) return;

        if (drag.mode === 'orbit3d') {
          const dx = e.clientX - drag.lastX;
          const dy = e.clientY - drag.lastY;
          drag.lastX = e.clientX;
          drag.lastY = e.clientY;
          const qY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx * 0.0075);
          const qX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy * 0.0075);
          camQuatRef.current.premultiply(qY).premultiply(qX).normalize();
          puzzleRoot.quaternion.copy(camQuatRef.current);
          return;
        }

        if (drag.mode === 'rotate4d') {
          const dx = e.clientX - drag.lastX;
          const dy = e.clientY - drag.lastY;
          drag.lastX = e.clientX;
          drag.lastY = e.clientY;
          // Rotate smoothly in XW (horizontal drag) and YW (vertical drag) 4D planes!
          const rXW = makeAxisPlaneRotation4D(0, 3, dx * 0.008);
          const rYW = makeAxisPlaneRotation4D(1, 3, -dy * 0.008);
          view4DRef.current = orthonormalizeMat4(mulMat4(rYW, mulMat4(rXW, view4DRef.current)));
          dirtyVisualsRef.current = true;
          return;
        }

        if (drag.mode === 'sticker-pending' && drag.stickerId !== undefined) {
          const dx = e.clientX - drag.startX;
          const dy = e.clientY - drag.startY;
          const dist = Math.hypot(dx, dy);
          if (dist < 10) return;

          const dir = new THREE.Vector2(dx / dist, dy / dist);
          const res = resolveHyper4DDrag(
            engineRef.current,
            drag.stickerId,
            dir,
            camera,
            puzzleRoot.quaternion,
            view4DRef.current,
            projDistRef.current,
            cellShrinkRef.current,
            sliceFilterRef.current,
          );
          if (!res) {
            drag.mode = 'orbit3d';
            drag.lastX = e.clientX;
            drag.lastY = e.clientY;
            return;
          }

          drag.mode = 'sticker-twist';
          drag.resolved = res;
          drag.stickerIds = engineRef.current.getLayerStickerIds(res.axisIdx, res.layerIdx);
          hoveredStickerIdRef.current = null;
          setHoverHint(null);
        }

        if (drag.mode === 'sticker-twist' && drag.resolved) {
          const totalDx = e.clientX - drag.startX;
          const totalDy = e.clientY - drag.startY;
          const along = totalDx * drag.resolved.screenTangent.x + totalDy * drag.resolved.screenTangent.y;
          const maxAngle = drag.resolved.stepAngle * 1.45;
          drag.liveAngle = Math.max(-maxAngle, Math.min(maxAngle, along * 0.011));
          dirtyVisualsRef.current = true;
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        const drag = dragStateRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        dragStateRef.current = null;
        try {
          renderer.domElement.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }

        if (drag.mode === 'sticker-twist' && drag.resolved && drag.stickerIds) {
          const { axisIdx, layerIdx, planeIdx, stepAngle } = drag.resolved;
          const live = drag.liveAngle;
          const threshold = stepAngle * 0.24;
          const steps =
            Math.abs(live) >= threshold
              ? Math.max(-2, Math.min(2, Math.round(live / stepAngle) || (live > 0 ? 1 : -1)))
              : 0;
          const move = engineRef.current.makeMove(axisIdx, layerIdx, planeIdx, steps || 1);

          activeAnimRef.current = {
            move,
            stickerIds: drag.stickerIds,
            startAngle: live,
            targetAngle: steps === 0 ? 0 : steps * stepAngle,
            elapsedMs: 0,
            durationMs: 165,
            recordHistory: steps !== 0,
            silent: false,
            isCancel: steps === 0,
            useRobot: false,
          };
          dirtyVisualsRef.current = true;
        }
      };

      const onDoubleClick = (e: MouseEvent) => {
        if (activeAnimRef.current || animQueueRef.current.length > 0) return;
        const stId = pickStickerAt(e.clientX, e.clientY);
        if (stId === null) return;
        const st = engineRef.current.stickers[stId];
        if (!st) return;
        centerCellNormal4D(st.currentCellNormal);
      };

      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        if (e.shiftKey) {
          // Shift+wheel rotates in the ZW 4D plane!
          view4DAnimRef.current = null;
          const rZW = makeAxisPlaneRotation4D(2, 3, e.deltaY * 0.0022);
          view4DRef.current = orthonormalizeMat4(mulMat4(rZW, view4DRef.current));
          dirtyVisualsRef.current = true;
          return;
        }
        camDistRef.current = Math.max(4.4, Math.min(13.5, camDistRef.current + e.deltaY * 0.0045));
        camera.position.set(0, 0, camDistRef.current);
      };

      const onContextMenu = (e: MouseEvent) => e.preventDefault();

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('dblclick', onDoubleClick);
      renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
      renderer.domElement.addEventListener('contextmenu', onContextMenu);

      const resizeObs = new ResizeObserver(() => {
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      resizeObs.observe(container);

      let rafId = 0;
      let lastTime = performance.now();
      let lastScrambleSoundMs = 0;

      const animate = (now: number) => {
        rafId = requestAnimationFrame(animate);
        const dtMs = Math.min(50, Math.max(0, now - lastTime));
        lastTime = now;

        const engine = engineRef.current;
        const vis = visualsRef.current;
        const rig = robotRigRef.current;

        // 1. Advance smooth geodesic 4D cell-centering animation
        if (view4DAnimRef.current) {
          const va = view4DAnimRef.current;
          va.elapsedMs += dtMs;
          const t = Math.min(1, va.elapsedMs / va.durationMs);
          const eased = easeInOutQuad(t);
          const rot = makePlaneRotation4D(va.u, va.v, va.totalAngle * eased);
          view4DRef.current = orthonormalizeMat4(mulMat4(rot, va.startMat));
          dirtyVisualsRef.current = true;
          if (t >= 1) {
            view4DAnimRef.current = null;
          }
        }

        // 2 & 3. Pop and advance active 4D animation (with carry-over for constant-time long scrambles!)
        let activeTwist: { stickerIds: Set<number>; rotMat: Mat4 } | null = null;
        let remainingDt = dtMs;
        let stepSafety = 0;

        while (stepSafety++ < 8) {
          if (!activeAnimRef.current && animQueueRef.current.length > 0) {
            if (isAutoSolvingRef.current && isAutoSolvePausedRef.current) {
              break;
            }
            const next = animQueueRef.current.shift()!;
            next.stickerIds = engine.getLayerStickerIds(next.move.axisIdx, next.move.layerIdx);
            if (next.useRobot) {
              robotRigRef.current?.snapshotStartPoses();
              next.choreo = buildChoreoFor4DMove(next.move, next.stickerIds);
            }
            activeAnimRef.current = next;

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
          }

          const active = activeAnimRef.current;
          if (!active) break;

          const speedMult =
            active.isAutoSolve || active.isScramble ? robotSpeedRef.current : 1;
          const paused = active.isAutoSolve && isAutoSolvePausedRef.current;
          if (!paused) {
            active.elapsedMs += remainingDt * speedMult;
          }

          const rawT = Math.min(1, active.elapsedMs / Math.max(1, active.durationMs));
          const plane = engine.axes[active.move.axisIdx].planes[active.move.planeIdx];
          let currentAngle = active.startAngle;

          if (active.useRobot && active.choreo && rig) {
            rig.root.visible = robotHandsRef.current;
            let angle = active.startAngle;
            if (rawT < 0.4) {
              angle = active.startAngle;
            } else if (rawT < 0.78) {
              if (!active.turnSoundPlayed) {
                active.turnSoundPlayed = true;
                if (
                  !active.silent &&
                  (!active.isScramble || now - lastScrambleSoundMs >= SCRAMBLE_SOUND_MIN_INTERVAL_MS)
                ) {
                  if (active.isScramble) lastScrambleSoundMs = now;
                  soundEngine.playTurn(active.choreo.isHalfStep);
                }
              }
              const turnT = (rawT - 0.4) / 0.38;
              angle = active.startAngle + (active.targetAngle - active.startAngle) * easeInOutQuad(turnT);
            } else {
              angle = active.targetAngle;
            }
            currentAngle = angle;
            rig.updateChoreography(active.choreo, rawT, angle, 2.28);
          } else {
            const eased = active.isScramble ? easeInOutQuad(rawT) : easeOutCubic(rawT);
            currentAngle = active.startAngle + (active.targetAngle - active.startAngle) * eased;
            if (!active.turnSoundPlayed && rawT > 0.08) {
              active.turnSoundPlayed = true;
              if (
                !active.silent &&
                (!active.isScramble || now - lastScrambleSoundMs >= SCRAMBLE_SOUND_MIN_INTERVAL_MS)
              ) {
                if (active.isScramble) lastScrambleSoundMs = now;
                soundEngine.playTurn(false);
              }
            }
          }

          activeTwist = {
            stickerIds: active.stickerIds,
            rotMat: makePlaneRotation4D(plane.u, plane.v, currentAngle),
          };
          dirtyVisualsRef.current = true;

          if (rawT >= 1) {
            const overflowRealMs = Math.max(0, (active.elapsedMs - active.durationMs) / Math.max(0.25, speedMult));
            const wasScramble = Boolean(active.isScramble);
            activeAnimRef.current = null;
            activeTwist = null;

            if (!active.isCancel) {
              engine.applyMove(active.move);
              if (active.recordHistory) {
                historyRef.current.push(active.move);
              }
              const solved = engine.isSolved();
              callbacksRef.current.onMoveCommitted(active.move, solved, active.recordHistory);
              callbacksRef.current.onSolvedChange(solved);

              if (solved && !active.isScramble && !active.silent) {
                soundEngine.playSolved();
              }
            }

            if (active.isLastScrambleMove) {
              isScramblingRef.current = false;
              callbacksRef.current.onScrambleProgress?.(null);
              callbacksRef.current.onScrambleFinished();
            }

            if (active.isAutoSolve && animQueueRef.current.length === 0) {
              isAutoSolvingRef.current = false;
              isAutoSolvePausedRef.current = false;
              callbacksRef.current.onRobotSolveProgress?.(null);
            }
            dirtyVisualsRef.current = true;

            if (wasScramble && overflowRealMs > 0.5 && animQueueRef.current[0]?.isScramble) {
              remainingDt = overflowRealMs;
              continue;
            }
          }
          break;
        }

        if (activeTwist) {
          // handled above
        } else if (
          dragStateRef.current?.mode === 'sticker-twist' &&
          dragStateRef.current.resolved &&
          dragStateRef.current.stickerIds
        ) {
          const { axisIdx, planeIdx } = dragStateRef.current.resolved;
          const plane = engine.axes[axisIdx].planes[planeIdx];
          activeTwist = {
            stickerIds: dragStateRef.current.stickerIds,
            rotMat: makePlaneRotation4D(plane.u, plane.v, dragStateRef.current.liveAngle),
          };
        } else if (rig) {
          rig.root.visible = robotHandsRef.current;
          if (robotHandsRef.current) {
            const userInteracting =
              dragStateRef.current?.mode === 'sticker-twist' ||
              dragStateRef.current?.mode === 'sticker-pending';
            rig.updateIdle(now, dtMs, userInteracting);
          }
        }

        // 4. Re-project 4D -> 3D only when needed (60 FPS smooth when moving, 0% CPU when still!)
        if (vis && dirtyVisualsRef.current) {
          dirtyVisualsRef.current = false;
          updateHyper4DVisuals(vis, engine, {
            view4D: view4DRef.current,
            projDist: projDistRef.current,
            cellShrink: cellShrinkRef.current,
            stickerShrink: stickerShrinkRef.current,
            outerCellMode: outerCellModeRef.current,
            activeTwist,
            hoveredStickerId: hoveredStickerIdRef.current,
          });
        }

        renderer.render(scene, camera);
      };

      rafId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(rafId);
        resizeObs.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('dblclick', onDoubleClick);
        renderer.domElement.removeEventListener('wheel', onWheel);
        renderer.domElement.removeEventListener('contextmenu', onContextMenu);
        visualsRef.current?.dispose();
        visualsRef.current = null;
        robotRig.dispose();
        robotRigRef.current = null;
        envTex.dispose();
        pmrem.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
    }, [buildChoreoFor4DMove, centerCellNormal4D]);

    // Imperative controller matching Cubix's unified App API
    useImperativeHandle(
      ref,
      () => ({
        scramble: () => {
          if (activeAnimRef.current || animQueueRef.current.length > 0) return;
          const engine = engineRef.current;
          const moves = engine.generateScramble();
          if (moves.length === 0) return;

          isScramblingRef.current = true;
          isAutoSolvingRef.current = false;
          isAutoSolvePausedRef.current = false;
          callbacksRef.current.onScrambleStarted();

          const useRobot = robotHandsRef.current;
          const total = moves.length;
          // Duration is at 1x speed since the 4D loop multiplies elapsedMs by robotSpeedRef.current
          const perMoveMs = computeScrambleMoveDurationMs(total, 1, { hasHands: useRobot });
          moves.forEach((m, idx) => {
            animQueueRef.current.push({
              move: m,
              stickerIds: new Set<number>(),
              startAngle: 0,
              targetAngle: m.angle,
              elapsedMs: 0,
              durationMs: perMoveMs,
              recordHistory: true,
              silent: false,
              isScramble: true,
              isLastScrambleMove: idx === total - 1,
              scrambleIndex: idx + 1,
              scrambleTotal: total,
              phaseLabel: m.phaseLabel,
              useRobot,
            });
          });
        },

        finishScrambleInstantly: () => {
          if (!isScramblingRef.current) return;
          const engine = engineRef.current;
          const pending: Hyper4DMove[] = [];
          if (activeAnimRef.current?.isScramble) {
            pending.push(activeAnimRef.current.move);
            activeAnimRef.current = null;
          }
          while (animQueueRef.current.length > 0) {
            const q = animQueueRef.current.shift()!;
            if (q.isScramble) pending.push(q.move);
          }
          for (const m of pending) {
            engine.applyMove(m);
            historyRef.current.push(m);
            callbacksRef.current.onMoveCommitted(m, engine.isSolved(), true);
          }
          isScramblingRef.current = false;
          robotRigRef.current?.snapshotStartPoses();
          dirtyVisualsRef.current = true;
          callbacksRef.current.onScrambleProgress?.(null);
          callbacksRef.current.onSolvedChange(engine.isSolved());
          callbacksRef.current.onScrambleFinished();
        },

        startAutoSolve: () => {
          if (isScramblingRef.current || activeAnimRef.current || animQueueRef.current.length > 0) {
            return 0;
          }
          const engine = engineRef.current;
          if (engine.isSolved()) return 0;

          const solveMoves = engine.computeSolveMoves(historyRef.current);
          if (solveMoves.length === 0) return 0;

          isAutoSolvingRef.current = true;
          isAutoSolvePausedRef.current = false;
          const useRobot = robotHandsRef.current;
          const total = solveMoves.length;

          solveMoves.forEach((m, idx) => {
            animQueueRef.current.push({
              move: m,
              stickerIds: new Set<number>(),
              startAngle: 0,
              targetAngle: m.angle,
              elapsedMs: 0,
              durationMs: useRobot ? 860 : 210,
              recordHistory: false,
              silent: false,
              isAutoSolve: true,
              solveIndex: idx + 1,
              solveTotal: total,
              useRobot,
            });
          });
          // Clear history after queueing solve so subsequent solves start clean if completed
          historyRef.current = [];
          return total;
        },

        togglePauseAutoSolve: () => {
          if (!isAutoSolvingRef.current) return false;
          isAutoSolvePausedRef.current = !isAutoSolvePausedRef.current;
          const active = activeAnimRef.current;
          if (active?.isAutoSolve && active.solveIndex && active.solveTotal) {
            callbacksRef.current.onRobotSolveProgress?.({
              current: active.solveIndex,
              total: active.solveTotal,
              paused: isAutoSolvePausedRef.current,
            });
          }
          return isAutoSolvePausedRef.current;
        },

        stopAutoSolve: () => {
          if (!isAutoSolvingRef.current) return;
          // Preserve remaining unplayed solve moves as inverted history so the user can resume solving later!
          const remaining: Hyper4DMove[] = [];
          if (activeAnimRef.current?.isAutoSolve) {
            remaining.push(activeAnimRef.current.move);
            activeAnimRef.current = null;
          }
          while (animQueueRef.current.length > 0) {
            const q = animQueueRef.current.shift()!;
            if (q.isAutoSolve) remaining.push(q.move);
          }
          // Rebuild history from remaining inverse moves
          const engine = engineRef.current;
          historyRef.current = remaining.reverse().map((m) => engine.invertMove(m));
          isAutoSolvingRef.current = false;
          isAutoSolvePausedRef.current = false;
          robotRigRef.current?.snapshotStartPoses();
          dirtyVisualsRef.current = true;
          callbacksRef.current.onRobotSolveProgress?.(null);
        },

        undoMove: (move: Hyper4DMove) => {
          if (activeAnimRef.current || animQueueRef.current.length > 0) return;
          const engine = engineRef.current;
          const inv = engine.invertMove(move);
          historyRef.current.pop();
          animQueueRef.current.push({
            move: inv,
            stickerIds: new Set<number>(),
            startAngle: 0,
            targetAngle: inv.angle,
            elapsedMs: 0,
            durationMs: 185,
            recordHistory: false,
            silent: false,
            useRobot: false,
          });
        },

        redoMove: (move: Hyper4DMove) => {
          if (activeAnimRef.current || animQueueRef.current.length > 0) return;
          historyRef.current.push(move);
          animQueueRef.current.push({
            move,
            stickerIds: new Set<number>(),
            startAngle: 0,
            targetAngle: move.angle,
            elapsedMs: 0,
            durationMs: 185,
            recordHistory: false,
            silent: false,
            useRobot: false,
          });
        },

        resetPuzzle: () => {
          animQueueRef.current = [];
          activeAnimRef.current = null;
          isScramblingRef.current = false;
          isAutoSolvingRef.current = false;
          isAutoSolvePausedRef.current = false;
          historyRef.current = [];
          engineRef.current.reset();
          robotRigRef.current?.snapshotStartPoses();
          dirtyVisualsRef.current = true;
          callbacksRef.current.onScrambleProgress?.(null);
          callbacksRef.current.onRobotSolveProgress?.(null);
          callbacksRef.current.onSolvedChange(true);
        },

        resetCamera: () => {
          camQuatRef.current = makeDefaultCameraQuat();
          camDistRef.current = 7.1;
          if (puzzleRootRef.current) puzzleRootRef.current.quaternion.copy(camQuatRef.current);
          if (cameraRef.current) cameraRef.current.position.set(0, 0, camDistRef.current);
          view4DRef.current = identityMat4();
          view4DAnimRef.current = null;
          dirtyVisualsRef.current = true;
        },

        orbitBy: (yawRad: number, pitchRad: number) => {
          const qY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
          const qX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitchRad);
          camQuatRef.current.premultiply(qY).premultiply(qX).normalize();
          if (puzzleRootRef.current) puzzleRootRef.current.quaternion.copy(camQuatRef.current);
        },

        isBusy: () =>
          isScramblingRef.current ||
          isAutoSolvingRef.current ||
          !!activeAnimRef.current ||
          animQueueRef.current.length > 0,
      }),
      [],
    );

    const cycleOuterCellMode = () => {
      setOuterCellMode((m) => (m === 'hide' ? 'ghost' : m === 'ghost' ? 'show' : 'hide'));
    };

    return (
      <div className="viewport-canvas-wrap" style={{ position: 'relative', width: '100%', height: '100%' }}>
        <div ref={mountRef} style={{ width: '100%', height: '100%' }} />

        {/* Subtle hover cue */}
        {hoverHint && (
          <div className="hyper4d-hover-cue">{hoverHint}</div>
        )}

        {/* Compact floating 4D Controls Pill (bottom-left above dock — never overlaps top HUD or puzzle) */}
        <div className="hyper4d-controls-bar">
          {hasInnerLayers && (
            <button
              type="button"
              className={`hyper4d-pill-btn ${sliceFilter === 'inner' ? 'active' : ''}`}
              onClick={() => setSliceFilter((s) => (s === 'outer' ? 'inner' : 'outer'))}
              title="Toggle between twisting outer 4D cells vs inner middle slices"
            >
              <Layers size={13} />
              <span>{sliceFilter === 'outer' ? 'Outer Cell' : 'Inner Slice'}</span>
            </button>
          )}

          <button
            type="button"
            className={`hyper4d-pill-btn ${drag4DMode ? 'active' : ''}`}
            onClick={() => setDrag4DMode((v) => !v)}
            title="When active, left-drag rotates through the 4th dimension (XW / YW). Or right-drag / Shift+drag anytime!"
          >
            <Move3d size={13} />
            <span>{drag4DMode ? '4D Drag ON' : '4D Rotate'}</span>
          </button>

          <button
            type="button"
            className="hyper4d-pill-btn"
            onClick={cycleNextCellToCenter}
            title="Smoothly roll the next 4D cell into the center"
          >
            <Sparkles size={13} />
            <span>Next Cell</span>
          </button>

          <button
            type="button"
            className={`hyper4d-pill-btn ${outerCellMode !== 'hide' ? 'active' : ''}`}
            onClick={cycleOuterCellMode}
            title="Cycle outer +W cell visibility (Hide / Ghost / Show)"
          >
            <Eye size={13} />
            <span>
              {config.family === 'tesseract' || config.family === 'hypercuboid' ? '8th' : 'Outer'}:{' '}
              {outerCellMode === 'hide'
                ? 'Hide'
                : outerCellMode === 'ghost'
                  ? 'Ghost'
                  : 'Show'}
            </span>
          </button>

          <button
            type="button"
            className={`hyper4d-pill-btn ${show4DSettings ? 'active' : ''}`}
            onClick={() => setShow4DSettings((v) => !v)}
            title="Adjust 4D projection depth, cell spacing, and sticker shrink"
          >
            <SlidersHorizontal size={13} />
          </button>
        </div>

        {/* Compact 4D Projection Settings Popover */}
        {show4DSettings && (
          <div className="hyper4d-settings-popover">
            <div className="hyper4d-settings-header">
              <span>4D Projection</span>
              <button
                type="button"
                className="hyper4d-mini-reset"
                onClick={() => {
                  setCellShrink(0.76);
                  setStickerShrink(0.84);
                  setProjDist(3.15);
                  view4DRef.current = identityMat4();
                  view4DAnimRef.current = null;
                  dirtyVisualsRef.current = true;
                }}
              >
                <RefreshCw size={11} /> Reset 4D
              </button>
            </div>
            <label className="hyper4d-slider-row">
              <span>Cell Scale <em>{Math.round(cellShrink * 100)}%</em></span>
              <input
                type="range"
                min={0.54}
                max={0.94}
                step={0.02}
                value={cellShrink}
                onChange={(e) => setCellShrink(Number(e.target.value))}
              />
            </label>
            <label className="hyper4d-slider-row">
              <span>Sticker Size <em>{Math.round(stickerShrink * 100)}%</em></span>
              <input
                type="range"
                min={0.58}
                max={0.96}
                step={0.02}
                value={stickerShrink}
                onChange={(e) => setStickerShrink(Number(e.target.value))}
              />
            </label>
            <label className="hyper4d-slider-row">
              <span>4D Perspective <em>{projDist.toFixed(2)}</em></span>
              <input
                type="range"
                min={2.35}
                max={4.6}
                step={0.05}
                value={projDist}
                onChange={(e) => setProjDist(Number(e.target.value))}
              />
            </label>
            <div className="hyper4d-settings-tip">
              Left-drag sticker: 4D twist · Right/Shift-drag: 4D W-rotate · Double-click cell: center
            </div>
          </div>
        )}
      </div>
    );
  },
);
