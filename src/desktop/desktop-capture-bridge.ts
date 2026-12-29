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
  { hwnd, pid }: CaptureWindowInfo,
  roi: BoardRoi | null,
  onFrame: (file: File, result: MonitorResult) => void,
  onPause: (paused: boolean) => void,
  onStop: (message: string) => void,
) {
  const worker = new Worker(new URL("./window-monitor-worker.ts", import.meta.url), { type: "module" });
  let stopped = false;
  let timer: number;
  let previous: string | undefined;

  const schedule = () => { timer = window.setTimeout(read, 400); };
  const read = async () => {
    try {
      const frame = await invoke<(CapturedImageResult & { frameId: string }) | null>("capture_window_image", {
        hwnd, monitor: { pid, previous },
      });
      if (stopped) return;
      onPause(!frame);
      if (!frame?.dataUrl) return schedule();
      const file = await dataUrlToImageFile(frame.dataUrl, "window.bmp");
      if (stopped) return;
      previous = frame.frameId;
      worker.onmessage = ({ data }: MessageEvent<MonitorResult>) => {
        if (stopped) return;
        onFrame(file, data);
        schedule();
      };
      worker.postMessage({ file, width: frame.width, height: frame.height, roi } satisfies MonitorFrame);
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
