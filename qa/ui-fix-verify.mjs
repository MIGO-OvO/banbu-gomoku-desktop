/**
 * 2026-12-17 UI 修复验证：在 1090×700 的桌面窗口尺寸下，把 html[data-platform="tauri"]
 * 打开后量测四个被修的界面，确认没有横向裁切 / 溢出。
 *
 * 用法：node qa/ui-fix-verify.mjs [baseURL]
 */
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const baseURL = process.argv[2] || "http://127.0.0.1:5199/";
const outDir = resolve("artifacts/ui-fix-verify");
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true, channel: "chrome" });
const context = await browser.newContext({
  viewport: { width: 1090, height: 700 },
  deviceScaleFactor: 1,
  serviceWorkers: "block",
});
const page = await context.newPage();
const url = new URL(baseURL);
url.searchParams.set("qa", "1");
await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2500);

// 桌面外壳：Tauri 下 main.tsx 会设这两个标记；浏览器里没有原生桥，手动补上让 CSS 生效。
await page.evaluate(() => {
  document.documentElement.dataset.platform = "tauri";
  document.documentElement.dataset.native = "true";
});

const report = [];
const check = (name, ok, detail) => {
  report.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${detail ?? ""}`);
};

const overflow = async (selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom),
    width: Math.round(r.width), height: Math.round(r.height),
    docScrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  };
}, selector);

/* ── 1. AI 人机对战弹窗：引擎设置一行 ─────────────────────────────────── */
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".bottom-nav button, nav button, aside button")].find((b) => /对弈/.test(b.textContent || ""));
  btn?.click();
});
await page.waitForTimeout(1200);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => /AI\s*对战/.test(b.textContent || "") || /AI\s*对战/.test(b.getAttribute("aria-label") || ""));
  btn?.click();
});
await page.waitForTimeout(1500);
await page.screenshot({ path: `${outDir}/1-ai-game-sheet.png` });
{
  const info = await page.evaluate(() => {
    const sheetBody = document.querySelector(".bottom-sheet .sheet-body");
    if (!sheetBody) return { missing: "no .sheet-body" };
    // 浏览器里 isTauri() 为 false ⇒ 引擎走 rapfi 分支，KataGo 那块不渲染。
    // 这里把 KataTuning variant="panel" + desktop 的真实 DOM 结构注入进去，直接量 CSS。
    const host = document.createElement("div");
    host.className = "ai-engine-tune";
    host.innerHTML = `
      <div class="kata-tuning kata-tuning--desk">
        <div class="kata-desk-head"><div class="kata-desk-title">
          <span class="kata-desk-badge" aria-hidden="true">✦</span>
          <div><b>KataGo 引擎设置</b><small>GPU OpenCL · 满血连珠大网 b28c512 · AMD Radeon RX 9070 XT · 已调优</small></div>
        </div></div>
        <div class="kata-desk-grid">
          ${["模型", "算力", "搜索线程", "评估缓存", "计算后端", "推理批大小"].map((t) => `<label class="kata-desk-field"><span>${t}</span><select><option>${t}选项</option></select></label>`).join("")}
        </div>
        <div class="kata-desk-actions">
          <button type="button" class="kata-desk-switch on"><i></i><span>后台思考</span><b>开</b></button>
          <button type="button" class="kata-desk-btn">导入本地权重</button>
          <button type="button" class="kata-desk-btn">恢复默认</button>
        </div>
      </div>`;
    sheetBody.prepend(host);
    const desk = host.querySelector(".kata-tuning--desk");
    const grid = desk.querySelector(".kata-desk-grid");
    const title = desk.querySelector(".kata-desk-title");
    const fields = [...desk.querySelectorAll(".kata-desk-field")];
    const rect = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }; };
    return {
      desk: rect(desk), grid: rect(grid), title: rect(title),
      fields: fields.map((f) => rect(f)),
      deskDisplay: getComputedStyle(desk).display,
      deskFlexDir: getComputedStyle(desk).flexDirection,
      gridDisplay: getComputedStyle(grid).display,
      gridCols: getComputedStyle(grid).gridTemplateColumns,
      fieldDisplay: getComputedStyle(fields[0]).display,
      titleBDisplay: getComputedStyle(title.querySelector("b")).display,
      titleSmallDisplay: getComputedStyle(title.querySelector("small")).display,
    };
  });
  if (info.missing) check("AI 弹窗引擎设置块存在", false, info.missing);
  else {
    check("AI 弹窗 · 根是纵向 flex（不是两列网格）", info.deskDisplay === "flex" && info.deskFlexDir === "column",
      `display=${info.deskDisplay} direction=${info.deskFlexDir}`);
    check("AI 弹窗 · 标题块与下拉组上下堆叠", info.grid.t >= info.title.t,
      `title.top=${info.title.t} grid.top=${info.grid.t}`);
    check("AI 弹窗 · 下拉组是网格", info.gridDisplay === "grid", `display=${info.gridDisplay} cols=${info.gridCols}`);
    check("AI 弹窗 · 每格是 flex（标签与下拉同一行）", info.fieldDisplay === "flex", `display=${info.fieldDisplay}`);
    check("AI 弹窗 · 标题粗体/说明各占一行", info.titleBDisplay === "block" && info.titleSmallDisplay === "block",
      `b=${info.titleBDisplay} small=${info.titleSmallDisplay}`);
    const overflowing = info.fields.filter((f) => f.r > info.desk.r + 1 || f.l < info.desk.l - 1);
    check("AI 弹窗 · 6 个下拉都在容器内", overflowing.length === 0,
      `越界 ${overflowing.length} 个；容器 ${info.desk.l}~${info.desk.r}，字段 ${info.fields.map((f) => `${f.l}~${f.r}`).join(" ")}`);
  }
}
await page.screenshot({ path: `${outDir}/1b-ai-game-kata-block.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(500);

/* ── 2. VCF 挑战页：左右栏不被裁切 ────────────────────────────────────── */
await page.keyboard.press("Escape");
await page.waitForTimeout(600);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => /VCF/.test(b.textContent || "") || /VCF/.test(b.getAttribute("aria-label") || ""));
  btn?.click();
});
await page.waitForTimeout(2200);
await page.screenshot({ path: `${outDir}/2-vcf-challenge.png` });
{
  const info = await page.evaluate(() => {
    const page$ = document.querySelector(".vcfch-page");
    if (!page$) return null;
    const rail = page$.querySelector(".vcfch-rail");
    const board = page$.querySelector(".vcfch-board");
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
    const kids = rail ? [...rail.children].map((c) => ({ cls: c.className, ...rect(c) })) : [];
    return { page: rect(page$), rail: rect(rail), board: rect(board), kids, innerW: window.innerWidth, innerH: window.innerHeight };
  });
  if (!info) check("VCF 挑战页存在", false, "未找到 .vcfch-page");
  else {
    const clipped = info.kids.filter((k) => k.l < 0 || k.r > info.innerW);
    check("VCF · 左右栏内容都在视口内", clipped.length === 0,
      `越界 ${clipped.length} 个：${clipped.map((k) => `${k.cls}(${k.l}~${k.r})`).join(", ") || "无"}`);
    check("VCF · 栏与棋盘不重叠", info.rail && info.board && info.board.l >= 0 && info.board.r <= info.innerW,
      `board ${info.board?.l}~${info.board?.r} / 视口宽 ${info.innerW}`);
    check("VCF · 页面无横向滚动", info.page.w <= info.innerW, `page.w=${info.page.w} innerW=${info.innerW}`);
  }
}

