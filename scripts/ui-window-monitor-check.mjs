// Run after npm run build:desktop. Only native IPC is simulated.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
page.setDefaultTimeout(10000);
const dialog = page.locator(".desk-cap-dialog");
const click = name => dialog.getByRole("button", { name, exact: true }).click();
const expectText = text => dialog.getByText(text).first().waitFor();
const change = frame => page.evaluate(value => { window.frame = value; }, frame);
const reads = () => page.evaluate(() => window.reads);

try {
  await page.addInitScript(() => {
    localStorage.setItem("banbu-ai-engine-choice-v1", "strong");
    window.reads = 0;
    window.frame = "empty";
    window.searches = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.type === "analyze" && message.monitor) window.searches.push(message);
      return post.call(this, message, ...args);
    };
    const ids = new Map();
    const bitmap = (canvas, id) => {
      const { width, height } = canvas;
      const rgba = canvas.getContext("2d").getImageData(0, 0, width, height).data;
      const stride = (width * 3 + 3) & ~3;
      const bytes = new Uint8Array(8 + 54 + stride * height);
      const header = new DataView(bytes.buffer, 8);
      new DataView(bytes.buffer).setBigUint64(0, BigInt(id), true);
      bytes.set([66, 77], 8);
      for (const [offset, value] of [[2, bytes.length - 8], [10, 54], [14, 40], [18, width], [22, height]]) {
        header.setUint32(offset, value, true);
      }
      header.setUint16(26, 1, true);
      header.setUint16(28, 24, true);
      for (let y = 0; y < height; y++) {
        let dest = 62 + (height - 1 - y) * stride;
        for (let src = y * width * 4; src < (y + 1) * width * 4; src += 4) {
          bytes[dest++] = rgba[src + 2];
          bytes[dest++] = rgba[src + 1];
          bytes[dest++] = rgba[src];
        }
      }
      return bytes.buffer;
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 1, unregisterCallback() {}, convertFileSrc: path => path,
      invoke: async (cmd, args) => {
        if (cmd === "capture_is_elevated") return true;
        if (cmd === "capture_osd") { window.osd = args.frame; return; }
        if (cmd === "capture_list_windows") return [1, 2].map(hwnd =>
          ({ hwnd, pid: hwnd * 10, title: hwnd === 1 ? "燕云十六声" : "棋局 2", width: 960, height: 660, minimized: false }));
        if (cmd !== "capture_window_image") return cmd.includes("listen") ? 1 : null;
        if (args.monitor.pid !== args.hwnd * 10) throw "目标窗口不匹配";
        window.reads++;
        const frameId = window.frame;
        if (frameId === "hover-blink") window.frame = "hover-glow";
        if (frameId === "closed") throw "目标窗口已关闭";
        if (frameId === "hidden") return null;
        if (!ids.has(frameId)) ids.set(frameId, String(ids.size + 1));
        const id = ids.get(frameId);
        if (id === args.monitor.previous) return false;
        if (window.samples?.[frameId]) return bitmap(window.samples[frameId], id);
        const canvas = document.createElement("canvas");
        canvas.width = 960;
        canvas.height = 660;
        const ctx = canvas.getContext("2d");
        const hover = frameId.startsWith("hover");
        ctx.fillStyle = hover ? "#232426" : "#eeeeee";
        ctx.fillRect(0, 0, 960, 660);
        if (frameId !== "blank") {
          ctx.translate(frameId === "moved" || frameId === "hover-moved" ? 304 : 64, 50);
          ctx.fillStyle = hover ? "#45464a" : "#e6b973";
          ctx.fillRect(-30, -30, 620, 620);
          ctx.strokeStyle = hover ? "#888" : "#41301f";
          ctx.lineWidth = 2;
          for (let i = 0; i < 15 && frameId !== "hover-menu"; i++) {
            ctx.beginPath();
            ctx.moveTo(i * 40, 0); ctx.lineTo(i * 40, 560);
            ctx.moveTo(0, i * 40); ctx.lineTo(560, i * 40);
            ctx.stroke();
          }
          const stone = (x, y, color) => {
            ctx.beginPath();
            ctx.arc(x * 40, y * 40, 17, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill(); ctx.stroke();
          };
          if (hover) {
            const [col, row] = frameId === "hover1" ? [5, 7] : [8, 10];
            ctx.strokeStyle = "#fff";
            ctx.lineWidth = 3;
            ctx.strokeRect(0, 0, 560, 560);
            ctx.lineWidth = 6;
            ctx.beginPath();
            ctx.moveTo(col * 40, 0); ctx.lineTo(col * 40, 560);
            ctx.moveTo(0, row * 40); ctx.lineTo(560, row * 40);
            ctx.stroke();
            ctx.fillStyle = "#fff";
            for (const [x, y] of [[col, row], [3, 3], [11, 11]]) {
              ctx.beginPath(); ctx.arc(x * 40, y * 40, 5, 0, Math.PI * 2); ctx.fill();
            }
            ctx.lineWidth = 1;
            if (frameId.startsWith("hover-zone")) {
              // 开局时限区外压暗，中央保留高亮边框和可落点标记。
              ctx.fillStyle = "rgba(0,0,0,.55)";
              ctx.beginPath(); ctx.rect(-20, -20, 600, 600); ctx.rect(220, 220, 120, 120); ctx.fill("evenodd");
              ctx.strokeStyle = "#ffe8aa"; ctx.strokeRect(220, 220, 120, 120);
              for (let x = 6; x <= 8; x++) for (let y = 6; y <= 8; y++) {
                ctx.beginPath(); ctx.arc(x * 40, y * 40, 12, 0, Math.PI * 2);
                ctx.fillStyle = "#e0bd79"; ctx.fill();
              }
              stone(7, 7, "#111");
              if (frameId === "hover-zone-pair") stone(8, 6, "#fff");
              return bitmap(canvas, id);
            }
            if (frameId === "hover-three") {
              stone(7, 7, "#111"); stone(8, 6, "#fff"); stone(6, 6, "#111");
              return bitmap(canvas, id);
            }
            if (frameId === "hover-fork") {
              for (const [x, y] of [[0, 0], [7, 7], [8, 6], [14, 14]]) stone(x, y, "#111");
              for (const [x, y] of [[4, 5], [6, 7], [7, 8]]) stone(x, y, "#fff");
              return bitmap(canvas, id);
            }
            stone(0, 0, "#111"); stone(14, 14, "#fff");
            if (frameId === "hover-play") stone(col, row, "#111");
            if (frameId === "hover-glow" || frameId === "hover-moved") {
              // H4 的末手光圈照亮黑子外沿，内圈依然是深黑色。
              const glow = ctx.createRadialGradient(280, 440, 0, 280, 440, 21);
              for (const [radius, color] of [[0, "#090909"], [0.4, "#111"], [0.56, "#303030"], [0.7, "#444"], [0.88, "#888"], [1, "#45464a"]]) {
                glow.addColorStop(radius, color);
              }
              ctx.fillStyle = glow;
              ctx.fillRect(259, 419, 42, 42);
            }
          }
          if (frameId !== "empty") stone(7, 7, "#111");
          if (hover || ["pair", "moved", "three", "four", "five"].includes(frameId)) stone(8, 6, "#fff");
          if (["three", "four", "five"].includes(frameId)) stone(6, 6, "#111");
          if (["four", "five"].includes(frameId)) stone(8, 8, "#fff");
          if (frameId === "five") stone(6, 8, "#111");
        }
        return bitmap(canvas, id);
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0] + "?qa=1");
  await expectText("管理员");
  await dialog.getByLabel("每手用时").selectOption("1000");
  assert.equal(await reads(), 0);
  await dialog.getByLabel("最大深度").selectOption("16");
  await dialog.getByLabel("选择目标窗口").selectOption("2");
  await click("开始监控");
  await expectText("空棋盘");
  await page.waitForFunction(() => window.searches.some(s => s.timeMs === 1000 && s.maxDepth === 16));
  await click("监控设置");
  await dialog.getByLabel("最大深度").selectOption("0");
  await dialog.getByLabel("每手用时").selectOption("2000");
  await click("返回研究盘");
  console.log("PASS dashboard search budgets and explicit capture start");
  await click("停止监控");
  await dialog.getByLabel("选择目标窗口").selectOption("1");
  await click("开始监控");
  await expectText("等待燕云十六声的五子棋棋盘");
  assert.equal(await dialog.locator(".desk-cap-board").count(), 0);
  await click("监控设置");
  await dialog.getByLabel("规则模式").selectOption("yanyun-swap3");
  await click("返回研究盘");
  await change("hover-zone");
  await expectText("黑 1 / 白 0 · 燕云十六声");
  await page.waitForFunction(() => window.osd?.point && window.osd.point.every((v, i) => Math.abs(v - [344, 330][i]) <= 41));
  await change("hover-zone-pair");
  await expectText("黑 1 / 白 1 · 燕云十六声");
  await page.waitForFunction(() => window.osd?.analysis.includes("黑方") && window.osd.point && window.osd.point.every((v, i) => Math.abs(v - [344, 330][i]) <= 41));
  await change("hover-three");
  await expectText("黑 2 / 白 1 · 燕云十六声");
  await page.waitForFunction(() => window.osd?.point === null && window.osd.analysis.includes("交换推荐度"));
  await click("监控设置");
  await dialog.getByLabel("规则模式").selectOption("auto");
  await click("返回研究盘");
  console.log("PASS opening zone with dimmed grid and bright markers");
  await change("hover1");
  await expectText("黑 2 / 白 2 · 燕云十六声");
  await expectText("黑方 · AI 推荐");
  await page.waitForFunction(() => window.osd?.point);
  const osd = await page.evaluate(() => window.osd);
  assert.deepEqual([osd.hwnd, osd.pid, ...osd.size], [1, 10, 960, 660]);
  assert.ok(osd.grid.every((v, i) => Math.abs(v - [64, 50, 624, 610][i]) <= 1));
  const [, col, row] = osd.analysis.match(/推荐 ([A-O])(\d+)/);
  assert.ok(Math.abs(osd.point[0] - (64 + (col.charCodeAt(0) - 65) * 40)) <= 1);
  assert.ok(Math.abs(osd.point[1] - (50 + (15 - Number(row)) * 40)) <= 1);
  await click("游戏浮层 OSD");
  await page.waitForFunction(() => window.osd === null);
  await click("游戏浮层 OSD");
  await page.waitForFunction(() => window.osd?.point);
  await click("原图");
  assert.equal(await dialog.locator(".desk-cap-overlay > g").count(), 0);
  await click("叠图");
  assert.ok(await dialog.locator(".desk-cap-side").evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  console.log("PASS OSD physical coordinates, toggle, preview and compact layout");
  const lastImage = await dialog.locator("img").getAttribute("src");
  const searches = await page.evaluate(() => window.searches.length);
  await change("hover2");
  await page.waitForFunction(old => document.querySelector(".desk-cap-dialog img").src !== old, lastImage);
  await expectText("黑 2 / 白 2 · 燕云十六声");
  assert.equal(await page.evaluate(() => window.searches.length), searches);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await change("hover-play");
  await expectText("黑 3 / 白 2 · 燕云十六声");
  await expectText("白方 · AI 推荐");
  await page.waitForFunction(() => window.osd?.analysis.startsWith("白方 · AI 推荐"));
  await page.evaluate(() => {
    delete document.visibilityState;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const requests = await page.evaluate(() => window.searches);
  assert.equal(requests.length, searches + 1);
  assert.equal(requests.at(-1).topN, 1);
  assert.deepEqual(requests.at(-1).moves, [
    { row: 0, col: 0, player: "black" }, { row: 7, col: 7, player: "black" },
    { row: 6, col: 8, player: "white" }, { row: 14, col: 14, player: "white" },
    { row: 10, col: 8, player: "black" },
  ]);
  console.log("PASS moving bright cross, real move at cursor and AI request count");
  await change("hover-glow");
  await dialog.locator('.desk-cap-board .board-hit[aria-label="H4已有棋子"]').waitFor();
  await expectText("白方 · AI 推荐");
  const glowSearches = await page.evaluate(() => window.searches.length);
  assert.deepEqual(await page.evaluate(() => window.searches.at(-1).moves[2]), { row: 11, col: 7, player: "black" });
  await change("hover-blink");
  await page.waitForFunction(count => window.reads >= count + 3, await reads());
  await expectText("黑 3 / 白 2");
  await change("hover-moved");
  await page.waitForFunction(() => {
    const origin = document.querySelector(".desk-cap-overlay > g")?.transform.baseVal.getItem(0).matrix.e;
    return Math.abs(origin - 304) <= 1 && Math.abs(window.osd?.grid?.[0] - 304) <= 1;
  });
  assert.equal(await page.evaluate(() => window.searches.length), glowSearches);
  await change("hover2");
  await expectText("黑 2 / 白 2");
  await change("hover-menu");
  await expectText("等待燕云十六声的五子棋棋盘");
  await page.waitForFunction(() => window.osd?.grid === null && window.osd.point === null);
  assert.equal(await dialog.locator(".desk-cap-recommendation").count(), 0);
  await change("hover-fork");
  await expectText("白方 · 活四 F9");
  await expectText("下一手可在 D11 / I6 成五");
  await page.waitForFunction(() => window.osd?.analysis === "白方 · 活四 F9 → D11 / I6");
  const fork = await page.evaluate(() => window.osd);
  assert.ok(fork.point.every((v, i) => Math.abs(v - [264, 290][i]) <= 1));
  assert.ok(await dialog.locator(".desk-cap-side").evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  await change("hover-glow");
  await expectText("黑 3 / 白 2");
  await expectText("白方 · AI 推荐");
  assert.equal(await dialog.getByText("下一手可在", { exact: false }).count(), 0);
  await click("停止监控");
  await page.waitForFunction(() => window.osd === null);
  await dialog.getByLabel("选择目标窗口").selectOption("2");
  await change("empty");
  await click("开始监控");
  await expectText("空棋盘");
  console.log("PASS Yanyun last-move halo, transient loss, alignment, undo, menu rejection and recovery");
  await change("one");
  await expectText("黑 1 / 白 0");
  await click("监控设置");
  const time = dialog.getByLabel("每手用时");
  const rule = dialog.getByLabel("规则模式");
  const originalTime = await time.inputValue();
  await click("云端");
  await dialog.getByLabel("服务器地址").waitFor();
  await click("Rapfi");
  await dialog.locator(".ikatago-tuning").waitFor({ state: "hidden" });
  const depth = dialog.getByLabel("最大深度");
  await depth.selectOption("16");
  await page.waitForFunction(() => window.searches.at(-1)?.maxDepth === 16);
  await depth.selectOption("0");
  await page.waitForFunction(() => window.searches.at(-1)?.maxDepth === 96);
  const newTime = originalTime === "1000" ? "2000" : "1000";
  await time.selectOption(newTime);
  await page.waitForFunction(ms => window.searches.at(-1)?.timeMs === ms, Number(newTime));
  await rule.selectOption("swap1");
  await expectText("换边阶段");
  await page.waitForFunction(() => window.osd?.point === null && window.osd.analysis.includes("换边"));
  await click("执黑");
  await expectText("等待黑方回合");
  await click("返回研究盘");
  await click("执黑 · 换边");
  await expectText("白方 · AI 推荐");
  await page.waitForFunction(() => window.osd?.engine.includes("Rapfi") && window.osd.point);
  assert.equal(await page.evaluate(() => window.searches.at(-1).rule), "freestyle");
  await click("监控设置");
  await rule.selectOption("renju-free");
  await page.waitForFunction(() => window.searches.at(-1)?.rule === "renju");
  await rule.selectOption("yanyun-swap3");
  await change("three");
  await expectText("交换推荐度");
  await page.waitForFunction(() => window.osd?.point === null && window.osd.analysis.includes("交换推荐度"));
  const swapSearch = await page.evaluate(() => window.searches.at(-1));
  assert.equal(swapSearch.player, "white");
  assert.equal(swapSearch.rule, "renju");
  assert.equal(swapSearch.moves.length, 3);
  await click("执黑");
  await expectText("等待黑方回合");
  await change("four");
  await expectText("黑方 · AI 推荐");
  await page.waitForFunction(() => window.osd?.point && !window.osd.analysis.includes("交换推荐度"));
  console.log("PASS Yanyun three-move swap evaluation, OSD, colour confirmation and resumption");
  await rule.selectOption("swap2");
  await change("three");
  await expectText("换边阶段");
  await click("再摆两子");
  await page.waitForFunction(() => window.searches.at(-1)?.rule === "standard" && window.searches.at(-1)?.moves.length === 3);
  await change("four");
  await expectText("黑 2 / 白 2");
  await change("five");
  await expectText("换边阶段");
  await page.waitForFunction(() => window.osd?.point === null && window.osd.analysis.includes("换边"));
  await click("执白");
  await expectText("白方 · AI 推荐");
  await click("恢复默认");
  await expectText("本局提示双方");
  await change("empty");
  await expectText("空棋盘");
  await change("three");
  await expectText("换边阶段");
  await dialog.getByRole("button", { name: "再摆两子" }).waitFor();
  await rule.selectOption("auto");
  await time.selectOption(originalTime);
  await page.keyboard.press("Escape");
  await dialog.locator(".desk-cap-board").waitFor();
  console.log("PASS live budgets, rule change, swaps, new-game reset and OSD source");
  for (const [frame, expected] of [
    ["one", "黑 1 / 白 0"], ["pair", "黑 1 / 白 1"], ["undo", "黑 1 / 白 0"],
    ["hidden", "等待窗口恢复"], ["blank", "未找到完整"], ["pair", "黑 1 / 白 1"],
  ]) {
    await change(frame);
    await expectText(expected);
    if (frame === "hidden") await page.waitForFunction(() => window.osd === null);
  }
  await change("moved");
  await page.waitForFunction(() => {
    const board = document.querySelector(".desk-cap-overlay");
    const stone = board.querySelector("circle")?.getBoundingClientRect();
    const rect = board.getBoundingClientRect();
    return stone && stone.x > rect.x + 0.58 * rect.width;
  });
  assert.equal(await dialog.locator('.desk-cap-board .board-hit[aria-label$="已有棋子"]').count(), 2);
  await expectText("黑方 · AI 推荐");
  await dialog.locator(".analysis-candidate-point.is-top1").waitFor();
  await click("停止并框选");
  const image = await dialog.locator("img").boundingBox();
  await page.mouse.move(image.x + image.width * 0.28, image.y + image.height * 0.03);
  await page.mouse.down();
  await page.mouse.move(image.x + image.width * 0.94, image.y + image.height * 0.97, { steps: 8 });
  await page.mouse.up();
  await click("开始监控");
  await expectText("正在监控框选区域");
  await expectText("黑 1 / 白 1");
  await click("停止监控");
  const count = await reads();
  await page.waitForTimeout(900);
  assert.equal(await reads(), count);
  await click("开始监控");
  await expectText("黑 1 / 白 1");
  await change("closed");
  await expectText("目标窗口已关闭");
  await page.waitForFunction(() => window.osd === null);
  await click("导入打谱研究");
  await click("确认导入研究盘");
  for (const coord of ["H8", "I9"]) await page.locator(`.board-hit[aria-label="${coord}已有棋子"]`).waitFor();
  await page.keyboard.press("Control+Shift+C");
  await dialog.getByLabel("选择目标窗口").selectOption("2");
  await change("hidden");
  await click("开始监控");
  await expectText("等待窗口恢复");
  await change("pair");
  await page.waitForFunction(() => window.osd?.point);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => window.osd === null);
  const afterClose = await reads();
  await page.waitForTimeout(900);
  assert.equal(await reads(), afterClose);
  // Optional local Yanyun screenshots in order: empty, 14 stones, black wins on F5, 49 stones.
  if (process.argv.length >= 5) {
    const samples = process.argv.slice(2).map(file => "data:image/png;base64," + readFileSync(file).toString("base64"));
    await page.evaluate(async urls => {
      window.samples = await Promise.all(urls.map(async dataUrl => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width; canvas.height = image.height;
        canvas.getContext("2d").drawImage(image, 0, 0);
        return canvas;
      }));
    }, samples);
    await page.locator(".desk-nav-item--capture").click();
    await dialog.getByLabel("选择目标窗口").selectOption("2");
    await change("0");
    await click("开始监控");
    await expectText("燕云十六声 · 空棋盘");
    await expectText("黑方 · AI 推荐");
    await change("1");
    await expectText("黑 7 / 白 7");
    await expectText("黑方 · AI 推荐");
    await change("2");
    await expectText("黑 14 / 白 13");
    await expectText("黑棋已连五");
    assert.equal(await dialog.locator(".analysis-candidate-point").count(), 0);
    if (samples[3]) {
      await change("3");
      await expectText("黑 25 / 白 24");
      const points = await dialog.locator('.desk-cap-overlay circle[r="0.44"]').evaluateAll(circles =>
        circles.map(c => String.fromCharCode(65 + Number(c.getAttribute("cx"))) + (15 - Number(c.getAttribute("cy"))) +
          (c.getAttribute("fill") === "#191916" ? "b" : "w")));
      const black = "J13 L12 G11 K11 F10 H10 I10 H9 G8 H8 K8 G7 H7 I7 J7 L7 D6 F6 I6 J6 M6 G5 H5 N5 H4".split(" ");
      const white = "I13 F12 J12 K12 H11 J11 E10 J10 G9 J9 L9 D8 I8 F7 K7 C6 H6 L6 E5 J5 G4 L4 O4 I3".split(" ");
      assert.deepEqual(points.sort(), [...black.map(p => p + "b"), ...white.map(p => p + "w")].sort());
      await expectText("白方 · 成五 J8");
      const text = await dialog.locator(".desk-cap-recommendation").innerText();
      console.log("PASS 49 stones", text);
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await page.locator('.board-hit[aria-label$="已有棋子"]').count(), 2);
    console.log("PASS Yanyun recognition, AI, terminal position and record restoration");
  }
  console.log("PASS window monitor and position import");
} catch (error) {
  console.error(await dialog.allTextContents());
  throw error;
} finally {
  await browser.close();
  await server.close();
}
