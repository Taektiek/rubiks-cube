import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Box,
  ChevronLeft,
  ChevronRight,
  Dices,
  Disc,
  ExternalLink,
  Layers,
  Loader2,
  Minus,
  Octagon,
  Plus,
  RotateCcw,
  Search,
  Shapes,
  Sparkles,
  X,
} from 'lucide-react';
import {
  PCubesCatalogData,
  PCubesCatalogItem,
  PCubesEngine,
  PCubesRawPuzzle,
  PCubesTurnCheck,
} from '../puzzle/pcubesEngine';
import {
  DEFAULT_PROCEDURAL_PARAMS,
  ProceduralKind,
  ProceduralParams,
  generateProcedural3DPuzzle,
} from '../puzzle/procedural3d';
import { BuiltPCubesScene, buildPCubesVisuals } from '../puzzle/pcubesGeometry';
import {
  applyLivePCubesRotation,
  resolvePCubesDragAxis,
  syncPCubesMatrices,
} from '../puzzle/pcubesInteract';
import { CubeStyle, Hyper4DConfig, MagicTilePresetId, PuzzleMode } from '../puzzle/types';
import { HYPER4D_PRESETS } from '../puzzle/hyper4dEngine';
import { MAGICTILE_PRESETS } from '../puzzle/magicTileEngine';
import { Hyper4DPreviewStage } from './Hyper4DPreviewStage';
import { MagicTilePreviewStage } from './MagicTilePreviewStage';
import { soundEngine } from '../audio/soundEngine';

const FEATURED_NAMES = [
  "Rubik's cube 3x3x3",
  'Megaminx',
  'Pyraminx',
  'Skewb',
  'Square-1',
  'Curvy Copter',
  'Super Mixup I',
  'Bagua Illusion',
  'Helicopter Cube',
  'Gear Cube',
  '2x2x2',
  '4x4x4',
  'Dino Cube',
  'Rex Cube',
  'Mastermorphix',
  'Axis Cube',
  'Fisher Cube',
  'Crazy 3x3x3 Plus - Mercury',
  'Redi Cube',
  'Gigaminx',
  'Ivy Cube',
  'Ghost Cube 3x3x3',
  'Rhombic Dodecahedron',
  'Staircase Cube',
];

const DEFAULT_COLS = 4;
const DEFAULT_ROWS = 3;

// Module-level in-memory cache of fetched raw puzzles so re-opening browser is instant
const rawPuzzleMemCache = new Map<string, PCubesRawPuzzle>();
let catalogMemCache: PCubesCatalogData | null = null;

const pcubesDataUrl = (file: string): string =>
  `${import.meta.env.BASE_URL}pcubes/data/${file.split('/').map(encodeURIComponent).join('/')}.json`;

export async function fetchPCubesCatalog(): Promise<PCubesCatalogData> {
  if (catalogMemCache) return catalogMemCache;
  const res = await fetch(`${import.meta.env.BASE_URL}pcubes/catalog.json`);
  if (!res.ok) throw new Error(`Failed to load catalog (${res.status})`);
  const data = (await res.json()) as PCubesCatalogData;
  catalogMemCache = data;
  return data;
}

export async function fetchPCubesPuzzle(file: string): Promise<PCubesRawPuzzle> {
  const cached = rawPuzzleMemCache.get(file);
  if (cached) return cached;
  const res = await fetch(pcubesDataUrl(file));
  if (!res.ok) throw new Error(`Failed to load puzzle (${res.status})`);
  const data = (await res.json()) as PCubesRawPuzzle;
  if (data.ok) {
    // Keep cache bounded (~150 puzzles)
    if (rawPuzzleMemCache.size > 150) {
      const firstKey = rawPuzzleMemCache.keys().next().value;
      if (firstKey) rawPuzzleMemCache.delete(firstKey);
    }
    rawPuzzleMemCache.set(file, data);
  }
  return data;
}

interface CardSlotRuntime {
  file: string;
  el: HTMLDivElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  camQuat: THREE.Quaternion;
  engine: PCubesEngine;
  visuals: BuiltPCubesScene;
  anim: {
    check: PCubesTurnCheck;
    startAngle: number;
    targetAngle: number;
    elapsedMs: number;
    durationMs: number;
    isCancel: boolean;
  } | null;
  dirty: boolean;
  hasTwisted: boolean;
}

interface ActiveCardDrag {
  slot: CardSlotRuntime;
  pointerId: number;
  phase: 'orbit' | 'pending-turn' | 'dragging-turn';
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
}

function makePreviewCamQuat(): THREE.Quaternion {
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.62);
  const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.45);
  return qYaw.multiply(qPitch).normalize();
}

interface PuzzleBrowserProps {
  style: CubeStyle;
  currentMode: PuzzleMode;
  currentNxNSize: number;
  currentHyper4DConfig?: Hyper4DConfig;
  currentMagicTilePreset?: MagicTilePresetId;
  onSelectNxN: (size: number) => void;
  onSelectMixup: () => void;
  onSelectBagua: () => void;
  onSelectHyper4D: (config: Hyper4DConfig) => void;
  onSelectMagicTile: (presetId: MagicTilePresetId) => void;
  onSelectRandom: () => void;
  isLoadingRandom?: boolean;
  onSelectPuzzle: (item: PCubesCatalogItem, raw: PCubesRawPuzzle) => void;
  onClose: () => void;
}

