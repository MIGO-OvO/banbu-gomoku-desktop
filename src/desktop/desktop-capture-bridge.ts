import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "../platform/runtime";

export interface CaptureWindowInfo {
  hwnd: number;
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
