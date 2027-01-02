import { openingSwapDecision } from "../features/rules/swap-advice";
import { createOpeningSession, rewindOpeningToMove } from "../opening-rules";
import { evaluateRenjuMove } from "../game";
import type { Cell, OpeningRule, Player, Position, RuleSet } from "../types";
import type { AiAnalysisState } from "../features/ai/analysis-store";
import type { AiEngineChoice } from "../features/ai/useEngineSwitch";
import { AI_RULE_PRESET_GUIDES } from "../features/rules/rule-guide-data";

export const monitorRules = AI_RULE_PRESET_GUIDES.filter(p => ["free", "swap1", "swap3", "yanyun-swap3", "swap2"].includes(p.openingRule));
export type MonitorSide = Player | "both";
export type MonitorSettings = { preset: string; side: MonitorSide; quick: boolean; ponder: boolean };
export const monitorSettingsKey = "banbu-monitor-settings-v1";

export function readMonitorSettings(): MonitorSettings {
  let saved: Partial<MonitorSettings> = {};
  try { saved = JSON.parse(localStorage.getItem(monitorSettingsKey) || "{}") ?? {}; } catch { /* 使用默认设置 */ }
  return {
    preset: monitorRules.find(p => p.key === saved.preset)?.key ?? "auto",
    side: saved.side === "black" || saved.side === "white" ? saved.side : "both",
    quick: saved.quick === true,
    ponder: saved.ponder !== false,
  };
}

export function resolveMonitorRule(preset: string, yanyun: boolean) {
  return monitorRules.find(p => p.key === preset) ?? monitorRules.find(p => p.key === (yanyun ? "freestyle" : "renju-free"))!;
}

export type SwapDecision = { board: Cell[][]; side: MonitorSide | "two-more" };

export function monitorTurn(board: Cell[][], next: Player, opening: OpeningRule, side: MonitorSide, decision: SwapDecision | null) {
  const stones = board.flat().filter(Boolean);
  const count = stones.length;
  const threeSwap = opening === "swap3" || opening === "yanyun-swap3";
  const swapAt = opening === "swap1" ? 1 : threeSwap || opening === "swap2" ? 3 : 0;
  const chosen = decision?.side;
  const swap = swapAt > 0 && !chosen && count === swapAt && stones.filter(cell => cell === "white").length === Math.floor(swapAt / 2);
  const assessSwap = swap && threeSwap;
  const pick = opening === "swap2" && count === 5 && (!chosen || chosen === "two-more");
  const placing = count < swapAt || (chosen === "two-more" && count < 5);
  const watching = chosen && chosen !== "two-more" ? chosen : side;
  const waiting = (!placing || opening === "yanyun-swap3") && watching !== "both" && watching !== next;
  const message = assessSwap ? "" : swap || pick ? "换边阶段 · 请选择执子方"
    : waiting ? `等待${watching === "black" ? "黑" : "白"}方回合` : "";
  const zone = opening === "yanyun-swap3" && placing
    ? rewindOpeningToMove(createOpeningSession(opening, 0, "black"), count).stage : null;
  return { message, watching, waiting, assessSwap, zone, choose: swap || pick, canAdd: swap && opening === "swap2", placing };
}

export function monitorSwapAdvice(live: AiAnalysisState | null, compact = false) {
  if (live?.mover !== "white" || live.status === "idle") return "正在评估三手交换…";
  if (live.status === "error") return "三手交换评估失败";
  const winRate = live.winRate ?? live.candidates?.[0]?.winRate;
  if (live.status === "thinking" && winRate === undefined) return "正在评估三手交换…";
  const advice = openingSwapDecision({ winRate, score: live.scoreAvailable ? live.score ?? null : null });
  return compact && advice.compact ? advice.compact : advice.text;
}

export function legalMonitorMove(board: Cell[][], next: Player, rule: RuleSet, move?: Position | null) {
  if (!move || board[move.row]?.[move.col] !== null) return null;
  return next === "black" && rule === "renju" && !evaluateRenjuMove(board, move).legal ? null : move;
}

export function monitorEngineName(engine: AiAnalysisState["engine"], kata: string, fallback: boolean) {
  if (fallback) return "内置备用";
  return { kata, ikatago: "iKataGo 云端", native: "Rapfi 原生", full: "Rapfi 强力", multi: "Rapfi 多线程", light: "Rapfi 轻量" }[engine];
}

export function monitorBudget(choice: AiEngineChoice, timeMs: number, visits: number, depth: number) {
  const time = `${timeMs / 1000} 秒/手`;
  if (choice === "kata" || choice === "ikatago") return visits ? `${time} · 预算 ${visits.toLocaleString("zh-CN")} 次访问` : `${time} · 按时间搜索`;
  return `${time} · 最深 ${depth || 96} 层`;
}

export function monitorWork(live: AiAnalysisState) {
  const kata = live.engine === "kata" || live.engine === "ikatago";
  const count = live.nodes.toLocaleString("zh-CN");
  const work = live.nodes ? `${count} ${kata ? "访问" : "节点"}` : "";
  const depth = !kata && live.depth ? `深度 ${live.depth}` : "";
  const elapsed = !live.elapsedMs ? "" : live.elapsedMs < 100
    ? `${Math.ceil(live.elapsedMs)} 毫秒` : `${(live.elapsedMs / 1000).toFixed(1)} 秒`;
  return [work, depth, elapsed].filter(Boolean).join(" · ");
}
