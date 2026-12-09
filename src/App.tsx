import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  Cpu,
  Dices,
  EyeOff,
  FastForward,
  Grid3X3,
  Hand,
  HelpCircle,
  Info,
  Layers,
  Loader2,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Shuffle,
  Skull,
  SlidersHorizontal,
  Square,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CubeControllerRef, CubeViewport } from './scene/CubeViewport';
import { PCubesControllerRef, PCubesViewport } from './scene/PCubesViewport';
import { Hyper4DControllerRef, Hyper4DViewport } from './scene/Hyper4DViewport';
import { MagicTileControllerRef, MagicTileViewport } from './scene/MagicTileViewport';
import {
  PuzzleBrowser,
  fetchPCubesCatalog,
  fetchPCubesPuzzle,
} from './components/PuzzleBrowser';
import { AboutModal } from './components/AboutModal';
import {
  CubeStyle,
  HandsStyle,
  Hyper4DConfig,
  MagicTilePresetId,
  PuzzleMode,
  PuzzleMove,
  UITheme,
} from './puzzle/types';
import { MixupStatus } from './puzzle/mixupEngine';
import {
  PCubesCatalogItem,
  PCubesMove,
  PCubesRawPuzzle,
} from './puzzle/pcubesEngine';
import { Hyper4DEngine, Hyper4DMove } from './puzzle/hyper4dEngine';
import { MAGICTILE_PRESETS, MagicTileMove } from './puzzle/magicTileEngine';
import { soundEngine } from './audio/soundEngine';

function formatTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((ms % 1000) / 100);
  if (mins > 0) {
    return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`;
  }
  return `${secs.toString().padStart(2, '0')}.${tenths}`;
}

const HANDS_OPTIONS: Array<{
  id: HandsStyle;
  label: string;
  shortLabel: string;
  desc: string;
  activeClass: string;
  accentColor: string;
}> = [
  {
    id: 'robot',
    label: 'Robot Claw',
    shortLabel: 'Robot',
    desc: 'Industrial 2-jaw gripper',
    activeClass: 'robot-active',
    accentColor: '#38bdf8',
  },
  {
    id: 'human',
    label: 'Human Hands',
    shortLabel: 'Human',
    desc: '5-finger sculpted hand',
    activeClass: 'human-active',
    accentColor: '#f4b690',
  },
  {
    id: 'cyborg',
    label: 'Android Hands',
    shortLabel: 'Android',
    desc: '5-finger humanoid robot',
    activeClass: 'cyborg-active',
    accentColor: '#a5b4fc',
  },
  {
    id: 'skeleton',
    label: 'Skeleton Hands',
    shortLabel: 'Skeleton',
    desc: '5-finger anatomical bone',
    activeClass: 'skeleton-active',
    accentColor: '#ebe2d0',
  },
];

function renderHandsIcon(style: HandsStyle, size = 15, color?: string) {
  switch (style) {
    case 'human':
      return <Hand size={size} color={color} />;
    case 'cyborg':
      return <Cpu size={size} color={color} />;
    case 'skeleton':
      return <Skull size={size} color={color} />;
    default:
      return <Bot size={size} color={color} />;
  }
}

const UI_THEME_STORAGE_KEY = 'cubix-ui-theme';

const UI_THEME_OPTIONS: Array<{
  id: UITheme;
  label: string;
  shortLabel: string;
  desc: string;
  swatches: [string, string, string];
}> = [
  {
    id: 'atelier',
    label: 'Swiss Atelier',
    shortLabel: 'Atelier',
    desc: 'Warm paper, crisp ink & signal orange',
    swatches: ['#f3efe7', '#191815', '#d6451b'],
  },
  {
    id: 'hardware',
    label: 'Field Hardware',
    shortLabel: 'Hardware',
    desc: 'Matte putty alloy & tactile keycaps',
    swatches: ['#dcdad3', '#232322', '#ff4800'],
  },
  {
    id: 'blueprint',
    label: 'Drafting Blueprint',
    shortLabel: 'Blueprint',
    desc: 'Prussian drafting grid & chalk rules',
    swatches: ['#0f243d', '#edf4ff', '#f0b44c'],
  },
  {
    id: 'carbon',
    label: 'Matte Carbon',
    shortLabel: 'Carbon',
    desc: 'Monochrome obsidian & brushed brass',
    swatches: ['#141416', '#f2f2f0', '#d4a24c'],
  },
];

function readInitialTheme(): UITheme {
  try {
    const saved = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
    if (
      saved === 'atelier' ||
      saved === 'hardware' ||
      saved === 'blueprint' ||
      saved === 'carbon'
    ) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'atelier';
}

export function App() {
  const cubeRef = useRef<CubeControllerRef | null>(null);
  const pcubesRef = useRef<PCubesControllerRef | null>(null);
  const hyper4dRef = useRef<Hyper4DControllerRef | null>(null);
  const magicTileRef = useRef<MagicTileControllerRef | null>(null);

  const [mode, setMode] = useState<PuzzleMode>('nxn');
  const [size, setSize] = useState<number>(3);
  const [activePCube, setActivePCube] = useState<{
    item: PCubesCatalogItem;
    raw: PCubesRawPuzzle;
  } | null>(null);
  const [hyper4DConfig, setHyper4DConfig] = useState<Hyper4DConfig>({
    family: 'tesseract',
    n: 3,
  });
  const [magicTilePreset, setMagicTilePreset] = useState<MagicTilePresetId>('klein-7-3');
  const [showBrowser, setShowBrowser] = useState<boolean>(false);
  const [isLoadingRandom, setIsLoadingRandom] = useState<boolean>(false);

  const [style, setStyle] = useState<CubeStyle>('classic');
  const [uiTheme, setUiTheme] = useState<UITheme>(readInitialTheme);
  const [showThemeMenu, setShowThemeMenu] = useState<boolean>(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const [robotHands, setRobotHands] = useState<boolean>(true);
  const [handsStyle, setHandsStyle] = useState<HandsStyle>('robot');
  const [showHandsMenu, setShowHandsMenu] = useState<boolean>(false);
  const handsMenuRef = useRef<HTMLDivElement | null>(null);
  const [robotSpeed, setRobotSpeed] = useState<number>(1);
  const [robotSolve, setRobotSolve] = useState<{
    current: number;
    total: number;
    paused: boolean;
  } | null>(null);
  const [scrambleProgress, setScrambleProgress] = useState<{
    current: number;
    total: number;
    phase?: string;
  } | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [baguaHalfStepKeys, setBaguaHalfStepKeys] = useState<boolean>(true);
  const [showPad, setShowPad] = useState<boolean>(false);
  const [showHelp, setShowHelp] = useState<boolean>(false);
  const [showAbout, setShowAbout] = useState<boolean>(false);

  const [history, setHistory] = useState<PuzzleMove[]>([]);
  const [redoStack, setRedoStack] = useState<PuzzleMove[]>([]);
  const [pcubesHistory, setPcubesHistory] = useState<PCubesMove[]>([]);
  const [pcubesRedo, setPcubesRedo] = useState<PCubesMove[]>([]);
  const [hyper4dHistory, setHyper4dHistory] = useState<Hyper4DMove[]>([]);
  const [hyper4dRedo, setHyper4dRedo] = useState<Hyper4DMove[]>([]);
  const [magicTileHistory, setMagicTileHistory] = useState<MagicTileMove[]>([]);
  const [magicTileRedo, setMagicTileRedo] = useState<MagicTileMove[]>([]);

  const [isScrambling, setIsScrambling] = useState<boolean>(false);
  const [scramblePhase, setScramblePhase] = useState<string | null>(null);
  const [wasScrambled, setWasScrambled] = useState<boolean>(false);
  const [isSolved, setIsSolved] = useState<boolean>(true);
  const [solvedSummary, setSolvedSummary] = useState<{
    timeMs: number;
    moves: number;
  } | null>(null);

  const [mixupStatus, setMixupStatus] = useState<MixupStatus>({
    isShapeshifted: false,
    tiltedPieces: 0,
    hasBandagedLayer: false,
  });

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Timer state
  const [timerRunning, setTimerRunning] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const timerStartRef = useRef<number>(0);
  const historyEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    soundEngine.enabled = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    if (!timerRunning) return;
    let raf = 0;
    const loop = () => {
      setElapsedMs(performance.now() - timerStartRef.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [timerRunning]);

  useEffect(() => {
    historyEndRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'end' });
  }, [history, pcubesHistory, hyper4dHistory, magicTileHistory]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2000);
  }, []);

  const resetSessionStats = useCallback(() => {
    setHistory([]);
    setRedoStack([]);
    setPcubesHistory([]);
    setPcubesRedo([]);
    setHyper4dHistory([]);
    setHyper4dRedo([]);
    setMagicTileHistory([]);
    setMagicTileRedo([]);
    setTimerRunning(false);
    setElapsedMs(0);
    setWasScrambled(false);
    setSolvedSummary(null);
    setIsSolved(true);
    setIsScrambling(false);
    setScramblePhase(null);
    setScrambleProgress(null);
    setRobotSolve(null);
  }, []);

  const selectNxN = useCallback(
    (n: number) => {
      const clamped = Math.max(2, Math.min(32, n));
      setMode('nxn');
      setSize(clamped);
      resetSessionStats();
    },
    [resetSessionStats],
  );

  const selectMixup = useCallback(() => {
    setMode('mixup');
    resetSessionStats();
  }, [resetSessionStats]);

  const selectBagua = useCallback(() => {
    setMode('bagua');
    resetSessionStats();
  }, [resetSessionStats]);

  const selectPCube = useCallback(
    (item: PCubesCatalogItem, raw: PCubesRawPuzzle) => {
      setActivePCube({ item, raw });
      setMode('pcubes');
      setShowBrowser(false);
      resetSessionStats();
    },
    [resetSessionStats],
  );

  const selectHyper4D = useCallback(
    (cfg: Hyper4DConfig) => {
      setHyper4DConfig(cfg);
      setMode('hyper4d');
      setShowBrowser(false);
      resetSessionStats();
    },
    [resetSessionStats],
  );

  const selectMagicTile = useCallback(
    (presetId: MagicTilePresetId) => {
      setMagicTilePreset(presetId);
      setMode('magictile');
      setShowBrowser(false);
      resetSessionStats();
    },
    [resetSessionStats],
  );

  const handleRandomPuzzle = useCallback(async () => {
    if (isLoadingRandom || isScrambling || robotSolve) return;
    setIsLoadingRandom(true);
    try {
      const catalog = await fetchPCubesCatalog();
      const pool = catalog.puzzles.filter((p) => p.cls === 'TPuzzle');
      const source = pool.length > 0 ? pool : catalog.puzzles;

      for (let attempt = 0; attempt < 6; attempt++) {
        const pick = source[Math.floor(Math.random() * source.length)];
        if (activePCube && pick.file === activePCube.item.file) continue;
        const raw = await fetchPCubesPuzzle(pick.file);
        if (raw.ok && raw.parts.length > 0 && raw.axes.length > 0) {
          selectPCube(pick, raw);
          return;
        }
      }
      showToast('Could not load a random puzzle — try again');
    } catch {
      showToast('Failed to reach puzzle library');
    } finally {
      setIsLoadingRandom(false);
    }
  }, [activePCube, isLoadingRandom, isScrambling, robotSolve, selectPCube, showToast]);

  const handleScramble = useCallback(() => {
    if (mode === 'magictile') {
      const mCtrl = magicTileRef.current;
      if (!mCtrl || mCtrl.isBusy()) return;
      setMagicTileHistory([]);
      setMagicTileRedo([]);
      setTimerRunning(false);
      setElapsedMs(0);
      setSolvedSummary(null);
      setIsSolved(false);
      setWasScrambled(true);
      mCtrl.scramble();
      return;
    }

    setRobotHands(true);

    if (mode === 'hyper4d') {
      const hCtrl = hyper4dRef.current;
      if (!hCtrl || hCtrl.isBusy()) return;
      setHyper4dHistory([]);
      setHyper4dRedo([]);
      setTimerRunning(false);
      setElapsedMs(0);
      setSolvedSummary(null);
      setIsSolved(false);
      setWasScrambled(true);
      hCtrl.scramble();
      return;
    }

    if (mode === 'pcubes') {
      const pCtrl = pcubesRef.current;
      if (!pCtrl || pCtrl.isBusy()) return;
      setPcubesHistory([]);
      setPcubesRedo([]);
      setTimerRunning(false);
      setElapsedMs(0);
      setSolvedSummary(null);
      setIsSolved(false);
      setWasScrambled(true);
      pCtrl.scramble();
      return;
    }

    const ctrl = cubeRef.current;
    if (!ctrl || ctrl.isBusy()) return;

    if (mode === 'bagua' || mode === 'mixup') {
      ctrl.resetCube();
    }

    const moves = ctrl.generateScramble();
    if (moves.length === 0) return;

    setHistory([]);
    setRedoStack([]);
    setTimerRunning(false);
    setElapsedMs(0);
    setSolvedSummary(null);
    setIsSolved(false);
    setIsScrambling(true);
    setScramblePhase(moves[0]?.phaseLabel ?? null);
    setWasScrambled(true);

    ctrl.enqueueMoves(moves, {
      durationMs: 170,
      recordHistory: false,
      isScramble: true,
    });
  }, [mode]);

  const handleReset = useCallback(() => {
    if (mode === 'magictile') {
      magicTileRef.current?.resetPuzzle();
    } else if (mode === 'hyper4d') {
      hyper4dRef.current?.resetPuzzle();
    } else if (mode === 'pcubes') {
      pcubesRef.current?.resetPuzzle();
    } else {
      cubeRef.current?.resetCube();
    }
    resetSessionStats();
  }, [mode, resetSessionStats]);

  const handleAutoSolve = useCallback(() => {
    if (isScrambling || isSolved || robotSolve) return;
    if (mode !== 'magictile') setRobotHands(true);
    const total =
      mode === 'magictile'
        ? magicTileRef.current?.startAutoSolve() ?? 0
        : mode === 'hyper4d'
          ? hyper4dRef.current?.startAutoSolve() ?? 0
          : mode === 'pcubes'
            ? pcubesRef.current?.startAutoSolve() ?? 0
            : cubeRef.current?.startAutoSolve() ?? 0;
    if (total === 0) {
      showToast('Puzzle is already solved');
    }
  }, [isScrambling, isSolved, mode, robotSolve, showToast]);

  const cycleRobotSpeed = useCallback(() => {
    const speeds = [0.5, 1, 2, 4];
    setRobotSpeed((curr) => speeds[(speeds.indexOf(curr) + 1) % speeds.length]);
  }, []);

  const handleUndo = useCallback(() => {
    if (mode === 'magictile') {
      const mCtrl = magicTileRef.current;
      if (!mCtrl || magicTileHistory.length === 0 || isScrambling || robotSolve) return;
      const last = magicTileHistory[magicTileHistory.length - 1];
      mCtrl.undoMove(last);
      setMagicTileHistory((prev) => prev.slice(0, -1));
      setMagicTileRedo((prev) => [...prev, last]);
      return;
    }
    if (mode === 'hyper4d') {
      const hCtrl = hyper4dRef.current;
      if (!hCtrl || hyper4dHistory.length === 0 || isScrambling || robotSolve) return;
      const last = hyper4dHistory[hyper4dHistory.length - 1];
      hCtrl.undoMove(last);
      setHyper4dHistory((prev) => prev.slice(0, -1));
      setHyper4dRedo((prev) => [...prev, last]);
      return;
    }
    if (mode === 'pcubes') {
      const pCtrl = pcubesRef.current;
      if (!pCtrl || pcubesHistory.length === 0 || isScrambling || robotSolve) return;
      const last = pcubesHistory[pcubesHistory.length - 1];
      pCtrl.undoMove(last);
      setPcubesHistory((prev) => prev.slice(0, -1));
      setPcubesRedo((prev) => [...prev, last]);
      return;
    }
    const ctrl = cubeRef.current;
    if (!ctrl || history.length === 0 || isScrambling || robotSolve) return;
    const last = history[history.length - 1];
    const ok = ctrl.enqueueMove(last.axis, last.layer, -last.steps, {
      durationMs: 130,
      recordHistory: false,
    });
    if (ok) {
      setHistory((prev) => prev.slice(0, -1));
      setRedoStack((prev) => [...prev, last]);
    }
  }, [history, hyper4dHistory, isScrambling, magicTileHistory, mode, pcubesHistory, robotSolve]);

  const handleRedo = useCallback(() => {
    if (mode === 'magictile') {
      const mCtrl = magicTileRef.current;
      if (!mCtrl || magicTileRedo.length === 0 || isScrambling || robotSolve) return;
      const next = magicTileRedo[magicTileRedo.length - 1];
      mCtrl.redoMove(next);
      setMagicTileRedo((prev) => prev.slice(0, -1));
      setMagicTileHistory((prev) => [...prev, next]);
      return;
    }
    if (mode === 'hyper4d') {
      const hCtrl = hyper4dRef.current;
      if (!hCtrl || hyper4dRedo.length === 0 || isScrambling || robotSolve) return;
      const next = hyper4dRedo[hyper4dRedo.length - 1];
      hCtrl.redoMove(next);
      setHyper4dRedo((prev) => prev.slice(0, -1));
      setHyper4dHistory((prev) => [...prev, next]);
      return;
    }
    if (mode === 'pcubes') {
      const pCtrl = pcubesRef.current;
      if (!pCtrl || pcubesRedo.length === 0 || isScrambling || robotSolve) return;
      const next = pcubesRedo[pcubesRedo.length - 1];
      pCtrl.redoMove(next);
      setPcubesRedo((prev) => prev.slice(0, -1));
      setPcubesHistory((prev) => [...prev, next]);
      return;
    }
    const ctrl = cubeRef.current;
    if (!ctrl || redoStack.length === 0 || isScrambling || robotSolve) return;
    const next = redoStack[redoStack.length - 1];
    const ok = ctrl.enqueueMove(next.axis, next.layer, next.steps, {
      durationMs: 130,
      recordHistory: false,
    });
    if (ok) {
      setRedoStack((prev) => prev.slice(0, -1));
      setHistory((prev) => [...prev, next]);
    }
  }, [hyper4dRedo, isScrambling, magicTileRedo, mode, pcubesRedo, redoStack, robotSolve]);

  const handleMoveCommitted = useCallback(
    (move: PuzzleMove, solved: boolean, recordHistory: boolean) => {
      if (recordHistory) {
        setHistory((prev) => {
          const nextCount = prev.length + 1;
          if (!timerRunning && wasScrambled && !solved) {
            timerStartRef.current = performance.now();
            setTimerRunning(true);
          }
          if (solved && wasScrambled) {
            const finalTime = timerRunning
              ? performance.now() - timerStartRef.current
              : elapsedMs;
            setTimerRunning(false);
            setElapsedMs(finalTime);
            setSolvedSummary({ timeMs: finalTime, moves: nextCount });
            setWasScrambled(false);
            soundEngine.playSolved();
          }
          return [...prev, move];
        });
        setRedoStack([]);
      }
    },
    [timerRunning, wasScrambled, elapsedMs],
  );

  const handlePCubesMoveCommitted = useCallback(
    (move: PCubesMove, solved: boolean, recordHistory: boolean) => {
      if (recordHistory) {
        setPcubesHistory((prev) => {
          const nextCount = prev.length + 1;
          if (!timerRunning && wasScrambled && !solved) {
            timerStartRef.current = performance.now();
            setTimerRunning(true);
          }
          if (solved && wasScrambled) {
            const finalTime = timerRunning
              ? performance.now() - timerStartRef.current
              : elapsedMs;
            setTimerRunning(false);
            setElapsedMs(finalTime);
            setSolvedSummary({ timeMs: finalTime, moves: nextCount });
            setWasScrambled(false);
            soundEngine.playSolved();
          }
          return [...prev, move];
        });
        setPcubesRedo([]);
      }
    },
    [elapsedMs, timerRunning, wasScrambled],
  );

  const handleHyper4DMoveCommitted = useCallback(
    (move: Hyper4DMove, solved: boolean, recordHistory: boolean) => {
      if (recordHistory) {
        setHyper4dHistory((prev) => {
          const nextCount = prev.length + 1;
          if (!timerRunning && wasScrambled && !solved) {
            timerStartRef.current = performance.now();
            setTimerRunning(true);
          }
          if (solved && wasScrambled) {
            const finalTime = timerRunning
              ? performance.now() - timerStartRef.current
              : elapsedMs;
            setTimerRunning(false);
            setElapsedMs(finalTime);
            setSolvedSummary({ timeMs: finalTime, moves: nextCount });
            setWasScrambled(false);
            soundEngine.playSolved();
          }
          return [...prev, move];
        });
        setHyper4dRedo([]);
      }
    },
    [elapsedMs, timerRunning, wasScrambled],
  );

  const handleMagicTileMoveCommitted = useCallback(
    (move: MagicTileMove, solved: boolean, recordHistory: boolean) => {
      if (recordHistory) {
        setMagicTileHistory((prev) => {
          const nextCount = prev.length + 1;
          if (!timerRunning && wasScrambled && !solved) {
            timerStartRef.current = performance.now();
            setTimerRunning(true);
          }
          if (solved && wasScrambled) {
            const finalTime = timerRunning
              ? performance.now() - timerStartRef.current
              : elapsedMs;
            setTimerRunning(false);
            setElapsedMs(finalTime);
            setSolvedSummary({ timeMs: finalTime, moves: nextCount });
            setWasScrambled(false);
            soundEngine.playSolved();
          }
          return [...prev, move];
        });
        setMagicTileRedo([]);
      }
    },
    [elapsedMs, timerRunning, wasScrambled],
  );

  const handleScrambleFinished = useCallback(() => {
    setIsScrambling(false);
    setScramblePhase(null);
    setScrambleProgress(null);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showAbout) {
        if (e.key === 'Escape') setShowAbout(false);
        return;
      }

      if (showBrowser) {
        if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement)) {
          setShowBrowser(false);
        }
        return;
      }

      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      const activeOrbit =
        mode === 'magictile'
          ? magicTileRef.current
          : mode === 'hyper4d'
            ? hyper4dRef.current
            : mode === 'pcubes'
              ? pcubesRef.current
              : cubeRef.current;
      if (!activeOrbit) return;

      const stepOrbit = 0.28;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        activeOrbit.orbitBy(stepOrbit, 0);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        activeOrbit.orbitBy(-stepOrbit, 0);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeOrbit.orbitBy(0, stepOrbit);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeOrbit.orbitBy(0, -stepOrbit);
        return;
      }

      if (e.metaKey || e.ctrlKey) return;

      const key = e.key.toUpperCase();
      if (e.key === '?') {
        setShowHelp((v) => !v);
        return;
      }
      if (key === 'V') {
        activeOrbit.resetCamera();
        return;
      }

      if (isScrambling || robotSolve || mode === 'pcubes' || mode === 'hyper4d' || mode === 'magictile') return;
      const ctrl = cubeRef.current;
      if (!ctrl) return;

      const faces = ['R', 'L', 'U', 'D', 'F', 'B', 'M', 'E', 'S'] as const;
      if ((faces as readonly string[]).includes(key)) {
        e.preventDefault();
        const face = key as (typeof faces)[number];
        const dir: 1 | -1 = e.shiftKey ? -1 : 1;
        const isMiddle = face === 'M' || face === 'E' || face === 'S';
        const halfStep =
          mode === 'mixup'
            ? isMiddle && !e.altKey
            : mode === 'bagua'
              ? e.altKey
                ? !baguaHalfStepKeys
                : baguaHalfStepKeys
              : false;
        ctrl.executeRelativeMove(face, dir, halfStep);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [baguaHalfStepKeys, handleRedo, handleUndo, isScrambling, mode, robotSolve, showAbout, showBrowser]);

  const triggerFace = (
    face: 'R' | 'L' | 'U' | 'D' | 'F' | 'B' | 'M' | 'E' | 'S',
    dir: 1 | -1,
    halfStep = false,
  ) => {
    if (isScrambling || robotSolve) return;
    cubeRef.current?.executeRelativeMove(face, dir, halfStep);
  };

  const hyper4DMeta = React.useMemo(() => {
    if (mode !== 'hyper4d') return null;
    const tmp = new Hyper4DEngine(hyper4DConfig);
    return { name: tmp.name, subtitle: tmp.subtitle };
  }, [hyper4DConfig, mode]);

  const magicTileMeta = React.useMemo(() => {
    if (mode !== 'magictile') return null;
    return MAGICTILE_PRESETS.find((p) => p.id === magicTilePreset) ?? MAGICTILE_PRESETS[0];
  }, [magicTilePreset, mode]);

  const activePuzzleTitle =
    mode === 'magictile' && magicTileMeta
      ? magicTileMeta.name
      : mode === 'hyper4d' && hyper4DMeta
        ? hyper4DMeta.name
        : mode === 'mixup'
          ? "Oskar's Mixup Cube"
          : mode === 'bagua'
            ? 'DaYan Bagua Cube'
            : mode === 'pcubes' && activePCube
              ? activePCube.item.name
              : `${size}×${size}×${size} Cube`;

  const activePuzzleMeta =
    mode === 'magictile' && magicTileMeta
      ? magicTileMeta.subtitle
      : mode === 'hyper4d' && hyper4DMeta
        ? hyper4DMeta.subtitle
        : mode === 'pcubes' && activePCube
          ? `${activePCube.item.category} · ${activePCube.raw.parts.length} pcs`
          : mode === 'mixup' || mode === 'bagua'
            ? mixupStatus.isShapeshifted
              ? `Shapeshifted (${mixupStatus.tiltedPieces} tilted)`
              : 'Cubic (Aligned)'
            : 'Standard Cubic';

  const activeMoveCount =
    mode === 'magictile'
      ? magicTileHistory.length
      : mode === 'hyper4d'
        ? hyper4dHistory.length
        : mode === 'pcubes'
          ? pcubesHistory.length
          : history.length;
  const canUndo =
    mode === 'magictile'
      ? magicTileHistory.length > 0
      : mode === 'hyper4d'
        ? hyper4dHistory.length > 0
        : mode === 'pcubes'
          ? pcubesHistory.length > 0
          : history.length > 0;
  const canRedo =
    mode === 'magictile'
      ? magicTileRedo.length > 0
      : mode === 'hyper4d'
        ? hyper4dRedo.length > 0
        : mode === 'pcubes'
          ? pcubesRedo.length > 0
          : redoStack.length > 0;

  const activeHandsOption =
    HANDS_OPTIONS.find((opt) => opt.id === handsStyle) ?? HANDS_OPTIONS[0];
  const activeThemeOption =
    UI_THEME_OPTIONS.find((opt) => opt.id === uiTheme) ?? UI_THEME_OPTIONS[0];

  useEffect(() => {
    document.documentElement.dataset.theme = uiTheme;
    try {
      window.localStorage.setItem(UI_THEME_STORAGE_KEY, uiTheme);
    } catch {
      // Ignore storage errors
    }
  }, [uiTheme]);

  useEffect(() => {
    if (!showHandsMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (handsMenuRef.current && !handsMenuRef.current.contains(e.target as Node)) {
        setShowHandsMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowHandsMenu(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showHandsMenu]);

  useEffect(() => {
    if (!showThemeMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setShowThemeMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowThemeMenu(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showThemeMenu]);

  return (
    <div className="app-shell" data-theme={uiTheme}>
      {/* Full-Bleed 3D / 4D / Hyperbolic Studio Viewport */}
      {mode === 'magictile' ? (
        <MagicTileViewport
          ref={magicTileRef}
          presetId={magicTilePreset}
          robotSpeed={robotSpeed}
          onMoveCommitted={handleMagicTileMoveCommitted}
          onScrambleStarted={() => setIsScrambling(true)}
          onScrambleProgress={setScrambleProgress}
          onScrambleFinished={handleScrambleFinished}
          onRobotSolveProgress={setRobotSolve}
          onSolvedChange={setIsSolved}
        />
      ) : mode === 'hyper4d' ? (
        <Hyper4DViewport
          ref={hyper4dRef}
          config={hyper4DConfig}
          robotHands={robotHands}
          handsStyle={handsStyle}
          robotSpeed={robotSpeed}
          onMoveCommitted={handleHyper4DMoveCommitted}
          onScrambleStarted={() => setIsScrambling(true)}
          onScrambleProgress={setScrambleProgress}
          onScrambleFinished={handleScrambleFinished}
          onRobotSolveProgress={setRobotSolve}
          onSolvedChange={setIsSolved}
        />
      ) : mode === 'pcubes' && activePCube ? (
        <PCubesViewport
          ref={pcubesRef}
          rawPuzzle={activePCube.raw}
          style={style}
          robotHands={robotHands}
          handsStyle={handsStyle}
          robotSpeed={robotSpeed}
          onMoveCommitted={handlePCubesMoveCommitted}
          onScrambleStarted={() => setIsScrambling(true)}
          onScrambleProgress={setScrambleProgress}
          onScrambleFinished={handleScrambleFinished}
          onRobotSolveProgress={setRobotSolve}
          onSolvedChange={setIsSolved}
        />
      ) : (
        <CubeViewport
          ref={cubeRef}
          mode={mode === 'pcubes' ? 'nxn' : mode}
          size={size}
          style={style}
          robotHands={robotHands}
          handsStyle={handsStyle}
          robotSpeed={robotSpeed}
          onMoveCommitted={handleMoveCommitted}
          onScramblePhaseChange={setScramblePhase}
          onScrambleProgress={setScrambleProgress}
          onScrambleFinished={handleScrambleFinished}
          onRobotSolveProgress={setRobotSolve}
          onBlockedMove={showToast}
          onMixupStatusChange={setMixupStatus}
          onSolvedChange={setIsSolved}
        />
      )}

      {/* Minimal Top-Left Corner: Puzzle Switcher Pill + Whisper-Quiet Stats */}
      <aside className="corner-hud-left">
        <button
          type="button"
          className="puzzle-title-btn glass-pill"
          onClick={() => setShowBrowser(true)}
          title="Click to browse & test all 6,500+ 3D puzzles & Generator Lab"
        >
          <span className="brand-logo" aria-hidden="true">
            <span style={{ background: '#f4f6f8' }} />
            <span style={{ background: '#009b48' }} />
            <span style={{ background: '#ff5800' }} />
            <span style={{ background: '#ffd500' }} />
          </span>
          <span className="puzzle-title-text">{activePuzzleTitle}</span>
          <ChevronDown size={14} className="puzzle-title-chevron" />
        </button>

        <div className="minimal-readout">
          <span className="minimal-timer">{formatTime(elapsedMs)}</span>
          <span className="minimal-sep">·</span>
          <span>
            {activeMoveCount} {activeMoveCount === 1 ? 'move' : 'moves'}
          </span>
          <span className="minimal-sep">·</span>
          <span className="minimal-state">
            <span
              className="status-dot"
              style={{
                background: isScrambling
                  ? '#818cf8'
                  : isSolved
                    ? '#10b981'
                    : timerRunning
                      ? '#f59e0b'
                      : '#94a3b8',
              }}
            />
            {isScrambling
              ? scramblePhase ?? 'Scrambling'
              : isSolved
                ? 'Solved'
                : timerRunning
                  ? 'Solving'
                  : 'Ready'}
          </span>
        </div>

        <div
          className={`minimal-subline ${
            (mode === 'mixup' || mode === 'bagua') && mixupStatus.isShapeshifted
              ? 'is-amber'
              : ''
          }`}
        >
          <span>{activePuzzleMeta}</span>
          {(mode === 'mixup' || mode === 'bagua') && mixupStatus.hasBandagedLayer && (
            <span className="minimal-bandaged-tag">
              <AlertTriangle size={11} />
              Bandaged
            </span>
          )}
        </div>
      </aside>

      {/* Minimal Top-Right Corner: Quiet Utility Icon Strip */}
      <div className="corner-hud-right">
        <div className="hands-picker-wrap" ref={themeMenuRef}>
          <button
            type="button"
            className={`ghost-icon-btn theme-trigger-btn ${showThemeMenu ? 'is-on' : ''}`}
            onClick={() => {
              setShowHandsMenu(false);
              setShowThemeMenu((v) => !v);
            }}
            aria-haspopup="menu"
            aria-expanded={showThemeMenu}
            title="Switch UI visual style (Swiss Atelier, Field Hardware, Drafting Blueprint, Matte Carbon)"
          >
            <span className="theme-swatch-dots" aria-hidden="true">
              <span style={{ background: activeThemeOption.swatches[0] }} />
              <span style={{ background: activeThemeOption.swatches[2] }} />
            </span>
            <span>{activeThemeOption.shortLabel}</span>
            <ChevronDown
              size={13}
              className={`hands-trigger-chevron ${showThemeMenu ? 'is-open' : ''}`}
            />
          </button>

          {showThemeMenu && (
            <div className="hands-menu-popover theme-menu-popover glass-pill" role="menu" aria-label="UI style selector">
              <div className="hands-menu-heading">Interface Style</div>
              {UI_THEME_OPTIONS.map((opt) => {
                const isSelected = uiTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isSelected}
                    className={`hands-menu-item ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {
                      setUiTheme(opt.id);
                      setShowThemeMenu(false);
                    }}
                  >
                    <span className="theme-swatch-chip" aria-hidden="true">
                      <span style={{ background: opt.swatches[0] }} />
                      <span style={{ background: opt.swatches[1] }} />
                      <span style={{ background: opt.swatches[2] }} />
                    </span>
                    <span className="hands-menu-text">
                      <span className="hands-menu-label">{opt.label}</span>
                      <span className="hands-menu-desc">{opt.desc}</span>
                    </span>
                    {isSelected && <Check size={14} className="hands-menu-check" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {mode !== 'magictile' && (
          <div className="hands-picker-wrap" ref={handsMenuRef}>
            <button
              type="button"
              className={`ghost-icon-btn hands-trigger-btn ${robotHands ? activeHandsOption.activeClass : ''}`}
              onClick={() => {
                setShowThemeMenu(false);
                setShowHandsMenu((v) => !v);
              }}
              aria-haspopup="menu"
              aria-expanded={showHandsMenu}
              title="Choose hand model (Robot Claw, Human, Android, Skeleton, or Off)"
            >
              {robotHands ? renderHandsIcon(handsStyle, 15) : <EyeOff size={15} />}
              <span>{robotHands ? activeHandsOption.shortLabel : 'Hands Off'}</span>
              <ChevronDown
                size={13}
                className={`hands-trigger-chevron ${showHandsMenu ? 'is-open' : ''}`}
              />
            </button>

            {showHandsMenu && (
              <div className="hands-menu-popover glass-pill" role="menu" aria-label="Hand model selector">
                <div className="hands-menu-heading">Hand Model</div>
                {HANDS_OPTIONS.map((opt) => {
                  const isSelected = robotHands && handsStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isSelected}
                      className={`hands-menu-item ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => {
                        setHandsStyle(opt.id);
                        setRobotHands(true);
                        setShowHandsMenu(false);
                      }}
                    >
                      <span className="hands-menu-icon">
                        {renderHandsIcon(opt.id, 15)}
                      </span>
                      <span className="hands-menu-text">
                        <span className="hands-menu-label">{opt.label}</span>
                        <span className="hands-menu-desc">{opt.desc}</span>
                      </span>
                      {isSelected && <Check size={14} className="hands-menu-check" />}
                    </button>
                  );
                })}
                <div className="hands-menu-divider" />
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={!robotHands}
                  className={`hands-menu-item ${!robotHands ? 'is-selected' : ''}`}
                  onClick={() => {
                    setRobotHands(false);
                    setShowHandsMenu(false);
                  }}
                >
                  <span className="hands-menu-icon">
                    <EyeOff size={15} />
                  </span>
                  <span className="hands-menu-text">
                    <span className="hands-menu-label">Hide Hands</span>
                    <span className="hands-menu-desc">Clean unobstructed viewport</span>
                  </span>
                  {!robotHands && <Check size={14} className="hands-menu-check" />}
                </button>
              </div>
            )}
          </div>
        )}

        {(robotHands || mode === 'magictile') && !robotSolve && (
          <button
            type="button"
            className="ghost-icon-btn mono-chip"
            onClick={cycleRobotSpeed}
            title="Cycle animation speed (0.5× / 1× / 2× / 4×)"
          >
            {robotSpeed}×
          </button>
        )}

        <button
          type="button"
          className={`ghost-icon-btn ${style === 'stickerless' ? 'is-on' : ''}`}
          onClick={() => setStyle((s) => (s === 'classic' ? 'stickerless' : 'classic'))}
          title={`Style: ${style === 'classic' ? 'Classic Black' : 'Stickerless'} (click to switch)`}
          aria-label="Toggle cube style"
        >
          <Grid3X3 size={16} />
        </button>

        <button
          type="button"
          className="ghost-icon-btn"
          onClick={() => setSoundEnabled((v) => !v)}
          title={soundEnabled ? 'Mute sound' : 'Unmute sound'}
          aria-label={soundEnabled ? 'Mute sound' : 'Unmute sound'}
        >
          {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </button>

        <button
          type="button"
          className={`ghost-icon-btn ${showHelp ? 'is-on' : ''}`}
          onClick={() => {
            setShowAbout(false);
            setShowHelp((v) => !v);
          }}
          title="Controls & shortcuts (?)"
          aria-label="Controls and help"
        >
          <HelpCircle size={16} />
        </button>

        <button
          type="button"
          className={`ghost-icon-btn about-trigger-btn ${showAbout ? 'is-on' : ''}`}
          onClick={() => {
            setShowHelp(false);
            setShowHandsMenu(false);
            setShowThemeMenu(false);
            setShowAbout((v) => !v);
          }}
          title="About Cubix, Gemini Neon & puzzle attributions"
          aria-label="About Cubix and credits"
        >
          <Info size={15} />
          <span>About</span>
        </button>
      </div>

      {/* Top-Center Floating Status Pills */}
      {solvedSummary && !robotSolve && (
        <div className="solved-banner glass-pill" role="status">
          <Trophy size={19} color="#34d399" />
          <div>
            <div className="solved-title">Puzzle Solved!</div>
            <div className="solved-stats">
              {formatTime(solvedSummary.timeMs)} · {solvedSummary.moves} moves
              {solvedSummary.timeMs > 400
                ? ` · ${(solvedSummary.moves / (solvedSummary.timeMs / 1000)).toFixed(2)} TPS`
                : ''}
            </div>
          </div>
          <button
            type="button"
            className="action-btn primary"
            onClick={handleScramble}
            style={{ padding: '6px 12px', fontSize: 12 }}
          >
            Scramble Again
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSolvedSummary(null)}
            aria-label="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {toastMsg && (
        <div className="toast-pill" role="alert">
          <AlertTriangle size={14} />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Help Popover */}
      {showHelp && (
        <section className="help-panel glass-pill" aria-label="Controls guide">
          <div className="help-header">
            <h3>Controls &amp; Shortcuts</h3>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setShowHelp(false)}
              aria-label="Close help"
            >
              <X size={15} />
            </button>
          </div>

          <div className="help-section">
            <div className="help-section-title">Mouse / Touch</div>
            <div className="help-row">
              <span>Twist any layer or slice</span>
              <span className="kbd">Drag on puzzle</span>
            </div>
            <div className="help-row">
              <span>Orbit camera freely</span>
              <span className="kbd">Drag background</span>
            </div>
            <div className="help-row">
              <span>Zoom / Reset camera</span>
              <span className="kbd">Scroll / Dbl-click</span>
            </div>
          </div>

          <div className="help-section">
            <div className="help-section-title">Keyboard</div>
            <div className="help-row">
              <span>Outer faces (NxN / Mixup / Bagua)</span>
              <span className="kbd">R L U D F B (+Shift)</span>
            </div>
            <div className="help-row">
              <span>Middle slices (45° on Mixup)</span>
              <span className="kbd">M E S (+Shift)</span>
            </div>
            <div className="help-row">
              <span>Undo / Redo</span>
              <span className="kbd">Ctrl+Z / Ctrl+Y</span>
            </div>
            <div className="help-row">
              <span>Orbit / Reset view</span>
              <span className="kbd">Arrows / V</span>
            </div>
          </div>

          <div className="help-tip">
            <strong>6,500+ 3D Puzzles + Generator Lab + Robot Arms:</strong> Click the puzzle title or{' '}
            <strong>Puzzles</strong> to test-twist any puzzle directly in the 3D grid, hit{' '}
            <strong>Random</strong> for a surprise, and click <strong>Solve</strong> to watch
            the dual robot arms solve any puzzle!
          </div>
        </section>
      )}

      {/* Bottom Floating Control Dock */}
      <footer className="bottom-dock">
        {/* Move History Tape */}
        {mode !== 'pcubes' && mode !== 'hyper4d' && mode !== 'magictile' && history.length > 0 && (
          <div className="history-strip glass-pill" aria-label="Move history">
            {history.slice(-24).map((m, idx) => (
              <span
                key={`${idx}-${m.notation}`}
                className={`history-token ${m.notation.includes('45') || m.notation.includes('135') ? 'is-half' : ''}`}
              >
                {m.notation}
              </span>
            ))}
            <div ref={historyEndRef} />
          </div>
        )}
        {mode === 'pcubes' && pcubesHistory.length > 0 && (
          <div className="history-strip glass-pill" aria-label="Move history">
            {pcubesHistory.slice(-16).map((m, idx) => (
              <span key={`${idx}-${m.notation}`} className="history-token">
                {m.notation}
              </span>
            ))}
            <div ref={historyEndRef} />
          </div>
        )}
        {mode === 'hyper4d' && hyper4dHistory.length > 0 && (
          <div className="history-strip glass-pill" aria-label="Move history">
            {hyper4dHistory.slice(-14).map((m, idx) => (
              <span key={`${idx}-${m.notation}`} className="history-token is-hyper4d">
                {m.notation}
              </span>
            ))}
            <div ref={historyEndRef} />
          </div>
        )}
        {mode === 'magictile' && magicTileHistory.length > 0 && (
          <div className="history-strip glass-pill" aria-label="Move history">
            {magicTileHistory.slice(-14).map((m, idx) => (
              <span key={`${idx}-${m.notation}`} className="history-token is-magictile">
                {m.notation}
              </span>
            ))}
            <div ref={historyEndRef} />
          </div>
        )}

        {/* Mixup Quick 45° Bar */}
        {mode === 'mixup' && (
          <div className="mixup-quick-bar glass-pill">
            <span className="mixup-quick-label">45°</span>
            {(['E', 'M', 'S'] as const).map((f) => (
              <React.Fragment key={f}>
                <button
                  type="button"
                  className="turn-chip half-turn"
                  onClick={() => triggerFace(f, 1, true)}
                >
                  {f}+
                </button>
                <button
                  type="button"
                  className="turn-chip half-turn"
                  onClick={() => triggerFace(f, -1, true)}
                >
                  {f}-
                </button>
              </React.Fragment>
            ))}
          </div>
        )}

        {/* Bagua Quick 45° Bar */}
        {mode === 'bagua' && (
          <div className="mixup-quick-bar bagua-bar glass-pill">
            <span className="mixup-quick-label">45°</span>
            {(['U', 'R', 'F', 'D', 'L', 'B'] as const).map((f) => (
              <React.Fragment key={f}>
                <button
                  type="button"
                  className="turn-chip bagua-half"
                  onClick={() => triggerFace(f, 1, true)}
                >
                  {f}+
                </button>
                <button
                  type="button"
                  className="turn-chip bagua-half"
                  onClick={() => triggerFace(f, -1, true)}
                >
                  {f}-
                </button>
              </React.Fragment>
            ))}
            <button
              type="button"
              className="turn-chip"
              onClick={() => setBaguaHalfStepKeys((v) => !v)}
              title="Toggle keyboard step between 45° and 90°"
            >
              Keys: {baguaHalfStepKeys ? '45°' : '90°'}
            </button>
          </div>
        )}

        {/* Collapsible Face Move Pad (NxN / Mixup / Bagua) */}
        {showPad && mode !== 'pcubes' && mode !== 'hyper4d' && mode !== 'magictile' && (
          <div className="pad-tray glass-pill">
            <div className="pad-row">
              {(['U', 'D', 'L', 'R', 'F', 'B'] as const).map((f) => (
                <React.Fragment key={f}>
                  <button
                    type="button"
                    className="turn-chip"
                    onClick={() => triggerFace(f, 1, false)}
                  >
                    {f}
                  </button>
                  <button
                    type="button"
                    className="turn-chip"
                    onClick={() => triggerFace(f, -1, false)}
                  >
                    {f}&apos;
                  </button>
                </React.Fragment>
              ))}
            </div>
            {mode !== 'bagua' && (
              <div className="pad-row">
                {(['M', 'E', 'S'] as const).map((f) => (
                  <React.Fragment key={f}>
                    <button
                      type="button"
                      className="turn-chip"
                      onClick={() => triggerFace(f, 1, false)}
                    >
                      {f} 90°
                    </button>
                    <button
                      type="button"
                      className="turn-chip"
                      onClick={() => triggerFace(f, -1, false)}
                    >
                      {f}&apos; 90°
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Live Robot / Human / Android / Skeleton Scrambling Progress Pill */}
        {isScrambling && scrambleProgress && (
          <div className="robot-dock-pill glass-pill" role="status">
            {mode !== 'magictile'
              ? renderHandsIcon(handsStyle, 15)
              : <Bot size={15} />}
            <span>
              {scrambleProgress.phase ??
                (mode === 'magictile'
                  ? 'Scrambling'
                  : `${activeHandsOption.shortLabel} Scrambling`)}
            </span>
            <span className="robot-banner-progress">
              {scrambleProgress.current}/{scrambleProgress.total}
            </span>
            <button
              type="button"
              className="turn-chip"
              onClick={cycleRobotSpeed}
              title="Change robot speed"
              style={{ padding: '3px 8px' }}
            >
              {robotSpeed}×
            </button>
            <button
              type="button"
              className="turn-chip"
              onClick={() =>
                mode === 'magictile'
                  ? magicTileRef.current?.finishScrambleInstantly()
                  : mode === 'hyper4d'
                    ? hyper4dRef.current?.finishScrambleInstantly()
                    : mode === 'pcubes'
                      ? pcubesRef.current?.finishScrambleInstantly()
                      : cubeRef.current?.finishScrambleInstantly()
              }
              title="Finish remaining scramble moves immediately"
              style={{ padding: '3px 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <FastForward size={12} />
              <span>Instant</span>
            </button>
          </div>
        )}

        {/* Live Auto-Solve Controls (docked right above Solve button — never occludes top HUD!) */}
        {robotSolve && (
          <div className="robot-dock-pill glass-pill" role="status">
            {mode !== 'magictile'
              ? renderHandsIcon(handsStyle, 15)
              : <Bot size={15} />}
            <span>
              {mode === 'magictile'
                ? robotSolve.paused
                  ? 'Solve Paused'
                  : 'Auto-Solving'
                : robotSolve.paused
                  ? `${activeHandsOption.shortLabel} Paused`
                  : `${activeHandsOption.shortLabel} Solving`}
            </span>
            <span className="robot-banner-progress">
              {robotSolve.current}/{robotSolve.total}
            </span>
            <button
              type="button"
              className="turn-chip"
              onClick={() =>
                mode === 'magictile'
                  ? magicTileRef.current?.togglePauseAutoSolve()
                  : mode === 'hyper4d'
                    ? hyper4dRef.current?.togglePauseAutoSolve()
                    : mode === 'pcubes'
                      ? pcubesRef.current?.togglePauseAutoSolve()
                      : cubeRef.current?.togglePauseAutoSolve()
              }
              style={{ padding: '3px 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              {robotSolve.paused ? <Play size={12} /> : <Pause size={12} />}
              <span>{robotSolve.paused ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              className="turn-chip"
              onClick={cycleRobotSpeed}
              style={{ padding: '3px 8px' }}
            >
              {robotSpeed}×
            </button>
            <button
              type="button"
              className="turn-chip"
              onClick={() =>
                mode === 'magictile'
                  ? magicTileRef.current?.stopAutoSolve()
                  : mode === 'hyper4d'
                    ? hyper4dRef.current?.stopAutoSolve()
                    : mode === 'pcubes'
                      ? pcubesRef.current?.stopAutoSolve()
                      : cubeRef.current?.stopAutoSolve()
              }
              style={{ padding: '3px 7px', display: 'inline-flex', alignItems: 'center' }}
              aria-label="Stop auto-solve"
            >
              <Square size={11} />
            </button>
          </div>
        )}

        {/* Single Sleek Bottom Dock */}
        <div className="dock-main glass-pill">
          <button
            type="button"
            className="action-btn library-dock-btn"
            onClick={() => setShowBrowser(true)}
            title="Browse & test all 6,500+ 3D puzzles & Generator Lab"
          >
            <Layers size={15} />
            <span>Puzzles</span>
          </button>

          <button
            type="button"
            className="action-btn"
            onClick={handleRandomPuzzle}
            disabled={isLoadingRandom || isScrambling || Boolean(robotSolve)}
            title="Load a random puzzle from all 6,500+ 3D puzzles"
          >
            {isLoadingRandom ? <Loader2 size={15} className="spin" /> : <Dices size={15} />}
            <span>Random</span>
          </button>

          <div className="dock-divider" />

          <button
            type="button"
            className={`action-btn ${
              mode === 'mixup'
                ? 'mixup-primary'
                : mode === 'bagua'
                  ? 'bagua-primary'
                  : 'primary'
            }`}
            onClick={handleScramble}
            disabled={isScrambling || Boolean(robotSolve)}
          >
            <Shuffle size={15} />
            <span>{isScrambling ? 'Scrambling…' : 'Scramble'}</span>
          </button>

          <button
            type="button"
            className="action-btn robot-solve-btn"
            onClick={handleAutoSolve}
            disabled={isScrambling || isSolved || Boolean(robotSolve)}
            title="Summon dual robot arms to physically solve this puzzle"
          >
            <Bot size={15} />
            <span>{robotSolve ? 'Solving…' : 'Solve'}</span>
          </button>

          <button
            type="button"
            className="action-btn icon-only"
            onClick={handleUndo}
            disabled={!canUndo || isScrambling || Boolean(robotSolve)}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={15} />
          </button>

          <button
            type="button"
            className="action-btn icon-only"
            onClick={handleRedo}
            disabled={!canRedo || isScrambling || Boolean(robotSolve)}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 size={15} />
          </button>

          <button
            type="button"
            className="action-btn icon-only"
            onClick={handleReset}
            title="Reset puzzle"
            aria-label="Reset puzzle"
          >
            <RotateCcw size={15} />
          </button>

          {mode !== 'pcubes' && mode !== 'hyper4d' && mode !== 'magictile' && (
            <button
              type="button"
              className={`action-btn icon-only ${showPad ? 'active-toggle' : ''}`}
              onClick={() => setShowPad((v) => !v)}
              title="Toggle move buttons pad"
              aria-label="Toggle move buttons pad"
            >
              <SlidersHorizontal size={15} />
            </button>
          )}
        </div>
      </footer>

      {/* Unified Interactive 3D, 4D & Hyperbolic Puzzle Browser */}
      {showBrowser && (
        <PuzzleBrowser
          style={style}
          currentMode={mode}
          currentNxNSize={size}
          currentHyper4DConfig={hyper4DConfig}
          currentMagicTilePreset={magicTilePreset}
          onSelectNxN={selectNxN}
          onSelectMixup={selectMixup}
          onSelectBagua={selectBagua}
          onSelectHyper4D={selectHyper4D}
          onSelectMagicTile={selectMagicTile}
          onSelectRandom={handleRandomPuzzle}
          isLoadingRandom={isLoadingRandom}
          onSelectPuzzle={selectPCube}
          onClose={() => setShowBrowser(false)}
        />
      )}
      {/* Special About & Attribution Modal */}
      {showAbout && <AboutModal onClose={() => setShowAbout(false)} />}
    </div>
  );
}

export default App;
