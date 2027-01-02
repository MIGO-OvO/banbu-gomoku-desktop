import { memo, type ReactNode } from "react";
import { Gauge, Info, Settings2 } from "lucide-react";
import {
  fmtAnalysisMemory,
  getAnalysisMode,
  withAnalysisMode,
  type AnalysisCandidateMetric,
  type AnalysisMode,
  type EnhancementSettings,
} from "../../enhancement-settings";
import { coordinateName } from "../../game";
import { isNativePlatform, isTauri } from "../../platform/runtime";
import type { AiAnalysisCandidate } from "../../puzzle-ai";
import type { Cell, Player } from "../../types";
import { PanelSelect } from "../../ui/controls/PanelSelect";
import {
  REVIEW_GRADE_LABELS,
  type buildReviewSummary,
  type ReviewEntry,
  type ReviewGrade,
  type ReviewSample,
} from "../research/game-review";
import { engineThreadOptionsCompact } from "../settings/engine-threads";
import type { AiCancelReason } from "./ai-worker-controller";
import type { AnalysisCacheEntry } from "./analysis-cache";
import {
  AnalysisLiveReadout,
  EngineLoadStatus,
  LiveWinratePanel,
  moverWinRateLabel,
} from "./AnalysisWidgets";
import { EngineStatusPill } from "./EngineStatusPill";
import { useEngineLoadState } from "./engine-load-store";
import { IkatagoTuning } from "./IkatagoTuning";
import { KataTuning } from "./KataTuning";
import { nativeEngineInfo, nativeKataGoInfo, setNativeDotprod } from "./native-engine";
import type { AiEngineChoice } from "./useEngineSwitch";

