import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ExternalLink, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Hyper4DConfig } from '../puzzle/types';
import {
  Hyper4DEngine,
  Hyper4DPreset,
  Mat4,
  identityMat4,
  makeAxisPlaneRotation4D,
  makePlaneRotation4D,
  mulMat4,
  orthonormalizeMat4,
} from '../puzzle/hyper4dEngine';
import {
  Hyper4DVisuals,
  createHyper4DVisuals,
  resolveHyper4DDrag,
  updateHyper4DVisuals,
} from '../puzzle/hyper4dRender';
import { soundEngine } from '../audio/soundEngine';

interface Hyper4DCardGridProps {
  items: Hyper4DPreset[];
  cols: number;
  rows: number;
  onOpen: (config: Hyper4DConfig) => void;
  onEditInLab?: (config: Hyper4DConfig) => void;
}

interface Slot4D {
  id: string;
  el: HTMLDivElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  root: THREE.Group;
  camQuat: THREE.Quaternion;
  view4D: Mat4;
  engine: Hyper4DEngine;
  visuals: Hyper4DVisuals;
  dirty: boolean;
  twisted: boolean;
  snapAnim: {
    axisIdx: number;
    layerIdx: number;
    planeIdx: number;
    steps: number;
    stickerIds: Set<number>;
    startAngle: number;
    targetAngle: number;
    elapsedMs: number;
    durationMs: number;
    isCancel: boolean;
  } | null;
}

function make4DCardQuat(): THREE.Quaternion {
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.56);
  const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.4);
  return qYaw.multiply(qPitch).normalize();
}

