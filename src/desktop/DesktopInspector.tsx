import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  GitBranch,
  LoaderCircle,
  PenTool,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import type { AppMode } from "../app-shell-types";
import { useEngineLoadState } from "../features/ai/engine-load-store";
import { restartKataEngine } from "../features/ai/kata-settings";
import { isKataProcessReady, nativeEngineUsable, nativeKataGoInfo, refreshNativeKataGoProbe, subscribeKataProcessReady } from "../features/ai/native-engine";
import type { AiEngineChoice } from "../features/ai/useEngineSwitch";
import { coordinateName } from "../game";
import { tauriSetKataBackend } from "../platform/tauri-engine-bridge";
import type { Player, Position } from "../types";

export interface DesktopInspectorPuzzleItem {
  index: number;
  id: string;
  title: string;
  solved: boolean;
  failed: boolean;
}

export interface DesktopInspectorProps {
  mode: AppMode;
  dockPanel: string | null;
  aiEngineChoice: AiEngineChoice;
  kataActive: boolean;
  aiThinking: boolean;
  onOpenQuickSettings: () => void;
  onOpenEngineSettings?: () => void;
  onSwitchToRapfi: () => void;
  onRetryKata: () => void;
  onOpenDockPanel: (panel: "analysis" | "annotation" | "notes" | "tree") => void;
  // Puzzle mode context
  puzzleCollectionTitle: string;
  puzzleTitle: string;
  puzzlePrompt?: string;
  puzzleIndex: number;
  puzzleTotal: number;
  puzzleSolvedCount: number;
  puzzleRuleLabel: string;
  puzzlePlayer: Player;
  puzzleOutcome: "won" | "lost" | "stopped" | null;
  puzzleSetupActive: boolean;
  puzzleInitialDepth: number;
  puzzleItems: DesktopInspectorPuzzleItem[];
  onSelectPuzzle: (index: number) => void;
  // Record/Review mode context
  recordTitle: string;
  boardSize: number;
  recordRuleLabel: string;
  nextPlayer: Player;
  currentId: string;
  currentDepth: number;
  totalMoves: number;
  branchCount: number;
  nodeComment: string;
  pathNodes: Array<{ id: string; move?: (Position & { player: Player }) | null }>;
  onSelectNode: (nodeId: string) => void;
}

/**
 * Purposeful desktop workbench shown inside the right rail:
 * 1) Persistent Engine & Loading transparency card (startup progress, OpenCL tuning, diagnostics)
 * 2) Context-aware overview & move list / puzzle selector when no sub-panel is expanded,
 *    eliminating the large empty right-hand void.
 */
