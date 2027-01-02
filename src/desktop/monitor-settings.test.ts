// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { emptyBoard } from "../game";
import { INITIAL_AI_ANALYSIS } from "../features/ai/analysis-store";
import { createMonitorPosition, trackMonitorPosition } from "./monitor-position";
import { nextBudget, ponderMs, predictedBoard, predictedMoves, rapfiBoard, rapfiBudget } from "./monitor-rapfi";
import {
  legalMonitorMove, monitorBudget, monitorEngineName, monitorSettingsKey, monitorSwapAdvice, monitorTurn, monitorWork,
  readMonitorSettings, resolveMonitorRule,
} from "./monitor-settings";

const boardAt = (count: number) => {
  const board = emptyBoard(15);
  for (let i = 0; i < count; i++) board[7][7 + i] = i % 2 === 0 ? "black" : "white";
  return board;
};

afterEach(() => localStorage.clear());

describe("监控设置", () => {
  it("旧设置保留提示方，线程与置换表按设备限额循环", () => {
    localStorage.setItem(monitorSettingsKey, JSON.stringify({ side: "black" }));
    expect(readMonitorSettings()).toMatchObject({ side: "black", ponder: true });
    Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, value: 16 });
    Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 4 });
    expect(rapfiBudget(16, 0, 128)).toMatchObject({ threads: 12, memoryMb: 128 });
    const budget = rapfiBudget(6, -1, 2048);
    expect(budget).toMatchObject({ threads: 6, memoryMb: 512, memorySteps: [64, 128, 256, 512] });
    expect(nextBudget(budget.threadSteps, 6)).toBe(1);
    expect(nextBudget(budget.memorySteps, 192)).toBe(256);
    expect([500, 2000, 30000].map(ponderMs)).toEqual([1000, 2000, 3000]);
  });

  it("只在预判局面完整命中时复用候选，支持单方提示时的下一手", () => {
    const board = boardAt(3);
    expect(rapfiBoard(board)).toBe("7,7,1 8,7,2 9,7,1");
    const predicted = predictedMoves(board, "renju", "6,10", "10,3");
    expect(predicted.get(rapfiBoard(board))).toEqual({ row: 4, col: 6 });
    const actual = predictedBoard(board, "white", "renju", { row: 4, col: 6 })!;
    expect(predicted.get(rapfiBoard(actual))).toEqual({ row: 11, col: 10 });
    expect(board[4][6]).toBeNull();
    actual[4][6] = null;
    actual[3][6] = "white";
    expect(predicted.has(rapfiBoard(actual))).toBe(false);
    expect(predictedBoard(board, "white", "renju", { row: 7, col: 7 })).toBeNull();
    const won = emptyBoard(15);
    for (let c = 2; c < 6; c++) won[3][c] = "white";
    expect(predictedBoard(won, "white", "standard", { row: 3, col: 6 })).toBeNull();
  });

  it("默认关闭内置初选，自动模式按棋盘选择规则，配置关闭再打开后有效", () => {
    expect(readMonitorSettings()).toEqual({ preset: "auto", side: "both", quick: false, ponder: true });
    expect(resolveMonitorRule("auto", true).rule).toBe("freestyle");
    expect(resolveMonitorRule("auto", false).rule).toBe("renju");
    expect(resolveMonitorRule("renju-free", true).rule).toBe("renju");
    const settings = { preset: "swap2", side: "white", quick: true, ponder: false };
    localStorage.setItem(monitorSettingsKey, JSON.stringify(settings));
    expect(readMonitorSettings()).toEqual(settings);
    expect(resolveMonitorRule(settings.preset, true)).toMatchObject({ rule: "standard", openingRule: "swap2" });
  });

  it.each([["swap1", 1], ["swap3", 3]] as const)("在 %s 换边时停止推荐，选色不更改棋盘行棋方", (opening, n) => {
    const board = boardAt(n);
    const position = createMonitorPosition(board, "监控", "freestyle", opening);
    expect(position.viewDocument.metadata.openingRule).toBe(opening);
    expect(position.nextPlayer).toBe("white");
    expect(monitorTurn(board, "white", opening, "both", null).choose).toBe(true);
    expect(monitorTurn(board, "white", opening, "both", { board, side: "black" }).message).toBe("等待黑方回合");
    expect(monitorTurn(board, "white", opening, "both", { board, side: "white" }).message).toBe("");
    expect(monitorTurn(boardAt(n + 1), "black", opening, "both", { board, side: "black" }).message).toBe("");
  });

  it("燕云按执色轮流提示，三手后只评估交换，不限制读屏中的实际位置", () => {
    expect(resolveMonitorRule("yanyun-swap3", true)).toMatchObject({ rule: "renju", openingRule: "yanyun-swap3" });
    const turn = (count: number) => monitorTurn(boardAt(count), count % 2 ? "white" : "black", "yanyun-swap3", "black", null);
    expect(turn(1).message).toBe("等待黑方回合");
    expect(turn(2).message).toBe("");
    expect(turn(3)).toMatchObject({ choose: true, assessSwap: true, message: "", canAdd: false });
    expect(turn(4).choose).toBe(false);
    const board = boardAt(3);
    board[7][7] = null;
    board[0][0] = "black";
    expect(createMonitorPosition(board, "监控", "renju", "yanyun-swap3").message).toBe("");
    expect(monitorTurn(board, "white", "yanyun-swap3", "both", { board, side: "black" }).message).toBe("等待黑方回合");
    board[7][8] = "black";
    expect(monitorTurn(board, "white", "yanyun-swap3", "both", null).choose).toBe(false);
  });

  it("交换推荐从白方视角换算，缺失或过期评估不显示百分比", () => {
    const live = { ...INITIAL_AI_ANALYSIS, status: "complete", mover: "white" } as const;
    expect(monitorSwapAdvice({ ...live, winRate: 0.35 })).toBe("建议换黑 · 交换推荐度 65% · 留白 35%");
    expect(monitorSwapAdvice({ ...live, winRate: 1 })).toContain("建议留白 · 交换推荐度 0%");
    expect(monitorSwapAdvice({ ...live, winRate: 0.5 })).toContain("双方均衡");
    expect(monitorSwapAdvice({ ...live, winRate: 0 })).toContain("100%");
    for (const winRate of [NaN, undefined, Infinity, -1]) expect(monitorSwapAdvice({ ...live, winRate })).not.toContain("%");
    expect(monitorSwapAdvice({ ...live, mover: "black", winRate: 0.2 })).not.toContain("%");
  });

  it("Swap2 可以加摆两子，第五手再选色，直接选色后不重复询问", () => {
    const board = boardAt(3);
    const more = { board, side: "two-more" as const };
    expect(monitorTurn(board, "white", "swap2", "black", null).canAdd).toBe(true);
    expect(monitorTurn(board, "white", "swap2", "black", more)).toMatchObject({ placing: true, message: "" });
    expect(monitorTurn(boardAt(4), "black", "swap2", "white", more).placing).toBe(true);
    expect(monitorTurn(boardAt(5), "white", "swap2", "both", more)).toMatchObject({ choose: true, canAdd: false });
    expect(monitorTurn(boardAt(5), "white", "swap2", "both", { board, side: "white" }).choose).toBe(false);
  });

  it("提示方和规则切换不打乱已观察到的落子", () => {
    const current = createMonitorPosition(boardAt(3), "监控", "freestyle");
    const previous = { ...current, moves: [...current.moves].reverse(), message: "等待黑方回合" };
    const next = createMonitorPosition(boardAt(4), "监控", "renju");
    expect(trackMonitorPosition(previous, current)?.moves).toEqual(previous.moves);
    expect(trackMonitorPosition(previous, next)?.moves.slice(0, 3)).toEqual(previous.moves);
  });

  it("连珠只对黑棋执行三三禁手检查，所有规则都拦截已落子的位置", () => {
    const board = emptyBoard(15);
    const center = { row: 7, col: 7 };
    for (const i of [6, 8]) board[7][i] = board[i][7] = "black";
    expect(legalMonitorMove(board, "black", "renju", center)).toBeNull();
    expect(legalMonitorMove(board, "white", "renju", center)).toEqual(center);
    expect(legalMonitorMove(board, "black", "freestyle", center)).toEqual(center);
    expect(legalMonitorMove(board, "black", "standard", { row: 7, col: 6 })).toBeNull();
  });

  it("区分所选预算、本手访问量和实际返回的引擎", () => {
    expect(monitorBudget("kata", 2000, 1600, 12)).toContain("1,600");
    expect(monitorBudget("strong", 1000, 1600, 12)).toContain("12 层");
    expect(monitorEngineName("native", "KataGo", false)).toBe("Rapfi 原生");
    expect(monitorEngineName("light", "KataGo", true)).toBe("内置备用");
    expect(monitorWork({ ...INITIAL_AI_ANALYSIS, engine: "kata", nodes: 2345, elapsedMs: 1050 })).toContain("2,345 访问");
  });
});
