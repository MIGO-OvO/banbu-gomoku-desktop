import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Camera,
  Eye,
  Monitor,
  Pin,
  PinOff,
  Radio,
  RefreshCw,
  ScanLine,
  Settings2,
  ShieldCheck,
  Square,
  Upload,
} from "lucide-react";
import { recognizeBoardImage, type BoardRoi, type ImageRecognitionResult } from "../image-recognition";
import { openingPositionAllowed, suggestOpeningPlacement } from "../opening-rules";
import { coordinateName, emptyBoard } from "../game";
import { Board } from "../features/board/Board";
import { useAiAnalysisState } from "../features/ai/analysis-store";
import { isKataProcessReady, nativeKataGoInfo, subscribeKataProcessReady } from "../features/ai/native-engine";
import { useEngineLoadState } from "../features/ai/engine-load-store";
import { loadKataMaxVisits, subscribeKataSettings } from "../features/ai/kata-settings";
import type { AiEngineChoice } from "../features/ai/useEngineSwitch";
import { DEPTH_MAX_OPTIONS } from "../features/settings/analysis-depth";
import { DesktopEnginePopover } from "./DesktopEnginePopover";
import { shortModelTag } from "./DesktopTitleBar";
import {
  legalMonitorMove, monitorBudget, monitorEngineName, monitorRules, monitorSettingsKey, monitorSwapAdvice, monitorTurn,
  monitorWork, readMonitorSettings, resolveMonitorRule, type MonitorSettings, type MonitorSide, type SwapDecision,
} from "./monitor-settings";
import PuzzleAiWorker from "../puzzle-ai.worker?worker";
import { createMonitorPosition, type MonitorPosition } from "./monitor-position";
import { monitorTactics, selectMonitorMove } from "./monitor-tactics";
import { monitorTimes, nextBudget, ponderMs, predictedBoard, useRapfiPonder, type rapfiBudget } from "./monitor-rapfi";
import type { Puzzle, PuzzleCollection, PuzzleStone } from "../puzzles";
import type { Cell, OpeningRule, Player, Position, RuleSet } from "../types";
import {
  captureIsElevated,
  captureScreenImage,
  captureWindowImage,
  dataUrlToImageFile,
  listCaptureWindows,
  monitorWindow,
  setCaptureOsd,
  setDesktopWindowTopmost,
  type CaptureWindowInfo,
} from "./desktop-capture-bridge";

export interface DesktopCaptureDialogProps {
  topmost: boolean;
  onTopmostChange: (topmost: boolean) => void;
  onClose: () => void;
  collections: PuzzleCollection[];
  initialFile?: File | null;
  onSavePuzzle: (payload: {
    collectionId: string;
    newCollectionTitle?: string;
    puzzle: Puzzle;
    openImmediately: boolean;
  }) => void;
  onImportToRecord: (board: Cell[][], name: string, rule: RuleSet, opening: OpeningRule) => void;
  onMonitorChange: (position: MonitorPosition | null) => void;
  analysisBlocked: boolean;
  engineChoice: AiEngineChoice;
  onEngineChange: (choice: AiEngineChoice) => void;
  timeMs: number;
  rapfi: ReturnType<typeof rapfiBudget> | null;
  threadSetting: number;
  onThreadsChange: (threads: number) => void;
  onMemoryChange: (memoryMb: number) => void;
  maxDepth: number;
  onTimeChange: (timeMs: number) => void;
  onDepthChange: (depth: number) => void;
  onReanalyze: () => void;
  onRetryKata: () => void;
  onToast?: (message: string) => void;
}

const readOnly = () => {};

