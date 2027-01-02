import type { OpeningSession } from "../../opening-rules";

// 第四手始终由白棋下。原白方换黑后，取同一局面的黑方评估。
function swapAdvice(whiteRate: number) {
  const white = Math.round(whiteRate);
  const black = 100 - white;
  const label = black > white ? "建议换黑" : black < white ? "建议留白" : "双方均衡";
  const compact = `${label} · 交换推荐度 ${black}%`;
  return { black, white, compact, text: `${compact} · 留白 ${white}%` };
}

export const isThreeMoveSwap = ({ rule, stage }: OpeningSession) =>
  (rule === "swap3" || rule === "yanyun-swap3") && stage.kind === "swap" && stage.afterMove === 3;

export function openingSwapDecision({ winRate, score }: { winRate?: number; score: number | null }) {
  if (winRate !== undefined && Number.isFinite(winRate) && winRate >= 0 && winRate <= 1) {
    const advice = swapAdvice(winRate * 100);
    return { swap: advice.black > advice.white, text: advice.text, compact: advice.compact };
  }
  if (score !== null && Number.isFinite(score)) {
    const label = score < 0 ? "建议换黑" : score > 0 ? "建议留白" : "双方均衡";
    return { swap: score < 0, text: `${label} · 白方评估分 ${score > 0 ? "+" : ""}${score}` };
  }
  return { swap: false, text: "暂无交换推荐度" };
}
