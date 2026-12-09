import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Compass, Disc, Hash, RefreshCw } from 'lucide-react';
import { MagicTilePresetId } from '../puzzle/types';
import {
  computeScrambleMoveDurationMs,
  SCRAMBLE_SOUND_MIN_INTERVAL_MS,
} from '../puzzle/scrambleTiming';
import {
  C2,
  MOBIUS_ID,
  MagicTileEngine,
  MagicTileMove,
  Mobius,
  VisibleHyperTile,
  cAbs,
  cSub,
  mobiusApply,
  mobiusInv,
  mobiusMul,
  mobiusTranslate,
} from '../puzzle/magicTileEngine';
import {
  CanonicalTileTemplate,
  MagicTileProjection,
  buildCanonicalTileTemplate,
  fromDisplayDisk,
  pickMagicTileAt,
  renderMagicTileCanvas,
} from '../puzzle/magicTileRender';
import { soundEngine } from '../audio/soundEngine';

export interface MagicTileControllerRef {
  scramble: () => void;
  finishScrambleInstantly: () => void;
  startAutoSolve: () => number;
  togglePauseAutoSolve: () => boolean;
  stopAutoSolve: () => void;
  undoMove: (move: MagicTileMove) => void;
  redoMove: (move: MagicTileMove) => void;
  resetPuzzle: () => void;
  resetCamera: () => void;
  orbitBy: (yawRad: number, pitchRad: number) => void;
  isBusy: () => boolean;
}

interface MagicTileViewportProps {
  presetId: MagicTilePresetId;
  robotSpeed: number;
  onMoveCommitted: (move: MagicTileMove, solved: boolean, recordHistory: boolean) => void;
  onScrambleStarted: () => void;
  onScrambleProgress?: (info: { current: number; total: number; phase?: string } | null) => void;
  onScrambleFinished: () => void;
  onRobotSolveProgress?: (info: { current: number; total: number; paused: boolean } | null) => void;
  onSolvedChange: (solved: boolean) => void;
}

interface QueuedMagicAnim {
  move: MagicTileMove;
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
  soundPlayed?: boolean;
}