export const Hyper4DCardGrid: React.FC<Hyper4DCardGridProps> = ({
  items,
  cols,
  rows,
  onOpen,
  onEditInLab,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const elMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const slotsRef = useRef<Map<string, Slot4D>>(new Map());
  const [cardMeta, setCardMeta] = useState<Record<string, { stickers: number; twisted: boolean }>>({});

  const dragRef = useRef<{
    slot: Slot4D;
    pointerId: number;
    mode: 'orbit3d' | 'rotate4d' | 'pending' | 'twist';
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    stickerId?: number;
    resolved?: ReturnType<typeof resolveHyper4DDrag>;
    stickerIds?: Set<number>;
    liveAngle: number;
  } | null>(null);

  // Single Shared Three.js Scissor WebGLRenderer for all visible 4D cards on the page!
  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTex = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();

    const syncSize = () => {
      const rect = host.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        renderer.setSize(rect.width, rect.height, false);
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(host);

    let rafId = 0;
    let prevT = performance.now();

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(50, Math.max(0, now - prevT));
      prevT = now;

      const hostRect = host.getBoundingClientRect();
      if (hostRect.width <= 0 || hostRect.height <= 0) return;

      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.setScissorTest(true);

      const curDrag = dragRef.current;

      for (const slot of slotsRef.current.values()) {
        if (slot.scene.environment !== envTex) slot.scene.environment = envTex;

        let activeTwist: { stickerIds: Set<number>; rotMat: Mat4 } | null = null;

        if (slot.snapAnim) {
          const a = slot.snapAnim;
          a.elapsedMs += dt;
          const p = Math.min(1, a.elapsedMs / a.durationMs);
          const eased = 1 - Math.pow(1 - p, 3);
          const ang = a.startAngle + (a.targetAngle - a.startAngle) * eased;
          const plane = slot.engine.axes[a.axisIdx].planes[a.planeIdx];
          activeTwist = {
            stickerIds: a.stickerIds,
            rotMat: makePlaneRotation4D(plane.u, plane.v, ang),
          };
          slot.dirty = true;
          if (p >= 1) {
            if (!a.isCancel) {
              const m = slot.engine.makeMove(a.axisIdx, a.layerIdx, a.planeIdx, a.steps);
              slot.engine.applyMove(m);
              soundEngine.playTurn(false);
              slot.twisted = true;
              setCardMeta((prev) => ({
                ...prev,
                [slot.id]: { stickers: slot.engine.stickers.length, twisted: true },
              }));
            }
            slot.snapAnim = null;
            activeTwist = null;
            slot.dirty = true;
          }
        } else if (
          curDrag &&
          curDrag.slot === slot &&
          curDrag.mode === 'twist' &&
          curDrag.resolved &&
          curDrag.stickerIds
        ) {
          const plane = slot.engine.axes[curDrag.resolved.axisIdx].planes[curDrag.resolved.planeIdx];
          activeTwist = {
            stickerIds: curDrag.stickerIds,
            rotMat: makePlaneRotation4D(plane.u, plane.v, curDrag.liveAngle),
          };
          slot.dirty = true;
        }

        if (slot.dirty) {
          slot.dirty = false;
          updateHyper4DVisuals(slot.visuals, slot.engine, {
            view4D: slot.view4D,
            projDist: 3.15,
            cellShrink: 0.76,
            stickerShrink: 0.84,
            outerCellMode: 'hide',
            activeTwist,
          });
        }

        const r = slot.el.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) continue;

        const left = r.left - hostRect.left;
        const bottom = hostRect.bottom - r.bottom;
        const clipLeft = Math.max(0, left);
        const clipBottom = Math.max(0, bottom);
        const clipRight = Math.min(hostRect.width, left + r.width);
        const clipTop = Math.min(hostRect.height, bottom + r.height);
        const clipW = clipRight - clipLeft;
        const clipH = clipTop - clipBottom;
        if (clipW <= 1 || clipH <= 1) continue;

        slot.camera.aspect = r.width / r.height;
        slot.camera.updateProjectionMatrix();
        slot.root.quaternion.copy(slot.camQuat);

        renderer.setViewport(left, bottom, r.width, r.height);
        renderer.setScissor(clipLeft, clipBottom, clipW, clipH);
        renderer.render(slot.scene, slot.camera);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      envTex.dispose();
      renderer.dispose();
    };
  }, []);

  // Sync mounted slots to current page items
  useEffect(() => {
    const activeIds = new Set(items.map((it) => it.id));
    for (const [id, slot] of slotsRef.current.entries()) {
      if (!activeIds.has(id)) {
        slot.visuals.dispose();
        slotsRef.current.delete(id);
      }
    }

    const nextMeta: Record<string, { stickers: number; twisted: boolean }> = {};
    for (const item of items) {
      const existing = slotsRef.current.get(item.id);
      const el = elMapRef.current.get(item.id);
      if (existing) {
        if (el) existing.el = el;
        nextMeta[item.id] = { stickers: existing.engine.stickers.length, twisted: existing.twisted };
        continue;
      }
      if (!el) continue;

      const engine = new Hyper4DEngine(item.config);
      const visuals = createHyper4DVisuals(engine);

      const scene = new THREE.Scene();
      scene.add(new THREE.AmbientLight(0xdbeafe, 0.56));
      const key = new THREE.DirectionalLight(0xffffff, 1.5);
      key.position.set(5, 7, 6);
      scene.add(key);
      const fill = new THREE.DirectionalLight(0xa5b4fc, 0.65);
      fill.position.set(-5, -3, 4);
      scene.add(fill);

      const root = new THREE.Group();
      const camQuat = make4DCardQuat();
      root.quaternion.copy(camQuat);
      root.add(visuals.group);
      scene.add(root);

      const camera = new THREE.PerspectiveCamera(36, 1.25, 0.1, 50);
      camera.position.set(0, 0, 6.4);

      slotsRef.current.set(item.id, {
        id: item.id,
        el,
        scene,
        camera,
        root,
        camQuat,
        view4D: identityMat4(),
        engine,
        visuals,
        dirty: true,
        twisted: false,
        snapAnim: null,
      });
      nextMeta[item.id] = { stickers: engine.stickers.length, twisted: false };
    }
    setCardMeta(nextMeta);
  }, [items]);

  // Cleanup all slots on unmount
  useEffect(() => {
    return () => {
      for (const s of slotsRef.current.values()) s.visuals.dispose();
      slotsRef.current.clear();
    };
  }, []);

  // Global pointer move / up listeners for live in-card 4D twisting, 3D orbit, & 4D W-rotation
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) return;
      const slot = d.slot;

      if (d.mode === 'orbit3d') {
        const dx = e.clientX - d.lastX;
        const dy = e.clientY - d.lastY;
        d.lastX = e.clientX;
        d.lastY = e.clientY;
        slot.camQuat
          .premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx * 0.009))
          .premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy * 0.009))
          .normalize();
        return;
      }

      if (d.mode === 'rotate4d') {
        const dx = e.clientX - d.lastX;
        const dy = e.clientY - d.lastY;
        d.lastX = e.clientX;
        d.lastY = e.clientY;
        const rXW = makeAxisPlaneRotation4D(0, 3, dx * 0.009);
        const rYW = makeAxisPlaneRotation4D(1, 3, -dy * 0.009);
        slot.view4D = orthonormalizeMat4(mulMat4(rYW, mulMat4(rXW, slot.view4D)));
        slot.dirty = true;
        return;
      }

      if (d.mode === 'pending' && d.stickerId !== undefined) {
        const dx = e.clientX - d.startX;
        const dy = e.clientY - d.startY;
        const dist = Math.hypot(dx, dy);
        if (dist < 8) return;
        const res = resolveHyper4DDrag(
          slot.engine,
          d.stickerId,
          new THREE.Vector2(dx / dist, dy / dist),
          slot.camera,
          slot.root.quaternion,
          slot.view4D,
          3.15,
          0.76,
          'outer',
        );
        if (!res) {
          d.mode = 'orbit3d';
          d.lastX = e.clientX;
          d.lastY = e.clientY;
          return;
        }
        d.mode = 'twist';
        d.resolved = res;
        d.stickerIds = slot.engine.getLayerStickerIds(res.axisIdx, res.layerIdx);
      }

      if (d.mode === 'twist' && d.resolved) {
        const along =
          (e.clientX - d.startX) * d.resolved.screenTangent.x +
          (e.clientY - d.startY) * d.resolved.screenTangent.y;
        const maxA = d.resolved.stepAngle * 1.35;
        d.liveAngle = Math.max(-maxA, Math.min(maxA, along * 0.013));
        slot.dirty = true;
      }
    };

    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) return;
      dragRef.current = null;
      if (d.mode === 'twist' && d.resolved && d.stickerIds) {
        const { axisIdx, layerIdx, planeIdx, stepAngle } = d.resolved;
        const live = d.liveAngle;
        const steps =
          Math.abs(live) >= stepAngle * 0.24
            ? Math.max(-2, Math.min(2, Math.round(live / stepAngle) || (live > 0 ? 1 : -1)))
            : 0;
        d.slot.snapAnim = {
          axisIdx,
          layerIdx,
          planeIdx,
          steps,
          stickerIds: d.stickerIds,
          startAngle: live,
          targetAngle: steps === 0 ? 0 : steps * stepAngle,
          elapsedMs: 0,
          durationMs: 150,
          isCancel: steps === 0,
        };
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const handleCardDown = (id: string, e: React.PointerEvent<HTMLDivElement>) => {
    const slot = slotsRef.current.get(id);
    if (!slot || slot.snapAnim) return;
    if (e.button === 2 || e.shiftKey) {
      dragRef.current = {
        slot,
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

    const rect = slot.el.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    slot.camera.aspect = rect.width / Math.max(1, rect.height);
    slot.camera.updateProjectionMatrix();
    slot.root.quaternion.copy(slot.camQuat);
    slot.root.updateMatrixWorld(true);

    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, slot.camera);
    const hits = rc.intersectObject(slot.visuals.solidMesh, false);
    if (hits.length > 0 && hits[0].faceIndex != null) {
      const stId = slot.visuals.triToStickerId[hits[0].faceIndex];
      if (stId >= 0) {
        dragRef.current = {
          slot,
          pointerId: e.pointerId,
          mode: 'pending',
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

    dragRef.current = {
      slot,
      pointerId: e.pointerId,
      mode: 'orbit3d',
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      liveAngle: 0,
    };
  };

  const resetCard = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const slot = slotsRef.current.get(id);
    if (!slot) return;
    slot.snapAnim = null;
    slot.engine.reset();
    slot.view4D = identityMat4();
    slot.camQuat = make4DCardQuat();
    slot.twisted = false;
    slot.dirty = true;
    setCardMeta((prev) => ({
      ...prev,
      [id]: { stickers: slot.engine.stickers.length, twisted: false },
    }));
  };

  return (
    <div ref={hostRef} style={{ position: 'relative', width: '100%', height: '100%' }}>
      <canvas ref={canvasRef} className="browser-shared-canvas" />
      <div
        className="browser-grid"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
      >
        {items.map((item) => {
          const meta = cardMeta[item.id];
          return (
            <div key={item.id} className="puzzle-card hyper4d-grid-card">
              <div
                className="puzzle-card-stage"
                ref={(el) => {
                  if (el) {
                    elMapRef.current.set(item.id, el);
                    const ex = slotsRef.current.get(item.id);
                    if (ex) ex.el = el;
                  } else {
                    elMapRef.current.delete(item.id);
                  }
                }}
                onPointerDown={(e) => handleCardDown(item.id, e)}
                onContextMenu={(e) => e.preventDefault()}
              >
                <div className="card-stage-badges">
                  <span className="card-hint-pill">Drag to twist · R-drag 4D</span>
                  {meta?.twisted && (
                    <button
                      type="button"
                      className="card-reset-btn"
                      onClick={(e) => resetCard(item.id, e)}
                      title="Reset 4D preview"
                    >
                      <RotateCcw size={11} />
                    </button>
                  )}
                </div>
                {onEditInLab &&
                  (item.config.family === 'hypercuboid' ||
                    (item.config.family === 'tesseract' && (item.config.n ?? 3) <= 4)) && (
                    <button
                      type="button"
                      className="card-lab-btn card-lab-hover-btn"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditInLab(item.config);
                      }}
                      title="Edit dimensions in Custom 4D Lab"
                    >
                      <SlidersHorizontal size={11} />
                      <span>Edit in Lab</span>
                    </button>
                  )}
              </div>

              <div className="puzzle-card-footer">
                <div className="puzzle-card-meta">
                  <div className="puzzle-card-name" title={item.name}>
                    {item.name}
                  </div>
                  <div className="puzzle-card-sub" title={item.subtitle}>
                    {item.schlafli}
                    {meta ? ` · ${meta.stickers} 3D pcs` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="card-open-btn"
                  onClick={() => onOpen(item.config)}
                >
                  <span>Open</span>
                  <ExternalLink size={12} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
