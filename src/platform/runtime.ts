import { Capacitor } from "@capacitor/core";

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: unknown;
}

export const isTauri = (): boolean => {
  if (typeof window === "undefined") return false;
  return Boolean((window as TauriWindow).__TAURI_INTERNALS__);
};

export const isCapacitor = (): boolean => {
  try {
    return Boolean(Capacitor.isNativePlatform?.());
  } catch {
    return false;
  }
};

/** True when running inside a native container (either Tauri Desktop or Capacitor Android/iOS). */
export const isNativePlatform = (): boolean => isTauri() || isCapacitor();

export const platformLabel = (): string => {
  if (isTauri()) return "Windows 桌面版 (Tauri)";
  if (isCapacitor()) return "安卓原生 (Capacitor)";
  return "网页版";
};
