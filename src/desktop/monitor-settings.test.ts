// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { emptyBoard } from "../game";
import { INITIAL_AI_ANALYSIS } from "../features/ai/analysis-store";
import { createMonitorPosition, trackMonitorPosition } from "./monitor-position";
import {
  legalMonitorMove, monitorBudget, monitorEngineName, monitorSettingsKey, monitorTurn, monitorWork,
  readMonitorSettings, resolveMonitorRule,
} from "./monitor-settings";

const boardAt = (count: number) => {
  const board = emptyBoard(15);
  for (let i = 0; i < count; i++) board[7][7 + i] = i % 2 === 0 ? "black" : "white";
  return board;
};

afterEach(() => localStorage.clear());

describe("监控设置", () => {
  it("默认关闭内置初选，自动模式按棋盘选择规则，配置关闭再打开后有效", () => {
    expect(readMonitorSettings()).toEqual({ preset: "auto", side: "both", quick: false });
    expect(resolveMonitorRule("auto", true).rule).toBe("freestyle");
    expect(resolveMonitorRule("auto", false).rule).toBe("renju");
    expect(resolveMonitorRule("renju-free", true).rule).toBe("renju");
    const settings = { preset: "swap2", side: "white", quick: true };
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