export function DesktopInspector(props: DesktopInspectorProps) {
  const {
    mode,
    dockPanel,
    aiEngineChoice,
    kataActive,
    aiThinking,
    onOpenQuickSettings,
    onOpenEngineSettings,
    onSwitchToRapfi,
    onRetryKata,
    onOpenDockPanel,
    puzzleCollectionTitle,
    puzzleTitle,
    puzzlePrompt,
    puzzleIndex,
    puzzleTotal,
    puzzleSolvedCount,
    puzzleRuleLabel,
    puzzlePlayer,
    puzzleOutcome,
    puzzleSetupActive,
    puzzleInitialDepth,
    puzzleItems,
    onSelectPuzzle,
    recordTitle,
    boardSize,
    recordRuleLabel,
    nextPlayer,
    currentId,
    currentDepth,
    totalMoves,
    branchCount,
    nodeComment,
    pathNodes,
    onSelectNode,
  } = props;

  const load = useEngineLoadState();
  const [kataWarm, setKataWarm] = useState(isKataProcessReady);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [switchingBackend, setSwitchingBackend] = useState(false);

  useEffect(() => subscribeKataProcessReady(setKataWarm), []);

  useEffect(() => {
    if (!load || load.phase === "error" || !load.startedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - (load.startedAt ?? Date.now())) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [load?.startedAt, load?.phase]);

  const kataInfo = nativeKataGoInfo();
  const isError = load?.phase === "error";
  const isLoading = Boolean(load && !isError && load.percent < 100);
  const showOpenClEscape = isLoading && (load?.phase === "tuning-opencl" || elapsedSec >= 6) && kataInfo?.cpuAvailable;

  const handleFallbackCpu = async () => {
    if (switchingBackend) return;
    setSwitchingBackend(true);
    try {
      await tauriSetKataBackend("cpu");
      await refreshNativeKataGoProbe();
      restartKataEngine();
      onRetryKata();
    } finally {
      setSwitchingBackend(false);
    }
  };

  const puzzleMoves = mode === "puzzle" ? pathNodes.filter((item) => item.move).slice(puzzleInitialDepth) : [];
  const lastReply = puzzleMoves[puzzleMoves.length - 1]?.move;
  const playerColor = puzzlePlayer === "black" ? "黑" : "白";
  const recordMoves = mode !== "puzzle" ? pathNodes.filter((item) => item.move) : [];
  const showEmptyPlaceholder = dockPanel === null;

  // When a workbench panel is open the panel itself owns the rail (engine pill,
  // settings, tools) — only keep the inspector's loading/error card visible so
  // startup progress and recovery actions never disappear mid-load. The ready
  // engine strip used to stack above the panel and duplicated its header.
  if (dockPanel !== null && !isLoading && !isError) return null;

  return (
    <div className="desktop-inspector">
      {(isLoading || isError) && load ? (
        <section
          className={`desktop-engine-card ${isError ? "is-error" : "is-loading"}`}
          role="status"
          aria-live="polite"
        >
          <div className="desktop-engine-card-head">
            <span className="desktop-engine-card-title">
              {isError ? (
                <AlertTriangle size={15} aria-hidden="true" />
              ) : (
                <LoaderCircle size={15} className="app-toast-spinner" aria-hidden="true" />
              )}
              <b>{load.label}</b>
            </span>
            {!isError && (
              <span className="desktop-engine-card-meta">
                {Math.round(load.percent)}%{elapsedSec > 0 ? ` · ${elapsedSec}s` : ""}
              </span>
            )}
          </div>
          {!isError && (
            <div className="desktop-engine-progress" aria-hidden="true">
              <span style={{ width: `${Math.max(6, Math.min(100, load.percent))}%` }} />
            </div>
          )}
          <p className="desktop-engine-card-detail">
            {load.detail
              || (mode === "puzzle" && !kataWarm
                ? "后台准备期间，做题将由内置快速陪练即时应手，不影响练习。"
                : "正在初始化推理引擎，请稍候…")}
          </p>
          {(isError || showOpenClEscape) && (
            <div className="desktop-engine-card-actions">
              {isError && (
                <button type="button" onClick={onRetryKata}>
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>重试启动</span>
                </button>
              )}
              {kataInfo?.cpuAvailable && kataInfo.activeBackend !== "cpu" && (
                <button type="button" disabled={switchingBackend} onClick={() => { void handleFallbackCpu(); }}>
                  <span>{switchingBackend ? "切换中…" : "改用 CPU 后端"}</span>
                </button>
              )}
              <button type="button" onClick={onSwitchToRapfi}>
                <span>切换至 Rapfi</span>
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="desktop-engine-strip">
          <span className="desktop-engine-strip-info">
            <Sparkles size={13} aria-hidden="true" />
            <span>
              {aiEngineChoice === "ikatago"
                ? "iKataGo 云端引擎"
                : kataActive || aiEngineChoice === "kata"
                  ? `KataGo ${kataInfo?.activeBackend === "opencl" ? "GPU OpenCL" : "CPU"}${kataInfo?.activeModelName ? ` · ${kataInfo.activeModelName}` : ""}${kataWarm ? " · 已就绪" : " · 待命"}`
                  : nativeEngineUsable() ? "Rapfi 原生 AVX2 · NNUE" : "Rapfi WebAssembly"}
            </span>
          </span>
          <button type="button" className="desktop-engine-strip-btn" onClick={onOpenEngineSettings ?? onOpenQuickSettings}>
            <SlidersHorizontal size={12} aria-hidden="true" />
            <span>引擎设置</span>
          </button>
        </div>
      )}

      {showEmptyPlaceholder && mode === "puzzle" && (
        <div className="desktop-workbench">
          <section className="desktop-card">
            <div className="desktop-card-head">
              <div>
                <span className="desktop-card-eyebrow">{puzzleCollectionTitle}</span>
                <h3>{puzzleTitle}</h3>
              </div>
              <span className="desktop-pill">{puzzleRuleLabel}</span>
            </div>
            <div className="desktop-puzzle-meta">
              <span>进度 第 {puzzleIndex + 1} / {Math.max(1, puzzleTotal)} 题</span>
              <span>已攻克 {puzzleSolvedCount} 题</span>
            </div>
            <p className="desktop-card-note">
              你执{playerColor} · {puzzlePrompt?.replace(/^[黑白]先，/, "") || "击败陪练"}
            </p>
            <p className="desktop-card-status" role="status">
              {puzzleSetupActive ? "自由摆棋中，点「应战」开始练习"
                : puzzleOutcome === "won" ? "挑战成功！可以进入下一题。"
                : puzzleOutcome === "lost" ? "挑战失败，可以悔棋或重试。"
                : puzzleOutcome === "stopped" ? "已停止思考，可以悔棋或重试。"
                : aiThinking ? "陪练正在应手…"
                : <>
                  {lastReply && lastReply.player !== puzzlePlayer && `${lastReply.player === "white" ? "白" : "黑"}方应 ${coordinateName(lastReply, boardSize)} · `}
                  第 {Math.floor(puzzleMoves.length / 2) + 1} 回合 · {nextPlayer === puzzlePlayer ? "轮到你落子" : "等待陪练应手"}
                </>}
            </p>
          </section>

          <section className="desktop-card">
            <div className="desktop-card-head">
              <h4>本题着法</h4>
              <span className="desktop-card-count">{puzzleMoves.length} 手</span>
            </div>
            {puzzleMoves.length === 0 ? (
              <p className="desktop-card-empty">点击棋盘空点落子。「提示」会替你下一手。</p>
            ) : (
              <div className="desktop-move-grid">
                {puzzleMoves.map((entry, idx) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={`desktop-move-chip${entry.id === currentId ? " active" : ""}`}
                    onClick={() => onSelectNode(entry.id)}
                  >
                    <i className={`desktop-stone-dot ${entry.move?.player}`} aria-hidden="true" />
                    <span>{idx + 1}. {entry.move ? coordinateName(entry.move, boardSize) : ""}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {puzzleItems.length > 0 && (
            <section className="desktop-card">
              <div className="desktop-card-head">
                <h4>题库快选</h4>
                <span className="desktop-card-count">{puzzleSolvedCount}/{puzzleTotal}</span>
              </div>
              <div className="desktop-puzzle-grid" role="list" aria-label="题目编号快选">
                {puzzleItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`desktop-puzzle-num${item.index === puzzleIndex ? " current" : ""}${item.solved ? " solved" : item.failed ? " failed" : ""}`}
                    onClick={() => onSelectPuzzle(item.index)}
                    aria-current={item.index === puzzleIndex ? "step" : undefined} title={item.title + (item.solved ? " · 已攻克" : item.failed ? " · 待重试" : "")}
                  >
                    <span>{item.index + 1}{item.failed && "×"}</span>
                    {item.solved && <Check size={11} aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {showEmptyPlaceholder && mode !== "puzzle" && (
        <div className="desktop-workbench">
          <section className="desktop-card">
            <div className="desktop-card-head">
              <div>
                <span className="desktop-card-eyebrow">{mode === "review" ? "读谱浏览" : "打谱研究"} · {recordRuleLabel}</span>
                <h3>{recordTitle || "未命名棋谱"}</h3>
              </div>
              <span className="desktop-pill">第 {currentDepth} / {totalMoves} 手</span>
            </div>
            <div className="desktop-puzzle-meta">
              <span>下一手：{nextPlayer === "black" ? "黑方" : "白方"}</span>
              <span>{branchCount > 1 ? `当前节点含 ${branchCount} 条分支` : "当前局面暂无分叉"}</span>
            </div>
            {nodeComment && <p className="desktop-card-note">{nodeComment}</p>}
          </section>

          <section className="desktop-card">
            <div className="desktop-card-head">
              <h4>着法记录</h4>
              <span className="desktop-card-count">{recordMoves.length} 手</span>
            </div>
            {recordMoves.length === 0 ? (
              <p className="desktop-card-empty">点击棋盘落子，或打开「分析」查看推荐。</p>
            ) : (
              <div className="desktop-move-grid">
                {recordMoves.map((entry, idx) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={`desktop-move-chip${entry.id === currentId ? " active" : ""}`}
                    onClick={() => onSelectNode(entry.id)}
                  >
                    <i className={`desktop-stone-dot ${entry.move?.player}`} aria-hidden="true" />
                    <span>{idx + 1}. {entry.move ? coordinateName(entry.move, boardSize) : ""}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="desktop-card">
            <div className="desktop-card-head">
              <h4>研究工具</h4>
            </div>
            <div className="desktop-quick-tools">
              <button type="button" onClick={() => onOpenDockPanel("analysis")}>
                <Activity size={14} aria-hidden="true" />
                <span>AI 分析与胜率</span>
              </button>
              <button type="button" onClick={() => onOpenDockPanel("tree")}>
                <GitBranch size={14} aria-hidden="true" />
                <span>变化分支树</span>
              </button>
              <button type="button" onClick={() => onOpenDockPanel("annotation")}>
                <PenTool size={14} aria-hidden="true" />
                <span>棋盘标注</span>
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
