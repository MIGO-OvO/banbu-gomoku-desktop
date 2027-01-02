// Run against npm run dev. Only native window IPC and engine progress are simulated.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const errors = [];
const url = process.env.BANBU_URL || "http://127.0.0.1:5193/";
const desktop = async (width, height, deviceScaleFactor) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor, serviceWorkers: "block" });
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      invoke: async cmd => {
        if (cmd === "capture_list_windows") return [{hwnd: 1, pid: 2, title: "测试窗口", width: 800, height: 600}];
        if (cmd === "plugin:window|start_dragging") window.dragCalls = (window.dragCalls || 0) + 1;
        return cmd.includes("listen") ? 1 : null;
      },
      transformCallback: () => 1, unregisterCallback() {}, convertFileSrc: path => path,
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
  await page.goto(width === 960 ? url : url + "?qa=1");
  if (width === 960) await page.locator(".desk-cap-dialog").waitFor();
  assert.equal(await page.locator(".first-run-dialog").count(), 0);
  await page.waitForSelector(".desk-sidebar");
  await page.addLocatorHandler(page.locator(".achievement-unlock-close"), button => button.click());
  await page.locator(".desk-cap-monitor:enabled").waitFor();
  await page.locator(".desk-cap-engines").waitFor();
  assert.equal(await page.locator(".desk-sidebar button").count(), 4);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".desk-cap-toolbar, .desk-cap-side, .desk-cap-settings, .desk-cap-body, .desktop-titlebar")]
    .filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().bottom > innerHeight + 1).map(el => el.className)), []);
  await page.mouse.click(width / 2, 18);
  assert.equal(await page.evaluate(() => window.dragCalls), 1);
  if (width === 960) {
    await page.locator(".desk-sidebar").getByText("设置").click();
    await page.locator(".settings-order-65").waitFor();
    assert.ok((await page.locator(".settings-order-65").boundingBox()).y < 180);
    assert.equal(await page.locator(".settings-page details:not([open])").count(), 0);
    await page.locator(".settings-order-65 summary").first().click();
    assert.equal(await page.locator(".settings-page details:not([open])").count(), 0);
  }
  await page.locator(".desk-sidebar").getByText("棋盘").click();
  return page;
};

async function checkBoard(page) {
  await page.waitForSelector(".board-hit");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const issues = await page.evaluate(() => {
    const failures = [];
    const board = document.querySelector("#board").getBoundingClientRect();
    const bar = document.querySelector(".moves-row, .duel-actions").getBoundingClientRect();
    if (board.width < 210 || Math.abs(board.width - board.height) > 1 || board.left < 0 ||
      board.right > innerWidth || board.top < 40 || board.bottom > bar.top + 1 || bar.bottom > innerHeight + 1) {
      failures.push({ board: board.toJSON(), bar: bar.toJSON() });
    }
    const cells = document.querySelectorAll(".board-hit");
    if (cells.length !== 225) failures.push(cells.length);
    for (const cell of cells) {
      const { x, y, width, height } = cell.getBoundingClientRect();
      if (document.elementFromPoint(x + width / 2, y + height / 2) !== cell) failures.push(cell.ariaLabel);
    }
    for (const label of ["A", "O", "1", "15"]) {
      const axes = [...document.querySelectorAll("#board text")].filter(t => t.textContent === label);
      if (axes.length < 2) failures.push(label);
      for (const axis of axes) {
        const r = axis.getBoundingClientRect();
        if (r.top < board.top || r.bottom > board.bottom || r.left < board.left || r.right > board.right) failures.push(label);
      }
    }
    for (const el of document.querySelectorAll("html, .app-main, .record-rail, .context-dock, .duel-info, .desktop-titlebar, .moves-row")) {
      if (el.scrollWidth > el.clientWidth + 1) failures.push([el.className, el.clientWidth, el.scrollWidth]);
    }
    return failures;
  });
  assert.deepEqual(issues, [], JSON.stringify(page.viewportSize()) + JSON.stringify(issues));
}

const action = (page, id) => page.locator(`[data-action-id="${id}"]`).first();
const cell = (page, name) => page.locator(`.board-hit[aria-label="${name}空位"]`);
const nav = async (page, text) => {
  if (text === "残局") return page.locator(".desktop-mode-tabs").getByText("做题").click();
  await page.locator(".desk-sidebar").getByText("更多").click();
  await page.locator(".desk-cmd-item").getByText(text === "图库" ? "打开棋谱与题库" : "打开人机对弈", {exact: true}).click();
};
const publish = (page, snapshot) => page.evaluate(async data =>
  (await import("/src/features/ai/engine-load-store.ts")).engineLoadStore.publish(data), snapshot);

async function startDuel(page) {
  await nav(page, "对弈");
  await page.locator('[data-duel-entry="ai"] .duel-entry-action').click();
  const setup = page.locator(".ai-game-setup");
  const advanced = setup.locator(".ai-advanced");
  assert.equal(await advanced.evaluate(el => el.open), false);
  await advanced.locator("summary").click();
  await advanced.locator(".ai-engine-tune").waitFor();
  await advanced.locator("summary").click();
  await setup.locator('[data-ai-rule="no-forbidden"]').click();
  await setup.locator(".ai-float-list button").first().click();
  await setup.locator(".ai-setup-difficulty-line button").first().click();
  await setup.locator(".ai-float-list button").filter({ hasText: "初级" }).click();
  await setup.getByText("执黑", { exact: true }).click();
  await setup.locator(".ai-start-button").click();
  await page.waitForSelector(".duel-board");
}

