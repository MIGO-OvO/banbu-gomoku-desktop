// Run after npm run build:desktop. Only native IPC is simulated.
import assert from "node:assert/strict";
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
    window.reads = 0;
    window.frame = "empty";
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 1, unregisterCallback() {}, convertFileSrc: path => path,
      invoke: async (cmd, args) => {
        if (cmd === "capture_list_windows") return [1, 2].map(hwnd =>
          ({ hwnd, pid: hwnd * 10, title: "棋局 " + hwnd, width: 960, height: 660, minimized: false }));
        if (cmd !== "capture_window_image") return cmd.includes("listen") ? 1 : null;
        if (args.hwnd !== 2 || args.monitor.pid !== 20) throw "目标窗口不匹配";
        window.reads++;
        const frameId = window.frame;
        if (frameId === "closed") throw "目标窗口已关闭";
        if (frameId === "hidden") return null;
        if (frameId === args.monitor.previous) return { frameId, dataUrl: "" };
        const canvas = document.createElement("canvas");
        canvas.width = 960;
        canvas.height = 660;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#eeeeee";
        ctx.fillRect(0, 0, 960, 660);
        if (frameId !== "blank") {
          ctx.translate(frameId === "moved" ? 304 : 64, 50);
          ctx.fillStyle = "#e6b973";
          ctx.fillRect(-30, -30, 620, 620);
          ctx.strokeStyle = "#41301f";
          ctx.lineWidth = 2;
          for (let i = 0; i < 15; i++) {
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
          if (frameId !== "empty") stone(7, 7, "#111");
          if (frameId === "pair" || frameId === "moved") stone(8, 6, "#fff");
        }
        return { frameId, width: canvas.width, height: canvas.height, dataUrl: canvas.toDataURL() };
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0] + "?qa=1");
  await page.locator(".desk-nav-item--capture").click();
  await dialog.getByLabel("选择目标窗口").selectOption("2");
  await click("开始监控");
  await expectText("空棋盘");
  for (const [frame, expected] of [
    ["one", "黑 1 / 白 0"], ["pair", "黑 1 / 白 1"], ["undo", "黑 1 / 白 0"],
    ["hidden", "等待窗口恢复"], ["blank", "未找到完整"], ["pair", "黑 1 / 白 1"],
  ]) {
    await change(frame);
    await expectText(expected);
  }
  await change("moved");
  await page.waitForFunction(() => {
    const board = document.querySelector(".desk-cap-overlay");
    const stone = board.querySelector("circle")?.getBoundingClientRect();
    const rect = board.getBoundingClientRect();
    return stone && stone.x > rect.x + 0.58 * rect.width;
  });
  assert.equal(await dialog.locator(".desk-cap-board circle").count(), 2);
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
  await click("导入打谱研究");
  await click("确认导入研究盘");
  for (const coord of ["H8", "I9"]) await page.locator(`.board-hit[aria-label="${coord}已有棋子"]`).waitFor();
  await page.keyboard.press("Control+Shift+C");
  await dialog.getByLabel("选择目标窗口").selectOption("2");
  await change("hidden");
  await click("开始监控");
  await expectText("等待窗口恢复");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  const afterClose = await reads();
  await page.waitForTimeout(900);
  assert.equal(await reads(), afterClose);
  console.log("PASS window monitor and position import");
} catch (error) {
  console.error(await dialog.allTextContents());
  throw error;
} finally {
  await browser.close();
  await server.close();
}
