import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Move3d, Play, Pause, RotateCcw } from 'lucide-react';
import { Hyper4DConfig } from '../puzzle/types';
import {
  Hyper4DEngine,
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

interface Hyper4DPreviewStageProps {
  config: Hyper4DConfig;
  onStatsChange?: (stats: { name: string; subtitle: string; stickers: number; axes: number }) => void;
}

export const Hyper4DPreviewStage: React.FC<Hyper4DPreviewStageProps> = ({
  config,
  onStatsChange,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [autoSpin4D, setAutoSpin4D] = useState(true);
  const [twisted, setTwisted] = useState(false);

  const autoSpinRef = useRef(autoSpin4D);
  autoSpinRef.current = autoSpin4D;

  const engineRef = useRef<Hyper4DEngine>(new Hyper4DEngine(config));
  const visualsRef = useRef<Hyper4DVisuals | null>(null);
  const view4DRef = useRef<Mat4>(identityMat4());
  const dirtyRef = useRef(true);
  const onStatsRef = useRef(onStatsChange);
  onStatsRef.current = onStatsChange;

  const configKey = JSON.stringify(config);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const engine = new Hyper4DEngine(config);
    engineRef.current = engine;
    view4DRef.current = identityMat4();
    setTwisted(false);
    onStatsRef.current?.({
      name: engine.name,
      subtitle: engine.subtitle,
      stickers: engine.stickers.length,
      axes: engine.axes.length,
    });

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      36,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      50,
    );
    camera.position.set(0, 0, 6.9);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(5, 7, 6);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xa5b4fc, 0.65);
    fill.position.set(-5, -3, 4);
    scene.add(fill);

    const root = new THREE.Group();
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.58);
    const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.4);
    const camQuat = qYaw.multiply(qPitch).normalize();
    root.quaternion.copy(camQuat);
    scene.add(root);

    const visuals = createHyper4DVisuals(engine);
    visualsRef.current = visuals;
    root.add(visuals.group);
    dirtyRef.current = true;

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    let drag: {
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
    } | null = null;

    let snapAnim: {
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
    } | null = null;

    const pickSticker = (cx: number, cy: number): number | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.x = ((cx - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((cy - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(visuals.solidMesh, false);
      if (hits.length === 0) return null;
      const f = hits[0].faceIndex;
      if (f == null || f < 0 || f >= visuals.triToStickerId.length) return null;
      const id = visuals.triToStickerId[f];
      return id >= 0 ? id : null;
    };

    const onDown = (e: PointerEvent) => {
      renderer.domElement.setPointerCapture(e.pointerId);
      if (e.button === 2 || e.shiftKey) {
        drag = {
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
      if (!snapAnim) {
        const stId = pickSticker(e.clientX, e.clientY);
        if (stId !== null) {
          drag = {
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
      drag = {
        pointerId: e.pointerId,
        mode: 'orbit3d',
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        liveAngle: 0,
      };
    };

    const onMove = (e: PointerEvent) => {
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (drag.mode === 'orbit3d') {
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        camQuat
          .premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx * 0.008))
          .premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy * 0.008))
          .normalize();
        root.quaternion.copy(camQuat);
        return;
      }
      if (drag.mode === 'rotate4d') {
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        const rXW = makeAxisPlaneRotation4D(0, 3, dx * 0.009);
        const rYW = makeAxisPlaneRotation4D(1, 3, -dy * 0.009);
        view4DRef.current = orthonormalizeMat4(mulMat4(rYW, mulMat4(rXW, view4DRef.current)));
        dirtyRef.current = true;
        return;
      }
      if (drag.mode === 'pending' && drag.stickerId !== undefined) {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        const dist = Math.hypot(dx, dy);
        if (dist < 10) return;
        const res = resolveHyper4DDrag(
          engine,
          drag.stickerId,
          new THREE.Vector2(dx / dist, dy / dist),
          camera,
          root.quaternion,
          view4DRef.current,
          3.15,
          0.76,
          'outer',
        );
        if (!res) {
          drag.mode = 'orbit3d';
          drag.lastX = e.clientX;
          drag.lastY = e.clientY;
          return;
        }
        drag.mode = 'twist';
        drag.resolved = res;
        drag.stickerIds = engine.getLayerStickerIds(res.axisIdx, res.layerIdx);
      }
      if (drag.mode === 'twist' && drag.resolved) {
        const along =
          (e.clientX - drag.startX) * drag.resolved.screenTangent.x +
          (e.clientY - drag.startY) * drag.resolved.screenTangent.y;
        const maxA = drag.resolved.stepAngle * 1.35;
        drag.liveAngle = Math.max(-maxA, Math.min(maxA, along * 0.012));
        dirtyRef.current = true;
      }
    };

    const onUp = (e: PointerEvent) => {
      if (!drag || drag.pointerId !== e.pointerId) return;
      const cur = drag;
      drag = null;
      try {
        renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (cur.mode === 'twist' && cur.resolved && cur.stickerIds) {
        const { axisIdx, layerIdx, planeIdx, stepAngle } = cur.resolved;
        const live = cur.liveAngle;
        const steps =
          Math.abs(live) >= stepAngle * 0.24
            ? Math.max(-2, Math.min(2, Math.round(live / stepAngle) || (live > 0 ? 1 : -1)))
            : 0;
        snapAnim = {
          axisIdx,
          layerIdx,
          planeIdx,
          steps,
          stickerIds: cur.stickerIds,
          startAngle: live,
          targetAngle: steps === 0 ? 0 : steps * stepAngle,
          elapsedMs: 0,
          durationMs: 155,
          isCancel: steps === 0,
        };
      }
    };

    const onContext = (e: MouseEvent) => e.preventDefault();
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('contextmenu', onContext);

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    let rafId = 0;
    let lastT = performance.now();

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(50, Math.max(0, now - lastT));
      lastT = now;

      let activeTwist: { stickerIds: Set<number>; rotMat: Mat4 } | null = null;

      if (snapAnim) {
        snapAnim.elapsedMs += dt;
        const t = Math.min(1, snapAnim.elapsedMs / snapAnim.durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        const ang = snapAnim.startAngle + (snapAnim.targetAngle - snapAnim.startAngle) * eased;
        const plane = engine.axes[snapAnim.axisIdx].planes[snapAnim.planeIdx];
        activeTwist = {
          stickerIds: snapAnim.stickerIds,
          rotMat: makePlaneRotation4D(plane.u, plane.v, ang),
        };
        dirtyRef.current = true;
        if (t >= 1) {
          if (!snapAnim.isCancel) {
            const m = engine.makeMove(snapAnim.axisIdx, snapAnim.layerIdx, snapAnim.planeIdx, snapAnim.steps);
            engine.applyMove(m);
            soundEngine.playTurn(false);
            setTwisted(true);
          }
          snapAnim = null;
          activeTwist = null;
          dirtyRef.current = true;
        }
      } else if (drag?.mode === 'twist' && drag.resolved && drag.stickerIds) {
        const plane = engine.axes[drag.resolved.axisIdx].planes[drag.resolved.planeIdx];
        activeTwist = {
          stickerIds: drag.stickerIds,
          rotMat: makePlaneRotation4D(plane.u, plane.v, drag.liveAngle),
        };
      } else if (autoSpinRef.current && !drag) {
        // Gentle hypnotic 4D XW + YW precession when idle!
        const rXW = makeAxisPlaneRotation4D(0, 3, dt * 0.00032);
        const rYZ = makeAxisPlaneRotation4D(1, 2, dt * 0.00016);
        view4DRef.current = orthonormalizeMat4(mulMat4(rYZ, mulMat4(rXW, view4DRef.current)));
        dirtyRef.current = true;
      }

      if (dirtyRef.current) {
        dirtyRef.current = false;
        updateHyper4DVisuals(visuals, engine, {
          view4D: view4DRef.current,
          projDist: 3.15,
          cellShrink: 0.76,
          stickerShrink: 0.84,
          outerCellMode: 'hide',
          activeTwist,
        });
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('contextmenu', onContext);
      visuals.dispose();
      visualsRef.current = null;
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey]);

  const handleResetPreview = () => {
    engineRef.current.reset();
    view4DRef.current = identityMat4();
    dirtyRef.current = true;
    setTwisted(false);
  };

  return (
    <div className="hyper4d-preview-canvas-wrap">
      <div ref={hostRef} className="hyper4d-preview-canvas-host" />
      <div className="hyper4d-preview-floating-bar">
        <button
          type="button"
          className={`card-mini-btn ${autoSpin4D ? 'active' : ''}`}
          onClick={() => setAutoSpin4D((v) => !v)}
          title="Toggle gentle 4D rotation preview"
        >
          {autoSpin4D ? <Pause size={12} /> : <Play size={12} />}
          <span>{autoSpin4D ? '4D Spin' : 'Paused'}</span>
        </button>
        {twisted && (
          <button
            type="button"
            className="card-mini-btn"
            onClick={handleResetPreview}
            title="Reset 4D preview"
          >
            <RotateCcw size={12} />
            <span>Reset</span>
          </button>
        )}
      </div>
      <div className="hyper4d-preview-hint">
        <Move3d size={12} />
        <span>Left-drag sticker to twist in 4D · Right/Shift-drag to rotate W-axis</span>
      </div>
    </div>
  );
};