try {
  for (const [width, height, scale] of [[1024,760,1], [960,640,1.25], [820,608,1.25], [683,507,1.5], [640,720,1.5], [1366,768,1.5]]) {
    const page = await desktop(width, height, scale);
    await action(page, "analysis").click();
    await checkBoard(page);
    if (height <= 640) {
      const rail = page.locator(".context-dock");
      const before = await action(page, "analysis").boundingBox();
      assert.ok(await rail.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop; }) > 0);
      assert.deepEqual(await action(page, "analysis").boundingBox(), before);
      assert.equal(await page.locator(".app-main").evaluate(el => el.scrollTop), 0);
    }
    await nav(page, "残局");
    await page.waitForSelector(".desktop-puzzle-grid");
    await checkBoard(page);
    await startDuel(page);
    await checkBoard(page);
    if (width === 1024) {
      await publish(page, { phase: "starting", engine: "kata", percent: 28, label: "启动引擎" });
      await page.waitForSelector('[data-duel-load="starting"]');
      await publish(page, { phase: "tuning-opencl", engine: "kata", percent: 45, label: "调优 2/6" });
      await page.waitForSelector('[data-duel-load="tuning-opencl"]');
      assert.equal(await page.locator(".duel-info progress").getAttribute("value"), "45");
      await publish(page, { phase: "error", engine: "kata", percent: 45, label: "初始化超时" });
      await page.getByText("引擎启动失败", { exact: true }).first().waitFor();
      assert.equal(await page.locator(".duel-info progress").count(), 0);
      await publish(page, null);
      await cell(page, "H8").click();
      await page.waitForSelector('.board-hit[aria-label="H8已有棋子"]');
    }
    console.log("PASS research, puzzle and duel", width, height, scale);
    await page.close();
  }

  const page = await desktop(1024,760,1);
  for (const id of ["navStart", "navPrev", "navNext", "navEnd", "navUndo", "navRedo"]) assert.ok(await action(page,id).isDisabled());
  await cell(page, "H8").hover();
  assert.equal(await cell(page, "H8").getAttribute("data-preview"), "black");
  await cell(page, "H8").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  for (const pos of ["H9", "I9"]) await cell(page, pos).click();
  assert.equal(await page.locator(".last-move-ring.white").count(), 1);
  await action(page,"annotation").click();
  await cell(page,"G10").click();
  await page.locator(".desk-mode button").click();
  await action(page,"navPrev").click();
  assert.equal(await page.locator(".last-move-ring.black").count(), 1);
  await cell(page,"G8").click();
  await action(page,"tree").click();
  const route = page.locator(".tree-current-route");
  await route.getByText("当前 · G8").waitFor();
  await route.getByText("I9", { exact:true }).click();
  await page.waitForSelector('[data-board-mark="user"]');
  await action(page,"tree").click();
  await route.getByText("G8", { exact:true }).click();
  assert.equal(await page.locator('[data-board-mark="user"]').count(), 0);
  await action(page,"new").click();
  await page.locator(".draft-guard-backdrop").getByText("取消").click();
  await page.waitForSelector('.board-hit[aria-label="G8已有棋子"]');
  await action(page,"navDiscard").click();
  await page.getByText("继续编辑", {exact:true}).click();
  await page.waitForSelector('.board-hit[aria-label="G8已有棋子"]');
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "renju-note-library-v1") throw new DOMException("No space", "QuotaExceededError");
      return write.call(this, key, value);
    };
    window.restoreWrites = () => { Storage.prototype.setItem = write; };
  });
  for (const choice of ["保存草稿并切换", "另存为修改副本并切换"]) {
    await action(page,"new").click();
    await page.getByRole("button", { name: choice }).click();
    await page.locator(".draft-guard-backdrop").waitFor({ state: "hidden" });
    await page.waitForSelector('.board-hit[aria-label="G8已有棋子"]');
    assert.ok(await action(page,"navUndo").isEnabled());
  }
  await page.evaluate(() => window.restoreWrites());
  await action(page,"new").click();
  await page.getByRole("button", { name: "另存为修改副本并切换" }).click();
  await cell(page,"G8").waitFor();
  const copy = await page.evaluate(() => JSON.parse(localStorage.getItem("renju-note-library-v1"))
    .find(doc => doc.metadata.title.endsWith("修改副本")));
  assert.ok(Object.values(copy.nodes).some(node => node.children.length === 2));
  assert.ok(Object.values(copy.nodes).some(node => node.marks.length > 0));
  console.log("PASS keyboard, branches, annotation and draft guards");
  await page.close();

  const puzzle = await desktop(1024,760,1);
  await nav(puzzle,"残局");
  await cell(puzzle,"F7").click();
  await puzzle.locator(".desktop-card-status").filter({hasText:"白方应 E7"}).waitFor();
  assert.equal(await puzzle.locator(".desktop-move-chip").count(),2);
  await puzzle.getByRole("button",{name:"悔棋",exact:true}).click();
  await cell(puzzle,"F7").waitFor();
  assert.equal(await puzzle.locator(".renlib-variation").count(), 0);
  await nav(puzzle,"图库");
  const search = puzzle.locator(".library-search input");
  await search.fill("xyz-no-such-game");
  await puzzle.getByText(/没有匹配结果/).waitFor();
  assert.equal(await puzzle.locator(".library-folder-section").count(),0);
  await puzzle.locator(".library-search-summary button").click();
  assert.equal(await search.inputValue(),"");
  await search.fill("九天指南");
  await puzzle.locator(".native-record-entry").waitFor();
  assert.equal(await puzzle.locator(".library-folder-section").count(),1);
  await puzzle.locator(".native-record-entry").press("Enter");
  await puzzle.locator(".unified-status").filter({hasText:"九天指南"}).waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS puzzle feedback, undo, search and built-in database");
} finally {
  await browser.close();
}
