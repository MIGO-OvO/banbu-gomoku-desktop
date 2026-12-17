import { memo, useMemo, type ReactNode } from "react";
import { ANALYSIS_METRIC_LABELS, type AnalysisCandidateMetric } from "../../enhancement-settings";
import { formatEngineCount } from "../../engine-metrics";
import { coordinateName } from "../../game";
import type { AiAnalysisCandidate } from "../../puzzle-ai";
import type { Cell, Player, Position } from "../../types";
import { buildWinrateSeries, type ReviewSample } from "../research/game-review";
import { useAiAnalysisState } from "./analysis-store";
import { useEngineLoadState } from "./engine-load-store";

export const panelWinRate = (raw: number | undefined): number | undefined => raw;
export const toBlackWinRate = (raw: number | undefined, mover: Player | undefined): number | undefined =>
  raw === undefined ? undefined : mover === "white" ? 1 - raw : raw;
export const moverWinRateLabel = (mover: Player | undefined): string => (mover === "white" ? "白方胜率" : "黑方胜率");

export const rankAnalysisCandidates = <T extends { winRate?: number; score?: number }>(
  list: T[],
  metric: AnalysisCandidateMetric,
): T[] => {
  if (metric === "winRate") return [...list].sort((a, b) => (b.winRate ?? -1) - (a.winRate ?? -1));
  if (metric === "score") return [...list].sort((a, b) => (b.score ?? Number.NEGATIVE_INFINITY) - (a.score ?? Number.NEGATIVE_INFINITY));
  return list;
};

export const analysisMetricText = (candidate: AiAnalysisCandidate, metric: AnalysisCandidateMetric, decimals = 0) => {
  const digits = Math.min(2, Math.max(0, decimals));
  if (metric === "winRate") return candidate.winRate === undefined ? "—" : `${(candidate.winRate * 100).toFixed(digits)}%`;
  if (metric === "score") return candidate.score === undefined ? "—" : `${candidate.score > 0 ? "+" : ""}${candidate.score.toFixed(digits)}`;
  if (metric === "drawRate") {
    if (candidate.drawRate === undefined) return "—";
    return `${candidate.drawRate.toFixed(Math.max(1, digits))}%`;
  }
  if (metric === "nodes") {
    if (!candidate.nodes) return "—";
    return formatEngineCount(candidate.nodes);
  }
  return candidate.depth ? `${candidate.depth}` : "—";
};

export const analysisCandidateTone = (candidate: AiAnalysisCandidate, metric: AnalysisCandidateMetric = "winRate") => {
  if (metric === "depth" || metric === "nodes") return "neutral";
  if (candidate.winRate !== undefined) return candidate.winRate >= 0.67 ? "high" : candidate.winRate <= 0.33 ? "low" : "mid";
  if (candidate.score !== undefined) return candidate.score >= 120 ? "high" : candidate.score <= -120 ? "low" : "mid";
  return "mid";
};

const EMPTY_ANALYSIS_CANDIDATES: AiAnalysisCandidate[] = [];

export const EngineLoadStatus = memo(function EngineLoadStatus() {
  const load = useEngineLoadState();
  const active = load !== null;
  const percent = active ? Math.max(6, Math.min(100, load.percent)) : 6;
  return (
    <div
      className={`engine-load ${active ? "active" : "inactive"}${active && load.percent >= 100 ? " done" : ""}`}
      data-engine-load-active={active ? "true" : "false"}
      role={active ? "status" : undefined}
      aria-hidden={active ? undefined : "true"}
    >
      <div className="engine-load-track"><span style={{ width: `${percent}%` }} /></div>
      <small>{active ? load.label : ""}</small>
    </div>
  );
});

