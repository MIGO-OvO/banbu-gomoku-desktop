// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  QUICK_DRAWER_ITEMS,
  moveQuickDrawerItem,
  moveQuickDrawerSection,
  toggleQuickDrawerItem,
  toggleQuickDrawerSection,
  type QuickDrawerPrefs,
} from "./quick-drawer-customization";

describe("quick-drawer-customization", () => {
  it("所有条目 ID 唯一且包含透明度与快捷开关", () => {
    const ids = QUICK_DRAWER_ITEMS.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("analysis.quickToggle");
    expect(ids).toContain("board.boardOpacity");
    expect(ids).toContain("board.stoneOpacity");
  });

  it("开关条目或整节显隐时保留既有的条目和分组排序", () => {
    let prefs: QuickDrawerPrefs = { hidden: [], v: 2 };
    prefs = moveQuickDrawerSection(prefs, "board", "playback");
    prefs = moveQuickDrawerItem(prefs, "analysis.mode", "analysis.engine", "before");

    const afterItemToggle = toggleQuickDrawerItem(prefs, "analysis.count");
    expect(afterItemToggle.sectionOrder).toEqual(prefs.sectionOrder);
    expect(afterItemToggle.order).toEqual(prefs.order);
    expect(afterItemToggle.hidden).toContain("analysis.count");

    const afterSectionToggle = toggleQuickDrawerSection(afterItemToggle, "playback");
    expect(afterSectionToggle.sectionOrder).toEqual(prefs.sectionOrder);
    expect(afterSectionToggle.order).toEqual(prefs.order);
  });
});
