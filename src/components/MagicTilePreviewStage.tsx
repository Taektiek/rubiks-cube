import React, { useEffect, useRef, useState } from 'react';
import { Disc, RotateCcw } from 'lucide-react';
import { MagicTilePresetId } from '../puzzle/types';
import {
  C2,
  MOBIUS_ID,
  MagicTileEngine,
  Mobius,
  VisibleHyperTile,
  cAbs,
  mobiusApply,
  mobiusMul,
  mobiusTranslate,
} from '../puzzle/magicTileEngine';
import {
  MagicTileProjection,
  buildCanonicalTileTemplate,
  pickMagicTileAt,
  renderMagicTileCanvas,
} from '../puzzle/magicTileRender';
import { soundEngine } from '../audio/soundEngine';

interface MagicTilePreviewStageProps {
  presetId: MagicTilePresetId;
}

export const MagicTilePreviewStage: React.FC<MagicTilePreviewStageProps> = ({ presetId }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [projection, setProjection] = useState<MagicTileProjection>('poincare');
  const [twisted, setTwisted] = useState(false);

  const engineRef = useRef<MagicTileEngine>(new MagicTileEngine(presetId));
  const viewMobRef = useRef<Mobius>(MOBIUS_ID);
  const eucPanRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const projRef = useRef(projection);
  projRef.current = projection;
  const dirtyRef = useRef(true);

  useEffect(() => {
    dirtyRef.current = true;
  }, [projection]);

  useEffect(() => {
    const container = hostRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const engine = new MagicTileEngine(presetId);
    engineRef.current = engine;
    const template = buildCanonicalTileTemplate(engine);
    let cover: VisibleHyperTile[] =
      engine.preset.geometry === 'hyperbolic'
        ? engine.buildHyperbolicCover(0.975, 190, 0, 0)
        : engine.buildEuclideanCover(3);

    viewMobRef.current = MOBIUS_ID;
    eucPanRef.current = { x: 0, y: 0 };
    setTwisted(false);
    dirtyRef.current = true;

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

    let hoveredFace: number | null = null;
    let activeAnim: {
      face: number;
      dir: 1 | -1;
      targetAngle: number;
      elapsedMs: number;
      durationMs: number;
    } | null = null;

    let drag: {
      pointerId: number;
      button: number;
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
      didPan: boolean;
      hitFace: number | null;
    } | null = null;

    const getOpts = (twist?: { face: number; angle: number } | null) => ({
      viewMobius: viewMobRef.current,
      eucPanX: eucPanRef.current.x,
      eucPanY: eucPanRef.current.y,
      eucScale: 1,
      projection: projRef.current,
      hoveredFace,
      activeTwist: twist ?? null,
      showLabels: false,
    });

    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      const rect = canvas.getBoundingClientRect();
      const hit = pickMagicTileAt(
        e.clientX - rect.left,
        e.clientY - rect.top,
        width,
        height,
        engine,
        template,
        cover,
        getOpts(),
      );
      drag = {
        pointerId: e.pointerId,
        button: e.button,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        didPan: false,
        hitFace: hit ? hit.tile.face : null,
      };
    };

    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (!drag) {
        if (!activeAnim) {
          const hit = pickMagicTileAt(
            e.clientX - rect.left,
            e.clientY - rect.top,
            width,
            height,
            engine,
            template,
            cover,
            getOpts(),
          );
          const nf = hit ? hit.tile.face : null;
          if (nf !== hoveredFace) {
            hoveredFace = nf;
            dirtyRef.current = true;
          }
        }
        return;
      }
      if (drag.pointerId !== e.pointerId) return;
      if (!drag.didPan && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 8) return;
      drag.didPan = true;
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      const diskR = Math.min(width, height) * 0.445;

      if (engine.preset.geometry === 'hyperbolic') {
        const shift: C2 = { re: (dx / diskR) * 0.9, im: (-dy / diskR) * 0.9 };
        viewMobRef.current = mobiusMul(mobiusTranslate(shift), viewMobRef.current);
        // Re-anchor if another tile enters center
        let closest = cover[0];
        let bestD = cAbs(mobiusApply(mobiusMul(viewMobRef.current, closest.mobius), { re: 0, im: 0 }));
        for (let i = 1; i < Math.min(cover.length, 32); i++) {
          const d = cAbs(mobiusApply(mobiusMul(viewMobRef.current, cover[i].mobius), { re: 0, im: 0 }));
          if (d < bestD) {
            bestD = d;
            closest = cover[i];
          }
        }
        if (closest.id !== 0) {
          viewMobRef.current = mobiusMul(viewMobRef.current, closest.mobius);
          cover = engine.buildHyperbolicCover(0.975, 190, closest.face, closest.edgeOffset);
        }
      } else {
        const unitPx = Math.min(width, height) * 0.165;
        eucPanRef.current.x += dx / unitPx;
        eucPanRef.current.y -= dy / unitPx;
      }
      dirtyRef.current = true;
    };

    const onUp = (e: PointerEvent) => {
      if (!drag || drag.pointerId !== e.pointerId) return;
      const cur = drag;
      drag = null;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (!cur.didPan && cur.hitFace !== null && !activeAnim) {
        const dir: 1 | -1 = cur.button === 2 || e.shiftKey ? -1 : 1;
        activeAnim = {
          face: cur.hitFace,
          dir,
          targetAngle: dir * ((Math.PI * 2) / engine.p),
          elapsedMs: 0,
          durationMs: 200,
        };
        soundEngine.playTurn(false);
        dirtyRef.current = true;
      }
    };

    const onCtx = (e: MouseEvent) => e.preventDefault();
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('contextmenu', onCtx);

    let rafId = 0;
    let prevT = performance.now();

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(50, Math.max(0, now - prevT));
      prevT = now;

      let activeTwist: { face: number; angle: number } | null = null;
      if (activeAnim) {
        activeAnim.elapsedMs += dt;
        const p = Math.min(1, activeAnim.elapsedMs / activeAnim.durationMs);
        const eased = 1 - Math.pow(1 - p, 3);
        activeTwist = { face: activeAnim.face, angle: activeAnim.targetAngle * eased };
        dirtyRef.current = true;
        if (p >= 1) {
          engine.applyMove(engine.makeMove(activeAnim.face, activeAnim.dir));
          activeAnim = null;
          activeTwist = null;
          setTwisted(true);
          dirtyRef.current = true;
        }
      }

      if (dirtyRef.current) {
        dirtyRef.current = false;
        ctx.save();
        ctx.scale(dpr, dpr);
        renderMagicTileCanvas(ctx, width, height, engine, template, cover, getOpts(activeTwist));
        ctx.restore();
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('contextmenu', onCtx);
    };
  }, [presetId]);

  const isHyp = engineRef.current.preset.geometry === 'hyperbolic';

  return (
    <div className="hyper4d-preview-canvas-wrap magictile-preview-wrap">
      <div ref={hostRef} className="hyper4d-preview-canvas-host">
        <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />
      </div>
      <div className="hyper4d-preview-floating-bar">
        {isHyp && (
          <button
            type="button"
            className={`card-mini-btn ${projection === 'klein' ? 'active' : ''}`}
            onClick={() => setProjection((p) => (p === 'poincare' ? 'klein' : 'poincare'))}
          >
            <Disc size={12} />
            <span>{projection === 'poincare' ? 'Poincaré' : 'Klein'}</span>
          </button>
        )}
        {twisted && (
          <button
            type="button"
            className="card-mini-btn"
            onClick={() => {
              engineRef.current.reset();
              viewMobRef.current = MOBIUS_ID;
              eucPanRef.current = { x: 0, y: 0 };
              setTwisted(false);
              dirtyRef.current = true;
            }}
          >
            <RotateCcw size={12} />
            <span>Reset</span>
          </button>
        )}
      </div>
      <div className="hyper4d-preview-hint">
        <span>Left-click tile: CCW twist · Right-click: CW · Drag to Möbius-pan</span>
      </div>
    </div>
  );
};