export const BoardAnalysisSurface = memo(function BoardAnalysisSurface({
  board,
  boardSize,
  stoneRadius,
  visualXY,
  analysisCandidates,
  analysisContextKey,
  analysisCandidateMetric,
  analysisCandidateDecimals,
  analysisCandidateCount,
  analysisShowCandidates,
  analysisPreviewLine,
  analysisPreviewSelection,
  analysisPreviewGuide,
  openingCandidates,
}: {
  board: Cell[][];
  boardSize: number;
  stoneRadius: number;
  visualXY: (position: Position) => { x: number; y: number };
  analysisCandidates: AiAnalysisCandidate[];
  analysisContextKey?: string;
  analysisCandidateMetric: AnalysisCandidateMetric;
  analysisCandidateDecimals: number;
  analysisCandidateCount: number;
  analysisShowCandidates: boolean;
  analysisPreviewLine: Array<Position & { player: Player }>;
  analysisPreviewSelection?: { contextKey: string; row: number; col: number } | null;
  analysisPreviewGuide: boolean;
  openingCandidates: Position[];
}) {
  const live = useAiAnalysisState();
  const liveActive = Boolean(analysisContextKey && live.contextKey === analysisContextKey);
  const source = liveActive && analysisShowCandidates ? (live.candidates || EMPTY_ANALYSIS_CANDIDATES) : analysisCandidates;
  const unoccupied = useMemo(() => source.filter(
    (candidate, index, all) =>
      !board[candidate.move.row]?.[candidate.move.col]
      && all.findIndex((item) => item.move.row === candidate.move.row && item.move.col === candidate.move.col) === index,
  ), [source, board]);
  // ⚠ live 分支（引擎正在分析当前局面）拿的是 `live.candidates` —— 引擎的**原始榜**，
  // KataGo 系每帧放行 pvIndex ≤ 50 的全部候选、progress 帧不截断。App 侧
  // （App.tsx 的 rankedAnalysisCandidates）与面板侧（下面的 AnalysisLiveReadout）
  // 都有 `rank + slice(0, analysisCandidateCount)`，唯独棋盘叠加层这条 live 路径没有 ⇒
  // 自对弈时棋盘上铺满 40+ 个红圆、盖住坐标与网格（2026-12-17 用户截图）。
  // 这里统一补上：先按当前指标排序，再截到「选点数量」。
  const candidates = useMemo(
    () => rankAnalysisCandidates(unoccupied, analysisCandidateMetric).slice(0, Math.max(1, analysisCandidateCount)),
    [unoccupied, analysisCandidateMetric, analysisCandidateCount],
  );
  const selection = analysisPreviewSelection && liveActive ? analysisPreviewSelection : null;
  // 预览候选从**未截断**的列表里找：选中的那一手可能刚好掉出 top-N，
  // 截断后再 find 会让它静默变成 undefined、预览线跟着消失。
  const previewCandidate = selection
    ? unoccupied.find((candidate) => candidate.move.row === selection.row && candidate.move.col === selection.col)
    : undefined;
  const previewLine = previewCandidate?.principalVariation?.slice(0, 24) ?? analysisPreviewLine;

  return (
    <svg className="board-analysis-surface" viewBox="0 0 572 572" aria-hidden="true" focusable="false">
      {candidates.map((candidate, index) => {
        const { x, y } = visualXY(candidate.move);
        const showMetric = previewLine.length === 0;
        const candidateLabel = analysisCandidateMetric === "winRate" && candidate.winRate !== undefined
          ? (Math.max(0, Math.min(1, candidate.winRate)) * 100).toFixed(analysisCandidateDecimals)
          : analysisMetricText(candidate, analysisCandidateMetric, analysisCandidateDecimals);
        const candidateSelected = !!selection && selection.row === candidate.move.row && selection.col === candidate.move.col;
        return (
          <g
            key={`analysis-candidate-${candidate.move.row}-${candidate.move.col}`}
            className={`analysis-candidate-point ${analysisCandidateTone(candidate, analysisCandidateMetric)} ${candidateSelected ? "candidate-active" : ""}`}
            aria-label={`AI 候选 ${index + 1} ${coordinateName(candidate.move, boardSize)} ${analysisMetricText(candidate, analysisCandidateMetric, analysisCandidateDecimals)}`}
          >
            <circle cx={x} cy={y} r={stoneRadius} />
            {showMetric && (
              <text x={x} y={y} dy=".35em" style={{ fontSize: Math.min(stoneRadius * 1.4, (stoneRadius * 3) / Math.max(2, candidateLabel.length)) }}>
                {candidateLabel}
              </text>
            )}
          </g>
        );
      })}
      {previewLine.length > 0 && (() => {
        const projected = previewLine
          .map((point, index) => ({ point, index }))
          .filter(({ point }) => !board[point.row]?.[point.col] && !openingCandidates.some((candidate) => candidate.row === point.row && candidate.col === point.col));
        return (
          <g className="analysis-preview-line" aria-label={`候选变化预览，${projected.length} 手`}>
            {analysisPreviewGuide && projected.map((entry, position) => (position === 0 ? null : (() => {
              const from = visualXY(projected[position - 1].point);
              const to = visualXY(entry.point);
              return <line key={`pv-link-${position}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
            })()))}
            {projected.map((entry) => {
              const { x, y } = visualXY(entry.point);
              return (
                <g key={`pv-${entry.index}`} className={`analysis-preview-stone ${entry.point.player}`}>
                  <circle cx={x} cy={y} r={stoneRadius} />
                  <text x={x} y={y} dy=".35em" style={{ fontSize: Math.max(8, stoneRadius * 0.62) }}>{entry.index + 1}</text>
                </g>
              );
            })}
          </g>
        );
      })()}
    </svg>
  );
});

export const AnalysisLiveReadout = memo(function AnalysisLiveReadout({
  board,
  currentPositionKey,
  analysisContextKey,
  aiGame,
  nextPlayer,
  analysisShownMetric,
  analysisCandidateCount,
  analysisCandidateDecimals,
  analysisShowCandidates,
  analysisPreview,
  onToggleCandidate,
}: {
  board: Cell[][];
  currentPositionKey: string;
  analysisContextKey?: string;
  aiGame: boolean;
  nextPlayer: Player;
  analysisShownMetric: AnalysisCandidateMetric;
  analysisCandidateCount: number;
  analysisCandidateDecimals: number;
  analysisShowCandidates: boolean;
  analysisPreview: { contextKey: string; row: number; col: number } | null;
  onToggleCandidate: (candidate: AiAnalysisCandidate) => void;
}) {
  const live = useAiAnalysisState();
  const panelRead = live.contextKey === currentPositionKey ? live : null;
  const kataAnalysisStats = live.engine === "kata";
  const candidates = analysisShowCandidates && !aiGame && analysisContextKey === currentPositionKey
    ? (live.contextKey === currentPositionKey ? live.candidates || EMPTY_ANALYSIS_CANDIDATES : EMPTY_ANALYSIS_CANDIDATES)
      .filter((candidate) => !board[candidate.move.row]?.[candidate.move.col])
    : EMPTY_ANALYSIS_CANDIDATES;
  const ranked = rankAnalysisCandidates(candidates, analysisShownMetric).slice(0, analysisCandidateCount);
  const mover = panelRead?.mover ?? live.mover ?? nextPlayer;
  const panelWin = panelWinRate(panelRead?.winRate);
  const winTone = panelWin === undefined ? "" : panelWin >= 0.67 ? "high" : panelWin <= 0.33 ? "low" : "mid";
  const depth = panelRead?.depth || 0;
  const selDepth = panelRead?.selDepth || 0;
  return (
    <>
      <div className="ai-analysis-stats">
        {kataAnalysisStats
          ? (
            <>
              {!aiGame && <span className="stat-winrate"><small>{moverWinRateLabel(mover)}</small><b className={winTone}>{panelWin === undefined ? "-" : `${Math.round(panelWin * 100)}%`}</b></span>}
              <span className="stat-speed" title="每秒搜索访问量（KataGo 以访问量计）"><small>速度</small><b>{formatEngineCount(panelRead?.speed)}</b></span>
              <span className="stat-nodes" title={panelRead?.nodes ? panelRead.nodes.toLocaleString() : undefined}><small>访问</small><b>{panelRead?.nodes ? formatEngineCount(panelRead.nodes) : "-"}</b></span>
              <span className="stat-pvlen" title="主变化（PV）长度：引擎算出的后续最佳应对序列长度"><small>PV</small><b>{panelRead?.principalVariation?.length || panelRead?.candidates?.[0]?.principalVariation?.length || "-"}</b></span>
            </>
          )
          : (
            <>
              <span className="stat-depth" title="完成迭代深度-实际到达的最大深度（含选择延伸）"><small>深度</small><b>{!depth ? "-" : selDepth > depth ? `${depth}-${selDepth}` : String(depth)}</b></span>
              <span className="stat-speed" title="每秒搜索节点数"><small>速度</small><b>{formatEngineCount(panelRead?.speed)}</b></span>
              <span className="stat-score"><small>评估分</small><b className={(panelRead?.score ?? 0) > 0 ? "pos" : (panelRead?.score ?? 0) < 0 ? "neg" : ""}>{panelRead?.scoreAvailable ? `${(panelRead.score || 0) > 0 ? "+" : ""}${Math.round(panelRead.score || 0)}` : "-"}</b></span>
              {!aiGame && <span className="stat-winrate"><small>{moverWinRateLabel(mover)}</small><b className={panelRead?.status === "thinking" && depth < 12 ? "" : winTone}>{panelRead?.status === "thinking" && depth < 12 ? "计算中" : panelWin === undefined ? "-" : `${Math.round(panelWin * 100)}%`}</b></span>}
              <span className="stat-nodes" title={panelRead?.nodes ? panelRead.nodes.toLocaleString() : undefined}><small>节点</small><b>{panelRead?.nodes ? formatEngineCount(panelRead.nodes) : "-"}</b></span>
            </>
          )}
      </div>
      {ranked.length > 0 && (
        <div className="ai-analysis-candidates">
          <small>{`行棋方（${mover === "white" ? "白" : "黑"}）${kataAnalysisStats && analysisShownMetric === "nodes" ? "访问量" : ANALYSIS_METRIC_LABELS[analysisShownMetric]} · 点击看变化 · 本地棋力有限，仅供参考`}</small>
          {ranked.map((candidate, index) => (
            <button
              type="button"
              key={`${candidate.move.row}-${candidate.move.col}`}
              className={`analysis-candidate-chip ${analysisPreview && analysisPreview.row === candidate.move.row && analysisPreview.col === candidate.move.col ? "selected" : ""}`}
              aria-pressed={!!(analysisPreview && analysisPreview.row === candidate.move.row && analysisPreview.col === candidate.move.col)}
              onClick={() => onToggleCandidate(candidate)}
            >
              <b>{index + 1}. {coordinateName(candidate.move)}</b>
              <em>{analysisMetricText(candidate, analysisShownMetric, analysisCandidateDecimals)}</em>
            </button>
          ))}
        </div>
      )}
    </>
  );
});

export const LiveWinratePanel = memo(function LiveWinratePanel({
  positions,
  reviewSamples,
  cacheRates,
  currentPositionKey,
  currentId,
  nextPlayer,
  onOpenReview,
  renderChart,
}: {
  positions: Array<{ nodeId: string }>;
  reviewSamples: ReviewSample[] | undefined;
  cacheRates: Record<string, number | undefined>;
  currentPositionKey: string;
  currentId: string;
  nextPlayer: Player;
  onOpenReview: () => void;
  renderChart: (points: Array<{ moveNumber: number; blackWinRate: number }>) => ReactNode;
}) {
  const live = useAiAnalysisState();
  const livePoint = useMemo(() => {
    if (live.status === "idle" || live.contextKey !== currentPositionKey || typeof live.winRate !== "number") return null;
    const blackRate = toBlackWinRate(live.winRate, live.mover || nextPlayer);
    return blackRate === undefined ? null : { nodeId: currentId, blackWinRate: Math.round(blackRate * 1000) / 10 };
  }, [live.status, live.contextKey, live.winRate, live.mover, currentPositionKey, currentId, nextPlayer]);
  const points = useMemo(() => {
    const rates = { ...cacheRates };
    if (livePoint && positions.some((position) => position.nodeId === livePoint.nodeId)) rates[livePoint.nodeId] = livePoint.blackWinRate;
    return buildWinrateSeries(positions, reviewSamples, rates)
      .filter((point): point is typeof point & { blackWinRate: number } => typeof point.blackWinRate === "number");
  }, [positions, reviewSamples, cacheRates, livePoint]);
  if (points.length <= 1) return <p className="ai-review-note">还没有可以画的胜率：先在「计算」页分析几手，或去「复盘」页整局跑一遍。</p>;
  return (
    <>
      {renderChart(points)}
      <p className="ai-review-note">当前局面在算的过程中就会实时更新 · 已积累 {points.length} / {positions.length}</p>
      {points.length < positions.length && <div className="ai-review-actions"><button type="button" className="ai-review-copy" data-winrate-to-review="true" onClick={onOpenReview}>去整局复盘补全</button></div>}
    </>
  );
});