interface PanAnim {
  isHyp: boolean;
  startMob: Mobius;
  targetShift: C2; // hyperbolic translation vector in current view space
  startPanX: number;
  startPanY: number;
  endPanX: number;
  endPanY: number;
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

export const MagicTileViewport = forwardRef<MagicTileControllerRef, MagicTileViewportProps>(
  function MagicTileViewport(
    {
      presetId,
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
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const engineRef = useRef<MagicTileEngine>(new MagicTileEngine(presetId));
    const templateRef = useRef<CanonicalTileTemplate>(buildCanonicalTileTemplate(engineRef.current));
    const coverRef = useRef<VisibleHyperTile[]>(engineRef.current.buildCover(0.982, 240, 0, 0));

    const viewMobiusRef = useRef<Mobius>(MOBIUS_ID);
    const eucPanRef = useRef<{ x: number; y: number; scale: number }>({ x: 0, y: 0, scale: 1 });
    const panAnimRef = useRef<PanAnim | null>(null);
    const historyRef = useRef<MagicTileMove[]>([]);

    const animQueueRef = useRef<QueuedMagicAnim[]>([]);
    const activeAnimRef = useRef<QueuedMagicAnim | null>(null);
    const isScramblingRef = useRef(false);
    const isAutoSolvingRef = useRef(false);
    const isAutoSolvePausedRef = useRef(false);
    const dirtyRef = useRef(true);

    const [projection, setProjection] = useState<MagicTileProjection>('poincare');
    const [showLabels, setShowLabels] = useState(false);
    const [hoverHint, setHoverHint] = useState<string | null>(null);

    const projectionRef = useRef(projection);
    const showLabelsRef = useRef(showLabels);
    const hoveredFaceRef = useRef<number | null>(null);
    const robotSpeedRef = useRef(robotSpeed);
    projectionRef.current = projection;
    showLabelsRef.current = showLabels;
    robotSpeedRef.current = robotSpeed;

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

    useEffect(() => {
      dirtyRef.current = true;
    }, [projection, showLabels]);

    // Re-anchor hyperbolic cover onto whichever tile is currently closest to the disk center z = 0
    // so the user can pan INFINITELY far across H² with crystal-clear resolution!
    const maybeReanchorHyperbolic = useCallback(() => {
      const engine = engineRef.current;
      if (engine.preset.geometry !== 'hyperbolic') return;
      const cover = coverRef.current;
      if (cover.length === 0) return;

      const vm = viewMobiusRef.current;
      let closest = cover[0];
      let bestDist = cAbs(mobiusApply(mobiusMul(vm, closest.mobius), { re: 0, im: 0 }));

      for (let i = 1; i < Math.min(cover.length, 40); i++) {
        const t = cover[i];
        const d = cAbs(mobiusApply(mobiusMul(vm, t.mobius), { re: 0, im: 0 }));
        if (d < bestDist) {
          bestDist = d;
          closest = t;
        }
      }

      if (closest.id !== 0) {
        viewMobiusRef.current = mobiusMul(vm, closest.mobius);
        coverRef.current = engine.buildHyperbolicCover(0.982, 240, closest.face, closest.edgeOffset);
      }
    }, []);

    // Wrap Euclidean Torus panning modulo the fundamental period so infinite panning stays centered!
    const maybeWrapEuclidean = useCallback(() => {
      const engine = engineRef.current;
      if (engine.preset.geometry !== 'euclidean') return;
      const pan = eucPanRef.current;
      if (engine.preset.id === 'torus-4-4-9') {
        while (pan.x > 1.5) pan.x -= 3;
        while (pan.x < -1.5) pan.x += 3;
        while (pan.y > 1.5) pan.y -= 3;
        while (pan.y < -1.5) pan.y += 3;
      } else {
        // Wrap along periodic lattice vectors so the origin stays well inside cover
        const N = engine.preset.id === 'torus-6-3-7' ? 7 : 13;
        const w = engine.preset.id === 'torus-6-3-7' ? 3 : 4;
        // Period vector (N, 0) preserves face = (q + r*w) mod N;
        // also (-w, 1) has (-w + w) = 0 mod N!
        const p1x = -w + 0.5;
        const p1y = Math.sqrt(3) / 2;
        const p2x = N - w + 0.5;
        const p2y = Math.sqrt(3) / 2;
        // Simple greedy pull toward origin
        for (let iter = 0; iter < 4; iter++) {
          const d0 = pan.x * pan.x + pan.y * pan.y;
          const shifts = [
            [p1x, p1y],
            [-p1x, -p1y],
            [p2x, p2y],
            [-p2x, -p2y],
            [N, 0],
            [-N, 0],
          ];
          let improved = false;
          for (const [sx, sy] of shifts) {
            const nx = pan.x + sx;
            const ny = pan.y + sy;
            if (nx * nx + ny * ny < d0 - 0.1) {
              pan.x = nx;
              pan.y = ny;
              improved = true;
              break;
            }
          }
          if (!improved) break;
        }
      }
    }, []);

    // Rebuild puzzle when presetId changes
    useEffect(() => {
      const engine = new MagicTileEngine(presetId);
      engineRef.current = engine;
      templateRef.current = buildCanonicalTileTemplate(engine);
      coverRef.current = engine.buildCover(0.982, 240, 0, 0);
      viewMobiusRef.current = MOBIUS_ID;
      eucPanRef.current = { x: 0, y: 0, scale: 1 };
      panAnimRef.current = null;
      historyRef.current = [];
      animQueueRef.current = [];
      activeAnimRef.current = null;
      isScramblingRef.current = false;
      isAutoSolvingRef.current = false;
      isAutoSolvePausedRef.current = false;
      hoveredFaceRef.current = null;
      setHoverHint(null);
      dirtyRef.current = true;

      cbRef.current.onScrambleProgress?.(null);
      cbRef.current.onRobotSolveProgress?.(null);
      cbRef.current.onSolvedChange(true);
    }, [presetId]);

    const enqueueUserTwist = useCallback((face: number, dir: 1 | -1) => {
      if (isScramblingRef.current || isAutoSolvingRef.current) return;
      if (animQueueRef.current.length >= 2) return;
      const engine = engineRef.current;
      const move = engine.makeMove(face, dir);
      const stepRad = (Math.PI * 2) / engine.p;
      animQueueRef.current.push({
        move,
        targetAngle: dir * stepRad,
        elapsedMs: 0,
        durationMs: 210,
        recordHistory: true,
        silent: false,
      });
    }, []);

    // Main Canvas Render & Pointer Interaction Loop
    useEffect(() => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      let width = Math.max(1, container.clientWidth);
      let height = Math.max(1, container.clientHeight);
      let dpr = Math.min(window.devicePixelRatio || 1, 2);

      const resize = () => {
        width = Math.max(1, container.clientWidth);
        height = Math.max(1, container.clientHeight);
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        dirtyRef.current = true;
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(container);

      const getCurrentOpts = (activeTwist?: { face: number; angle: number } | null) => ({
        viewMobius: viewMobiusRef.current,
        eucPanX: eucPanRef.current.x,
        eucPanY: eucPanRef.current.y,
        eucScale: eucPanRef.current.scale,
        projection: projectionRef.current,
        hoveredFace: hoveredFaceRef.current,
        activeTwist: activeTwist ?? null,
        showLabels: showLabelsRef.current,
      });

      let drag: {
        pointerId: number;
        button: number;
        startX: number;
        startY: number;
        lastX: number;
        lastY: number;
        didPan: boolean;
        hitTile: VisibleHyperTile | null;
      } | null = null;

      let lastClickTime = 0;
      let lastClickTileId = -1;

      const onPointerDown = (e: PointerEvent) => {
        if (e.button === 1) return;
        canvas.setPointerCapture(e.pointerId);
        const rect = canvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const hit = pickMagicTileAt(
          px,
          py,
          width,
          height,
          engineRef.current,
          templateRef.current,
          coverRef.current,
          getCurrentOpts(),
        );
        drag = {
          pointerId: e.pointerId,
          button: e.button,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          didPan: false,
          hitTile: hit?.tile ?? null,
        };
      };

      const onPointerMove = (e: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;

        if (!drag) {
          if (!activeAnimRef.current && !isScramblingRef.current && !isAutoSolvingRef.current) {
            const hit = pickMagicTileAt(
              px,
              py,
              width,
              height,
              engineRef.current,
              templateRef.current,
              coverRef.current,
              getCurrentOpts(),
            );
            const nextFace = hit ? hit.tile.quotientFace : null;
            if (nextFace !== hoveredFaceRef.current) {
              hoveredFaceRef.current = nextFace;
              dirtyRef.current = true;
              setHoverHint(
                nextFace !== null
                  ? `F${nextFace + 1} · L-click CCW · R-click CW · Drag pan`
                  : null,
              );
            }
          }
          return;
        }

        if (drag.pointerId !== e.pointerId) return;
        const totalDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
        if (!drag.didPan && totalDist < 8) return;

        drag.didPan = true;
        panAnimRef.current = null;
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;

        const engine = engineRef.current;
        const diskRadius = Math.min(width, height) * 0.445;

        if (engine.curvature === -1) {
          // Exact Möbius hyperbolic drag translation!
          const shift: C2 = {
            re: (dx / diskRadius) * 0.92,
            im: (-dy / diskRadius) * 0.92,
          };
          const tMob = mobiusTranslate(shift, -1);
          viewMobiusRef.current = mobiusMul(tMob, viewMobiusRef.current, -1);
          maybeReanchorHyperbolic();
        } else if (engine.curvature === 1) {
          // Exact Spherical PSU(2) rotation drag!
          const shift: C2 = {
            re: (dx / diskRadius) * 1.15,
            im: (-dy / diskRadius) * 1.15,
          };
          const tMob = mobiusTranslate(shift, 1);
          viewMobiusRef.current = mobiusMul(tMob, viewMobiusRef.current, 1);
        } else {
          const unitPx = Math.min(width, height) * 0.165 * eucPanRef.current.scale;
          eucPanRef.current.x += dx / unitPx;
          eucPanRef.current.y -= dy / unitPx;
          maybeWrapEuclidean();
        }
        dirtyRef.current = true;
      };

      const onPointerUp = (e: PointerEvent) => {
        if (!drag || drag.pointerId !== e.pointerId) return;
        const cur = drag;
        drag = null;
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }

        if (!cur.didPan && cur.hitTile) {
          const now = performance.now();
          // Double-click on a tile glides it smoothly into the center!
          if (cur.button === 0 && cur.hitTile.id === lastClickTileId && now - lastClickTime < 300) {
            lastClickTime = 0;
            lastClickTileId = -1;
            const engine = engineRef.current;
            if (engine.curvature !== 0) {
              const curv = engine.curvature as -1 | 1;
              const curCenter = mobiusApply(
                mobiusMul(viewMobiusRef.current, cur.hitTile.mobius, curv),
                { re: 0, im: 0 },
                curv,
              );
              panAnimRef.current = {
                isHyp: true,
                startMob: viewMobiusRef.current,
                targetShift: { re: -curCenter.re, im: -curCenter.im },
                startPanX: 0,
                startPanY: 0,
                endPanX: 0,
                endPanY: 0,
                elapsedMs: 0,
                durationMs: 360,
              };
            } else {
              panAnimRef.current = {
                isHyp: false,
                startMob: MOBIUS_ID,
                targetShift: { re: 0, im: 0 },
                startPanX: eucPanRef.current.x,
                startPanY: eucPanRef.current.y,
                endPanX: -cur.hitTile.center.re,
                endPanY: -cur.hitTile.center.im,
                elapsedMs: 0,
                durationMs: 340,
              };
            }
            return;
          }

          lastClickTime = now;
          lastClickTileId = cur.hitTile.id;

          // Single click: Left = CCW (+1), Right (or Shift+Left) = CW (-1)
          const dir: 1 | -1 = cur.button === 2 || e.shiftKey ? -1 : 1;
          enqueueUserTwist(cur.hitTile.face, dir);
        }
      };

      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const engine = engineRef.current;
        if (engine.preset.geometry === 'euclidean') {
          eucPanRef.current.scale = Math.max(
            0.55,
            Math.min(1.8, eucPanRef.current.scale * (e.deltaY > 0 ? 0.92 : 1.08)),
          );
          dirtyRef.current = true;
        } else {
          // Wheel smoothly rotates the Poincaré disk around its center!
          const rect = canvas.getBoundingClientRect();
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;
          const diskR = Math.min(width, height) * 0.445;
          const dispPt: C2 = { re: (px - width * 0.5) / diskR, im: -(py - height * 0.5) / diskR };
          const diskPt = fromDisplayDisk(dispPt, projectionRef.current);
          if (cAbs(diskPt) < 0.92) {
            const step = e.deltaY > 0 ? -0.14 : 0.14;
            const rMob = {
              a: { re: Math.cos(step * 0.5), im: Math.sin(step * 0.5) },
              b: { re: 0, im: 0 },
            };
            viewMobiusRef.current = mobiusMul(rMob, viewMobiusRef.current);
            dirtyRef.current = true;
          }
        }
      };

      const onContext = (e: MouseEvent) => e.preventDefault();

      canvas.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('contextmenu', onContext);

      let rafId = 0;
      let prevTime = performance.now();
      let lastScrambleSoundMs = 0;

      const tick = (now: number) => {
        rafId = requestAnimationFrame(tick);
        const dtMs = Math.min(50, Math.max(0, now - prevTime));
        prevTime = now;

        const engine = engineRef.current;

        // 1. Advance smooth center-glide pan animation
        if (panAnimRef.current) {
          const pa = panAnimRef.current;
          pa.elapsedMs += dtMs;
          const t = Math.min(1, pa.elapsedMs / pa.durationMs);
          const eased = easeInOutQuad(t);
          if (pa.isHyp) {
            const curv: -1 | 1 = engine.curvature === 1 ? 1 : -1;
            const shift: C2 = {
              re: pa.targetShift.re * eased,
              im: pa.targetShift.im * eased,
            };
            viewMobiusRef.current = mobiusMul(mobiusTranslate(shift, curv), pa.startMob, curv);
            if (t >= 1) {
              if (curv === -1) maybeReanchorHyperbolic();
              panAnimRef.current = null;
            }
          } else {
            eucPanRef.current.x = pa.startPanX + (pa.endPanX - pa.startPanX) * eased;
            eucPanRef.current.y = pa.startPanY + (pa.endPanY - pa.startPanY) * eased;
            if (t >= 1) {
              maybeWrapEuclidean();
              panAnimRef.current = null;
            }
          }
          dirtyRef.current = true;
        }

        // 2 & 3. Pop and advance active MagicTile twist (with carry-over for constant-time long scrambles)
        let activeTwist: { face: number; angle: number } | null = null;
        let remainingDt = dtMs;
        let stepSafety = 0;

        while (stepSafety++ < 8) {
          if (!activeAnimRef.current && animQueueRef.current.length > 0) {
            if (isAutoSolvingRef.current && isAutoSolvePausedRef.current) {
              break;
            }
            const next = animQueueRef.current.shift()!;
            activeAnimRef.current = next;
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
          }

          const active = activeAnimRef.current;
          if (!active) break;

          const speedMult = active.isAutoSolve || active.isScramble ? robotSpeedRef.current : 1;
          const paused = active.isAutoSolve && isAutoSolvePausedRef.current;
          if (!paused) active.elapsedMs += remainingDt * speedMult;

          const p = Math.min(1, active.elapsedMs / Math.max(1, active.durationMs));
          const eased = active.isScramble ? easeInOutQuad(p) : easeOutCubic(p);

          if (!active.soundPlayed && p > 0.08) {
            active.soundPlayed = true;
            if (
              !active.silent &&
              (!active.isScramble || now - lastScrambleSoundMs >= SCRAMBLE_SOUND_MIN_INTERVAL_MS)
            ) {
              if (active.isScramble) lastScrambleSoundMs = now;
              soundEngine.playTurn(false);
            }
          }

          activeTwist = {
            face: active.move.face,
            angle: active.targetAngle * eased,
          };
          dirtyRef.current = true;

          if (p >= 1) {
            const overflowRealMs = Math.max(0, (active.elapsedMs - active.durationMs) / Math.max(0.25, speedMult));
            const wasScramble = Boolean(active.isScramble);
            activeAnimRef.current = null;
            activeTwist = null;
            engine.applyMove(active.move);
            if (active.recordHistory) {
              historyRef.current.push(active.move);
            }
            const solved = engine.isSolved();
            cbRef.current.onMoveCommitted(active.move, solved, active.recordHistory);
            cbRef.current.onSolvedChange(solved);

            if (solved && !active.isScramble && !active.silent) {
              soundEngine.playSolved();
            }

            if (active.isLastScrambleMove) {
              isScramblingRef.current = false;
              cbRef.current.onScrambleProgress?.(null);
              cbRef.current.onScrambleFinished();
            }
            if (active.isAutoSolve && animQueueRef.current.length === 0) {
              isAutoSolvingRef.current = false;
              isAutoSolvePausedRef.current = false;
              cbRef.current.onRobotSolveProgress?.(null);
            }
            dirtyRef.current = true;

            if (wasScramble && overflowRealMs > 0.5 && animQueueRef.current[0]?.isScramble) {
              remainingDt = overflowRealMs;
              continue;
            }
          }
          break;
        }

        // 4. Render Canvas2D only when dirty
        if (dirtyRef.current) {
          dirtyRef.current = false;
          ctx.save();
          ctx.scale(dpr, dpr);
          renderMagicTileCanvas(
            ctx,
            width,
            height,
            engine,
            templateRef.current,
            coverRef.current,
            getCurrentOpts(activeTwist),
          );
          ctx.restore();
        }
      };

      rafId = requestAnimationFrame(tick);

      return () => {
        cancelAnimationFrame(rafId);
        ro.disconnect();
        canvas.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('contextmenu', onContext);
      };
    }, [enqueueUserTwist, maybeReanchorHyperbolic, maybeWrapEuclidean]);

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
          cbRef.current.onScrambleStarted();

          const stepRad = (Math.PI * 2) / engine.p;
          const total = moves.length;
          // Duration is at 1x speed since MagicTile loop multiplies elapsedMs by robotSpeedRef.current
          const perMoveMs = computeScrambleMoveDurationMs(total, 1, { hasHands: false });
          moves.forEach((m, idx) => {
            animQueueRef.current.push({
              move: m,
              targetAngle: m.dir * stepRad,
              elapsedMs: 0,
              durationMs: perMoveMs,
              recordHistory: true,
              silent: false,
              isScramble: true,
              isLastScrambleMove: idx === total - 1,
              scrambleIndex: idx + 1,
              scrambleTotal: total,
              phaseLabel: m.phaseLabel,
            });
          });
        },