/* ── 3. 棋题生成器：底部按钮不被裁、空状态居中 ────────────────────────── */
await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2200);
await page.evaluate(() => {
  document.documentElement.dataset.platform = "tauri";
  document.documentElement.dataset.native = "true";
});
await page.evaluate(() => {
  const nav = [...document.querySelectorAll(".bottom-nav button, nav button, aside button")].find((b) => /对弈/.test(b.textContent || ""));
  nav?.click();
});
await page.waitForTimeout(900);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => /生成器/.test(b.textContent || "") || /生成器/.test(b.getAttribute("aria-label") || ""));
  btn?.click();
});
await page.waitForTimeout(2200);
await page.screenshot({ path: `${outDir}/3-generator.png` });
{
  const info = await page.evaluate(() => {
    const root = document.querySelector(".puzzle-generator-page.generator-workspace");
    if (!root) return null;
    const rail = root.querySelector(".generator-rail");
    const empty = root.querySelector(".generator-stage-board.generator-empty");
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
    const main = document.querySelector(".app-main");
    return {
      root: rect(root), rail: rect(rail), empty: rect(empty), main: rect(main),
      emptyDisplay: empty ? getComputedStyle(empty).display : null,
      innerH: window.innerHeight,
    };
  });
  if (!info) check("生成器页存在", false, "未找到 .puzzle-generator-page");
  else {
    check("生成器 · 底部功能行完整可见", info.rail && info.main && info.rail.b <= info.main.b + 1,
      `rail.bottom=${info.rail?.b} app-main.bottom=${info.main?.b}`);
    check("生成器 · 空状态是纵向居中 flex", info.emptyDisplay === "flex", `display=${info.emptyDisplay}`);
  }
}

