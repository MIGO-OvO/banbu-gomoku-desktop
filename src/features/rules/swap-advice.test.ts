import { describe, expect, it } from "vitest";
import { openingSwapDecision } from "./swap-advice";

describe("三手后白方换色", () => {
  it("白方落后时换黑，胜率优先于评估分", () => {
    expect(openingSwapDecision({ winRate: 0.388173, score: 37 })).toMatchObject({ swap: true, text: expect.stringContaining("交换推荐度 61%") });
    expect(openingSwapDecision({ winRate: 0, score: null }).swap).toBe(true);
    expect(openingSwapDecision({ winRate: 1, score: null }).swap).toBe(false);
  });
  it("显示均衡时保留白方", () => {
    expect(openingSwapDecision({ winRate: 0.499, score: -1 })).toMatchObject({ swap: false, text: expect.stringContaining("双方均衡") });
  });
  it("缺胜率时只报告评估分，没有有效数据时不虚构胜率", () => {
    expect(openingSwapDecision({ score: -5 })).toEqual({ swap: true, text: "建议换黑 · 白方评估分 -5" });
    expect(openingSwapDecision({ score: null, winRate: NaN })).toEqual({ swap: false, text: "暂无交换推荐度" });
  });
});