        finishScrambleInstantly: () => {
          if (!isScramblingRef.current) return;
          const engine = engineRef.current;
          const pending: MagicTileMove[] = [];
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
            cbRef.current.onMoveCommitted(m, engine.isSolved(), true);
          }
          isScramblingRef.current = false;
          dirtyRef.current = true;
          cbRef.current.onScrambleProgress?.(null);
          cbRef.current.onSolvedChange(engine.isSolved());
          cbRef.current.onScrambleFinished();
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
          const stepRad = (Math.PI * 2) / engine.p;
          const total = solveMoves.length;

          solveMoves.forEach((m, idx) => {
            animQueueRef.current.push({
              move: m,
              targetAngle: m.dir * stepRad,
              elapsedMs: 0,
              durationMs: 260,
              recordHistory: false,
              silent: false,
              isAutoSolve: true,
              solveIndex: idx + 1,
              solveTotal: total,
            });
          });
          historyRef.current = [];
          return total;
        },

        togglePauseAutoSolve: () => {
          if (!isAutoSolvingRef.current) return false;
          isAutoSolvePausedRef.current = !isAutoSolvePausedRef.current;
          const active = activeAnimRef.current;
          if (active?.isAutoSolve && active.solveIndex && active.solveTotal) {
            cbRef.current.onRobotSolveProgress?.({
              current: active.solveIndex,
              total: active.solveTotal,
              paused: isAutoSolvePausedRef.current,
            });
          }
          return isAutoSolvePausedRef.current;
        },

        stopAutoSolve: () => {
          if (!isAutoSolvingRef.current) return;
          const remaining: MagicTileMove[] = [];
          if (activeAnimRef.current?.isAutoSolve) {
            remaining.push(activeAnimRef.current.move);
            activeAnimRef.current = null;
          }
          while (animQueueRef.current.length > 0) {
            const q = animQueueRef.current.shift()!;
            if (q.isAutoSolve) remaining.push(q.move);
          }
          const engine = engineRef.current;
          historyRef.current = remaining.reverse().map((m) => engine.invertMove(m));
          isAutoSolvingRef.current = false;
          isAutoSolvePausedRef.current = false;
          dirtyRef.current = true;
          cbRef.current.onRobotSolveProgress?.(null);
        },

        undoMove: (move: MagicTileMove) => {
          if (activeAnimRef.current || animQueueRef.current.length > 0) return;
          const engine = engineRef.current;
          const inv = engine.invertMove(move);
          historyRef.current.pop();
          animQueueRef.current.push({
            move: inv,
            targetAngle: inv.dir * ((Math.PI * 2) / engine.p),
            elapsedMs: 0,
            durationMs: 185,
            recordHistory: false,
            silent: false,
          });
        },

        redoMove: (move: MagicTileMove) => {
          if (activeAnimRef.current || animQueueRef.current.length > 0) return;
          const engine = engineRef.current;
          historyRef.current.push(move);
          animQueueRef.current.push({
            move,
            targetAngle: move.dir * ((Math.PI * 2) / engine.p),
            elapsedMs: 0,
            durationMs: 185,
            recordHistory: false,
            silent: false,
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
          dirtyRef.current = true;
          cbRef.current.onScrambleProgress?.(null);
          cbRef.current.onRobotSolveProgress?.(null);
          cbRef.current.onSolvedChange(true);
        },

        resetCamera: () => {
          const engine = engineRef.current;
          viewMobiusRef.current = MOBIUS_ID;
          eucPanRef.current = { x: 0, y: 0, scale: 1 };
          panAnimRef.current = null;
          coverRef.current = engine.buildCover(0.982, 240, 0, 0);
          dirtyRef.current = true;
        },

        orbitBy: (yawRad: number, pitchRad: number) => {
          const engine = engineRef.current;
          if (engine.preset.geometry === 'hyperbolic') {
            const shift: C2 = { re: -yawRad * 0.45, im: pitchRad * 0.45 };
            viewMobiusRef.current = mobiusMul(mobiusTranslate(shift), viewMobiusRef.current);
            maybeReanchorHyperbolic();
          } else {
            eucPanRef.current.x -= yawRad * 0.65;
            eucPanRef.current.y += pitchRad * 0.65;
            maybeWrapEuclidean();
          }
          dirtyRef.current = true;
        },

        isBusy: () =>
          isScramblingRef.current ||
          isAutoSolvingRef.current ||
          !!activeAnimRef.current ||
          animQueueRef.current.length > 0,
      }),
      [maybeReanchorHyperbolic, maybeWrapEuclidean],
    );

    const isHyp = engineRef.current.preset.geometry === 'hyperbolic';
    void mobiusInv;
    void cSub;

    return (
      <div
        ref={containerRef}
        className="viewport-canvas-wrap"
        style={{ position: 'relative', width: '100%', height: '100%', cursor: 'pointer' }}
      >
        <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />

        {hoverHint && <div className="hyper4d-hover-cue magictile-hover-cue">{hoverHint}</div>}

        {/* Compact Top-Right MagicTile Surface Controls Pill */}
        <div className="hyper4d-controls-bar">
          {isHyp && (
            <button
              type="button"
              className={`hyper4d-pill-btn magictile-pill ${projection === 'klein' ? 'active' : ''}`}
              onClick={() => setProjection((p) => (p === 'poincare' ? 'klein' : 'poincare'))}
              title="Switch between conformal Poincaré Disk and straight-geodesic Klein Disk"
            >
              <Disc size={13} />
              <span>{projection === 'poincare' ? 'Poincaré Disk' : 'Klein Disk'}</span>
            </button>
          )}

          <button
            type="button"
            className={`hyper4d-pill-btn magictile-pill ${showLabels ? 'active' : ''}`}
            onClick={() => setShowLabels((v) => !v)}
            title="Show quotient face numbers (1..N) to see periodic topological identification"
          >
            <Hash size={13} />
            <span>Face IDs</span>
          </button>

          <button
            type="button"
            className="hyper4d-pill-btn magictile-pill"
            onClick={() => {
              const engine = engineRef.current;
              viewMobiusRef.current = MOBIUS_ID;
              eucPanRef.current = { x: 0, y: 0, scale: 1 };
              panAnimRef.current = null;
              coverRef.current = engine.buildCover(0.982, 240, 0, 0);
              dirtyRef.current = true;
            }}
            title="Recenter hyperbolic/torus view to Face 1"
          >
            <Compass size={13} />
            <span>Recenter</span>
          </button>

          <button
            type="button"
            className="hyper4d-pill-btn magictile-pill"
            onClick={() => {
              const engine = engineRef.current;
              if (engine.preset.geometry === 'hyperbolic') {
                // Smoothly rotate the Poincaré disk by 45 degrees
                const r = { a: { re: Math.cos(Math.PI / 8), im: Math.sin(Math.PI / 8) }, b: { re: 0, im: 0 } };
                viewMobiusRef.current = mobiusMul(r, viewMobiusRef.current);
                dirtyRef.current = true;
              } else {
                eucPanRef.current.scale = eucPanRef.current.scale > 1.05 ? 0.85 : 1.2;
                dirtyRef.current = true;
              }
            }}
            title={isHyp ? 'Rotate Poincaré disk 45°' : 'Toggle Torus zoom'}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>
    );
  },
);
