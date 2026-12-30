import { describe, expect, it } from "vitest";
import { createMonitorMoveFilter } from "./monitor-position";

describe("监控首选", () => {
  const a = { row: 6, col: 7 }, b = { row: 8, col: 9 };

  it("过滤搜索初期和中途反复跳动的点，只切换到持续领先的点", () => {
    const show = createMonitorMoveFilter();
    expect(show(a, 0)).toBe(false);
    expect(show(b, 100)).toBe(false);
    expect(show(b, 200)).toBe(true);
    expect(show(a, 300)).toBe(false);
    expect(show(b, 400)).toBe(true);
    expect(show(a, 500)).toBe(false);
    expect(show(a, 1000)).toBe(false);
    expect(show(a, 1100)).toBe(true);
  });

  it("初期持续交替也能给出首选，换局后独立计时", () => {
    const show = createMonitorMoveFilter();
    expect([a, b, a, b, a].map((move, i) => show(move, i * 100))).toEqual([false, false, false, false, true]);
    expect(createMonitorMoveFilter()(a, 500)).toBe(false);
  });
});
