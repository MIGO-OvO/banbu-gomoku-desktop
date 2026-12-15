import { isTauri } from "./runtime";

export interface DesktopUpdateProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface DesktopUpdateCheckResult {
  supported: boolean;
  available: boolean;
  currentVersion: string;
  version?: string;
  date?: string;
  notes?: string;
  install?: (onProgress?: (progress: DesktopUpdateProgress) => void) => Promise<void>;
}

/**
 * Checks GitHub Releases `latest.json` using `tauri-plugin-updater` and
 * verifies Minisign signatures automatically before installation & relaunch.
 */
export const checkDesktopUpdate = async (currentVersion: string): Promise<DesktopUpdateCheckResult> => {
  if (!isTauri()) {
    return { supported: false, available: false, currentVersion };
  }
  const { check } = await import("@tauri-apps/plugin-updater");
  const { relaunch } = await import("@tauri-apps/plugin-process");
  const { stopNativeKataGo } = await import("../features/ai/native-engine");

  const update = await check({ timeout: 15_000 });
  if (!update) {
    return { supported: true, available: false, currentVersion };
  }

  return {
    supported: true,
    available: true,
    currentVersion: update.currentVersion || currentVersion,
    version: update.version,
    date: update.date,
    notes: update.body,
    install: async (onProgress) => {
      let downloadedBytes = 0;
      let totalBytes = 0;
      await stopNativeKataGo("updater:install");
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          onProgress?.({ downloadedBytes: 0, totalBytes, percent: 0 });
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          const percent = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
          onProgress?.({ downloadedBytes, totalBytes, percent });
        } else if (event.event === "Finished") {
          onProgress?.({ downloadedBytes: totalBytes || downloadedBytes, totalBytes, percent: 100 });
        }
      });
      await relaunch();
    },
  };
};