const formatCacheTime = (ts: number) => {
  const date = new Date(ts);
  const now = new Date();
  return date.toDateString() === now.toDateString()
    ? `今天 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
    : `${date.getMonth() + 1}月${date.getDate()}日`;
};

export interface AnalysisDockPanelProps {
  board: Cell[][];
  boardSize: number;
  currentPositionKey: string;
  currentId: string;
  nextPlayer: Player;
  aiGameActive: boolean;
  aiGameEndedOrNone: boolean;
  analysisPanelTab: "compute" | "review" | "winrate";
  onAnalysisPanelTabChange: (tab: "compute" | "review" | "winrate") => void;
  enhancementSettings: EnhancementSettings;
  onEnhancementSettingsChange: (next: EnhancementSettings) => unknown;
  onToggleAnalysis: (enabled: boolean) => void;
  onClearAnalysisPreview: () => void;
  aiEngineChoice: AiEngineChoice;
  kataActive: boolean;
  nativeEngineReady: boolean;
  enginePackReady: boolean;
  switchMinimized: boolean;
  onExpandSwitch: () => void;
  onUpdateAiEngineChoice: (value: AiEngineChoice) => void;
  onCancelActiveAiComputation: (reason: AiCancelReason) => void;
  analysisStrengthNotice: string | null;
  nativeProbed: boolean;
  strongEngineReady: boolean;
  cachedAnalysisEntry: AnalysisCacheEntry | null;
  onRestoreCachedAnalysis: () => void;
  analysisContextKey?: string;
  analysisShownMetric: AnalysisCandidateMetric;
  analysisPreview: { contextKey: string; row: number; col: number } | null;
  onToggleCandidate: (candidate: AiAnalysisCandidate) => void;
  gameReview: {
    status: "idle" | "running" | "done" | "error";
    done?: number;
    total?: number;
    entries?: ReviewEntry[];
    samples?: ReviewSample[];
    message?: string;
  };
  onStartGameReview: () => void;
  onCancelGameReview: (manual?: boolean) => void;
  reviewSummary: ReturnType<typeof buildReviewSummary> | null;
  onSelectNode: (nodeId: string) => void;
  reviewCurvePoints: Array<{ moveNumber: number; blackWinRate: number }>;
  reviewTotalForScale: number;
  winratePositions: string[];
  cachedWinrateRates: Record<string, number | undefined>;
  winrateCursorIndex: number;
  winrateCursorOnBranch: boolean;
  renderWinrateChart: (
    points: Array<{ moveNumber: number; blackWinRate: number }>,
    totalForScale: number,
    entries: ReviewEntry[] | undefined,
    hitAll: boolean,
    caption: string,
    cursorMove: number | null,
    onBranch?: boolean,
  ) => ReactNode;
  onToast: (message: string) => void;
}

export const AnalysisDockPanel = memo(function AnalysisDockPanel(props: AnalysisDockPanelProps) {
  const {
    board, boardSize, currentPositionKey, currentId, nextPlayer,
    aiGameActive, aiGameEndedOrNone, analysisPanelTab, onAnalysisPanelTabChange,
    enhancementSettings, onEnhancementSettingsChange, onToggleAnalysis, onClearAnalysisPreview,
    aiEngineChoice, kataActive, nativeEngineReady, enginePackReady,
    switchMinimized, onExpandSwitch, onUpdateAiEngineChoice, onCancelActiveAiComputation,
    analysisStrengthNotice, nativeProbed, strongEngineReady,
    cachedAnalysisEntry, onRestoreCachedAnalysis,
    analysisContextKey, analysisShownMetric, analysisPreview, onToggleCandidate,
    gameReview, onStartGameReview, onCancelGameReview, reviewSummary, onSelectNode,
    reviewCurvePoints, reviewTotalForScale, winratePositions, cachedWinrateRates,
    winrateCursorIndex, winrateCursorOnBranch, renderWinrateChart, onToast,
  } = props;
  const loadState = useEngineLoadState();

  // ── Desktop workbench layout ──────────────────────────────────────────────
  // Tauri desktop shows the right rail as a dedicated inspector column. The
  // mobile markup above is a compact two-row control strip tuned for 360px
  // phones; on desktop it reads as cramped leftovers. This branch keeps the
  // same controls and state, but lays them out as labelled sections that stay
  // visible (no hidden "高级" details) and persist with the app settings.
  if (isTauri()) {
    const analysisMode = getAnalysisMode(enhancementSettings);
    const engineValue = aiEngineChoice === "ikatago" ? "ikatago" : kataActive ? "katago" : "rapfi";
    const engineOptions: ReadonlyArray<readonly [string, string]> = [
      ["rapfi", nativeEngineReady ? "Rapfi AVX2" : "Rapfi 本地"],
      ...(isNativePlatform() ? [["katago", "KataGo 旗舰"] as const] : []),
      ["ikatago", "iKataGo 云端"],
    ];
    const metricValue = kataActive && (enhancementSettings.analysisCandidateMetric === "depth" || enhancementSettings.analysisCandidateMetric === "score")
      ? "winRate"
      : enhancementSettings.analysisCandidateMetric;
    const metricOptions: ReadonlyArray<readonly [string, string]> = kataActive
      ? [["winRate", "胜率"], ["drawRate", "和棋率"], ["nodes", "访问量"]]
      : [["winRate", "胜率"], ["score", "评估分"], ["depth", "深度"], ["nodes", "计算量"]];
    const countOptions: ReadonlyArray<readonly [string, string]> = ([1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 50] as const).map((count) => [String(count), `${count} 选`] as const);
    const modeCopy: Record<AnalysisMode, { label: string; hint: string }> = {
      continuous: { label: "持续", hint: "持续加深当前局面，换手自动续算" },
      selfplay: { label: "自对弈", hint: "双方轮流落子，直到五连或满盘" },
      hint: { label: "提示", hint: "点「分析」为当前行棋方想一手并落子" },
    };
    const kataInfo = nativeKataGoInfo();
    const loadingEngine = Boolean(loadState && loadState.phase !== "error" && loadState.percent < 100);
    const engineSummary = loadingEngine && loadState
      ? `${loadState.label || "引擎准备中"} ${Math.round(loadState.percent)}%`
      : aiEngineChoice === "ikatago"
        ? "iKataGo 云端引擎"
        : kataActive
          ? `KataGo · ${kataInfo?.activeBackend === "opencl" ? "GPU OpenCL" : kataInfo?.activeBackend === "cpu" ? "CPU" : "探测中"}${kataInfo?.activeModelName ? ` · ${kataInfo.activeModelName}` : ""}`
          : nativeEngineReady
            ? "Rapfi 原生 AVX2 · NNUE"
            : enginePackReady
              ? "Rapfi 冠军网络包"
              : "Rapfi 内置轻量引擎";
    return (
      <div className="ai-analysis-panel desk-ai" aria-label="AI 分析">
        <header className="desk-ai-head">
          <div className="desk-ai-title">
            <span className="desk-ai-mark" aria-hidden="true"><Gauge size={15} /></span>
            <div>
              <b>AI 分析</b>
              <small title={`${engineSummary} · 设置即时保存`}>{engineSummary}</small>
            </div>
          </div>
          <span className={`desk-ai-state${enhancementSettings.analysisAuto ? " is-on" : ""}`}>
            {enhancementSettings.analysisAuto ? (analysisMode === "selfplay" ? "自对弈中" : "分析中") : "已暂停"}
          </span>
        </header>
        <div className="ai-panel-tabs" role="tablist" aria-label="分析面板视图">
          <button type="button" role="tab" data-panel-tab="compute" aria-selected={analysisPanelTab === "compute"} className={analysisPanelTab === "compute" ? "selected" : ""} onClick={() => onAnalysisPanelTabChange("compute")}>计算</button>
          <button type="button" role="tab" data-panel-tab="winrate" aria-selected={analysisPanelTab === "winrate"} className={analysisPanelTab === "winrate" ? "selected" : ""} onClick={() => onAnalysisPanelTabChange("winrate")}>胜率</button>
          <button type="button" role="tab" data-panel-tab="review" aria-selected={analysisPanelTab === "review"} className={analysisPanelTab === "review" ? "selected" : ""} onClick={() => onAnalysisPanelTabChange("review")}>复盘</button>
        </div>
        {analysisPanelTab === "compute" && <>
          <section className="desk-ai-card desk-ai-run" aria-label="分析状态">
            <div className="desk-ai-run-head">
              <label className={`analysis-toggle desk-ai-switch${enhancementSettings.analysisAuto ? " on" : ""}`} title={enhancementSettings.analysisAuto ? "点击暂停分析" : "点击开启分析"}>
                <input type="checkbox" checked={enhancementSettings.analysisAuto} onChange={(event) => onToggleAnalysis(event.target.checked)} aria-label={enhancementSettings.analysisSelfPlay ? "自对弈" : "持续分析"} />
                <i aria-hidden="true" />
              </label>
              <div className="desk-ai-run-copy">
                <b>{enhancementSettings.analysisAuto ? (analysisMode === "selfplay" ? "自对弈进行中" : "持续分析中") : "分析已暂停"}</b>
                <small>{modeCopy[analysisMode].hint}</small>
              </div>
            </div>
            <EngineLoadStatus />
            {cachedAnalysisEntry && (
              <div className="ai-analysis-cached" aria-label="上次分析缓存">
                <small>上次分析 · {formatCacheTime(cachedAnalysisEntry.ts)} · 深度 {cachedAnalysisEntry.depth}{cachedAnalysisEntry.winRate !== undefined ? ` · ${moverWinRateLabel(cachedAnalysisEntry.mover)} ${Math.round(cachedAnalysisEntry.winRate * 100)}%` : ""}</small>
                <button type="button" onClick={onRestoreCachedAnalysis}>载入上次结果</button>
              </div>
            )}
            <AnalysisLiveReadout
              board={board}
              currentPositionKey={currentPositionKey}
              analysisContextKey={analysisContextKey}
              aiGame={aiGameActive}
              nextPlayer={nextPlayer}
              analysisShownMetric={analysisShownMetric}
              analysisCandidateCount={enhancementSettings.analysisCandidateCount}
              analysisCandidateDecimals={enhancementSettings.analysisCandidateDecimals}
              analysisShowCandidates={enhancementSettings.analysisShowCandidates}
              analysisPreview={analysisPreview}
              onToggleCandidate={onToggleCandidate}
            />
          </section>

          <section className="desk-ai-card desk-ai-settings" aria-label="分析设置">
            <div className="desk-ai-card-title">
              <Settings2 size={14} aria-hidden="true" />
              <span>分析设置</span>
            </div>
            <div className="desk-ai-mode-row">
              <span className="desk-ai-label">分析模式</span>
              <div className="desk-ai-modes" role="group" aria-label="分析模式">
                {(Object.keys(modeCopy) as AnalysisMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={analysisMode === mode ? "selected" : ""}
                    aria-pressed={analysisMode === mode}
                    onClick={() => {
                      if (analysisMode === mode) return;
                      if (onEnhancementSettingsChange(withAnalysisMode(enhancementSettings, mode)) !== false) onClearAnalysisPreview();
                    }}
                  >
                    {modeCopy[mode].label}
                  </button>
                ))}
              </div>
            </div>
            <div className="desk-ai-grid">
              <PanelSelect label="引擎" ariaLabel="切换引擎" value={engineValue} options={engineOptions} onChange={(value) => onUpdateAiEngineChoice(value === "katago" ? "kata" : value === "ikatago" ? "ikatago" : "strong")} />
              <PanelSelect label="选点数量" ariaLabel="选点数量" value={String(enhancementSettings.analysisCandidateCount)} options={countOptions} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, analysisCandidateCount: Number(value) })} />
              <PanelSelect label={kataActive ? "选点读数" : "显示内容"} ariaLabel="选点显示内容" value={metricValue} options={metricOptions} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, analysisCandidateMetric: value as AnalysisCandidateMetric })} />
              <PanelSelect label="小数位" ariaLabel="选点小数位数" value={String(enhancementSettings.analysisCandidateDecimals)} options={([[0, "0 位"], [1, "1 位"], [2, "2 位"], [3, "3 位"], [4, "4 位"], [5, "5 位"]] as const).map(([count, label]) => [String(count), label] as const)} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, analysisCandidateDecimals: Number(value) })} />
            </div>
            {analysisMode === "selfplay" && (
              <label className="desk-ai-slider">
                <span><b>自对弈每步时限</b><small>到点即落子；算出杀棋立刻落，五连或满盘自动结束</small></span>
                <output>{(enhancementSettings.analysisSelfPlayTimeMs / 1000).toFixed(1)} 秒</output>
                <input aria-label="自对弈每步时限" type="range" min="1000" max="10000" step="500" value={enhancementSettings.analysisSelfPlayTimeMs} onChange={(event) => onEnhancementSettingsChange({ ...enhancementSettings, analysisSelfPlayTimeMs: Number(event.target.value) })} />
              </label>
            )}
            {analysisMode === "hint" && (
              <p className="desk-ai-note" role="note">
                <Info size={13} aria-hidden="true" />
                <span>提示模式下点击「分析」会直接为当前行棋方落一手（最多 10 秒，算出杀棋立刻落）。切回「持续」即恢复后台分析。</span>
              </p>
            )}
            {analysisStrengthNotice && <p className="ai-strength-notice" role="note" aria-label="棋力说明"><Info size={13} /><span>{analysisStrengthNotice}</span></p>}
            {nativeProbed && !strongEngineReady && <p className="ai-strength-notice" role="note" aria-label="引擎说明"><Info size={13} /><span>当前用内置引擎（自带轻量网络）计算；设置 →「AI 引擎」里可下载 38.4MB 冠军网络包提升棋力</span></p>}
          </section>

          <details className="desk-ai-card desk-ai-engine desk-ai-advanced" aria-label="底层引擎参数">
            <summary className="desk-ai-advanced-sum">
              <Settings2 size={14} aria-hidden="true" />
              <span>底层参数调优（线程 / 缓存 / 权重）</span>
            </summary>
            <div className="desk-ai-advanced-body">
              {aiEngineChoice === "ikatago"
                ? <IkatagoTuning onNotice={onToast} />
                : kataActive
                  ? <KataTuning variant="panel" onNotice={onToast} />
                  : (
                    <div className="desk-ai-rapfi">
                      <div className="desk-ai-grid">
                        {!nativeEngineReady && <button type="button" className={`ai-analysis-mt ${enhancementSettings.engineMultiThread ? "on" : ""}`} aria-pressed={enhancementSettings.engineMultiThread} title="多线程引擎：开启后引擎使用多个核心并行搜索（更快也更热），并可选择线程数" onClick={() => { onEnhancementSettingsChange({ ...enhancementSettings, engineMultiThread: !enhancementSettings.engineMultiThread }); onCancelActiveAiComputation("settings-change"); }}><small>多线程</small><b>{enhancementSettings.engineMultiThread ? "开" : "关"}</b></button>}
                        {(enhancementSettings.engineMultiThread || nativeEngineReady) && <PanelSelect label="线程数" ariaLabel="引擎线程数" value={String(enhancementSettings.engineThreads)} options={engineThreadOptionsCompact(undefined, nativeEngineInfo()?.bigCores)} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, engineThreads: Number(value) })} />}
                        {nativeEngineReady && nativeEngineInfo()?.dotprodPreference !== undefined && (() => { const info = nativeEngineInfo(); const capable = info?.dotprodCapable === true; const preference = info?.dotprodPreference ?? "auto"; const on = preference !== "off" && capable; return <button type="button" className={`ai-analysis-dotprod ${on ? "on" : ""}`} aria-pressed={on} disabled={!capable} title={capable ? "NEON DotProd：NNUE 的 int8 点积硬件加速。切换后引擎会重启，下一轮搜索生效" : "本机 CPU 不支持 NEON DotProd（armv8.2+ 才有），无法开启"} onClick={() => { void setNativeDotprod(on ? "off" : "auto").then((ok) => { if (!ok) { onToast("切换失败：本机原生引擎不支持该开关"); return; } onCancelActiveAiComputation("settings-change"); onToast(on ? "已关闭 NEON DotProd，引擎已重启" : "已启用 NEON DotProd，引擎已重启"); }); }}><small>DotProd</small><b>{capable ? (on ? "开" : "关") : "不支持"}</b></button>; })()}
                      </div>
                      <label className="ai-analysis-memory"><span>内存</span><output>{fmtAnalysisMemory(enhancementSettings.analysisMaxMemoryMb)}</output><input aria-label="分析内存滑杆" type="range" min="64" max="2048" step="32" value={enhancementSettings.analysisMaxMemoryMb} onChange={(event) => { const v = Math.min(2048, Math.max(64, Number(event.target.value))); onEnhancementSettingsChange({ ...enhancementSettings, analysisMaxMemoryMb: v }); }} /></label>
                    </div>
                  )}
            </div>
          </details>
        </>}
        {analysisPanelTab === "review" && aiGameEndedOrNone && <div className="ai-review-panel" aria-label="整局复盘">
          <div className="ai-review-head">
            <b>整局复盘</b>
            {gameReview.status === "running"
              ? <span className="ai-review-progress" role="status">评估中 {gameReview.done || 0}/{gameReview.total || "?"}</span>
              : <PanelSelect ariaLabel="复盘每手预算" value={String(enhancementSettings.gameReviewBudgetMs)} options={[["400", "快"], ["800", "标准"], ["1500", "深"]] as const} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, gameReviewBudgetMs: Number(value) })} />}
            <button type="button" className="ai-review-start" data-review-toggle="true" onClick={() => { if (gameReview.status === "running") onCancelGameReview(true); else onStartGameReview(); }}>{gameReview.status === "running" ? "停止" : gameReview.entries?.length ? "重新复盘" : "开始复盘"}</button>
          </div>
          {gameReview.status === "running" && <div className="ai-review-bar" aria-hidden="true"><i style={{ width: `${Math.round(((gameReview.done || 0) / Math.max(1, gameReview.total || 1)) * 100)}%` }} /></div>}
          {gameReview.status === "running" && <p className="ai-review-note">逐手评估主线，随时可停；已完成的部分会保留。</p>}
          {gameReview.status === "error" && gameReview.message && <p className="ai-review-note">{gameReview.message}</p>}
          {renderWinrateChart(reviewCurvePoints, reviewTotalForScale, gameReview.entries, false, "黑方胜率曲线 · 点/拖可跳到对应局面", winrateCursorIndex, winrateCursorOnBranch)}
          {reviewSummary && <div className="ai-review-summary">
            <div className="ai-review-grades" aria-label="失误分档统计">
              {(["best", "inaccuracy", "mistake", "blunder", "opening"] as ReviewGrade[]).map((grade) => reviewSummary.counts[grade] > 0 ? <span key={grade} className={`ai-review-grade ${grade}`}>{REVIEW_GRADE_LABELS[grade]} {reviewSummary.counts[grade]}</span> : null)}
              {reviewSummary.counts.missedWin > 0 && <span className="ai-review-grade blunder">{REVIEW_GRADE_LABELS.missedWin} {reviewSummary.counts.missedWin}</span>}
            </div>
            {reviewSummary.worst.length > 0 && <ul className="ai-review-worst">
              {reviewSummary.worst.map((entry) => <li key={entry.nodeId}><button type="button" onClick={() => onSelectNode(entry.nodeId)}>第 {entry.moveNumber} 手 {entry.mover === "black" ? "黑" : "白"} {entry.played ? coordinateName(entry.played, boardSize) : "过手"} · {entry.grade ? REVIEW_GRADE_LABELS[entry.grade] : ""} · -{Math.round(entry.lossForMover || 0)}</button></li>)}
            </ul>}
            <details className="ai-review-text-details">
              <summary>展开讲解</summary>
              <pre className="ai-review-text">{reviewSummary.text}</pre>
            </details>
            <div className="ai-review-actions"><button type="button" className="ai-review-copy" onClick={() => { const clipboard = navigator.clipboard; if (!clipboard?.writeText) { onToast("当前环境不允许访问剪贴板"); return; } void clipboard.writeText(reviewSummary.text).then(() => onToast("讲解已复制到剪贴板"), () => onToast("复制失败")); }}>复制讲解</button></div>
            <p className="ai-review-note">分档基于本地引擎估算，仅供参考。</p>
          </div>}
        </div>}
        {analysisPanelTab === "winrate" && aiGameEndedOrNone && <div className="ai-review-panel ai-winrate-panel" aria-label="胜率图">
          <LiveWinratePanel positions={winratePositions.map((nodeId) => ({ nodeId }))} reviewSamples={gameReview.samples} cacheRates={cachedWinrateRates} currentPositionKey={currentPositionKey} currentId={currentId} nextPlayer={nextPlayer} onOpenReview={() => onAnalysisPanelTabChange("review")} renderChart={(points) => renderWinrateChart(points, Math.max(1, winratePositions.length - 1), gameReview.entries, true, "黑方胜率 · 点/拖竖线，棋盘同步走到该局面", winrateCursorIndex, winrateCursorOnBranch)} />
        </div>}
      </div>
    );
  }

  return (
    <div className="ai-analysis-panel" aria-label="AI 分析">
      <EngineStatusPill
        aiEngineChoice={aiEngineChoice}
        kataActive={kataActive}
        nativeEngineReady={nativeEngineReady}
        enginePackReady={enginePackReady}
        switchMinimized={switchMinimized}
        onExpandSwitch={onExpandSwitch}
      />
      <div className="ai-panel-tabs" role="tablist" aria-label="分析面板视图">
        <button type="button" role="tab" data-panel-tab="compute" aria-selected={analysisPanelTab === "compute"} className={analysisPanelTab === "compute" ? "selected" : ""} onClick={() => onAnalysisPanelTabChange("compute")}>计算</button>
        <button type="button" role="tab" data-panel-tab="winrate" aria-selected={analysisPanelTab === "winrate"} className={analysisPanelTab === "winrate" ? "selected" : ""} onClick={() => onAnalysisPanelTabChange("winrate")}>胜率</button>
        <button type="button" role="tab" data-panel-tab="review" aria-selected={analysisPanelTab === "review"} className={analysisPanelTab === "review" ? "selected" : ""} onClick={() => onAnalysisPanelTabChange("review")}>复盘</button>
      </div>
      {analysisPanelTab === "compute" && <>
        <div className="ai-analysis-head">
          <div className="ai-analysis-row ai-analysis-row--main">
            <label className={`analysis-toggle ${enhancementSettings.analysisAuto ? "on" : ""}`}>
              <input type="checkbox" checked={enhancementSettings.analysisAuto} onChange={(event) => onToggleAnalysis(event.target.checked)} aria-label={enhancementSettings.analysisSelfPlay ? "自对弈" : "持续分析"} />
              <i aria-hidden="true" />
            </label>
            <PanelSelect ariaLabel="分析模式" value={getAnalysisMode(enhancementSettings)} options={[["continuous", "持续"], ["selfplay", "自对弈"], ["hint", "提示"]] as const} onChange={(mode) => { if (onEnhancementSettingsChange(withAnalysisMode(enhancementSettings, mode as AnalysisMode)) !== false) onClearAnalysisPreview(); }} />
            <PanelSelect ariaLabel="切换引擎" value={aiEngineChoice === "ikatago" ? "ikatago" : kataActive ? "katago" : "rapfi"} options={([["rapfi", "rapfi"], ...(isNativePlatform() ? [["katago", "katago"]] : []), ["ikatago", "ikatago"]] as [string, string][]).map((pair) => [pair[0], pair[1]] as const)} onChange={(value) => onUpdateAiEngineChoice(value === "katago" ? "kata" : value === "ikatago" ? "ikatago" : "strong")} />
            <PanelSelect ariaLabel="选点数量" value={String(enhancementSettings.analysisCandidateCount)} options={[[1, "1 选"], [2, "2 选"], [3, "3 选"], [4, "4 选"], [5, "5 选"], [6, "6 选"], [8, "8 选"], [10, "10 选"], [15, "15 选"], [20, "20 选"], [30, "30 选"], [50, "全部"]].map(([count, label]) => [String(count), label as string] as const)} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, analysisCandidateCount: Number(value) })} />
            <PanelSelect ariaLabel="选点显示内容" value={kataActive && (enhancementSettings.analysisCandidateMetric === "depth" || enhancementSettings.analysisCandidateMetric === "score") ? "winRate" : enhancementSettings.analysisCandidateMetric} options={(kataActive ? [["winRate", "胜率"], ["drawRate", "和棋率"], ["nodes", "访问量"]] : [["winRate", "胜率"], ["score", "评估分"], ["depth", "深度"], ["nodes", "计算量"]]) as ReadonlyArray<readonly [string, string]>} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, analysisCandidateMetric: value as AnalysisCandidateMetric })} />
            <PanelSelect ariaLabel="选点小数位数" value={String(enhancementSettings.analysisCandidateDecimals)} options={([[0, "0 位"], [1, "1 位"], [2, "2 位"], [3, "3 位"], [4, "4 位"], [5, "5 位"]] as const).map(([count, label]) => [String(count), label] as const)} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, analysisCandidateDecimals: Number(value) })} />
          </div>
          <div className="ai-analysis-row ai-analysis-row--engine">
            {aiEngineChoice === "ikatago" ? <IkatagoTuning onNotice={onToast} /> : kataActive ? <KataTuning variant="panel" onNotice={onToast} /> : <>
              {!nativeEngineReady && <button type="button" className={`ai-analysis-mt ${enhancementSettings.engineMultiThread ? "on" : ""}`} aria-pressed={enhancementSettings.engineMultiThread} title="多线程引擎：开启后引擎使用多个核心并行搜索（更快也更热），并可选择线程数" onClick={() => { onEnhancementSettingsChange({ ...enhancementSettings, engineMultiThread: !enhancementSettings.engineMultiThread }); onCancelActiveAiComputation("settings-change"); }}><small>多线程</small><b>{enhancementSettings.engineMultiThread ? "开" : "关"}</b></button>}
              {(enhancementSettings.engineMultiThread || nativeEngineReady) && <PanelSelect ariaLabel="引擎线程数" value={String(enhancementSettings.engineThreads)} options={engineThreadOptionsCompact(undefined, nativeEngineInfo()?.bigCores)} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, engineThreads: Number(value) })} />}
              {nativeEngineReady && nativeEngineInfo()?.dotprodPreference !== undefined && (() => { const info = nativeEngineInfo(); const capable = info?.dotprodCapable === true; const preference = info?.dotprodPreference ?? "auto"; const on = preference !== "off" && capable; return <button type="button" className={`ai-analysis-dotprod ${on ? "on" : ""}`} aria-pressed={on} disabled={!capable} title={capable ? "NEON DotProd：NNUE 的 int8 点积硬件加速。切换后引擎会重启，下一轮搜索生效" : "本机 CPU 不支持 NEON DotProd（armv8.2+ 才有），无法开启"} onClick={() => { void setNativeDotprod(on ? "off" : "auto").then((ok) => { if (!ok) { onToast("切换失败：本机原生引擎不支持该开关"); return; } onCancelActiveAiComputation("settings-change"); onToast(on ? "已关闭 NEON DotProd，引擎已重启" : "已启用 NEON DotProd，引擎已重启"); }); }}><small>DotProd</small><b>{capable ? (on ? "开" : "关") : "不支持"}</b></button>; })()}
              <label className="ai-analysis-memory"><span>内存</span><output>{fmtAnalysisMemory(enhancementSettings.analysisMaxMemoryMb)}</output><input aria-label="分析内存滑杆" type="range" min="64" max="2048" step="32" value={enhancementSettings.analysisMaxMemoryMb} onChange={(event) => { const v = Math.min(2048, Math.max(64, Number(event.target.value))); onEnhancementSettingsChange({ ...enhancementSettings, analysisMaxMemoryMb: v }); }} /></label>
            </>}
          </div>
        </div>
        {analysisStrengthNotice && <p className="ai-strength-notice" role="note" aria-label="棋力说明"><Info size={13} /><span>{analysisStrengthNotice}</span></p>}
        {nativeProbed && !strongEngineReady && <p className="ai-strength-notice" role="note" aria-label="引擎说明"><Info size={13} /><span>当前用内置引擎（自带轻量网络）计算；设置 →「AI 引擎」里可下载 38.4MB 冠军网络包提升棋力</span></p>}
        {getAnalysisMode(enhancementSettings) === "hint"
          ? <div className="ai-hint-panel" aria-label="提示模式说明"><Gauge size={18} /><p><b>提示模式</b><span>点击分析区域外任意位置或「分析」按钮，引擎会为当前行棋方算一手并直接落子（算出杀棋会立刻落）。</span></p><p className="ai-hint-panel-sub"><span>需要回到持续分析时，把上方模式切回「持续」即可；也可以在快捷中心的「分析模式」里切换。</span></p></div>
          : <>{getAnalysisMode(enhancementSettings) === "selfplay" && <label className="quick-think-slider"><span><b>自对弈每步时限</b><small>到点即落子；提前算出杀棋会立刻落下，五连或满盘自动结束</small></span><output>{(enhancementSettings.analysisSelfPlayTimeMs / 1000).toFixed(1)} 秒</output><input aria-label="自对弈每步时限" type="range" min="1000" max="10000" step="500" value={enhancementSettings.analysisSelfPlayTimeMs} onChange={(event) => onEnhancementSettingsChange({ ...enhancementSettings, analysisSelfPlayTimeMs: Number(event.target.value) })} /></label>}</>}
        {cachedAnalysisEntry && <div className="ai-analysis-cached" aria-label="上次分析缓存"><small>上次分析 · {formatCacheTime(cachedAnalysisEntry.ts)} · 深度 {cachedAnalysisEntry.depth}{cachedAnalysisEntry.winRate !== undefined ? ` · ${moverWinRateLabel(cachedAnalysisEntry.mover)} ${Math.round(cachedAnalysisEntry.winRate * 100)}%` : ""}</small><button type="button" onClick={onRestoreCachedAnalysis}>载入上次结果</button></div>}
        <EngineLoadStatus />
        <AnalysisLiveReadout board={board} currentPositionKey={currentPositionKey} analysisContextKey={analysisContextKey} aiGame={aiGameActive} nextPlayer={nextPlayer} analysisShownMetric={analysisShownMetric} analysisCandidateCount={enhancementSettings.analysisCandidateCount} analysisCandidateDecimals={enhancementSettings.analysisCandidateDecimals} analysisShowCandidates={enhancementSettings.analysisShowCandidates} analysisPreview={analysisPreview} onToggleCandidate={onToggleCandidate} />
      </>}
      {analysisPanelTab === "review" && aiGameEndedOrNone && <div className="ai-review-panel" aria-label="整局复盘">
        <div className="ai-review-head">
          <b>整局复盘</b>
          {gameReview.status === "running"
            ? <span className="ai-review-progress" role="status">评估中 {gameReview.done || 0}/{gameReview.total || "?"}</span>
            : <PanelSelect ariaLabel="复盘每手预算" value={String(enhancementSettings.gameReviewBudgetMs)} options={[["400", "快"], ["800", "标准"], ["1500", "深"]] as const} onChange={(value) => onEnhancementSettingsChange({ ...enhancementSettings, gameReviewBudgetMs: Number(value) })} />}
          <button type="button" className="ai-review-start" data-review-toggle="true" onClick={() => { if (gameReview.status === "running") onCancelGameReview(true); else onStartGameReview(); }}>{gameReview.status === "running" ? "停止" : gameReview.entries?.length ? "重新复盘" : "开始复盘"}</button>
        </div>
        {gameReview.status === "running" && <div className="ai-review-bar" aria-hidden="true"><i style={{ width: `${Math.round(((gameReview.done || 0) / Math.max(1, gameReview.total || 1)) * 100)}%` }} /></div>}
        {gameReview.status === "running" && <p className="ai-review-note">逐手评估主线，随时可停；已完成的部分会保留。</p>}
        {gameReview.status === "error" && gameReview.message && <p className="ai-review-note">{gameReview.message}</p>}
        {renderWinrateChart(reviewCurvePoints, reviewTotalForScale, gameReview.entries, false, "黑方胜率曲线 · 点/拖可跳到对应局面", winrateCursorIndex, winrateCursorOnBranch)}
        {reviewSummary && <div className="ai-review-summary">
          <div className="ai-review-grades" aria-label="失误分档统计">
            {(["best", "inaccuracy", "mistake", "blunder", "opening"] as ReviewGrade[]).map((grade) => reviewSummary.counts[grade] > 0 ? <span key={grade} className={`ai-review-grade ${grade}`}>{REVIEW_GRADE_LABELS[grade]} {reviewSummary.counts[grade]}</span> : null)}
            {reviewSummary.counts.missedWin > 0 && <span className="ai-review-grade blunder">{REVIEW_GRADE_LABELS.missedWin} {reviewSummary.counts.missedWin}</span>}
          </div>
          {reviewSummary.worst.length > 0 && <ul className="ai-review-worst">
            {reviewSummary.worst.map((entry) => <li key={entry.nodeId}><button type="button" onClick={() => onSelectNode(entry.nodeId)}>第 {entry.moveNumber} 手 {entry.mover === "black" ? "黑" : "白"} {entry.played ? coordinateName(entry.played, boardSize) : "过手"} · {entry.grade ? REVIEW_GRADE_LABELS[entry.grade] : ""} · -{Math.round(entry.lossForMover || 0)}</button></li>)}
          </ul>}
          <details className="ai-review-text-details">
            <summary>展开讲解</summary>
            <pre className="ai-review-text">{reviewSummary.text}</pre>
          </details>
          <div className="ai-review-actions"><button type="button" className="ai-review-copy" onClick={() => { const clipboard = navigator.clipboard; if (!clipboard?.writeText) { onToast("当前环境不允许访问剪贴板"); return; } void clipboard.writeText(reviewSummary.text).then(() => onToast("讲解已复制到剪贴板"), () => onToast("复制失败")); }}>复制讲解</button></div>
          <p className="ai-review-note">分档基于本地引擎估算，仅供参考。</p>
        </div>}
      </div>}
      {analysisPanelTab === "winrate" && aiGameEndedOrNone && <div className="ai-review-panel ai-winrate-panel" aria-label="胜率图">
        <LiveWinratePanel positions={winratePositions.map((nodeId) => ({ nodeId }))} reviewSamples={gameReview.samples} cacheRates={cachedWinrateRates} currentPositionKey={currentPositionKey} currentId={currentId} nextPlayer={nextPlayer} onOpenReview={() => onAnalysisPanelTabChange("review")} renderChart={(points) => renderWinrateChart(points, Math.max(1, winratePositions.length - 1), gameReview.entries, true, "黑方胜率 · 点/拖竖线，棋盘同步走到该局面", winrateCursorIndex, winrateCursorOnBranch)} />
      </div>}
    </div>
  );
});
