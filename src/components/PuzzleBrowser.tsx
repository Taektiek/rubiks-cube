import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Dices,
  Disc,
  ExternalLink,
  Layers,
  Loader2,
  Lock,
  Minus,
  Octagon,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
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
import {
  CustomPuzzleDesign,
  DEFAULT_CUSTOM_DESIGN,
  PCUBES_XML_SNIPPETS,
  compilePCubesXml,
  designToPCubesXml,
  inferEditableDesignFromPCubes,
} from '../puzzle/pcubesXmlEngine';
import {
  CutFeatureKind,
  DesignMobilityReport,
  HoverCutPreview,
  applyFeatureCutToDesign,
  buildHoverPreviewPlanes,
  evaluateDesignMobility,
  getDefaultFeatureAxis,
  makeDesignNonBlocking,
  resolveHoveredFeatureAxis,
} from '../puzzle/visualCutter';
import { PCubesDesignerPanel } from './PCubesDesignerPanel';
import { BuiltPCubesScene, buildPCubesVisuals } from '../puzzle/pcubesGeometry';
import {
  applyLivePCubesRotation,
  resolvePCubesDragAxis,
  syncPCubesMatrices,
} from '../puzzle/pcubesInteract';
import { CubeStyle, Hyper4DConfig, MagicTilePresetId, PuzzleMode } from '../puzzle/types';
import { HYPER4D_PRESETS, Hyper4DPreset } from '../puzzle/hyper4dEngine';
import { MAGICTILE_PRESETS, MagicTileCategory, MagicTilePreset } from '../puzzle/magicTileEngine';
import { Hyper4DPreviewStage } from './Hyper4DPreviewStage';
import { Hyper4DCardGrid } from './Hyper4DCardGrid';
import { MagicTileCardGrid } from './MagicTileCardGrid';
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
  const [labTab, setLabTab] = useState<'templates' | 'designer' | 'xml'>('templates');
  const [labParams, setLabParams] = useState<ProceduralParams>(DEFAULT_PROCEDURAL_PARAMS);
  const [customDesign, setCustomDesign] = useState<CustomPuzzleDesign>(DEFAULT_CUSTOM_DESIGN);
  const [xmlText, setXmlText] = useState<string>(PCUBES_XML_SNIPPETS[0].xml);
  const [xmlError, setXmlError] = useState<string | null>(null);
  const [labRaw, setLabRaw] = useState<PCubesRawPuzzle | null>(null);

  // Interactive 3D Hover-to-Slice Sculptor & Live Non-Blocking Analyzer state
  const [labInteractMode, setLabInteractMode] = useState<'twist' | 'slice'>('twist');
  const [cutFeature, setCutFeature] = useState<CutFeatureKind>('face');
  const [cutDepth, setCutDepth] = useState<number>(0.167); // 1/3 = classic 3x3!
  const [cutAllAxes, setCutAllAxes] = useState<boolean>(true);
  const [cutMirrorPair, setCutMirrorPair] = useState<boolean>(true);
  const [cutTurnAngle, setCutTurnAngle] = useState<string>('auto');
  const [cutHistory, setCutHistory] = useState<CustomPuzzleDesign[]>([]);
  const [hoverCut, setHoverCut] = useState<HoverCutPreview | null>(null);
  const cutPreviewGroupRef = useRef<THREE.Group | null>(null);
  const hoverCutRef = useRef<HoverCutPreview | null>(null);
  const hoverCacheRef = useRef<{ key: string; preview: HoverCutPreview } | null>(null);
  const [hyper4DConfig, setHyper4DConfig] = useState<Hyper4DConfig>(
    currentHyper4DConfig ?? { family: 'tesseract', n: 3 },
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
  const [selectedCategory, setSelectedCategory] = useState<string>(() =>
    currentMode === 'hyper4d'
      ? '__4D__ALL__'
      : currentMode === 'magictile'
        ? '__MT__ALL__'
        : '__FEATURED__',
  );
  void currentMagicTilePreset;
  const [page, setPage] = useState(0);
  const [gridDims, setGridDims] = useState<{ cols: number; rows: number }>({
    cols: DEFAULT_COLS,
    rows: DEFAULT_ROWS,
  });
  const [slotStates, setSlotStates] = useState<
    Record<
      string,
      { status: 'loading' | 'ready' | 'error'; twisted?: boolean; parts?: number; editable?: boolean }
    >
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

  const isLabMode = !search.trim() && selectedCategory === '__LAB__';
  const is4DLabMode = !search.trim() && selectedCategory === '__4D_LAB__';
  const is4DGridMode = selectedCategory.startsWith('__4D__');
  const isMTGridMode = selectedCategory.startsWith('__MT__');

  // Filter 4D MagicCube4D puzzles cleanly (supports category + search!)
  const filtered4DPuzzles = useMemo<Hyper4DPreset[]>(() => {
    if (!is4DGridMode) return [];
    const q = search.trim().toLowerCase();
    const cat = selectedCategory.slice('__4D__'.length);
    return HYPER4D_PRESETS.filter((p) => {
      if (cat !== 'ALL__' && p.category !== cat) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.schlafli.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q)
      );
    });
  }, [is4DGridMode, search, selectedCategory]);

  // Filter MagicTile H²/T²/S² puzzles cleanly (supports category + search!)
  const filteredMTPuzzles = useMemo<MagicTilePreset[]>(() => {
    if (!isMTGridMode) return [];
    const q = search.trim().toLowerCase();
    const cat = selectedCategory.slice('__MT__'.length);
    return MAGICTILE_PRESETS.filter((p) => {
      if (cat !== 'ALL__' && p.category !== cat) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.schlafli.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q)
      );
    });
  }, [isMTGridMode, search, selectedCategory]);

  // Filter 3D pCubes puzzles cleanly
  const filteredPuzzles = useMemo(() => {
    if (is4DGridMode || isMTGridMode || !catalog) return [];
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
  }, [catalog, featuredPuzzles, is4DGridMode, isMTGridMode, search, selectedCategory]);

  // Reset page when filter changes
  useEffect(() => {
    setPage(0);
  }, [search, selectedCategory]);

  const activeTotalCount = is4DGridMode
    ? filtered4DPuzzles.length
    : isMTGridMode
      ? filteredMTPuzzles.length
      : filteredPuzzles.length;

  const totalPages = Math.max(1, Math.ceil(activeTotalCount / pageSize));
  useEffect(() => {
    if (page >= totalPages) setPage(Math.max(0, totalPages - 1));
  }, [page, totalPages]);

  const pageItems = useMemo(
    () => filteredPuzzles.slice(page * pageSize, (page + 1) * pageSize),
    [filteredPuzzles, page, pageSize],
  );
  const page4DItems = useMemo(
    () => filtered4DPuzzles.slice(page * pageSize, (page + 1) * pageSize),
    [filtered4DPuzzles, page, pageSize],
  );
  const pageMTItems = useMemo(
    () => filteredMTPuzzles.slice(page * pageSize, (page + 1) * pageSize),
    [filteredMTPuzzles, page, pageSize],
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
        const camDist = aspect < 1 ? 5.3 / Math.max(0.45, aspect) : 5.2;
        const pos = new THREE.Vector3(0, 0, camDist).applyQuaternion(slot.camQuat);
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

  // Dispose any 3D grid slots while in 4D or MagicTile mode so the shared 3D canvas stays clear
  useEffect(() => {
    if (!is4DGridMode && !is4DLabMode && !isMTGridMode) return;
    for (const [k, slot] of slotsRef.current.entries()) {
      slot.visuals.dispose();
      slotsRef.current.delete(k);
    }
  }, [is4DGridMode, is4DLabMode, isMTGridMode]);

  const compileAndApplyXml = (src: string) => {
    const res = compilePCubesXml(src);
    if (res.ok) {
      setXmlError(null);
      setLabRaw(res.puzzle);
    } else {
      setXmlError(res.error);
    }
  };

  // Generate procedural / designer / XML 3D puzzle live when in 3D Lab mode
  useEffect(() => {
    if (!isLabMode) return;
    if (labTab === 'templates') {
      setXmlError(null);
      const raw = generateProcedural3DPuzzle(labParams);
      setLabRaw(raw);
    } else if (labTab === 'designer') {
      const generatedXml = designToPCubesXml(customDesign);
      setXmlText(generatedXml);
      const res = compilePCubesXml(generatedXml);
      if (res.ok) {
        setXmlError(null);
        setLabRaw(res.puzzle);
      } else {
        setXmlError(res.error);
      }
    } else {
      // Initial compile when switching to XML tab
      const res = compilePCubesXml(xmlText);
      if (res.ok) {
        setXmlError(null);
        setLabRaw(res.puzzle);
      } else {
        setXmlError(res.error);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLabMode, labTab, labParams, customDesign]);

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

    // Dedicated overlay group for live 3D glowing cutting planes in Slice Mode
    const cutPreviewGroup = new THREE.Group();
    cutPreviewGroup.renderOrder = 10;
    scene.add(cutPreviewGroup);
    cutPreviewGroupRef.current = cutPreviewGroup;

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
    if (isLabMode || is4DGridMode || is4DLabMode || isMTGridMode) return;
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
    const nextStatus: Record<
      string,
      { status: 'loading' | 'ready' | 'error'; twisted?: boolean; parts?: number; editable?: boolean }
    > = {};
    for (const item of pageItems) {
      const existing = slotsRef.current.get(item.file);
      if (existing) {
        nextStatus[item.file] = {
          status: 'ready',
          twisted: existing.hasTwisted,
          parts: existing.engine.parts.length,
          editable: inferEditableDesignFromPCubes(existing.engine.raw) !== null,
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

          const isEditable = inferEditableDesignFromPCubes(raw) !== null;
          setSlotStates((prev) => ({
            ...prev,
            [item.file]: {
              status: 'ready',
              twisted: false,
              parts: engine.parts.length,
              editable: isEditable,
            },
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
  }, [isLabMode, is4DGridMode, is4DLabMode, isMTGridMode, pageItems, style]);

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
      if (h.object.userData?.isInstancedPartBody && typeof h.instanceId === 'number' && h.face) {
        const inst = h.object as THREE.InstancedMesh;
        const instMat = new THREE.Matrix4();
        inst.getMatrixAt(h.instanceId, instMat);
        instMat.premultiply(inst.matrixWorld);
        const nm = new THREE.Matrix3().getNormalMatrix(instMat);
        hitPiece = h.instanceId;
        hitPoint = h.point.clone();
        hitNormal = h.face.normal.clone().applyMatrix3(nm).normalize();
        break;
      }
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

  const currentMobility = useMemo<DesignMobilityReport | null>(() => {
    if (!isLabMode || labTab !== 'designer') return null;
    return evaluateDesignMobility(customDesign);
  }, [isLabMode, labTab, customDesign]);

  const clearCutPreviewMeshes = () => {
    const grp = cutPreviewGroupRef.current;
    if (!grp) return;
    while (grp.children.length > 0) {
      const child = grp.children[0];
      grp.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
  };

  const renderCutPreviewMeshes = (preview: HoverCutPreview | null) => {
    clearCutPreviewMeshes();
    const grp = cutPreviewGroupRef.current;
    if (!grp || !preview) return;

    // Color-code 3D cut discs directly by predicted mobility:
    // Emerald = Non-Blocking, Amber = Blocking/Bandaged, Red = Locked
    const status = preview.predictedMobility.status;
    const discHex =
      status === 'free' ? 0x10b981 : status === 'locked' ? 0xef4444 : 0xf59e0b;
    const ringHex =
      status === 'free' ? 0x34d399 : status === 'locked' ? 0xf87171 : 0xfbbf24;

    const zAxis = new THREE.Vector3(0, 0, 1);
    for (const pl of preview.planes) {
      const nVec = new THREE.Vector3(pl.norm[0], pl.norm[1], pl.norm[2]).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(zAxis, nVec);
      const pos = nVec.clone().multiplyScalar(pl.worldDist);

      const discGeo = new THREE.CircleGeometry(1.3, 48);
      const discMat = new THREE.MeshBasicMaterial({
        color: discHex,
        transparent: true,
        opacity: pl.isPrimary ? 0.25 : 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.position.copy(pos);
      disc.quaternion.copy(quat);
      disc.raycast = () => {};
      grp.add(disc);

      const ringGeo = new THREE.RingGeometry(1.25, 1.31, 48);
      const ringMat = new THREE.MeshBasicMaterial({
        color: ringHex,
        transparent: true,
        opacity: pl.isPrimary ? 0.94 : 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.copy(pos);
      ring.quaternion.copy(quat);
      ring.raycast = () => {};
      grp.add(ring);
    }
  };

  // Clear hover cache & preview meshes whenever Slice settings or design change
  useEffect(() => {
    hoverCacheRef.current = null;
    hoverCutRef.current = null;
    setHoverCut(null);
    clearCutPreviewMeshes();
  }, [labInteractMode, cutFeature, cutDepth, cutAllAxes, cutMirrorPair, cutTurnAngle, customDesign]);

  const activateSliceMode = () => {
    // If user activates Slice while on Templates, seamlessly lift current template into Designer!
    if (labTab === 'templates') {
      const inferred = labRaw ? inferEditableDesignFromPCubes(labRaw) : null;
      const nextDesign = inferred ?? customDesign;
      setCustomDesign(nextDesign);
      setXmlText(designToPCubesXml(nextDesign));
      setLabTab('designer');
    } else if (labTab === 'xml') {
      setLabTab('designer');
    }
    setLabInteractMode('slice');
  };

  const commitFeatureCut = (target?: HoverCutPreview | null) => {
    const labelPrefix =
      cutFeature === 'face' ? 'Face' : cutFeature === 'corner' ? 'Corner' : 'Edge';
    const def = getDefaultFeatureAxis(cutFeature, customDesign.baseSolid);
    const primaryNorm = target ? target.norm : def.norm;
    const orbitNormals = target
      ? resolveHoveredFeatureAxis(
          new THREE.Vector3(target.norm[0], target.norm[1], target.norm[2]),
          new THREE.Vector3(target.norm[0], target.norm[1], target.norm[2]),
          cutFeature,
          customDesign.baseSolid,
        ).orbit
      : def.orbit;
    const xmlDist = target ? target.xmlDist : cutDepth;
    const turnExpr = target
      ? target.turnExpr
      : cutTurnAngle === 'auto'
        ? def.turn
        : cutTurnAngle;

    setCutHistory((hist) => [...hist.slice(-19), customDesign]);
    const updated = applyFeatureCutToDesign(customDesign, {
      primaryNorm,
      orbitNormals,
      xmlDist,
      allMatchingAxes: cutAllAxes,
      mirrorPair: cutMirrorPair,
      turnExpr,
      labelPrefix,
    });
    setCustomDesign(updated);
    setXmlText(designToPCubesXml(updated));
    hoverCacheRef.current = null;
    hoverCutRef.current = null;
    setHoverCut(null);
    clearCutPreviewMeshes();
    soundEngine.playTurn(false);
  };

  const handleLabStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (labInteractMode !== 'slice' || activeDragRef.current) return;
    const slot = slotsRef.current.get('__LAB_PREVIEW__');
    if (!slot) return;

    const rect = slot.el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, slot.camera);
    const hits = raycaster.intersectObjects(slot.visuals.root.children, true);

    let hitPoint: THREE.Vector3 | null = null;
    let hitNormal: THREE.Vector3 | null = null;

    for (const h of hits) {
      if (h.object.userData?.isInstancedPartBody && typeof h.instanceId === 'number' && h.face) {
        const inst = h.object as THREE.InstancedMesh;
        const instMat = new THREE.Matrix4();
        inst.getMatrixAt(h.instanceId, instMat);
        instMat.premultiply(inst.matrixWorld);
        const nm = new THREE.Matrix3().getNormalMatrix(instMat);
        hitPoint = h.point.clone();
        hitNormal = h.face.normal.clone().applyMatrix3(nm).normalize();
        break;
      }
      if (typeof h.object.userData?.pieceId === 'number' && h.face) {
        hitPoint = h.point.clone();
        const nm = new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld);
        hitNormal = h.face.normal.clone().applyMatrix3(nm).normalize();
        break;
      }
    }

    if (!hitPoint || !hitNormal) {
      if (hoverCutRef.current) {
        hoverCutRef.current = null;
        setHoverCut(null);
        clearCutPreviewMeshes();
      }
      return;
    }

    const resolved = resolveHoveredFeatureAxis(
      hitPoint,
      hitNormal,
      cutFeature,
      customDesign.baseSolid,
    );
    const signedDist = cutMirrorPair ? cutDepth : cutDepth * resolved.hitSign;
    const turnExpr = cutTurnAngle === 'auto' ? resolved.turn : cutTurnAngle;

    const cacheKey = `${cutFeature}|${resolved.norm.join(',')}|${signedDist.toFixed(3)}|${cutAllAxes}|${cutMirrorPair}|${turnExpr}|${customDesign.axes.length}`;
    if (hoverCacheRef.current?.key === cacheKey) {
      if (hoverCutRef.current !== hoverCacheRef.current.preview) {
        hoverCutRef.current = hoverCacheRef.current.preview;
        renderCutPreviewMeshes(hoverCacheRef.current.preview);
        setHoverCut(hoverCacheRef.current.preview);
      }
      return;
    }

    const labelPrefix =
      cutFeature === 'face' ? 'Face' : cutFeature === 'corner' ? 'Corner' : 'Edge';
    const candidate = applyFeatureCutToDesign(customDesign, {
      primaryNorm: resolved.norm,
      orbitNormals: resolved.orbit,
      xmlDist: signedDist,
      allMatchingAxes: cutAllAxes,
      mirrorPair: cutMirrorPair,
      turnExpr,
      labelPrefix,
    });
    const predictedMobility = evaluateDesignMobility(candidate);
    const planes = buildHoverPreviewPlanes({
      primaryNorm: resolved.norm,
      orbitNormals: resolved.orbit,
      xmlDist: signedDist,
      allMatchingAxes: cutAllAxes,
      mirrorPair: cutMirrorPair,
      scaleFactor: slot.engine.scaleFactor,
      centerOffset: slot.engine.centerOffset,
    });

    const preview: HoverCutPreview = {
      featureKind: cutFeature,
      norm: resolved.norm,
      xmlDist: signedDist,
      planes,
      axisLabel: resolved.label,
      turnExpr,
      predictedMobility,
    };

    hoverCacheRef.current = { key: cacheKey, preview };
    hoverCutRef.current = preview;
    renderCutPreviewMeshes(preview);
    setHoverCut(preview);
  };

  const handleLabStagePointerLeave = () => {
    if (hoverCutRef.current) {
      hoverCutRef.current = null;
      setHoverCut(null);
      clearCutPreviewMeshes();
    }
  };

  const handleLabStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Right / middle click always orbits the 3D puzzle smoothly
    if (labInteractMode !== 'slice' || e.button !== 0) {
      handleCardPointerDown('__LAB_PREVIEW__', e);
      return;
    }

    // If hovering over the 3D solid in Slice mode, one left-click applies the glowing cut immediately!
    if (hoverCutRef.current) {
      e.preventDefault();
      commitFeatureCut(hoverCutRef.current);
      return;
    }

    // Clicking empty background around the cube orbits smoothly
    const slot = slotsRef.current.get('__LAB_PREVIEW__');
    if (slot) {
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
    }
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

  const openPuzzleInLab = async (item: PCubesCatalogItem) => {
    const slot = slotsRef.current.get(item.file);
    const raw = slot ? slot.engine.raw : await fetchPCubesPuzzle(item.file);
    if (!raw || !raw.ok) return;
    const inferred = inferEditableDesignFromPCubes(raw);
    if (!inferred) return;
    setCustomDesign(inferred);
    setXmlText(designToPCubesXml(inferred));
    setLabTab('designer');
    setSearch('');
    setSelectedCategory('__LAB__');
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
            className="turn-chip browser-random-btn"
            onClick={onSelectRandom}
            disabled={isLoadingRandom}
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

        {/* Studio Originals Quick Strip (Custom NxN up to 32x32, Oskar's Mixup, DaYan Bagua) */}
        <div className="browser-originals-strip">
          <span className="originals-label">Studio Originals</span>
          {[2, 3, 4, 5, 8, 16, 32].map((n) => (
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
          <div className="nxn-stepper" title="Custom N×N cube (2×2 to 32×32)">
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
              disabled={customN >= 32}
              onClick={() => setCustomN((n) => Math.min(32, n + 1))}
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
              className={`cat-item ${!search && selectedCategory === '__ALL__' ? 'active' : ''}`}
              onClick={() => {
                setSearch('');
                setSelectedCategory('__ALL__');
              }}
            >
              <span>All 3D Puzzles</span>
              <span className="cat-count">{catalog?.total ?? 0}</span>
            </button>

            {/* 4D MagicCube4D Catalog Group (browsable live 4D card grid!) */}
            <div className="cat-group">
              <div className="cat-group-title" style={{ color: '#e879f9' }}>
                4D MagicCube4D
              </div>
              <button
                type="button"
                className={`cat-item ${selectedCategory === '__4D__ALL__' ? 'active' : ''}`}
                onClick={() => {
                  setSearch('');
                  setSelectedCategory('__4D__ALL__');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Box size={13} color="#e879f9" />
                  All 4D (MC4D)
                </span>
                <span className="cat-count">{HYPER4D_PRESETS.length}</span>
              </button>
              {(['Regular Polychora', 'Hypercuboids', 'Polyhedral Prisms', 'Duoprisms'] as const).map(
                (cat4) => {
                  const key = `__4D__${cat4}`;
                  const count = HYPER4D_PRESETS.filter((p) => p.category === cat4).length;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`cat-item ${selectedCategory === key ? 'active' : ''}`}
                      onClick={() => {
                        setSearch('');
                        setSelectedCategory(key);
                      }}
                    >
                      <span className="cat-name">{cat4}</span>
                      <span className="cat-count">{count}</span>
                    </button>
                  );
                },
              )}
              <button
                type="button"
                className={`cat-item ${is4DLabMode ? 'active' : ''}`}
                onClick={() => {
                  setSearch('');
                  setSelectedCategory('__4D_LAB__');
                }}
              >
                <span className="cat-name">Custom 4D Lab</span>
                <span className="cat-count">∞</span>
              </button>
            </div>

            {/* MagicTile Non-Euclidean Catalog Group (browsable live Poincaré / Torus / Sphere card grid!) */}
            <div className="cat-group">
              <div className="cat-group-title" style={{ color: '#38bdf8' }}>
                MagicTile H² / T² / S²
              </div>
              <button
                type="button"
                className={`cat-item ${selectedCategory === '__MT__ALL__' ? 'active' : ''}`}
                onClick={() => {
                  setSearch('');
                  setSelectedCategory('__MT__ALL__');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Disc size={13} color="#38bdf8" />
                  All MagicTile
                </span>
                <span className="cat-count">{MAGICTILE_PRESETS.length}</span>
              </button>
              {(
                [
                  'Hyperbolic {p,3}',
                  'Hyperbolic {p,q}',
                  'Flat Tori & Klein Bottles',
                  'Spherical & Projective ℝP²',
                ] as MagicTileCategory[]
              ).map((catMT) => {
                const key = `__MT__${catMT}`;
                const count = MAGICTILE_PRESETS.filter((p) => p.category === catMT).length;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`cat-item ${selectedCategory === key ? 'active' : ''}`}
                    onClick={() => {
                      setSearch('');
                      setSelectedCategory(key);
                    }}
                  >
                    <span className="cat-name">{catMT}</span>
                    <span className="cat-count">{count}</span>
                  </button>
                );
              })}
            </div>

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
              <canvas
                ref={sharedCanvasRef}
                className="browser-shared-canvas"
                style={{ display: is4DGridMode || is4DLabMode || isMTGridMode ? 'none' : undefined }}
              />

              <div className="browser-grid-scroll">
                {isMTGridMode ? (
                  <MagicTileCardGrid
                    items={pageMTItems}
                    cols={gridDims.cols}
                    rows={gridDims.rows}
                    onOpen={(id) => {
                      onSelectMagicTile(id);
                      onClose();
                    }}
                  />
                ) : is4DGridMode ? (
                  <Hyper4DCardGrid
                    items={page4DItems}
                    cols={gridDims.cols}
                    rows={gridDims.rows}
                    onOpen={(cfg) => {
                      onSelectHyper4D(cfg);
                      onClose();
                    }}
                    onEditInLab={(cfg) => {
                      const dims: [number, number, number, number] =
                        cfg.family === 'hypercuboid' && cfg.dims
                          ? [...cfg.dims]
                          : [
                              Math.min(4, cfg.n ?? 3),
                              Math.min(4, cfg.n ?? 3),
                              Math.min(4, cfg.n ?? 3),
                              Math.min(4, cfg.n ?? 3),
                            ];
                      setCustom4DDims(dims);
                      setHyper4DConfig({ family: 'hypercuboid', dims });
                      setSearch('');
                      setSelectedCategory('__4D_LAB__');
                    }}
                  />
                ) : is4DLabMode ? (
                  <div className="lab-layout hyper4d-lab-layout">
                    <div className="lab-controls hyper4d-controls-col">
                      <div className="lab-section-title">Custom 4D Hypercuboid (X×Y×Z×W)</div>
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
                          <span>Open Custom 4D in Studio</span>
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
                  <div
                    className={`lab-layout ${labTab !== 'templates' ? 'is-wide-editor' : ''} ${
                      labInteractMode === 'slice' ? 'is-slice-focus' : ''
                    }`}
                  >
                    <div className="lab-controls">
                      <div className="lab-mode-tabs" role="tablist" aria-label="3D Lab mode">
                        {(
                          [
                            ['templates', 'Templates'],
                            ['designer', 'Designer'],
                            ['xml', 'pCubes XML'],
                          ] as const
                        ).map(([tabId, tabLabel]) => (
                          <button
                            key={tabId}
                            type="button"
                            role="tab"
                            aria-selected={labTab === tabId}
                            className={`lab-mode-tab ${labTab === tabId ? 'active' : ''}`}
                            onClick={() => setLabTab(tabId)}
                          >
                            {tabLabel}
                          </button>
                        ))}
                      </div>

                      <div className="lab-scroll-body">
                      {labTab === 'templates' ? (
                        <>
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
                                max={32}
                                step={1}
                                value={labParams[field]}
                                onChange={(e) =>
                                  setLabParams((p) => ({ ...p, [field]: Number(e.target.value) }))
                                }
                              />
                              <span className="lab-val">{labParams[field]}</span>
                            </label>
                          ))}
                          <div className="lab-kind-grid" style={{ marginTop: 2 }}>
                            {(
                              [
                                [3, 3, 5],
                                [8, 8, 8],
                                [16, 16, 16],
                                [32, 32, 32],
                                [32, 16, 8],
                              ] as [number, number, number][]
                            ).map(([pa, pb, pc]) => (
                              <button
                                key={`${pa}x${pb}x${pc}`}
                                type="button"
                                className={`turn-chip ${
                                  labParams.cuboidA === pa &&
                                  labParams.cuboidB === pb &&
                                  labParams.cuboidC === pc
                                    ? 'lab-chip-active'
                                    : ''
                                }`}
                                onClick={() =>
                                  setLabParams((p) => ({
                                    ...p,
                                    cuboidA: pa,
                                    cuboidB: pb,
                                    cuboidC: pc,
                                  }))
                                }
                              >
                                {pa}×{pb}×{pc}
                              </button>
                            ))}
                          </div>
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
                        </>
                      ) : (
                        <PCubesDesignerPanel
                          mode={labTab}
                          design={customDesign}
                          onChangeDesign={setCustomDesign}
                          xmlText={xmlText}
                          onChangeXml={setXmlText}
                          onCompileXml={compileAndApplyXml}
                          onSwitchToXmlWithDesign={() => {
                            const generated = designToPCubesXml(customDesign);
                            setXmlText(generated);
                            setLabTab('xml');
                            compileAndApplyXml(generated);
                          }}
                          compileError={xmlError}
                        />
                      )}
                      </div>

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
                      className={`lab-stage ${labInteractMode === 'slice' ? 'is-slice-mode' : ''}`}
                      ref={(el) => {
                        if (el) {
                          cardElMapRef.current.set('__LAB_PREVIEW__', el);
                          const existing = slotsRef.current.get('__LAB_PREVIEW__');
                          if (existing) existing.el = el;
                        } else {
                          cardElMapRef.current.delete('__LAB_PREVIEW__');
                        }
                      }}
                      onPointerDown={handleLabStagePointerDown}
                      onPointerMove={handleLabStagePointerMove}
                      onPointerLeave={handleLabStagePointerLeave}
                      onContextMenu={(e) => e.preventDefault()}
                    >
                      <div className="card-stage-badges">
                        <div
                          className="lab-interact-switch"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className={`lab-interact-btn ${labInteractMode === 'slice' ? 'active' : ''}`}
                            onClick={activateSliceMode}
                            title="Hover any face, corner, or edge and click to slice"
                          >
                            <Scissors size={12} />
                            <span>Slice</span>
                          </button>
                          <button
                            type="button"
                            className={`lab-interact-btn ${labInteractMode === 'twist' ? 'active' : ''}`}
                            onClick={() => setLabInteractMode('twist')}
                            title="Drag directly on the 3D puzzle to test-twist layers"
                          >
                            <RotateCcw size={12} />
                            <span>Test-Twist</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          className="card-reset-btn"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => resetPreviewSlot('__LAB_PREVIEW__', e)}
                          title="Reset preview orientation & twists"
                        >
                          <RotateCcw size={12} />
                        </button>
                      </div>

                      {/* Live Mobility Status & Hover Cut Prediction Banner */}
                      {(hoverCut || currentMobility) && (
                        <div
                          className={`lab-mobility-banner is-${
                            hoverCut ? hoverCut.predictedMobility.status : currentMobility!.status
                          }`}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {hoverCut ? (
                            <div className="lab-mob-body">
                              <div className="lab-mob-head">
                                {hoverCut.predictedMobility.status === 'free' ? (
                                  <CheckCircle2 size={14} className="lab-mob-ico" />
                                ) : hoverCut.predictedMobility.status === 'locked' ? (
                                  <Lock size={14} className="lab-mob-ico" />
                                ) : (
                                  <AlertTriangle size={14} className="lab-mob-ico" />
                                )}
                                <span className="lab-mob-title">
                                  Click to cut {hoverCut.axisLabel} ·{' '}
                                  {hoverCut.predictedMobility.status === 'free'
                                    ? `Non-Blocking (${hoverCut.predictedMobility.parts} pcs)`
                                    : hoverCut.predictedMobility.status === 'locked'
                                      ? 'Locked'
                                      : `Blocking (${hoverCut.predictedMobility.parts} pcs)`}
                                </span>
                              </div>
                              <div className="lab-mob-detail">
                                {hoverCut.planes.length}{' '}
                                {hoverCut.planes.length === 1 ? 'plane' : 'planes'} at{' '}
                                {cutMirrorPair && Math.abs(hoverCut.xmlDist) > 0.015
                                  ? `±${Math.abs(hoverCut.xmlDist).toFixed(3)}`
                                  : hoverCut.xmlDist.toFixed(3)}{' '}
                                · {hoverCut.predictedMobility.detail}
                              </div>
                            </div>
                          ) : currentMobility ? (
                            <>
                              <div className="lab-mob-body">
                                <div className="lab-mob-head">
                                  {currentMobility.status === 'free' ? (
                                    <CheckCircle2 size={14} className="lab-mob-ico" />
                                  ) : currentMobility.status === 'blank' ? (
                                    <Scissors size={14} className="lab-mob-ico" />
                                  ) : currentMobility.status === 'locked' ? (
                                    <Lock size={14} className="lab-mob-ico" />
                                  ) : (
                                    <AlertTriangle size={14} className="lab-mob-ico" />
                                  )}
                                  <span className="lab-mob-title">
                                    {currentMobility.status === 'blank' &&
                                    cutFeature === 'face' &&
                                    Math.abs(cutDepth - 0.167) < 0.01 &&
                                    cutAllAxes &&
                                    cutMirrorPair
                                      ? 'Blank Cube — Click any face to make a 3×3!'
                                      : currentMobility.title}
                                  </span>
                                </div>
                                <div className="lab-mob-detail">
                                  {currentMobility.status === 'blank'
                                    ? 'Keep All Axes + ± Pair ON for non-blocking cuts. Turn them OFF to create blocking puzzles.'
                                    : currentMobility.detail}
                                </div>
                              </div>
                              {(currentMobility.status === 'blocking' ||
                                currentMobility.status === 'locked') && (
                                <button
                                  type="button"
                                  className="lab-fix-btn"
                                  onClick={() => {
                                    setCutHistory((h) => [...h.slice(-19), customDesign]);
                                    const fixed = makeDesignNonBlocking(customDesign);
                                    setCustomDesign(fixed);
                                    setXmlText(designToPCubesXml(fixed));
                                    setCutAllAxes(true);
                                    setCutMirrorPair(true);
                                    soundEngine.playTurn(false);
                                  }}
                                  title="Symmetrize cut planes & turn angles so every axis turns freely without blocking"
                                >
                                  <Wand2 size={12} />
                                  <span>Make Non-Blocking</span>
                                </button>
                              )}
                            </>
                          ) : null}
                        </div>
                      )}

                      {/* Bottom Floating Intuitive Hover-to-Slice Controls Dock */}
                      {labInteractMode === 'slice' ? (
                        <div
                          className="lab-slice-dock"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <div className="lab-slice-row">
                            <div className="lab-slice-group" title="Hover & cut along Faces, Corners, or Edges">
                              {(
                                [
                                  ['face', 'Faces (90°)'],
                                  ['corner', 'Corners (120°)'],
                                  ['edge', 'Edges (180°)'],
                                ] as [CutFeatureKind, string][]
                              ).map(([kind, lbl]) => (
                                <button
                                  key={kind}
                                  type="button"
                                  className={`lab-slice-chip ${cutFeature === kind ? 'active' : ''}`}
                                  onClick={() => setCutFeature(kind)}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>

                            <div className="lab-slice-group" title="Slice depth preset">
                              {(
                                [
                                  [0, '2×2 (0)'],
                                  [0.167, '3×3 (1/3)'],
                                  [0.25, '1/4'],
                                  [0.333, '1/5'],
                                ] as [number, string][]
                              ).map(([d, lbl]) => (
                                <button
                                  key={lbl}
                                  type="button"
                                  className={`lab-slice-chip ${Math.abs(cutDepth - d) < 0.008 ? 'active' : ''}`}
                                  onClick={() => setCutDepth(d)}
                                >
                                  {lbl}
                                </button>
                              ))}
                              <label className="lab-depth-slider-wrap" title="Fine-tune slice depth (0 = center)">
                                <input
                                  type="range"
                                  min={0}
                                  max={0.42}
                                  step={0.005}
                                  value={cutDepth}
                                  onChange={(e) => setCutDepth(Number(e.target.value))}
                                />
                                <span>{cutDepth.toFixed(2)}</span>
                              </label>
                            </div>
                          </div>

                          <div className="lab-slice-row">
                            <div
                              className="lab-slice-group"
                              title="Non-blocking symmetry rules: keep both ON for clean non-blocking puzzles"
                            >
                              <button
                                type="button"
                                className={`lab-slice-chip ${cutAllAxes ? 'is-safe-on' : ''}`}
                                onClick={() => setCutAllAxes((v) => !v)}
                                title="Cut all matching axes identically (e.g. X, Y, Z together). Keeps puzzles non-blocking!"
                              >
                                All Axes {cutAllAxes ? 'ON' : 'OFF'}
                              </button>
                              <button
                                type="button"
                                className={`lab-slice-chip ${cutMirrorPair ? 'is-safe-on' : ''}`}
                                onClick={() => setCutMirrorPair((v) => !v)}
                                title="Cut both +depth and -depth symmetrically. Turning OFF creates single-sided blocking cuts."
                              >
                                ± Pair {cutMirrorPair ? 'ON' : 'OFF'}
                              </button>
                            </div>

                            <div className="lab-slice-group" title="Turn step angle for new cuts">
                              {(
                                [
                                  ['auto', 'Auto'],
                                  ['Pi / 2', '90°'],
                                  ['2 * Pi / 3', '120°'],
                                  ['Pi', '180°'],
                                ] as const
                              ).map(([expr, lbl]) => (
                                <button
                                  key={expr}
                                  type="button"
                                  className={`lab-slice-chip ${cutTurnAngle === expr ? 'active' : ''}`}
                                  onClick={() => setCutTurnAngle(expr)}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>

                            <div className="lab-slice-group">
                              <button
                                type="button"
                                className="lab-slice-chip is-apply"
                                onClick={() => commitFeatureCut(hoverCut)}
                                title="Apply the selected cut immediately"
                              >
                                <Scissors size={11} />
                                <span>Apply Cut</span>
                              </button>
                              <button
                                type="button"
                                className="lab-slice-chip"
                                disabled={cutHistory.length === 0}
                                onClick={() => {
                                  if (cutHistory.length === 0) return;
                                  const prev = cutHistory[cutHistory.length - 1];
                                  setCutHistory((h) => h.slice(0, -1));
                                  setCustomDesign(prev);
                                  setXmlText(designToPCubesXml(prev));
                                }}
                                title="Undo last cut"
                              >
                                <Undo2 size={11} />
                                <span>Undo</span>
                              </button>
                              <button
                                type="button"
                                className="lab-slice-chip is-danger"
                                onClick={() => {
                                  setCutHistory((h) => [...h.slice(-19), customDesign]);
                                  const cleared: CustomPuzzleDesign = {
                                    ...customDesign,
                                    name: 'Custom Cube',
                                    baseSolid: 'cube',
                                    scaleX: 1,
                                    scaleY: 1,
                                    scaleZ: 1,
                                    axes: [],
                                    bandagePreset: 'none',
                                    ghostAngleDeg: 0,
                                    crazyCircle: false,
                                  };
                                  setCustomDesign(cleared);
                                  setXmlText(designToPCubesXml(cleared));
                                }}
                                title="Start fresh from an uncut Blank Cube (1 click to make a 3×3!)"
                              >
                                <Trash2 size={11} />
                                <span>Blank Cube</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="lab-stage-bottom-hint">
                          Drag puzzle to test-twist · Right-drag to orbit · Switch to <strong>Slice</strong> to cut visually
                        </div>
                      )}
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
                          <>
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
                            {st.editable && (
                              <button
                                type="button"
                                className="card-lab-btn card-lab-hover-btn"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openPuzzleInLab(item);
                                }}
                                title="Edit configuration in 3D Generator Lab & pCubes XML"
                              >
                                <SlidersHorizontal size={11} />
                                <span>Edit in Lab</span>
                              </button>
                            )}
                          </>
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

            {/* Pagination Footer (unified across 3D, 4D MagicCube4D, and MagicTile grids!) */}
            {!isLabMode && !is4DLabMode && (
              <div className="browser-pagination">
                <span className="pagination-info">
                  Showing {activeTotalCount === 0 ? 0 : page * pageSize + 1}–
                  {Math.min((page + 1) * pageSize, activeTotalCount)} of{' '}
                  {activeTotalCount.toLocaleString()}{' '}
                  {is4DGridMode ? '4D puzzles' : isMTGridMode ? 'MagicTile puzzles' : 'puzzles'}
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
