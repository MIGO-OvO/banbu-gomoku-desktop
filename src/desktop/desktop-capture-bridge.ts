import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "../platform/runtime";
import type { BoardRoi } from "../image-recognition";
import type { MonitorFrame, MonitorResult } from "./window-monitor-worker";

export interface CaptureWindowInfo {
  hwnd: number;
  pid: number;
  title: string;
  width: number;
  height: number;
  minimized: boolean;
}

export interface CapturedImageResult {
  dataUrl: string;
  width: number;
  height: number;
}

export function captureIsElevated() {
  return invoke<boolean>("capture_is_elevated");
}

interface CaptureOsdFrame {
  hwnd: number;
  pid: number;
  size: [number, number];
  grid: [number, number, number, number] | null;
  point: [number, number] | null;
  status: string;
  analysis: string;
  engine: string;
  budget?: [string, string];
}

// 同一时刻只提交一次原生更新，停止监控后不让前一帧重新打开浮层。
let pendingOsd = Promise.resolve();
export function setCaptureOsd(frame: CaptureOsdFrame | null) {
  const next = pendingOsd.then(() => invoke<void>("capture_osd", { frame }));
  pendingOsd = next.catch(() => {});
  return next;
}

export async function listCaptureWindows(): Promise<CaptureWindowInfo[]> {
  if (!isTauri()) return [];
  try {
    return await invoke<CaptureWindowInfo[]>("capture_list_windows");
  } catch {
    return [];
  }
}

export async function captureWindowImage(hwnd: number): Promise<CapturedImageResult> {
  return invoke<CapturedImageResult>("capture_window_image", { hwnd });
}

export function monitorWindow(
  { hwnd, pid, title }: CaptureWindowInfo,
  roi: BoardRoi | null,
  onFrame: (file: File, result: MonitorResult) => void,
  onPause: (paused: boolean) => void,
  onStop: (message: string) => void,
) {
  const worker = new Worker(new URL("./window-monitor-worker.ts", import.meta.url), { type: "module" });
  let stopped = false;
  let timer: number;
  let previous: string | undefined;
  let region: number[] | undefined;
  const yanyun = /燕云十六声|燕雲十六聲|Where Winds Meet/i.test(title);

  const read = async () => {
    const started = performance.now();
    // 单帧在途，按抓帧起点计时，慢帧不排队。
    const schedule = (interval: number) => {
      timer = window.setTimeout(read, Math.max(32, interval - (performance.now() - started)));
    };
    try {
      const response = await invoke<ArrayBuffer | number[] | false | null>("capture_window_image", {
        hwnd, monitor: { pid, previous, region },
      });
      if (stopped) return;
      if (!response) {
        onPause(response === null);
        return schedule(response === null ? 500 : 150);
      }
      // Tauri 的 postMessage 通道会把二进制响应转成数字数组。
      const frame = Array.isArray(response) ? Uint8Array.from(response).buffer : response;
      // 前 8 字节是帧指纹，随后是完整 BMP，宽高位于 BMP 头的 18、22 字节处。
      const header = new DataView(frame);
      previous = header.getBigUint64(0, true).toString();
      const width = header.getInt32(8 + 18, true), height = header.getInt32(8 + 22, true);
      const file = new File([new Uint8Array(frame, 8)], "window.bmp", { type: "image/bmp" });
      worker.onmessage = ({ data }: MessageEvent<MonitorResult | { retry: true }>) => {
        if (stopped) return;
        if ("retry" in data) {
          // 复核时即使画面完全静止，也需要第二帧。
          previous = undefined;
          return schedule(100);
        }
        const result = "result" in data ? data.result : null;
        const lostGrid = region && !result;
        region = undefined;
        if (result?.grid && result.gridCanvas) {
          const { originX, originY, spacingX, spacingY } = result.grid;
          const sx = width / result.gridCanvas.width, sy = height / result.gridCanvas.height;
          region = [
            Math.max(0, Math.floor((originX - spacingX / 2) * sx)),
            Math.max(0, Math.floor((originY - spacingY / 2) * sy)),
            Math.min(width, Math.ceil((originX + 14.5 * spacingX) * sx)),
            Math.min(height, Math.ceil((originY + 14.5 * spacingY) * sy)),
          ];
        }
        // 窗口重绘可能夹一帧黑屏。先重新抓一次，避免来回切换规则和模型。
        if (lostGrid) {
          previous = undefined;
          return schedule(150);
        }
        onPause(false);
        onFrame(file, data);
        schedule(150);
      };
      worker.postMessage({ file, width, height, roi, yanyun } satisfies MonitorFrame);
    } catch (error) {
      if (!stopped) onStop(error instanceof Error ? error.message : String(error));
    }
  };
  worker.onerror = () => onStop("识盘任务中断，请重新开始监控。");
  void read();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    worker.terminate();
  };
}

export async function captureScreenImage(): Promise<CapturedImageResult> {
  return invoke<CapturedImageResult>("capture_screen_image");
}

export async function setDesktopWindowTopmost(topmost: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    await getCurrentWindow().setAlwaysOnTop(topmost);
    return true;
  } catch {
    return false;
  }
}

export async function dataUrlToImageFile(dataUrl: string, name: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], name, { type: blob.type || "image/bmp" });
}