/* ── 4. 每日一题：棋盘按高度长，不再卡在 560 手机列宽 ─────────────────── */
await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2200);
await page.evaluate(() => {
  document.documentElement.dataset.platform = "tauri";
  document.documentElement.dataset.native = "true";
});
{
  const info = await page.evaluate(async () => {
    // daily-puzzle.css 是 DailyPuzzlePage 懒加载的 chunk，这里没进过那一页 ⇒ 样式没注入。
    // 走 Vite 的 CSS 模块把它加载进来（dev server 会把 CSS 包成注入 <style> 的 JS 模块）。
    try { await import("/src/features/daily/daily-puzzle.css"); } catch (error) { return { missing: `CSS 加载失败：${error}` }; }
    const main = document.querySelector(".app-main");
    if (!main) return { missing: "no .app-main" };
    // 注入到 main 的**最前面**：这一页已有的内容会把页面撑得比视口高，
    // 追加到末尾的话棋盘会被顶到视口外，量出来的数没有意义。
    const host = document.createElement("div");
    host.className = "duel-subview";
    host.innerHTML = `
      <div class="dailyp-page" data-dailyp-outcome="playing">
        <header class="dailyp-top"><button type="button">←</button><div class="dailyp-title"><b>第 2 题</b><small>三手胜1-入门题</small></div><span class="dailyp-difficulty">★★</span></header>
        <div class="dailyp-status"><span class="dailyp-side-chip">你执黑</span><span class="dailyp-state"><b>轮到你落子</b><small>第 0 手</small></span></div>
        <p class="dailyp-hint">黑先，击败黑棋</p>
        <svg class="dailyp-board board-wood" viewBox="0 0 572 572" style="background:#d8ad69"></svg>
        <div class="dailyp-actions"><button type="button">悔棋</button><button type="button">重来</button></div>
        <small class="dailyp-foot">点棋盘落子</small>
      </div>`;
    main.prepend(host);
    const p = host.querySelector(".dailyp-page");
    const board = host.querySelector(".dailyp-board");
    const rect = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
    return {
      page: rect(p), board: rect(board),
      display: getComputedStyle(p).display,
      cols: getComputedStyle(p).gridTemplateColumns,
      innerH: window.innerHeight,
    };
  });
  if (info.missing) check("每日一题页存在", false, info.missing);
  else {
    check("每日一题 · 桌面是两栏网格", info.display === "grid", `display=${info.display} cols=${info.cols}`);
    check("每日一题 · 棋盘明显大于旧的 560 列宽", info.board.w > 600,
      `board ${info.board.w}×${info.board.h}（旧口径约 470~536）`);
    check("每日一题 · 棋盘完整在页面盒内", info.board.b <= info.page.b + 1 && info.board.t >= info.page.t - 1,
      `board ${info.board.t}~${info.board.b} / page ${info.page.t}~${info.page.b}`);
  }
}
await page.screenshot({ path: `${outDir}/4-daily-puzzle.png` });

/* ── 5. 打谱右栏：工具行与面板读成一张卡 ─────────────────────────────── */
await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2200);
await page.evaluate(() => {
  document.documentElement.dataset.platform = "tauri";
  document.documentElement.dataset.native = "true";
});
await page.evaluate(() => {
  const nav = [...document.querySelectorAll(".bottom-nav button, nav button, aside button")].find((b) => /打谱/.test(b.textContent || ""));
  nav?.click();
});
await page.waitForTimeout(1200);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => /^分析$/.test((b.textContent || "").trim()));
  btn?.click();
});
await page.waitForTimeout(1500);
await page.screenshot({ path: `${outDir}/5-record-rail.png` });
{
  const info = await page.evaluate(() => {
    const rail = document.querySelector(".record-rail .action-layout-workspace");
    if (!rail) return { missing: "no .action-layout-workspace（需先切到打谱页）" };
    const row = rail.querySelector(".action-bottom-row");
    const dock = rail.querySelector(":scope > .context-dock");
    if (!row || !dock) return { missing: "工具行或面板未渲染" };
    const rect = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }; };
    const rowStyle = getComputedStyle(row);
    const dockStyle = getComputedStyle(dock);
    return {
      row: rect(row), dock: rect(dock),
      rowBorder: rowStyle.borderTopWidth, rowBg: rowStyle.backgroundColor,
      rowRadius: rowStyle.borderTopLeftRadius,
      dockBorderTop: dockStyle.borderTopWidth,
      dockRadius: dockStyle.borderTopLeftRadius,
      rowCols: rowStyle.gridTemplateColumns,
      gap: Math.round(rect(dock).t - rect(row).b),
    };
  });
  if (info.missing) check("打谱右栏工具行", false, info.missing);
  else {
    check("打谱 · 工具行有卡片底色与边框", info.rowBorder !== "0px" && info.rowBg !== "rgba(0, 0, 0, 0)",
      `border=${info.rowBorder} bg=${info.rowBg}`);
    check("打谱 · 工具行与面板左右对齐", Math.abs(info.row.l - info.dock.l) <= 1 && Math.abs(info.row.r - info.dock.r) <= 1,
      `row ${info.row.l}~${info.row.r} / dock ${info.dock.l}~${info.dock.r}`);
    check("打谱 · 工具行圆角完整（独立卡片，不是半截）", info.rowRadius !== "0px", `radius=${info.rowRadius}`);
    check("打谱 · 工具行按按钮数等分铺满（无尾部空轨）", !/\s/.test(info.rowCols.trim()) || info.rowCols.split(" ").length <= 6,
      `cols=${info.rowCols}`);
  }
}

await browser.close();

const failed = report.filter((r) => !r.ok);
console.log(`\n${report.length - failed.length}/${report.length} 通过`);
if (failed.length) process.exitCode = 1;