export const PuzzleBrowser: React.FC<PuzzleBrowserProps> = ({
  style,
  currentMode,
  currentNxNSize,
  currentHyper4DConfig,
  currentMagicTilePreset,
  onSelectNxN,
  onSelectMixup,
  onSelectBagua,
  onSelectHyper4D,
  onSelectMagicTile,
  onSelectRandom,
  isLoadingRandom,
  onSelectPuzzle,
  onClose,
}) => {
  const [customN, setCustomN] = useState(currentNxNSize);
  const [labParams, setLabParams] = useState<ProceduralParams>(DEFAULT_PROCEDURAL_PARAMS);
  const [labRaw, setLabRaw] = useState<PCubesRawPuzzle | null>(null);
  const [hyper4DConfig, setHyper4DConfig] = useState<Hyper4DConfig>(
    currentHyper4DConfig ?? { family: 'tesseract', n: 3 },
  );
  const [magicTilePreset, setMagicTilePreset] = useState<MagicTilePresetId>(
    currentMagicTilePreset ?? 'klein-7-3',
  );
  const [hyper4DStats, setHyper4DStats] = useState<{
    name: string;
    subtitle: string;
    stickers: number;
    axes: number;
  } | null>(null);
  const [custom4DDims, setCustom4DDims] = useState<[number, number, number, number]>([3, 3, 2, 2]);
  const [catalog, setCatalog] = useState<PCubesCatalogData | null>(catalogMemCache);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('__FEATURED__');
  const [page, setPage] = useState(0);
  const [gridDims, setGridDims] = useState<{ cols: number; rows: number }>({
    cols: DEFAULT_COLS,
    rows: DEFAULT_ROWS,
  });
  const [slotStates, setSlotStates] = useState<
    Record<string, { status: 'loading' | 'ready' | 'error'; twisted?: boolean; parts?: number }>
  >({});

  const pageSize = gridDims.cols * gridDims.rows;

  const gridViewportRef = useRef<HTMLDivElement | null>(null);
  const sharedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cardElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const slotsRef = useRef<Map<string, CardSlotRuntime>>(new Map());
  const activeDragRef = useRef<ActiveCardDrag | null>(null);

  // Load catalog on mount
  useEffect(() => {
    if (catalog) return;
    let alive = true;
    fetchPCubesCatalog()
      .then((d) => {
        if (alive) setCatalog(d);
      })
      .catch((err) => {
        if (alive) setCatalogError(String(err));
      });
    return () => {
      alive = false;
    };
  }, [catalog]);

  const featuredPuzzles = useMemo(() => {
    if (!catalog) return [];
    const picked: PCubesCatalogItem[] = [];
    const used = new Set<number>();
    for (const target of FEATURED_NAMES) {
      const lower = target.toLowerCase();
      const exact = catalog.puzzles.find(
        (p) => !used.has(p.id) && p.name.toLowerCase() === lower,
      );
      const partial =
        exact ||
        catalog.puzzles.find(
          (p) => !used.has(p.id) && p.name.toLowerCase().includes(lower),
        );
      if (partial) {
        used.add(partial.id);
        picked.push(partial);
      }
    }
    return picked;
  }, [catalog]);

  // Filter puzzles cleanly
  const filteredPuzzles = useMemo(() => {
    if (!catalog) return [];
    const q = search.trim().toLowerCase();

    if (q) {
      return catalog.puzzles.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.inventor.toLowerCase().includes(q),
      );
    }

    if (selectedCategory === '__FEATURED__') {
      return featuredPuzzles;
    }

    if (selectedCategory === '__ALL__') {
      return catalog.puzzles;
    }

    return catalog.puzzles.filter(
      (p) => `${p.group} > ${p.category}` === selectedCategory,
    );
  }, [catalog, featuredPuzzles, search, selectedCategory]);

  // Reset page when filter changes
  useEffect(() => {
    setPage(0);
  }, [search, selectedCategory]);

  const totalPages = Math.max(1, Math.ceil(filteredPuzzles.length / pageSize));
  useEffect(() => {
    if (page >= totalPages) setPage(Math.max(0, totalPages - 1));
  }, [page, totalPages]);

  const pageItems = useMemo(
    () => filteredPuzzles.slice(page * pageSize, (page + 1) * pageSize),
    [filteredPuzzles, page, pageSize],
  );

  // Group sidebar categories by top-level group
  const groupedCategories = useMemo(() => {
    if (!catalog) return [];
    const map = new Map<string, { group: string; items: typeof catalog.categories }>();
    for (const c of catalog.categories) {
      let g = map.get(c.group);
      if (!g) {
        g = { group: c.group, items: [] };
        map.set(c.group, g);
      }
      g.items.push(c);
    }
    return Array.from(map.values());
  }, [catalog]);

  // Single Shared Three.js Scissor WebGLRenderer loop for ALL visible preview cards!
  useEffect(() => {
    const canvas = sharedCanvasRef.current;
    const scrollContainer = gridViewportRef.current;
    if (!canvas || !scrollContainer) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTex = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();

    // Attach shared env to any existing scenes
    const envRef = { texture: envTex };
    (renderer as unknown as { __envTex?: THREE.Texture }).__envTex = envTex;

    const updateCanvasSize = () => {
      const rect = scrollContainer.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        renderer.setSize(rect.width, rect.height, false);
        const cols = Math.max(2, Math.min(4, Math.floor((rect.width - 20) / 225)));
        const rows = Math.max(2, Math.min(3, Math.floor((rect.height - 20) / 210)));
        setGridDims((prev) => (prev.cols === cols && prev.rows === rows ? prev : { cols, rows }));
      }
    };
    updateCanvasSize();
    const ro = new ResizeObserver(updateCanvasSize);
    ro.observe(scrollContainer);

    let rafId = 0;
    let prevTime = performance.now();

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dtMs = Math.min(50, now - prevTime);
      prevTime = now;

      const hostRect = scrollContainer.getBoundingClientRect();
      if (hostRect.width <= 0 || hostRect.height <= 0) return;

      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.setScissorTest(true);

      for (const slot of slotsRef.current.values()) {
        // Assign shared studio reflections lazily
        if (slot.scene.environment !== envRef.texture) {
          slot.scene.environment = envRef.texture;
        }

        // Advance active twist snap animation if any
        if (slot.anim) {
          const a = slot.anim;
          a.elapsedMs += dtMs;
          const p = Math.min(1, a.elapsedMs / a.durationMs);
          const ease = 1 - Math.pow(1 - p, 3);
          const angle = a.startAngle + (a.targetAngle - a.startAngle) * ease;
          applyLivePCubesRotation(
            slot.engine,
            slot.visuals.partGroups,
            a.check.axisIdx,
            a.check.partIndices,
            angle,
          );
          if (p >= 1) {
            if (!a.isCancel && Math.abs(a.targetAngle) > 1e-3) {
              slot.engine.applyTurn(a.check.axisIdx, a.check.layersMask, a.targetAngle);
              slot.hasTwisted = true;
              setSlotStates((prev) => ({
                ...prev,
                [slot.file]: {
                  ...(prev[slot.file] || { status: 'ready' }),
                  twisted: true,
                },
              }));
            }
            syncPCubesMatrices(slot.engine, slot.visuals.partGroups);
            slot.anim = null;
          }
        }

        const rect = slot.el.getBoundingClientRect();
        // Cull completely off-screen cards
        if (
          rect.bottom < hostRect.top ||
          rect.top > hostRect.bottom ||
          rect.right < hostRect.left ||
          rect.left > hostRect.right ||
          rect.width < 10 ||
          rect.height < 10
        ) {
          continue;
        }

        // Compute full viewport for the card, and scissor clamped cleanly to the scroll viewport
        const left = Math.round(rect.left - hostRect.left);
        const bottom = Math.round(hostRect.bottom - rect.bottom);
        const w = Math.round(rect.width);
        const h = Math.round(rect.height);

        const clipLeft = Math.max(0, left);
        const clipBottom = Math.max(0, bottom);
        const clipRight = Math.min(Math.round(hostRect.width), left + w);
        const clipTop = Math.min(Math.round(hostRect.height), bottom + h);
        const clipW = clipRight - clipLeft;
        const clipH = clipTop - clipBottom;
        if (clipW <= 0 || clipH <= 0) continue;

        // Update camera aspect & transform
        const aspect = w / h;
        if (Math.abs(slot.camera.aspect - aspect) > 0.005) {
          slot.camera.aspect = aspect;
          slot.camera.updateProjectionMatrix();
        }
        const pos = new THREE.Vector3(0, 0, 5.2).applyQuaternion(slot.camQuat);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(slot.camQuat);
        slot.camera.position.copy(pos);
        slot.camera.up.copy(up);
        slot.camera.lookAt(0, 0, 0);

        renderer.setViewport(left, bottom, w, h);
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

  const isLabMode = !search.trim() && selectedCategory === '__LAB__';
  const is4DMode = !search.trim() && selectedCategory === '__HYPER4D__';
  const isMagicTileMode = !search.trim() && selectedCategory === '__MAGICTILE__';

  // Dispose any 3D grid slots while in 4D Hyperspace or MagicTile mode so the shared canvas stays clear
  useEffect(() => {
    if (!is4DMode && !isMagicTileMode) return;
    for (const [k, slot] of slotsRef.current.entries()) {
      slot.visuals.dispose();
      slotsRef.current.delete(k);
    }
  }, [is4DMode, isMagicTileMode]);

  // Generate procedural 3D puzzle live when in 3D Lab mode
  useEffect(() => {
    if (!isLabMode) return;
    const raw = generateProcedural3DPuzzle(labParams);
    setLabRaw(raw);
  }, [isLabMode, labParams]);

  // Mount live 3D Lab puzzle into the shared Three.js scissor renderer
  useEffect(() => {
    const LAB_KEY = '__LAB_PREVIEW__';
    if (!isLabMode || !labRaw) {
      const existing = slotsRef.current.get(LAB_KEY);
      if (existing) {
        existing.visuals.dispose();
        slotsRef.current.delete(LAB_KEY);
      }
      return;
    }

    // Dispose any grid cards while in Lab mode
    for (const [k, slot] of slotsRef.current.entries()) {
      if (k !== LAB_KEY) {
        slot.visuals.dispose();
        slotsRef.current.delete(k);
      }
    }

    const el = cardElMapRef.current.get(LAB_KEY);
    if (!el) return;

    const prevSlot = slotsRef.current.get(LAB_KEY);
    const prevQuat = prevSlot ? prevSlot.camQuat.clone() : makePreviewCamQuat();
    if (prevSlot) {
      prevSlot.visuals.dispose();
      slotsRef.current.delete(LAB_KEY);
    }

    const engine = new PCubesEngine(labRaw);
    const visuals = buildPCubesVisuals(engine, style, { isPreview: false });

    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 0.45));
    const key = new THREE.DirectionalLight(0xfffaf2, 1.35);
    key.position.set(4, 6, 5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xdbeafe, 0.65);
    fill.position.set(-5, -2, 3);
    scene.add(fill);
    scene.add(visuals.root);

    const camera = new THREE.PerspectiveCamera(36, 1.35, 0.1, 50);

    slotsRef.current.set(LAB_KEY, {
      file: LAB_KEY,
      el,
      scene,
      camera,
      camQuat: prevQuat,
      engine,
      visuals,
      anim: null,
      dirty: true,
      hasTwisted: false,
    });
  }, [isLabMode, labRaw, style]);

  // Load & mount the current page's puzzles into interactive 3D slots!
  useEffect(() => {
    if (isLabMode || is4DMode || isMagicTileMode) return;
    let cancelled = false;

    // Dispose slots not on the current page
    const activeFiles = new Set(pageItems.map((p) => p.file));
    for (const [file, slot] of slotsRef.current.entries()) {
      if (!activeFiles.has(file)) {
        slot.visuals.dispose();
        slotsRef.current.delete(file);
      }
    }

    // Mark loading status for new cards
    const nextStatus: Record<string, { status: 'loading' | 'ready' | 'error'; twisted?: boolean; parts?: number }> = {};
    for (const item of pageItems) {
      const existing = slotsRef.current.get(item.file);
      if (existing) {
        nextStatus[item.file] = {
          status: 'ready',
          twisted: existing.hasTwisted,
          parts: existing.engine.parts.length,
        };
      } else {
        nextStatus[item.file] = { status: 'loading' };
      }
    }
    setSlotStates(nextStatus);

    // Fetch & build each puzzle on the page
    pageItems.forEach((item) => {
      if (slotsRef.current.has(item.file)) return;
      fetchPCubesPuzzle(item.file)
        .then((raw) => {
          if (cancelled) return;
          if (!raw.ok || raw.parts.length === 0) {
            setSlotStates((prev) => ({ ...prev, [item.file]: { status: 'error' } }));
            return;
          }
          const el = cardElMapRef.current.get(item.file);
          if (!el) return;

          const engine = new PCubesEngine(raw);
          const visuals = buildPCubesVisuals(engine, style, { isPreview: true });

          const scene = new THREE.Scene();
          const ambient = new THREE.AmbientLight(0xffffff, 0.45);
          scene.add(ambient);
          const key = new THREE.DirectionalLight(0xfffaf2, 1.3);
          key.position.set(4, 6, 5);
          scene.add(key);
          const fill = new THREE.DirectionalLight(0xdbeafe, 0.65);
          fill.position.set(-5, -2, 3);
          scene.add(fill);
          scene.add(visuals.root);

          const camera = new THREE.PerspectiveCamera(36, 1.35, 0.1, 50);

          slotsRef.current.set(item.file, {
            file: item.file,
            el,
            scene,
            camera,
            camQuat: makePreviewCamQuat(),
            engine,
            visuals,
            anim: null,
            dirty: true,
            hasTwisted: false,
          });

          setSlotStates((prev) => ({
            ...prev,
            [item.file]: { status: 'ready', twisted: false, parts: engine.parts.length },
          }));
        })
        .catch(() => {
          if (!cancelled) {
            setSlotStates((prev) => ({ ...prev, [item.file]: { status: 'error' } }));
          }
        });
    });

    return () => {
      cancelled = true;
    };
  }, [isLabMode, is4DMode, isMagicTileMode, pageItems, style]);

  // Cleanup all slots on unmount
  useEffect(() => {
    return () => {
      for (const slot of slotsRef.current.values()) {
        slot.visuals.dispose();
      }
      slotsRef.current.clear();
    };
  }, []);

  // Global pointer move / up listeners for smooth in-card twisting & orbiting!
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = activeDragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const slot = drag.slot;

      if (drag.phase === 'orbit') {
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        const localUp = new THREE.Vector3(0, 1, 0).applyQuaternion(slot.camQuat);
        const localRight = new THREE.Vector3(1, 0, 0).applyQuaternion(slot.camQuat);
        slot.camQuat
          .premultiply(new THREE.Quaternion().setFromAxisAngle(localUp, -dx * 0.01))
          .premultiply(new THREE.Quaternion().setFromAxisAngle(localRight, -dy * 0.01))
          .normalize();
        return;
      }

      const totalDx = e.clientX - drag.startX;
      const totalDy = e.clientY - drag.startY;
      const dist = Math.hypot(totalDx, totalDy);

      if (drag.phase === 'pending-turn') {
        if (dist < 6) return;
        const rect = slot.el.getBoundingClientRect();
        const resolved = resolvePCubesDragAxis(
          slot.engine,
          slot.camera,
          rect,
          drag.partIdx,
          drag.hitPoint,
          drag.hitNormal,
          totalDx,
          totalDy,
        );
        if (!resolved) {
          drag.phase = 'orbit';
          drag.lastX = e.clientX;
          drag.lastY = e.clientY;
          return;
        }
        drag.check = resolved.check;
        drag.screenDirX = resolved.screenDirX;
        drag.screenDirY = resolved.screenDirY;
        drag.phase = 'dragging-turn';
      }

      if (drag.phase === 'dragging-turn' && drag.check) {
        const now = performance.now();
        const dtSec = Math.max(0.004, (now - drag.lastTime) / 1000);
        const proj = totalDx * drag.screenDirX + totalDy * drag.screenDirY;
        const angle = proj * 0.016;
        drag.velRadPerSec = drag.velRadPerSec * 0.6 + ((angle - drag.currentAngle) / dtSec) * 0.4;
        drag.currentAngle = angle;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        drag.lastTime = now;

        applyLivePCubesRotation(
          slot.engine,
          slot.visuals.partGroups,
          drag.check.axisIdx,
          drag.check.partIndices,
          angle,
        );
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const drag = activeDragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      activeDragRef.current = null;

      if (drag.phase === 'dragging-turn' && drag.check) {
        const snap = drag.slot.engine.snapAngleForTurn(
          drag.check,
          drag.currentAngle,
          drag.velRadPerSec,
        );
        if (Math.abs(snap) > 1e-3) {
          soundEngine.playTurn(Math.abs(snap) < Math.PI / 2 - 0.1);
        }
        drag.slot.anim = {
          check: drag.check,
          startAngle: drag.currentAngle,
          targetAngle: snap,
          elapsedMs: 0,
          durationMs: 110,
          isCancel: Math.abs(snap) < 1e-3,
        };
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  const handleCardPointerDown = (file: string, e: React.PointerEvent<HTMLDivElement>) => {
    const slot = slotsRef.current.get(file);
    if (!slot) return;

    // Finish any pending snap animation immediately
    if (slot.anim) {
      if (!slot.anim.isCancel && Math.abs(slot.anim.targetAngle) > 1e-3) {
        slot.engine.applyTurn(slot.anim.check.axisIdx, slot.anim.check.layersMask, slot.anim.targetAngle);
      }
      syncPCubesMatrices(slot.engine, slot.visuals.partGroups);
      slot.anim = null;
    }

    if (e.button === 2 || e.button === 1) {
      e.preventDefault();
      activeDragRef.current = {
        slot,
        pointerId: e.pointerId,
        phase: 'orbit',
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        lastTime: performance.now(),
        partIdx: -1,
        hitPoint: new THREE.Vector3(),
        hitNormal: new THREE.Vector3(),
        check: null,
        screenDirX: 1,
        screenDirY: 0,
        currentAngle: 0,
        velRadPerSec: 0,
      };
      return;
    }

    if (e.button !== 0) return;

    // Raycast against this preview card's live 3D puzzle!
    const rect = slot.el.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, slot.camera);
    const hits = raycaster.intersectObjects(slot.visuals.root.children, true);

    let hitPiece = -1;
    let hitPoint = new THREE.Vector3();
    let hitNormal = new THREE.Vector3(0, 1, 0);

    for (const h of hits) {
      const pid = h.object.userData?.pieceId;
      if (typeof pid === 'number' && h.face) {
        hitPiece = pid;
        hitPoint = h.point.clone();
        const nm = new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld);
        hitNormal = h.face.normal.clone().applyMatrix3(nm).normalize();
        break;
      }
    }

    activeDragRef.current = {
      slot,
      pointerId: e.pointerId,
      phase: hitPiece >= 0 ? 'pending-turn' : 'orbit',
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastTime: performance.now(),
      partIdx: hitPiece,
      hitPoint,
      hitNormal,
      check: null,
      screenDirX: 1,
      screenDirY: 0,
      currentAngle: 0,
      velRadPerSec: 0,
    };
  };

  const resetPreviewSlot = (file: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const slot = slotsRef.current.get(file);
    if (!slot) return;
    slot.anim = null;
    slot.engine.reset();
    syncPCubesMatrices(slot.engine, slot.visuals.partGroups);
    slot.camQuat.copy(makePreviewCamQuat());
    slot.hasTwisted = false;
    setSlotStates((prev) => ({
      ...prev,
      [file]: { ...(prev[file] || { status: 'ready' }), twisted: false },
    }));
  };

  const openPuzzleInStudio = async (item: PCubesCatalogItem) => {
    const slot = slotsRef.current.get(item.file);
    if (slot) {
      onSelectPuzzle(item, slot.engine.raw);
      return;
    }
    const raw = await fetchPCubesPuzzle(item.file);
    if (raw.ok) {
      onSelectPuzzle(item, raw);
    }
  };

  return (
    <div className="browser-backdrop" role="dialog" aria-label="pCubes Puzzle Library">
      <div className="browser-modal glass-pill">
        {/* Header */}
        <div className="browser-header">
          <div className="browser-title-wrap">
            <Layers size={18} color="#818cf8" />
            <div>
              <h2>pCubes Library</h2>
              <p>
                {catalog ? `${catalog.total.toLocaleString()} interactive 3D puzzles` : 'Loading catalog…'}
                {' · '}
                Drag directly on any preview to test-twist it!
              </p>
            </div>
          </div>

          <div className="browser-search-wrap">
            <Search size={15} color="#98a2b3" />
            <input
              type="text"
              placeholder={
                catalog
                  ? `Search all ${catalog.total.toLocaleString()} puzzles (e.g. Megaminx, Bagua, Crazy, Skewb, Sphere)...`
                  : 'Search all 6,500+ puzzles (e.g. Megaminx, Bagua, Crazy, Skewb, Sphere)...'
              }
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            />
            {search && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                style={{ height: 24, padding: '0 4px' }}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="turn-chip"
            onClick={onSelectRandom}
            disabled={isLoadingRandom}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              background: 'rgba(129, 140, 248, 0.16)',
              borderColor: 'rgba(129, 140, 248, 0.42)',
              color: '#e0e7ff',
              whiteSpace: 'nowrap',
            }}
            title={
              catalog
                ? `Load a random puzzle from all ${catalog.total.toLocaleString()} puzzles`
                : 'Load a random 3D puzzle'
            }
          >
            {isLoadingRandom ? <Loader2 size={14} className="spin" /> : <Dices size={14} />}
            <span>Random</span>
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close puzzle browser"
          >
            <X size={18} />
          </button>
        </div>

        {/* Studio Originals Quick Strip (Custom NxN, Oskar's Mixup, DaYan Bagua) */}
        <div className="browser-originals-strip">
          <span className="originals-label">Studio Originals</span>
          {[2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              className={`mode-btn ${currentMode === 'nxn' && currentNxNSize === n ? 'active' : ''}`}
              onClick={() => {
                onSelectNxN(n);
                onClose();
              }}
            >
              {n}×{n}
            </button>
          ))}
          <div className="nxn-stepper" title="Custom N×N cube (2×2 to 10×10)">
            <button
              type="button"
              className="step-btn"
              disabled={customN <= 2}
              onClick={() => setCustomN((n) => Math.max(2, n - 1))}
              aria-label="Decrease N"
            >
              <Minus size={12} />
            </button>
            <span
              className="nxn-label"
              onClick={() => {
                onSelectNxN(customN);
                onClose();
              }}
              title="Click to open this N×N cube"
            >
              {customN}×{customN}
            </span>
            <button
              type="button"
              className="step-btn"
              disabled={customN >= 10}
              onClick={() => setCustomN((n) => Math.min(10, n + 1))}
              aria-label="Increase N"
            >
              <Plus size={12} />
            </button>
          </div>

          <div className="mode-divider" />

          <button
            type="button"
            className={`mode-btn mixup-btn ${currentMode === 'mixup' ? 'active' : ''}`}
            onClick={() => {
              onSelectMixup();
              onClose();
            }}
          >
            <Sparkles size={13} />
            Mixup Cube
          </button>

          <button
            type="button"
            className={`mode-btn bagua-btn ${currentMode === 'bagua' ? 'active' : ''}`}
            onClick={() => {
              onSelectBagua();
              onClose();
            }}
          >
            <Octagon size={13} />
            DaYan Bagua
          </button>

          <button
            type="button"
            className={`mode-btn hyper4d-btn ${currentMode === 'hyper4d' ? 'active' : ''}`}
            onClick={() => {
              onSelectHyper4D({ family: 'tesseract', n: 3 });
              onClose();
            }}
          >
            <Box size={13} />
            3⁴ Tesseract
          </button>

          <button
            type="button"
            className={`mode-btn magictile-btn ${currentMode === 'magictile' ? 'active' : ''}`}
            onClick={() => {
              onSelectMagicTile('klein-7-3');
              onClose();
            }}
          >
            <Disc size={13} />
            Klein &#123;7,3&#125;
          </button>
        </div>

        <div className="browser-body">
          {/* Left Category Sidebar */}
          <aside className="browser-sidebar">
            <button
              type="button"
              className={`cat-item ${!search && selectedCategory === '__FEATURED__' ? 'active' : ''}`}
              onClick={() => {
                setSearch('');
                setSelectedCategory('__FEATURED__');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={13} color="#fbbf24" />
                Featured Classics
              </span>
              <span className="cat-count">{featuredPuzzles.length}</span>
            </button>

            <button
              type="button"
              className={`cat-item ${isLabMode ? 'active' : ''}`}
              onClick={() => {
                setSearch('');
                setSelectedCategory('__LAB__');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Shapes size={13} color="#34d399" />
                3D Generator Lab
              </span>
              <span className="cat-count">∞</span>
            </button>

            <button
              type="button"
              className={`cat-item ${is4DMode ? 'active' : ''}`}
              onClick={() => {
                setSearch('');
                setSelectedCategory('__HYPER4D__');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Box size={13} color="#e879f9" />
                4D Hyperspace
              </span>
              <span className="cat-count">4D</span>
            </button>

            <button
              type="button"
              className={`cat-item ${isMagicTileMode ? 'active' : ''}`}
              onClick={() => {
                setSearch('');
                setSelectedCategory('__MAGICTILE__');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Disc size={13} color="#38bdf8" />
                MagicTile H²/T²
              </span>
              <span className="cat-count">{MAGICTILE_PRESETS.length}</span>
            </button>

            <button
              type="button"
              className={`cat-item ${!search && selectedCategory === '__ALL__' ? 'active' : ''}`}
              onClick={() => {
                setSearch('');
                setSelectedCategory('__ALL__');
              }}
            >
              <span>All Puzzles</span>
              <span className="cat-count">{catalog?.total ?? 0}</span>
            </button>

            {groupedCategories.map((grp) => (
              <div key={grp.group} className="cat-group">
                <div className="cat-group-title">{grp.group}</div>
                {grp.items.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className={`cat-item ${!search && selectedCategory === c.key ? 'active' : ''}`}
                    onClick={() => {
                      setSearch('');
                      setSelectedCategory(c.key);
                    }}
                  >
                    <span className="cat-name">{c.category}</span>
                    <span className="cat-count">{c.count}</span>
                  </button>
                ))}
              </div>
            ))}
          </aside>

          {/* Right Interactive 3D Grid */}
          <div className="browser-main">
            {catalogError && (
              <div className="browser-empty">Failed to load catalog: {catalogError}</div>
            )}

            <div className="browser-grid-host" ref={gridViewportRef}>
              {/* Single shared WebGL Scissor Canvas rendering all 12 live 3D cards! */}
              <canvas ref={sharedCanvasRef} className="browser-shared-canvas" />

              <div className="browser-grid-scroll">
                {isMagicTileMode ? (
                  <div className="lab-layout hyper4d-lab-layout">
                    <div className="lab-controls hyper4d-controls-col">
                      <div className="lab-section-title">Hyperbolic (H²) &amp; Torus (T²) Surfaces</div>
                      <div className="hyper4d-preset-list">
                        {MAGICTILE_PRESETS.map((preset) => {
                          const isSelected = magicTilePreset === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              className={`hyper4d-preset-card magictile-preset-card ${isSelected ? 'active' : ''}`}
                              onClick={() => setMagicTilePreset(preset.id)}
                            >
                              <div className="hyper4d-preset-top">
                                <span className="hyper4d-preset-name">{preset.name}</span>
                                <span className="hyper4d-preset-badge magictile-badge">{preset.badge}</span>
                              </div>
                              <div className="hyper4d-preset-sub">{preset.subtitle}</div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="lab-summary">
                        {(() => {
                          const activeP =
                            MAGICTILE_PRESETS.find((x) => x.id === magicTilePreset) ?? MAGICTILE_PRESETS[0];
                          return (
                            <>
                              <div className="lab-summary-name">{activeP.name}</div>
                              <div className="lab-summary-meta">
                                {activeP.faceCount} quotient faces · Genus {activeP.genus} ·{' '}
                                {activeP.faceCount * (1 + 2 * activeP.p)} stickers
                              </div>
                            </>
                          );
                        })()}
                        <button
                          type="button"
                          className="action-btn primary"
                          style={{ width: '100%', justifyContent: 'center', marginTop: 10 }}
                          onClick={() => {
                            onSelectMagicTile(magicTilePreset);
                            onClose();
                          }}
                        >
                          <ExternalLink size={14} />
                          <span>Open MagicTile in Studio</span>
                        </button>
                      </div>
                    </div>

                    <div className="lab-preview-wrap hyper4d-preview-wrap">
                      <MagicTilePreviewStage presetId={magicTilePreset} />
                    </div>
                  </div>
                ) : is4DMode ? (
                  <div className="lab-layout hyper4d-lab-layout">
                    <div className="lab-controls hyper4d-controls-col">
                      <div className="lab-section-title">4D Polychora & Tesseracts</div>
                      <div className="hyper4d-preset-list">
                        {HYPER4D_PRESETS.map((preset) => {
                          const isSelected =
                            JSON.stringify(hyper4DConfig) === JSON.stringify(preset.config);
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              className={`hyper4d-preset-card ${isSelected ? 'active' : ''}`}
                              onClick={() => setHyper4DConfig(preset.config)}
                            >
                              <div className="hyper4d-preset-top">
                                <span className="hyper4d-preset-name">{preset.name}</span>
                                <span className="hyper4d-preset-badge">{preset.badge}</span>
                              </div>
                              <div className="hyper4d-preset-sub">{preset.subtitle}</div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="lab-section-title" style={{ marginTop: 12 }}>
                        Custom 4D Hypercuboid (X×Y×Z×W)
                      </div>
                      <div className="lab-param-stack">
                        {(['X', 'Y', 'Z', 'W'] as const).map((label, idx) => (
                          <label key={label} className="lab-slider-row">
                            <span>{label} Layers</span>
                            <input
                              type="range"
                              min={1}
                              max={4}
                              step={1}
                              value={custom4DDims[idx]}
                              onChange={(e) => {
                                const next: [number, number, number, number] = [...custom4DDims] as [
                                  number,
                                  number,
                                  number,
                                  number,
                                ];
                                next[idx] = Number(e.target.value);
                                setCustom4DDims(next);
                                setHyper4DConfig({ family: 'hypercuboid', dims: next });
                              }}
                            />
                            <span className="lab-val">{custom4DDims[idx]}</span>
                          </label>
                        ))}
                      </div>

                      <div className="lab-summary">
                        {hyper4DStats && (
                          <>
                            <div className="lab-summary-name">{hyper4DStats.name}</div>
                            <div className="lab-summary-meta">
                              {hyper4DStats.stickers} 3D stickers · {hyper4DStats.axes} hyper-axes
                            </div>
                          </>
                        )}
                        <button
                          type="button"
                          className="action-btn primary"
                          style={{ width: '100%', justifyContent: 'center', marginTop: 10 }}
                          onClick={() => {
                            onSelectHyper4D(hyper4DConfig);
                            onClose();
                          }}
                        >
                          <ExternalLink size={14} />
                          <span>Open 4D Puzzle in Studio (with Robot Arms)</span>
                        </button>
                      </div>
                    </div>

                    <div className="lab-preview-wrap hyper4d-preview-wrap">
                      <Hyper4DPreviewStage
                        config={hyper4DConfig}
                        onStatsChange={setHyper4DStats}
                      />
                    </div>
                  </div>
                ) : isLabMode ? (
                  <div className="lab-layout">
                    <div className="lab-controls">
                      <div className="lab-section-title">Generator Family</div>
                      <div className="lab-kind-grid">
                        {(
                          [
                            ['cuboid', 'Cuboid A×B×C'],
                            ['prism', 'N-gon Prism'],
                            ['tetrahedron', 'Pyraminx'],
                            ['octahedron', 'Octahedron (FTO)'],
                            ['dodecahedron', 'Dodecahedron'],
                            ['skewb', 'Vertex / Edge'],
                            ['sphere', 'Geodesic Sphere'],
                          ] as [ProceduralKind, string][]
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            type="button"
                            className={`turn-chip ${labParams.kind === k ? 'lab-chip-active' : ''}`}
                            onClick={() => setLabParams((p) => ({ ...p, kind: k }))}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="lab-section-title" style={{ marginTop: 12 }}>
                        Parameters
                      </div>

                      {labParams.kind === 'cuboid' && (
                        <div className="lab-param-stack">
                          {(['cuboidA', 'cuboidB', 'cuboidC'] as const).map((field, idx) => (
                            <label key={field} className="lab-slider-row">
                              <span>Axis {['X', 'Y', 'Z'][idx]} Layers</span>
                              <input
                                type="range"
                                min={1}
                                max={6}
                                step={1}
                                value={labParams[field]}
                                onChange={(e) =>
                                  setLabParams((p) => ({ ...p, [field]: Number(e.target.value) }))
                                }
                              />
                              <span className="lab-val">{labParams[field]}</span>
                            </label>
                          ))}
                          <label className="lab-check-row">
                            <input
                              type="checkbox"
                              checked={labParams.cuboidShapeshift}
                              onChange={(e) =>
                                setLabParams((p) => ({ ...p, cuboidShapeshift: e.target.checked }))
                              }
                            />
                            <span>Allow 90° shapeshifting on rectangular faces</span>
                          </label>
                        </div>
                      )}

                      {labParams.kind === 'prism' && (
                        <div className="lab-param-stack">
                          <label className="lab-slider-row">
                            <span>Polygon Sides (N)</span>
                            <input
                              type="range"
                              min={3}
                              max={10}
                              step={1}
                              value={labParams.prismSides}
                              onChange={(e) =>
                                setLabParams((p) => ({ ...p, prismSides: Number(e.target.value) }))
                              }
                            />
                            <span className="lab-val">{labParams.prismSides}</span>
                          </label>
                          <label className="lab-slider-row">
                            <span>Horizontal Layers</span>
                            <input
                              type="range"
                              min={2}
                              max={5}
                              step={1}
                              value={labParams.prismLayers}
                              onChange={(e) =>
                                setLabParams((p) => ({ ...p, prismLayers: Number(e.target.value) }))
                              }
                            />
                            <span className="lab-val">{labParams.prismLayers}</span>
                          </label>
                        </div>
                      )}

                      {(labParams.kind === 'tetrahedron' || labParams.kind === 'octahedron') && (
                        <div className="lab-param-stack">
                          <label className="lab-slider-row">
                            <span>Layers (N)</span>
                            <input
                              type="range"
                              min={2}
                              max={labParams.kind === 'tetrahedron' ? 5 : 4}
                              step={1}
                              value={labParams.layers}
                              onChange={(e) =>
                                setLabParams((p) => ({ ...p, layers: Number(e.target.value) }))
                              }
                            />
                            <span className="lab-val">{labParams.layers}</span>
                          </label>
                        </div>
                      )}

                      {labParams.kind === 'dodecahedron' && (
                        <div className="lab-param-stack">
                          <label className="lab-slider-row">
                            <span>Cut Depth</span>
                            <input
                              type="range"
                              min={0.34}
                              max={0.82}
                              step={0.02}
                              value={labParams.cutDepth}
                              onChange={(e) =>
                                setLabParams((p) => ({ ...p, cutDepth: Number(e.target.value) }))
                              }
                            />
                            <span className="lab-val">{labParams.cutDepth.toFixed(2)}</span>
                          </label>
                          <label className="lab-slider-row">
                            <span>Layers</span>
                            <input
                              type="range"
                              min={2}
                              max={3}
                              step={1}
                              value={Math.min(3, labParams.layers)}
                              onChange={(e) =>
                                setLabParams((p) => ({ ...p, layers: Number(e.target.value) }))
                              }
                            />
                            <span className="lab-val">{Math.min(3, labParams.layers)}</span>
                          </label>
                        </div>
                      )}

                      {labParams.kind === 'skewb' && (
                        <div className="lab-param-stack">
                          <div className="lab-kind-grid">
                            {(
                              [
                                ['skewb', 'Skewb / Master'],
                                ['dino', 'Dino / Redi'],
                                ['helicopter', 'Helicopter'],
                              ] as const
                            ).map(([v, label]) => (
                              <button
                                key={v}
                                type="button"
                                className={`turn-chip ${labParams.modVariant === v ? 'lab-chip-active' : ''}`}
                                onClick={() => setLabParams((p) => ({ ...p, modVariant: v }))}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <label className="lab-slider-row">
                            <span>Cut Depth</span>
                            <input
                              type="range"
                              min={0.38}
                              max={0.95}
                              step={0.03}
                              value={labParams.cutDepth}
                              onChange={(e) =>
                                setLabParams((p) => ({ ...p, cutDepth: Number(e.target.value) }))
                              }
                            />
                            <span className="lab-val">{labParams.cutDepth.toFixed(2)}</span>
                          </label>
                          {labParams.modVariant === 'skewb' && (
                            <label className="lab-slider-row">
                              <span>Layers</span>
                              <input
                                type="range"
                                min={2}
                                max={3}
                                step={1}
                                value={Math.min(3, labParams.layers)}
                                onChange={(e) =>
                                  setLabParams((p) => ({ ...p, layers: Number(e.target.value) }))
                                }
                              />
                              <span className="lab-val">{Math.min(3, labParams.layers)}</span>
                            </label>
                          )}
                        </div>
                      )}

                      {labParams.kind === 'sphere' && (
                        <div className="lab-param-stack">
                          <div className="lab-kind-grid">
                            {(
                              [
                                ['cubic', 'Cubic'],
                                ['octahedral', 'Octahedral'],
                                ['dodecahedral', 'Dodecahedral'],
                              ] as const
                            ).map(([sym, label]) => (
                              <button
                                key={sym}
                                type="button"
                                className={`turn-chip ${labParams.sphereSymmetry === sym ? 'lab-chip-active' : ''}`}
                                onClick={() => setLabParams((p) => ({ ...p, sphereSymmetry: sym }))}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          {labParams.sphereSymmetry !== 'dodecahedral' && (
                            <label className="lab-slider-row">
                              <span>Layers</span>
                              <input
                                type="range"
                                min={2}
                                max={labParams.sphereSymmetry === 'cubic' ? 4 : 3}
                                step={1}
                                value={labParams.layers}
                                onChange={(e) =>
                                  setLabParams((p) => ({ ...p, layers: Number(e.target.value) }))
                                }
                              />
                              <span className="lab-val">{labParams.layers}</span>
                            </label>
                          )}
                        </div>
                      )}

                      <div className="lab-summary">
                        {labRaw && (
                          <>
                            <div className="lab-summary-name">{labRaw.name}</div>
                            <div className="lab-summary-meta">
                              {labRaw.parts.length} pieces · {labRaw.axes.length} rotation axes
                            </div>
                          </>
                        )}
                        <button
                          type="button"
                          className="action-btn primary"
                          style={{ width: '100%', justifyContent: 'center', marginTop: 10 }}
                          disabled={!labRaw}
                          onClick={() => {
                            if (!labRaw) return;
                            onSelectPuzzle(
                              {
                                id: -Date.now(),
                                name: labRaw.name,
                                menu: labRaw.menu,
                                group: '3D Lab',
                                category: labRaw.menu.split('\\')[1] || 'Procedural',
                                inventor: 'Cubix 3D Lab',
                                cls: 'TPuzzle',
                                file: `procedural://${labRaw.name}`,
                              },
                              labRaw,
                            );
                          }}
                        >
                          <ExternalLink size={14} />
                          <span>Open in Studio (with Robot Arms)</span>
                        </button>
                      </div>
                    </div>

                    <div
                      className="lab-stage"
                      ref={(el) => {
                        if (el) {
                          cardElMapRef.current.set('__LAB_PREVIEW__', el);
                          const existing = slotsRef.current.get('__LAB_PREVIEW__');
                          if (existing) existing.el = el;
                        } else {
                          cardElMapRef.current.delete('__LAB_PREVIEW__');
                        }
                      }}
                      onPointerDown={(e) => handleCardPointerDown('__LAB_PREVIEW__', e)}
                      onContextMenu={(e) => e.preventDefault()}
                    >
                      <div className="card-stage-badges">
                        <span className="card-hint-pill" style={{ opacity: 0.9 }}>
                          Drag puzzle to test-twist · Right-drag to orbit
                        </span>
                        <button
                          type="button"
                          className="card-reset-btn"
                          onClick={(e) => resetPreviewSlot('__LAB_PREVIEW__', e)}
                          title="Reset preview"
                        >
                          <RotateCcw size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    className="browser-grid"
                    style={{
                      gridTemplateColumns: `repeat(${gridDims.cols}, minmax(0, 1fr))`,
                      gridTemplateRows: `repeat(${gridDims.rows}, minmax(0, 1fr))`,
                    }}
                  >
                {pageItems.map((item) => {
                  const st = slotStates[item.file];
                  return (
                    <div key={item.id} className="puzzle-card">
                      <div
                        className="puzzle-card-stage"
                        ref={(el) => {
                          if (el) {
                            cardElMapRef.current.set(item.file, el);
                            const existing = slotsRef.current.get(item.file);
                            if (existing) existing.el = el;
                          } else {
                            cardElMapRef.current.delete(item.file);
                          }
                        }}
                        onPointerDown={(e) => handleCardPointerDown(item.file, e)}
                        onContextMenu={(e) => e.preventDefault()}
                      >
                        {(!st || st.status === 'loading') && (
                          <div className="card-overlay-state">
                            <Loader2 size={18} className="spin" />
                            <span>Building 3D…</span>
                          </div>
                        )}
                        {st?.status === 'error' && (
                          <div className="card-overlay-state err">Preview unavailable</div>
                        )}
                        {st?.status === 'ready' && (
                          <div className="card-stage-badges">
                            <span className="card-hint-pill">Drag to twist</span>
                            {st.twisted && (
                              <button
                                type="button"
                                className="card-reset-btn"
                                onClick={(e) => resetPreviewSlot(item.file, e)}
                                title="Reset preview"
                              >
                                <RotateCcw size={11} />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="puzzle-card-footer">
                        <div className="puzzle-card-meta">
                          <div className="puzzle-card-name" title={item.name}>
                            {item.name}
                          </div>
                          <div className="puzzle-card-sub" title={`${item.category} · ${item.inventor}`}>
                            {item.category}
                            {st?.parts ? ` · ${st.parts} pcs` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="card-open-btn"
                          onClick={() => openPuzzleInStudio(item)}
                          disabled={st?.status === 'error'}
                        >
                          <span>Open</span>
                          <ExternalLink size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
                  </div>
                )}
              </div>
            </div>

            {/* Pagination Footer */}
            {!isLabMode && !is4DMode && !isMagicTileMode && (
              <div className="browser-pagination">
                <span className="pagination-info">
                  Showing {filteredPuzzles.length === 0 ? 0 : page * pageSize + 1}–
                  {Math.min((page + 1) * pageSize, filteredPuzzles.length)} of{' '}
                  {filteredPuzzles.length.toLocaleString()} puzzles
                </span>
                <div className="pagination-controls">
                  <button
                    type="button"
                    className="turn-chip"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  >
                    <ChevronLeft size={14} />
                    Prev
                  </button>
                  <span className="pagination-page">
                    Page {page + 1} / {totalPages}
                  </span>
                  <button
                    type="button"
                    className="turn-chip"
                    disabled={page >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
