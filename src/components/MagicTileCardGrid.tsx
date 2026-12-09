import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, RotateCcw } from 'lucide-react';
import { MagicTilePresetId } from '../puzzle/types';
import {
  C2,
  MOBIUS_ID,
  MagicTileEngine,
  MagicTilePreset,
  Mobius,
  VisibleHyperTile,
  cAbs,
  mobiusApply,
  mobiusMul,
  mobiusTranslate,
} from '../puzzle/magicTileEngine';
import {
  buildCanonicalTileTemplate,
  pickMagicTileAt,
  renderMagicTileCanvas,
} from '../puzzle/magicTileRender';
import { soundEngine } from '../audio/soundEngine';

interface MagicTileCardProps {
  preset: MagicTilePreset;
  onOpen: (id: MagicTilePresetId) => void;
}

const MagicTileInteractiveCard: React.FC<MagicTileCardProps> = ({ preset, onOpen }) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [twisted, setTwisted] = useState(false);

  const engineRef = useRef<MagicTileEngine | null>(null);
  const viewMobRef = useRef<Mobius>(MOBIUS_ID);
  const eucPanRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dirtyRef = useRef(true);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const engine = new MagicTileEngine(preset.id);
    engineRef.current = engine;
    const template = buildCanonicalTileTemplate(engine);
    let cover: VisibleHyperTile[] = engine.buildCover(0.955, 110, 0, 0);
    viewMobRef.current = MOBIUS_ID;
    eucPanRef.current = { x: 0, y: 0 };
    setTwisted(false);
    dirtyRef.current = true;

    let width = Math.max(1, stage.clientWidth);
    let height = Math.max(1, stage.clientHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = Math.max(1, stage.clientWidth);
      height = Math.max(1, stage.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      dirtyRef.current = true;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(stage);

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
      eucScale: 0.9,
      projection: 'poincare' as const,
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
          const nf = hit ? hit.tile.quotientFace : null;
          if (nf !== hoveredFace) {
            hoveredFace = nf;
            dirtyRef.current = true;
          }
        }
        return;
      }
      if (drag.pointerId !== e.pointerId) return;
      if (!drag.didPan && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 7) return;
      drag.didPan = true;
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      const diskR = Math.min(width, height) * 0.445;

      if (engine.curvature === -1) {
        const shift: C2 = { re: (dx / diskR) * 0.9, im: (-dy / diskR) * 0.9 };
        viewMobRef.current = mobiusMul(mobiusTranslate(shift, -1), viewMobRef.current, -1);
        let closest = cover[0];
        let bestD = cAbs(mobiusApply(mobiusMul(viewMobRef.current, closest.mobius, -1), { re: 0, im: 0 }, -1));
        for (let i = 1; i < Math.min(cover.length, 24); i++) {
          const d = cAbs(mobiusApply(mobiusMul(viewMobRef.current, cover[i].mobius, -1), { re: 0, im: 0 }, -1));
          if (d < bestD) {
            bestD = d;
            closest = cover[i];
          }
        }
        if (closest.id !== 0) {
          viewMobRef.current = mobiusMul(viewMobRef.current, closest.mobius, -1);
          cover = engine.buildCover(0.955, 110, closest.face, closest.edgeOffset);
        }
      } else if (engine.curvature === 1) {
        const shift: C2 = { re: (dx / diskR) * 1.1, im: (-dy / diskR) * 1.1 };
        viewMobRef.current = mobiusMul(mobiusTranslate(shift, 1), viewMobRef.current, 1);
      } else {
        const unitPx = Math.min(width, height) * 0.165 * 0.9;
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
          durationMs: 185,
        };
        soundEngine.playTurn(false);
        dirtyRef.current = true;
      }
    };

    const onLeave = () => {
      if (hoveredFace !== null) {
        hoveredFace = null;
        dirtyRef.current = true;
      }
    };
    const onCtx = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerleave', onLeave);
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
      canvas.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('contextmenu', onCtx);
    };
  }, [preset.id]);

  return (
    <div className="puzzle-card magictile-grid-card">
      <div className="puzzle-card-stage" ref={stageRef}>
        <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />
        <div className="card-stage-badges">
          <span className="card-hint-pill">Click to twist · Drag pan</span>
          {twisted && (
            <button
              type="button"
              className="card-reset-btn"
              onClick={(e) => {
                e.stopPropagation();
                engineRef.current?.reset();
                viewMobRef.current = MOBIUS_ID;
                eucPanRef.current = { x: 0, y: 0 };
                setTwisted(false);
                dirtyRef.current = true;
              }}
              title="Reset preview"
            >
              <RotateCcw size={11} />
            </button>
          )}
        </div>
      </div>

      <div className="puzzle-card-footer">
        <div className="puzzle-card-meta">
          <div className="puzzle-card-name" title={preset.name}>
            {preset.name}
          </div>
          <div className="puzzle-card-sub" title={preset.subtitle}>
            {preset.schlafli} · {preset.faceCount} colors
          </div>
        </div>
        <button
          type="button"
          className="card-open-btn"
          onClick={() => onOpen(preset.id)}
        >
          <span>Open</span>
          <ExternalLink size={12} />
        </button>
      </div>
    </div>
  );
};

interface MagicTileCardGridProps {
  items: MagicTilePreset[];
  cols: number;
  rows: number;
  onOpen: (id: MagicTilePresetId) => void;
}

export const MagicTileCardGrid: React.FC<MagicTileCardGridProps> = ({
  items,
  cols,
  rows,
  onOpen,
}) => {
  return (
    <div
      className="browser-grid"
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
      }}
    >
      {items.map((preset) => (
        <MagicTileInteractiveCard key={preset.id} preset={preset} onOpen={onOpen} />
      ))}
    </div>
  );
};
