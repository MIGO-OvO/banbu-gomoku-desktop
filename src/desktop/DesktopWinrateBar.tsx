import { useMemo } from "react";
import { useAiAnalysisState } from "../features/ai/analysis-store";
import { toBlackWinRate } from "../features/ai/AnalysisWidgets";
import type { Player } from "../types";

export interface DesktopWinrateBarProps {
  currentPositionKey: string;
  nextPlayer: Player;
  cachedBlackWinRate?: number;
  onClick?: () => void;
}

/**
 * Slim vertical winrate bar docked directly beside the 15x15 board (Sabaki / Lizzie style).
 * Gives instant at-a-glance game balance without forcing the user to open the Analysis tab.
 */
export function DesktopWinrateBar({
  currentPositionKey,
  nextPlayer,
  cachedBlackWinRate,
  onClick,
}: DesktopWinrateBarProps) {
  const live = useAiAnalysisState();

  const blackRate = useMemo(() => {
    if (live.contextKey === currentPositionKey && typeof live.winRate === "number") {
      const converted = toBlackWinRate(live.winRate, live.mover ?? nextPlayer);
      if (converted !== undefined) return Math.max(0, Math.min(100, converted * 100));
    }
    if (typeof cachedBlackWinRate === "number" && Number.isFinite(cachedBlackWinRate)) {
      return Math.max(0, Math.min(100, cachedBlackWinRate));
    }
    return null;
  }, [live.contextKey, live.winRate, live.mover, currentPositionKey, nextPlayer, cachedBlackWinRate]);

  const active = blackRate !== null;
  const blackPct = active ? blackRate : 50;
  const whitePct = 100 - blackPct;
  const blackLeading = blackPct >= 50;
  const displayPct = active ? (blackLeading ? blackPct : whitePct).toFixed(0) : "--";

  return (
    <button
      type="button"
      className={`desk-wr-bar${active ? " is-active" : ""}`}
      onClick={onClick}
      title={active ? `黑胜 ${blackPct.toFixed(1)}% · 白胜 ${whitePct.toFixed(1)}%（点击打开分析面板）` : "尚无胜率数据，按 A 开启 AI 分析"}
      aria-label={active ? `当前黑方胜率 ${blackPct.toFixed(1)}%` : "暂无胜率数据"}
    >
      <span className="desk-wr-white" style={{ flexGrow: Math.max(2, whitePct) }}>
        {active && !blackLeading && <em>{displayPct}</em>}
      </span>
      <span className="desk-wr-mid" aria-hidden="true" />
      <span className="desk-wr-black" style={{ flexGrow: Math.max(2, blackPct) }}>
        {active && blackLeading && <em>{displayPct}</em>}
      </span>
    </button>
  );
}