export function DesktopCaptureDialog({
  topmost, onTopmostChange, onClose,
  collections,
  initialFile = null,
  onSavePuzzle,
  onImportToRecord,
  onMonitorChange,
  analysisBlocked,
  rapfi, threadSetting, onThreadsChange, onMemoryChange,
  engineChoice, onEngineChange, timeMs, maxDepth, onTimeChange, onDepthChange, onReanalyze, onRetryKata,
  onToast,
}: DesktopCaptureDialogProps) {
  const [windows, setWindows] = useState<CaptureWindowInfo[]>([]);
  const [selectedHwnd, setSelectedHwnd] = useState<number>(0);
  const [monitor, setMonitor] = useState<CaptureWindowInfo | null>(null);
  const [paused, setPaused] = useState(false);
  const [elevated, setElevated] = useState<boolean | null>(null);
  const [osdEnabled, setOsdEnabled] = useState(true);
  const [osdError, setOsdError] = useState("");
  const [imageWindow, setImageWindow] = useState<CaptureWindowInfo | null>(null);
  const [imageUrl, setImageUrl] = useState<string>("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageName, setImageName] = useState<string>("截图残局");
  const [recognizing, setRecognizing] = useState(false);
  const [recognition, setRecognition] = useState<ImageRecognitionResult | null>(null);
  const [board, setBoard] = useState<Cell[][]>(() => emptyBoard(15));
  const [boardSize, setBoardSize] = useState(15);
  const [viewMode, setViewMode] = useState<"overlay" | "photo" | "result">("overlay");
  const [editTool, setEditTool] = useState<"black" | "white" | "erase">("black");
  const [roiMode, setRoiMode] = useState(false);
  const [roi, setRoi] = useState<BoardRoi | null>(null);
  const [draftRoi, setDraftRoi] = useState<BoardRoi | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  // Endgame puzzle metadata
  const [target, setTarget] = useState<"puzzle" | "record">("puzzle");
  const [collectionId, setCollectionId] = useState<string>("__capture_default__");
  const [title, setTitle] = useState<string>("");
  const [firstPlayer, setFirstPlayer] = useState<Player>("black");
  const [rule, setRule] = useState<RuleSet>("renju");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [recordOpening, setRecordOpening] = useState<OpeningRule>("free");
  const [settings, setSettings] = useState(readMonitorSettings);
  const [decision, setDecision] = useState<SwapDecision | null>(null);
  const changeSettings = (patch: Partial<MonitorSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    if (patch.preset) setDecision(null);
    try { localStorage.setItem(monitorSettingsKey, JSON.stringify(next)); }
    catch { onToast?.("设置仅在本次监控中生效，未能保存到本机"); }
  };
  const kataWarm = useSyncExternalStore(subscribeKataProcessReady, isKataProcessReady);
  const maxVisits = useSyncExternalStore(subscribeKataSettings, loadKataMaxVisits);
  const load = useEngineLoadState();
  const analysis = useAiAnalysisState();
  const [difficulty, setDifficulty] = useState<1 | 2 | 3 | 4 | 5>(3);
  const [prompt, setPrompt] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const request = useRef(0);
  const roiDragRef = useRef<{ startX: number; startY: number } | null>(null);
  const prevUrlRef = useRef<string>("");

  const refreshWindows = useCallback(async () => {
    const list = await listCaptureWindows();
    setWindows(list);
    setSelectedHwnd((id) => list.some((w) => w.hwnd === id) ? id : list[0]?.hwnd ?? 0);
  }, []);

  const showImage = useCallback((file: File, name: string, source: CaptureWindowInfo | null) => {
    if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
    prevUrlRef.current = URL.createObjectURL(file);
    setImageUrl(prevUrlRef.current);
    setImageFile(file);
    setImageName(name);
    setImageWindow(source);
  }, []);

  const showPosition = useCallback((result: ImageRecognitionResult | null) => {
    setRecognition(result);
    setBoardSize(result?.boardSize ?? 15);
    const next = result?.board ?? emptyBoard(15);
    setDecision(previous => previous && previous.board.every((row, r) =>
      row.every((cell, c) => !cell || next[r]?.[c] === cell)) ? previous : null);
    setBoard(current => current.length === next.length && next.every((row, r) =>
      row.every((cell, c) => current[r][c] === cell)) ? current : next);
    const cells = result?.board.flat() ?? [];
    setFirstPlayer(cells.filter((c) => c === "black").length > cells.filter((c) => c === "white").length ? "white" : "black");
  }, []);

  const runRecognition = useCallback(async (file: File, nextRoi: BoardRoi | null) => {
    const id = ++request.current;
    showPosition(null);
    setRecognizing(true);
    setErrorMsg("");
    try {
      const res = await recognizeBoardImage(file, 15, { roi: nextRoi ?? undefined, desktopCapture: true });
      if (request.current === id) showPosition(res);
    } catch (err) {
      if (request.current === id) setErrorMsg(err instanceof Error ? err.message : "识盘失败，请调整区域或更换截图。");
    } finally {
      if (request.current === id) setRecognizing(false);
    }
  }, [showPosition]);

  const loadFile = useCallback((file: File, label?: string, source: CaptureWindowInfo | null = null) => {
    setMonitor(null);
    setSettingsOpen(false);
    setRecordOpening("free");
    showImage(file, label || file.name.replace(/\.[^.]+$/, "") || "截图残局", source);
    setRoi(null);
    setRoiMode(false);
    void runRecognition(file, null);
  }, [runRecognition, showImage]);

  useEffect(() => {
    void refreshWindows();
    void captureIsElevated().then(setElevated, () => setElevated(null));
  }, [refreshWindows]);

  useEffect(() => {
    if (collections.length > 0 && collectionId === "__capture_default__") {
      const existing = collections.find((c) => c.id === "desktop-captured-puzzles");
      if (existing) setCollectionId(existing.id);
    }
  }, [collections, collectionId]);

  useEffect(() => {
    if (!monitor) return;
    return monitorWindow(monitor, roi, (file, response) => {
      showImage(file, monitor.title.slice(0, 24), monitor);
      showPosition("result" in response ? response.result : null);
      setErrorMsg("error" in response ? response.error : "");
    }, setPaused, (message) => {
      setMonitor(null);
      setErrorMsg(`监控已停止。${message}`);
    });
  }, [monitor, roi, showImage, showPosition]);

  const preset = resolveMonitorRule(settings.preset, recognition?.boardStyle === "yanyun");
  const { rule: liveRule, openingRule } = preset;
  const tracking = monitor && !!recognition;
  const research = useMemo(() => {
    if (!tracking) return null;
    const position = createMonitorPosition(board, imageName, liveRule, openingRule);
    const turn = monitorTurn(board, position.nextPlayer, openingRule, settings.side, decision);
    const message = position.message || turn.message;
    const tactics = message || turn.choose ? [] : monitorTactics(board, position.nextPlayer, liveRule);
    const forced = tactics[0]?.reason === "成五" || tactics[0]?.reason === "挡四";
    const currentPositionKey = turn.assessSwap ? `${position.currentPositionKey}:swap` : position.currentPositionKey;
    return { ...position, currentPositionKey, turn, tactics, forced, waiting: !position.message && !turn.choose && turn.waiting, message };
  }, [tracking, board, imageName, liveRule, openingRule, settings.side, decision]);
  const active = research && !paused && !analysisBlocked && !research.message ? research : null;
  const tactics = active?.tactics ?? [];
  const live = active && analysis.contextKey === active.currentPositionKey ? analysis : null;
  // 有明确攻防时立即标点，搜索中途的候选不切换这个点。
  const best = tactics.length && live?.status !== "complete" ? null : live?.move ?? live?.candidates?.[0]?.move;
  const waitingForKata = !active?.turn.choose && settings.quick && !tactics.length && live?.engine === "kata" && live.status === "thinking" && !best;
  const [quickMove, setQuickMove] = useState<{ key: string; move: Position } | null>(null);
  useEffect(() => {
    setQuickMove(null);
    if (!research || !waitingForKata || isKataProcessReady()) return;
    const worker = new PuzzleAiWorker();
    worker.onmessage = ({ data }) => {
      setQuickMove({ key: research.currentPositionKey, move: data.result.move });
      worker.terminate();
    };
    worker.onerror = () => worker.terminate();
    worker.postMessage({ board: research.board, player: research.nextPlayer, rule: liveRule, timeMs: 250 });
    return () => worker.terminate();
  }, [research, waitingForKata, liveRule]);
  useEffect(() => {
    onMonitorChange(paused ? null : research);
    if (research) {
      setRule(liveRule);
      setRecordOpening(openingRule);
    }
  }, [research, paused, onMonitorChange, liveRule, openingRule]);

  useEffect(() => {
    if (initialFile) {
      loadFile(initialFile);
    }
  }, [initialFile, loadFile]);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            event.preventDefault();
            loadFile(blob, `剪贴板_${new Date().toLocaleTimeString("zh-CN", { hour12: false }).replace(/:/g, "")}`);
          }
          break;
        }
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[aria-modal="true"]')) {
        if (settingsOpen) setSettingsOpen(false);
        else if (monitor || imageFile) onClose();
      }
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [loadFile, onClose, monitor, settingsOpen, imageFile]);

  useEffect(() => () => {
    request.current++;
    if (prevUrlRef.current.startsWith("blob:")) URL.revokeObjectURL(prevUrlRef.current);
  }, []);

  const stoneCounts = useMemo(() => {
    let black = 0;
    let white = 0;
    for (const row of board) {
      for (const cell of row) {
        if (cell === "black") black += 1;
        else if (cell === "white") white += 1;
      }
    }
    return { black, white, total: black + white };
  }, [board]);

  const selectedWindow = windows.find((w) => w.hwnd === selectedHwnd);
  const startMonitor = () => {
    if (!selectedWindow) return;
    setSettingsOpen(false);
    if (imageWindow?.hwnd !== selectedHwnd || imageWindow.pid !== selectedWindow.pid) setRoi(null);
    setRoiMode(false);
    setPaused(false);
    setErrorMsg("");
    setImageUrl("");
    setImageFile(null);
    showPosition(null);
    setMonitor(selectedWindow);
  };

  const captureOnce = async (source: CaptureWindowInfo | null) => {
    const id = ++request.current;
    setRecognizing(true);
    setErrorMsg("");
    try {
      const res = source ? await captureWindowImage(source.hwnd) : await captureScreenImage();
      const file = await dataUrlToImageFile(res.dataUrl, source ? "window.bmp" : "screen.bmp");
      if (request.current === id) loadFile(file, source?.title.slice(0, 24) || "屏幕抓图", source);
    } catch (err) {
      if (request.current !== id) return;
      setRecognizing(false);
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleTopmost = async () => {
    const next = !topmost;
    const ok = await setDesktopWindowTopmost(next);
    if (ok) {
      onTopmostChange(next);
      onToast?.(next ? "窗口已置顶，方便边看边录残局题" : "已取消窗口置顶");
    }
  };

  const shiftBoard = (dr: number, dc: number) => {
    for (let r = 0; r < boardSize; r += 1) {
      for (let c = 0; c < boardSize; c += 1) {
        if (board[r]?.[c] && (r + dr < 0 || c + dc < 0 || r + dr >= boardSize || c + dc >= boardSize)) {
          setErrorMsg("再往这个方向平移会把棋子移出棋盘");
          return;
        }
      }
    }
    setErrorMsg("");
    setBoard((curr) => {
      const next = emptyBoard(boardSize);
      for (let r = 0; r < boardSize; r += 1) {
        for (let c = 0; c < boardSize; c += 1) {
          if (curr[r]?.[c]) next[r + dr][c + dc] = curr[r][c];
        }
      }
      return next;
    });
  };

  const handleOverlayPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (monitor) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (roiMode) {
      event.currentTarget.setPointerCapture(event.pointerId);
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      roiDragRef.current = { startX: x, startY: y };
      setDraftRoi(null);
      return;
    }
    const grid = recognition?.grid;
    const canvas = recognition?.gridCanvas;
    if (!grid || !canvas?.width || !canvas?.height) return;
    const cx = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((event.clientY - rect.top) / rect.height) * canvas.height;
    const col = Math.round((cx - grid.originX) / grid.spacingX);
    const row = Math.round((cy - grid.originY) / grid.spacingY);
    if (row < 0 || col < 0 || row >= boardSize || col >= boardSize) return;
    setBoard((curr) => {
      const next = curr.map((line) => [...line]);
      next[row][col] = editTool === "erase" ? null : editTool;
      return next;
    });
  };

  const handleOverlayPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!roiMode || !roiDragRef.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const cx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const cy = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const sx = roiDragRef.current.startX;
    const sy = roiDragRef.current.startY;
    setDraftRoi({
      x: Math.min(sx, cx),
      y: Math.min(sy, cy),
      w: Math.max(0.02, Math.abs(cx - sx)),
      h: Math.max(0.02, Math.abs(cy - sy)),
    });
  };

  const handleOverlayPointerUp = () => {
    if (!roiMode || !roiDragRef.current) return;
    roiDragRef.current = null;
    if (imageFile && draftRoi && draftRoi.w > 0.05 && draftRoi.h > 0.05) {
      setRoiMode(false);
      setRoi(draftRoi);
      void runRecognition(imageFile, draftRoi);
    }
  };

  const submitSave = (openImmediately: boolean) => {
    if (stoneCounts.total === 0) {
      setErrorMsg("当前未识别到任何棋子，请重新抓图、框选棋盘或手工点格补子。");
      return;
    }
    if (target === "record" && recognition) {
      onImportToRecord(board, title.trim() || imageName, rule, rule === liveRule ? recordOpening : "free");
      onClose();
      return;
    }
    const stones: PuzzleStone[] = [];
    for (let r = 0; r < boardSize; r += 1) {
      for (let c = 0; c < boardSize; c += 1) {
        const cell = board[r]?.[c];
        if (cell) stones.push({ row: r, col: c, player: cell });
      }
    }
    const puzzle: Puzzle = {
      id: `cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: title.trim() || `${imageName} (${stoneCounts.total}子)`,
      prompt: prompt.trim() || `${firstPlayer === "black" ? "黑" : "白"}先，找出最佳应对`,
      difficulty,
      stones,
      player: firstPlayer,
      boardSize,
      rule,
    };
    onSavePuzzle({
      collectionId: collectionId === "__capture_default__" ? "desktop-captured-puzzles" : collectionId,
      newCollectionTitle: collectionId === "__capture_default__" ? "多窗口快录残局集" : undefined,
      puzzle,
      openImmediately,
    });
    if (openImmediately) {
      onClose();
    } else {
      setTitle("");
      setPrompt("");
      onToast?.(`已录入残局题「${puzzle.title}」，可继续抓取下一题`);
    }
  };

  const grid = recognition?.grid;
  const imageBox = recognition?.gridCanvas ?? { width: 1000, height: 1000 };
  const canSave = !monitor && !recognizing && stoneCounts.total > 0;
  const canPonder = !!rapfi && settings.ponder && !paused && !analysisBlocked && research && (active || research.waiting) &&
    boardSize === 15 && !research.turn.placing && !research.turn.choose && research.moves.length > 0;
  const ponderTarget = useMemo(() => {
    if (!canPonder || !research) return null;
    if (research.waiting) return board;
    if (research.forced) return predictedBoard(board, research.nextPlayer, liveRule, research.tactics[0].move);
    if (live?.engine !== "native" || live.status !== "complete" || live.builtinFallback) return null;
    const move = selectMonitorMove(tactics, legalMonitorMove(board, research.nextPlayer, liveRule, best))?.move;
    return predictedBoard(board, research.nextPlayer, liveRule, move);
  }, [canPonder, research, board, live?.engine, live?.status, live?.builtinFallback, tactics, liveRule, best]);
  const ponder = useRapfiPonder(ponderTarget, canPonder ? board : null, liveRule, rapfi?.threads ?? 1, rapfi?.memoryMb ?? 128, timeMs, maxDepth);
  const preview = active && !best && !tactics.length && live?.status !== "error" ? ponder.preview : null;
  const suggested = best ?? preview ?? (waitingForKata && quickMove?.key === research?.currentPositionKey ? quickMove?.move : null);
  const allowed = active && !active.turn.choose ? legalMonitorMove(board, active.nextPlayer, liveRule, suggested) : null;
  const zone = active?.turn.zone;
  const outside = zone && allowed && !openingPositionAllowed(boardSize, allowed, zone);
  const inZone = outside ? live?.candidates?.find(({ move }) => openingPositionAllowed(boardSize, move, zone) &&
    legalMonitorMove(board, active.nextPlayer, liveRule, move))?.move : allowed;
  const zoneFallback = outside && !inZone ? suggestOpeningPlacement(board, zone) : null;
  const choice = zoneFallback ? { move: zoneFallback, reason: "限区参考" } : selectMonitorMove(tactics, inZone ?? null);
  const recommendation = choice?.move;
  const ends = choice?.ends?.map(point => coordinateName(point, boardSize)).join(" / ");
  const recommendationText = recommendation
    ? `${choice.reason || (best ? "AI 推荐" : preview ? "预判参考" : "内置引擎初选")} ${coordinateName(recommendation, boardSize)}`
    : live?.status === "error" || live?.status === "complete" ? "未找到合法落点" : "AI 分析中…";
  const candidate = best && recommendation && live?.candidates?.find(c => c.move.row === recommendation.row && c.move.col === recommendation.col);
  const winRate = candidate?.winRate === undefined ? "" : `胜率 ${Math.round(candidate.winRate * 100)}%`;
  const headline = research && !paused ? research.message || (analysisBlocked ? "当前对局或复盘占用引擎" :
    research.turn.assessSwap ? monitorSwapAdvice(live) :
    `${research.nextPlayer === "black" ? "黑" : "白"}方 · ${recommendationText}`) : "";
  const kataInfo = nativeKataGoInfo();
  const backend = kataInfo?.activeBackend === "opencl" ? "GPU" : kataInfo?.activeBackend === "cpu" ? "CPU" : "";
  const kataName = ["KataGo", backend, shortModelTag(kataInfo?.activeModelName)].filter(Boolean).join(" ");
  const selected = engineChoice === "kata" ? "KataGo" : engineChoice === "ikatago" ? "iKataGo" : "Rapfi";
  const actual = live && (live.builtinFallback || live.status === "complete" || live.nodes || live.candidates?.length)
    ? monitorEngineName(live.engine, kataName, !!live.builtinFallback) : null;
  const fallback = !!actual && (!actual.startsWith(selected) || (!!rapfi && live?.engine !== "native"));
  const loading = engineChoice === "kata" && !kataWarm && !actual && (load || live);
  const loadingLabel = load?.phase === "tuning-opencl" ? "GPU 调优" : "加载中";
  const engine = loading ? load?.phase === "error" ? "KataGo 不可用" : `KataGo ${loadingLabel}${load ? " " + Math.round(load.percent) + "%" : ""}`
    : rapfi && !fallback ? "Rapfi AVX2 · mix9svq" : actual || (engineChoice === "kata" && kataWarm ? kataName : selected);
  const source = recommendation && !best && !choice.reason ? preview ? "预判参考" : "内置初选"
    : zoneFallback ? "限区参考" : choice?.reason && (best?.row !== recommendation?.row || best?.col !== recommendation?.col) ? "本地战术" : "";
  const work = live && monitorWork(live);
  const phase = ponder.running ? "后台预判中" : live?.status === "complete" ? "已完成" : live?.status === "error" ? "分析失败" : live ? "计算中" : "待命";
  const budget = rapfi ? `${rapfi.threads} 线程 · 置换表 ${rapfi.memoryMb} MiB · ${timeMs / 1000} 秒/手`
    : monitorBudget(engineChoice, timeMs, maxVisits, maxDepth);
  const turn = research?.turn;
  const side = turn?.watching ?? settings.side;
  const pickSide = (side: SwapDecision["side"]) => setDecision({ board, side });
  const ruleLabel = settings.preset === "auto" ? `自动 · ${preset.name}` : preset.name;
  const sideLabel = side === "both" ? "双方" : side === "black" ? "黑方" : "白方";
  const last = boardSize - 1;
  const osdTarget = osdEnabled && !paused ? monitor : null;
  const osdBudget = rapfi && !analysisBlocked && !fallback && osdTarget;
  const cpuLabel = osdBudget && rapfi ? `F6  ${rapfi.threads} 线程    F7  表 ${rapfi.memoryMb} MiB` : "";
  const timeLabel = osdBudget ? `F8  ${timeMs / 1000} 秒/手    F9  预判${settings.ponder ? "开" : "关"}` : "";
  const adjustBudget = useEffectEvent((id: number) => {
    if (!osdBudget || !rapfi) return;
    if (id === 0) onThreadsChange(nextBudget(rapfi.threadSteps, rapfi.threads));
    if (id === 1) onMemoryChange(nextBudget(rapfi.memorySteps, rapfi.memoryMb));
    if (id === 2) onTimeChange(nextBudget(monitorTimes, timeMs));
    if (id === 3) changeSettings({ ponder: !settings.ponder });
  });
  useEffect(() => {
    if (!osdBudget) return;
    const subscription = listen<number>("monitor-rapfi-budget", e => adjustBudget(e.payload));
    return () => { void subscription.then(remove => remove()); };
  }, [osdBudget]);
  const width = recognition?.imageWidth ?? 0, height = recognition?.imageHeight ?? 0;
  // 识盘画布可能经过缩放。原生浮层与抓窗都使用窗口外框内的物理像素。
  const pixelX = (col: number) => grid ? Math.round((grid.originX + grid.spacingX * col) * width / imageBox.width) : 0;
  const pixelY = (row: number) => grid ? Math.round((grid.originY + grid.spacingY * row) * height / imageBox.height) : 0;
  const left = pixelX(0), top = pixelY(0), right = pixelX(last), bottom = pixelY(last);
  const pointX = recommendation ? pixelX(recommendation.col) : null;
  const pointY = recommendation ? pixelY(recommendation.row) : null;
  const osdStatus = grid ? `已对齐 · 黑 ${stoneCounts.black} / 白 ${stoneCounts.white}${winRate ? " · " + winRate : ""}` : "窗口监控";
  const osdAnalysis = active?.turn.assessSwap ? monitorSwapAdvice(live, true) : choice?.ends?.length === 2 ? `${headline} → ${ends}` : headline || "等待棋盘出现";
  const osdEngine = turn?.assessSwap ? "白方决定 · 请在监控窗口确认执色"
    : turn?.choose ? `${preset.name} · 请在监控窗口选色`
    : ponder.running ? "Rapfi AVX2 · 后台预判中"
    : !active ? `${preset.name} · 暂停分析`
    : [source, engine, !source && !loading && (work?.split(" · ")[0] || phase)].filter(Boolean).join(" · ");
  useEffect(() => {
    if (!osdTarget) return;
    const hide = () => { void setCaptureOsd(null); };
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      hide();
    };
  }, [osdTarget]);
  useEffect(() => {
    if (!osdTarget) return;
    void setCaptureOsd({
      hwnd: osdTarget.hwnd, pid: osdTarget.pid, size: [width, height],
      grid: right > left ? [left, top, right, bottom] : null,
      point: pointX !== null && pointY !== null ? [pointX, pointY] : null,
      status: osdStatus, analysis: osdAnalysis, engine: osdEngine,
      budget: cpuLabel ? [cpuLabel, timeLabel] : undefined,
    }).catch((error) => {
      setOsdEnabled(false);
      setOsdError(`浮层未能开启。${String(error)}`);
    });
  }, [osdTarget, width, height, left, top, right, bottom, pointX, pointY, osdStatus, osdAnalysis, osdEngine, cpuLabel, timeLabel]);


  const editingImage = !monitor && !!imageUrl && !settingsOpen;
  const position = grid && <>
    {board.map((_, i) => (
      <path key={i} d={`M${i} 0V${last}M0 ${i}H${last}`} strokeWidth={i === 0 || i === last ? 0.065 : 0.035} />
    ))}
    {board.flatMap((row, r) => row.map((cell, c) => cell && (
      <circle key={`${r}-${c}`} cx={c} cy={r} r={0.44}
        fill={cell === "black" ? "#191916" : "#faf8f3"}
        stroke={cell === "black" ? "#fff" : "#292620"} strokeWidth={0.035} />
    )))}
  </>;

  return (
      <section className="desk-cap-dialog" aria-label="读屏分析">
        <header className="desk-cap-head">
          <div className="desk-cap-title">
            <ScanLine size={18} aria-hidden="true" />
            <b>实时监控分析</b>
            {elevated != null && <span className="desk-cap-permission"
              title={elevated ? "已使用管理员权限运行" : "如无法捕捉游戏窗口，请以管理员身份重新启动半步"}>
              <ShieldCheck size={13} aria-hidden="true" />{elevated ? "管理员" : "普通权限"}
            </span>}
          </div>
          <div className="desk-cap-title">
            {monitor && <small className="desk-cap-exit-note">离开此页将停止监控</small>}
            <button type="button" className="desk-chip-btn" onClick={() => { void handleToggleTopmost(); }}>
              {topmost ? <PinOff size={13} aria-hidden="true" /> : <Pin size={13} aria-hidden="true" />}
              <span>{topmost ? "取消置顶" : "窗口置顶"}</span>
            </button>
          </div>
        </header>

        <div className="desk-cap-toolbar">
          <select
            aria-label="选择目标窗口"
            disabled={!!monitor || recognizing}
            value={String(selectedHwnd)}
            onChange={(e) => setSelectedHwnd(Number(e.target.value))}
          >
            {windows.length === 0 ? (
              <option value="0">未检测到其他可见窗口</option>
            ) : (
              windows.map((w) => (
                <option key={w.hwnd} value={w.hwnd}>
                  {w.title} ({w.width}×{w.height}){w.minimized ? " [最小化]" : ""}
                </option>
              ))
            )}
          </select>
          {!monitor && <button type="button" className="desk-chip-btn" disabled={recognizing} onClick={() => { void refreshWindows(); }} title="刷新窗口列表">
            <RefreshCw size={12} aria-hidden="true" />
          </button>}
          <button type="button" className="desk-chip-btn desk-cap-monitor" disabled={!monitor && (!selectedWindow || recognizing)}
            onClick={() => { if (monitor) { setSettingsOpen(false); setMonitor(null); } else startMonitor(); }}>
            {monitor ? <><Square size={12} fill="currentColor" />停止监控</> : <><Radio size={14} />开始监控</>}
          </button>
          {monitor && <>
            <button type="button" className="desk-chip-btn desk-cap-settings-btn" aria-pressed={settingsOpen}
              onClick={() => setSettingsOpen(open => !open)}>
              <Settings2 size={14} aria-hidden="true" />{settingsOpen ? "返回研究盘" : "监控设置"}
            </button>
            <button type="button" className="desk-chip-btn desk-cap-osd" aria-pressed={osdEnabled}
              title="切回目标窗口即可查看识别范围和 AI 落点，鼠标可穿透浮层"
              onClick={() => { setOsdError(""); setOsdEnabled(on => !on); }}>
              <Monitor size={14} aria-hidden="true" />游戏浮层 OSD<span aria-hidden="true" />
            </button>
          </>}
          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadFile(f);
              e.target.value = "";
            }}
          />
          {imageFile && (
            <button
              type="button"
              className="desk-chip-btn"
              disabled={recognizing}
              onClick={() => { setSettingsOpen(false); setMonitor(null); setDraftRoi(roi); setRoiMode((on) => !on); }}
              title="框选后可重新开始监控同一窗口"
            >
              <Eye size={12} aria-hidden="true" />{monitor ? "停止并框选" : roiMode ? "取消框选" : "框选棋盘"}
            </button>
          )}
          {roi && !roiMode && !monitor && (
            <button type="button" className="desk-chip-btn" disabled={recognizing} onClick={() => {
              setRoi(null);
              if (imageFile) void runRecognition(imageFile, null);
            }}>清除框选</button>
          )}
        </div>

        <div className="desk-cap-body">
          <div className="desk-cap-preview">
            <div className="desk-cap-stage">
              {!imageUrl ? (
                <div className="desk-cap-empty">
                  <ScanLine size={40} strokeWidth={1.4} aria-hidden="true" />
                  {monitor ? <p>{paused ? "等待窗口恢复显示" : "正在定位棋盘…"}</p> : <>
                    <strong>等待连接棋盘</strong>
                    <p>选择目标窗口并开始监控，即可查看推荐落点。</p>
                    <small>也可以按 <kbd>Ctrl+V</kbd> 粘贴棋盘截图</small>
                  </>}
                </div>
              ) : (
                <div className="desk-cap-canvas-wrap">
                  <img
                    src={imageUrl}
                    alt={imageName}
                    draggable={false}
                    style={{ opacity: viewMode === "result" ? 0.12 : 1 }}
                  />
                  <svg
                    className="desk-cap-overlay"
                    viewBox={`0 0 ${imageBox.width} ${imageBox.height}`}
                    preserveAspectRatio="none"
                    style={{ cursor: monitor ? "default" : "crosshair" }}
                    onPointerDown={handleOverlayPointerDown}
                    onPointerMove={handleOverlayPointerMove}
                    onPointerUp={handleOverlayPointerUp}
                    onPointerCancel={() => { roiDragRef.current = null; }}
                  >
                    {draftRoi && roiMode && (
                      <rect
                        x={draftRoi.x * imageBox.width}
                        y={draftRoi.y * imageBox.height}
                        width={draftRoi.w * imageBox.width}
                        height={draftRoi.h * imageBox.height}
                        fill="rgba(54, 94, 75, 0.18)"
                        stroke="#365e4b"
                        strokeWidth={2}
                        strokeDasharray="6 4"
                      />
                    )}
                    {grid && viewMode !== "photo" && (
                      <g transform={`translate(${grid.originX} ${grid.originY}) scale(${grid.spacingX} ${grid.spacingY})`}
                        stroke="rgba(54,94,75,0.55)" opacity={0.9}>
                        {position}
                        {recommendation && (
                          <g transform={`translate(${recommendation.col} ${recommendation.row})`}>
                            <circle r={0.42} fill="none" stroke="#fff" strokeWidth={0.13} />
                            <circle r={0.42} fill="none" stroke="#067460" strokeWidth={0.075} />
                          </g>
                        )}
                      </g>
                    )}
                  </svg>
                </div>
              )}
            </div>

            {!monitor && <div className="desk-cap-snapshots">
            <button type="button" className="desk-chip-btn" disabled={!selectedWindow || recognizing} onClick={() => { if (selectedWindow) void captureOnce(selectedWindow); }}>
              <Camera size={13} aria-hidden="true" />抓取窗口
            </button>
            <button type="button" className="desk-chip-btn" disabled={recognizing} onClick={() => { void captureOnce(null); }}>
              <Monitor size={13} aria-hidden="true" />全屏抓图
            </button>
            <button type="button" className="desk-chip-btn" onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} aria-hidden="true" />选择图片
            </button>
            </div>}
            {imageUrl && <div className="desk-cap-preview-tools">
              <span>{roiMode ? "拖动框选棋盘范围" : paused ? "窗口已暂停" : grid ? `${boardSize} 路 · ${roi ? "框选区域" : "自动对齐"}` : "等待识别"}</span>
              <div className="desk-engine-seg" role="group" aria-label="预览方式">
                {([["overlay", "叠图"], ["photo", "原图"], ["result", "结果"]] as const).map(([mode, label]) =>
                  <button type="button" key={mode} className={viewMode === mode ? "is-selected" : ""}
                    aria-pressed={viewMode === mode} onClick={() => setViewMode(mode)}>{label}</button>)}
              </div>
            </div>}
          </div>

          <aside className="desk-cap-side" key={settingsOpen ? "settings" : "board"}>
            {!monitor && imageUrl && <button type="button" className="desk-chip-btn" onClick={() => setSettingsOpen(open => !open)}>
              <Settings2 size={14} />{settingsOpen ? "返回截图编辑" : "模型与算力"}
            </button>}
            {monitor && <div className="desk-cap-live" role="status">
              <b className={paused || !grid ? "is-waiting" : ""}>{paused ? "监控已暂停，等待窗口恢复" : roi ? "正在监控框选区域" : "正在监控窗口"}</b>
              {headline && <div className="desk-cap-analysis">
                <strong className="desk-cap-recommendation">{headline}</strong>
                {winRate && <span>{winRate}</span>}
              </div>}
            </div>}
            {editingImage && (
              <div className="desk-engine-seg" role="radiogroup" aria-label="导入去向">
                <button type="button" className={target === "puzzle" ? "is-selected" : ""} onClick={() => setTarget("puzzle")} style={{ gridColumn: "span 1" }}>
                  残局题库
                </button>
                <button type="button" className={target === "record" ? "is-selected" : ""} onClick={() => setTarget("record")} style={{ gridColumn: "span 2" }}>
                  导入打谱研究
                </button>
              </div>
            )}

            {(monitor || imageUrl || recognizing) && <div style={{ fontSize: 12, color: "var(--muted)" }}>
              {recognizing
                ? "正在识别棋盘与棋子…"
                : recognition
                  ? `黑 ${stoneCounts.black} / 白 ${stoneCounts.white} · ${recognition.boardStyle === "yanyun" ? "燕云十六声 · " : ""}${stoneCounts.total ? `${recognition.boardStyle ? "网格" : "识别"}置信度 ${Math.round(recognition.confidence * 100)}%` : "空棋盘"}`
                  : monitor ? "等待识别棋盘" : "等待截取或粘贴棋盘图片"}
            </div>}

            {analysisBlocked && <div className="desk-engine-pop-alert">请先结束对弈或复盘，再调整引擎并分析。</div>}
            {errorMsg && <div className="desk-engine-pop-alert">{errorMsg}</div>}
            {monitor && osdError && <div className="desk-engine-pop-alert">{osdError}</div>}

            {monitor && <div className="desk-cap-runtime">
              <div title={live?.engine === "kata" ? kataInfo?.activeModelName : undefined}>
                <strong>{engine}</strong>
                <span>{source || (!loading && phase)}</span>
              </div>
              <div className="desk-cap-budget">{fallback ? `已选 ${selected} · ` : ""}{budget}</div>
              {work && <div className="desk-cap-work">本手 {work}</div>}
              {fallback && <div className="desk-cap-fallback">本手未使用 {rapfi ? "Rapfi AVX2" : selected}
                {engineChoice === "kata" && <button className="desk-link-btn" onClick={onRetryKata}>重试</button>}
              </div>}
            </div>}
            {turn?.choose && !paused && <div className="desk-cap-swap" role="group" aria-label="换边选择">
              <span>{turn.assessSwap ? "白方决定是否换黑。请按游戏结果确认你的执色，第 4 手由白棋落子。" : "按游戏里的选择确认本局执子方"}</span>
              <div className="desk-engine-seg">
                <button type="button" onClick={() => pickSide("black")}>执黑</button>
                <button type="button" onClick={() => pickSide("white")}>执白</button>
                {turn.canAdd && <button type="button" onClick={() => pickSide("two-more")}>再摆两子</button>}
                <button type="button" onClick={() => pickSide("both")}>看双方</button>
              </div>
            </div>}
            {(!monitor && !imageUrl || settingsOpen) && <div className="desk-cap-settings">
              <h3><Settings2 size={16} />模型与算力</h3>
              {!monitor && loading && load && load.phase !== "error" && <small role="status">{load.label} · {Math.round(load.percent)}%</small>}
              <fieldset disabled={analysisBlocked}>
                <DesktopEnginePopover open aiEngineChoice={engineChoice} onChangeEngineChoice={onEngineChange}
                  onRetryKata={onRetryKata} onMonitorApply={onReanalyze} />
                {rapfi && <>
                  <label className="desk-engine-field"><span>搜索线程</span>
                    <select value={threadSetting < 0 ? -1 : threadSetting ? rapfi.threads : 0}
                      onChange={e => onThreadsChange(Number(e.target.value))}>
                      <option value={0}>自动 · {rapfi.auto} 线程</option>
                      {Array.from({ length: rapfi.limit }, (_, i) => <option key={i} value={i + 1}>{i + 1} 线程</option>)}
                      <option value={-1}>全部 · {rapfi.limit} 线程</option>
                    </select>
                  </label>
                  <label className="desk-engine-field"><span>置换表</span>
                    <select value={rapfi.memoryMb} onChange={e => onMemoryChange(Number(e.target.value))}>
                      {Array.from(new Set([...rapfi.memorySteps, rapfi.memoryMb])).sort((a, b) => a - b).map(mb =>
                        <option key={mb} value={mb}>{mb} MiB</option>)}
                    </select>
                  </label>
                  <label className="desk-cap-quick"><input type="checkbox" checked={settings.ponder}
                    onChange={e => changeSettings({ ponder: e.target.checked })}/>后台预判下一手</label>
                  <small>每个局面预判一次，预算 {ponderMs(timeMs) / 1000} 秒，换手时优先分析实战。游戏中按 Ctrl + Alt 和 F6～F9，依次切换线程、置换表、用时和预判。</small>
                </>}
                {selected === "Rapfi" && <label className="desk-engine-field"><span>最大深度</span>
                  <select value={maxDepth} onChange={e => onDepthChange(Number(e.target.value))}>
                    {DEPTH_MAX_OPTIONS.map(([value, label]) =>
                      <option key={value} value={value}>{value === "0" ? "自动 · 96 层" : `${label} 层`}</option>)}
                  </select>
                </label>}
                <label className="desk-engine-field"><span>每手用时</span>
                  <select value={timeMs} onChange={e => onTimeChange(Number(e.target.value))}>
                    {Array.from(new Set([...monitorTimes, timeMs])).sort((a,b) => a-b).map(ms =>
                      <option key={ms} value={ms}>{ms / 1000} 秒</option>)}
                  </select>
                </label>
              </fieldset>
              {engineChoice === "kata" && <>
                <small>时间和访问量以先到者为准。并行搜索可能多出少量访问，首个候选迟到时最多多等 4 秒。</small>
                <label className="desk-cap-quick"><input type="checkbox" checked={settings.quick}
                  onChange={e => changeSettings({ quick: e.target.checked })}/>KataGo 加载时显示内置初选</label>
              </>}
              <h3>对局规则</h3>
              <label className="desk-engine-field"><span>规则模式</span>
                <select value={settings.preset} onChange={e => changeSettings({ preset: e.target.value })}>
                  <option value="auto">自动 · 燕云无禁，其他连珠</option>
                  {monitorRules.map(p => <option key={p.key} value={p.key}>{p.name}{p.rule === "renju" ? " · 连珠" : ""}</option>)}
                </select>
              </label>
              <small>{openingRule === "yanyun-swap3" ? "黑棋禁三三、四四和长连，白棋无禁手。开局中央 3×3，以游戏高亮为准，白方可在第 4 手前换黑。" : settings.preset === "auto" ? "燕云默认按无禁局分析。禁手局请手动选择「燕云禁手局」。" : preset.rule === "renju" ? "黑棋禁三三、四四和长连，白棋无禁手。" : preset.summary}</small>
              <label className="desk-engine-field"><span>默认提示方</span>
                <select value={settings.side} onChange={e => {
                  changeSettings({ side: e.target.value as MonitorSide });
                  if (decision && decision.side !== "two-more") pickSide(e.target.value as MonitorSide);
                }}>
                  <option value="both">双方轮流</option><option value="black">仅黑方</option><option value="white">仅白方</option>
                </select>
              </label>
              {decision && decision.side !== "two-more" && <small>本局提示{sideLabel}，新局恢复默认。
                {side !== settings.side && <button type="button" className="desk-link-btn" onClick={() => pickSide(settings.side)}>恢复默认</button>}
              </small>}
            </div>}
            {research && !settingsOpen && !paused && (
              <div className="desk-cap-board desk-board-space" aria-label="实时研究盘">
                <Board document={research.viewDocument} currentId={research.currentId} showCoordinates showNumbers={false}
                  rotation={0} mirrored={false} largeBoard={false} disabled onPlay={readOnly} onMark={readOnly}
                  winningLines={research.winningLines} analysisCandidates={recommendation ? [candidate ?? { move: recommendation }] : []} />
              </div>
            )}

            {monitor && !settingsOpen && <div className="desk-cap-rule">
              <button type="button" className="desk-link-btn" onClick={() => setSettingsOpen(true)}>{ruleLabel}</button>
              {turn?.placing ? <span>{openingRule === "yanyun-swap3" ? `第 ${stoneCounts.total + 1} 手 · ${stoneCounts.total ? "中央 3×3" : "天元"}` : "开局摆子"}</span> : !turn?.choose && <button type="button" className="desk-link-btn"
                onClick={() => side === "both" ? setSettingsOpen(true) : pickSide(side === "black" ? "white" : "black")}>
                {side === "both" ? "提示双方" : `执${side === "black" ? "黑" : "白"} · 换边`}
              </button>}
            </div>}

            {monitor && !settingsOpen && !paused && !turn?.choose && (ends || osdEnabled) && <small className="desk-cap-hint">
              {ends ? `下一手可在 ${ends} 成五` : "切回游戏查看推荐，浮层不会挡住鼠标点击。"}
            </small>}

            {editingImage && (
              <>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11.5, color: "var(--muted)" }}>点格校正:</span>
                  <button type="button" className="desk-chip-btn" style={{ borderColor: editTool === "black" ? "var(--green)" : undefined }} onClick={() => setEditTool("black")}>补黑</button>
                  <button type="button" className="desk-chip-btn" style={{ borderColor: editTool === "white" ? "var(--green)" : undefined }} onClick={() => setEditTool("white")}>补白</button>
                  <button type="button" className="desk-chip-btn" style={{ borderColor: editTool === "erase" ? "var(--green)" : undefined }} onClick={() => setEditTool("erase")}>去子</button>
                </div>
                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <span style={{ fontSize: 11.5, color: "var(--muted)", marginRight: 4 }}>整盘平移:</span>
                  <button type="button" className="desk-chip-btn" onClick={() => shiftBoard(-1, 0)}>↑</button>
                  <button type="button" className="desk-chip-btn" onClick={() => shiftBoard(1, 0)}>↓</button>
                  <button type="button" className="desk-chip-btn" onClick={() => shiftBoard(0, -1)}>←</button>
                  <button type="button" className="desk-chip-btn" onClick={() => shiftBoard(0, 1)}>→</button>
                </div>
              </>
            )}

            {editingImage && <>
              <label className="desk-cap-field">
                <span>{target === "puzzle" ? "题目标题" : "棋谱标题"}</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={imageName || "例如：黑先必胜残局"} />
              </label>

              {target === "puzzle" && (
                <>
                  <label className="desk-cap-field">
                    <span>所属题集</span>
                    <select value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
                      <option value="__capture_default__">多窗口快录残局集（默认）</option>
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>{c.title} ({c.puzzles.length} 题)</option>
                      ))}
                    </select>
                  </label>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label className="desk-cap-field">
                      <span>先手方</span>
                      <select value={firstPlayer} onChange={(e) => setFirstPlayer(e.target.value as Player)}>
                        <option value="black">黑先</option>
                        <option value="white">白先</option>
                      </select>
                    </label>
                    <label className="desk-cap-field">
                      <span>难度</span>
                      <select value={String(difficulty)} onChange={(e) => setDifficulty(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}>
                        <option value="1">1 星入门</option>
                        <option value="2">2 星进阶</option>
                        <option value="3">3 星实战</option>
                        <option value="4">4 星困难</option>
                        <option value="5">5 星大师</option>
                      </select>
                    </label>
                  </div>

                  <label className="desk-cap-field">
                    <span>规则</span>
                    <select value={rule} onChange={(e) => setRule(e.target.value as RuleSet)}>
                      <option value="renju">连珠（黑方有禁手）</option>
                      <option value="standard">标准五子（无禁·恰五）</option>
                      <option value="freestyle">自由五子（无禁·长连胜）</option>
                    </select>
                  </label>

                  <label className="desk-cap-field">
                    <span>提示说明（可选）</span>
                    <textarea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="如：黑先连续冲四绝杀" />
                  </label>
                </>
              )}

              <div className="desk-cap-actions">
                {target === "puzzle" ? (
                  <>
                    <button
                      type="button"
                      className="desk-btn-primary"
                      disabled={!canSave}
                      onClick={() => submitSave(true)}
                    >
                      保存并立即练题
                    </button>
                    <button
                      type="button"
                      className="desk-btn-secondary"
                      disabled={!canSave}
                      onClick={() => submitSave(false)}
                    >
                      保存并继续抓下一题
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="desk-btn-primary"
                    disabled={!canSave || !recognition}
                    onClick={() => submitSave(true)}
                  >
                    确认导入研究盘
                  </button>
                )}
              </div>
            </>}
          </aside>
        </div>
      </section>
  );
}
