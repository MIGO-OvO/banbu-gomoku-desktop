import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "../platform/runtime";
import { tauriImportKataModel } from "../platform/tauri-engine-bridge";
import { refreshNativeKataGoProbe } from "../features/ai/native-engine";
import { restartKataEngine } from "../features/ai/kata-settings";

interface DesktopEnhancementsOptions {
  onImportRecordFiles: (files: File[]) => void;
  onImportImageFile?: (file: File) => void;
  onToggleAnalysis?: () => void;
  canToggleAnalysis?: () => boolean;
  onUndoMove?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenCapture?: () => void;
  onToast?: (message: string) => void;
}

const RECORD_EXTENSIONS = new Set(["sgf", "fgf", "renju", "json", "pos", "txt", "ren", "renjs", "wzq", "lib", "db", "dp", "zip"]);
const IMAGE_EXTENSIONS: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  bmp: "image/bmp",
  gif: "image/gif",
};
const MODEL_SUFFIXES = [".bin.gz", ".txt.gz", ".bin"];

const extOf = (path: string) => {
  const lower = path.toLowerCase();
  if (lower.endsWith(".bin.gz") || lower.endsWith(".txt.gz")) return "model";
  const dot = lower.lastIndexOf(".");
  return dot >= 0 ? lower.slice(dot + 1) : "";
};

export function useDesktopEnhancements(options: DesktopEnhancementsOptions) {
  const optRef = useRef(options);
  optRef.current = options;

  // Global desktop keyboard shortcuts: F11 fullscreen, Ctrl+K command palette,
  // Ctrl+Shift+C capture, A toggle analysis (avoids Space conflict with review playback), Ctrl+Z undo.
  useEffect(() => {
    if (!isTauri()) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = Boolean(
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable),
      );
      if (event.key === "F11") {
        event.preventDefault();
        void (async () => {
          const win = getCurrentWindow();
          const full = await win.isFullscreen();
          await win.setFullscreen(!full);
        })();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !event.altKey) {
        event.preventDefault();
        optRef.current.onOpenCommandPalette?.();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "c" && !event.altKey) {
        if (editing) return;
        event.preventDefault();
        optRef.current.onOpenCapture?.();
        return;
      }
      if (editing) return;
      if (event.code === "KeyA" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
        const interactive = Boolean(
          target?.closest("button, a, summary, [role='button'], [role='tab'], [role='menuitem'], [role='slider']"),
        );
        const modalOpen = Boolean(document.querySelector("[aria-modal='true']"));
        const allowed = optRef.current.canToggleAnalysis ? optRef.current.canToggleAnalysis() : true;
        if (interactive || modalOpen || !allowed) return;
        event.preventDefault();
        optRef.current.onToggleAnalysis?.();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        optRef.current.onUndoMove?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Native Tauri drag-and-drop for game records (.sgf/.lib/.renju/...) and KataGo models (.bin.gz)
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void getCurrentWindow()
      .onDragDropEvent(async (event) => {
        if (disposed || event.payload.type !== "drop") return;
        const paths = event.payload.paths;
        if (!paths.length) return;

        const recordFiles: File[] = [];
        let importedModelName: string | null = null;

        for (const filePath of paths) {
          const lower = filePath.toLowerCase();
          if (MODEL_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
            try {
              const entry = await tauriImportKataModel(filePath);
              importedModelName = entry.name;
            } catch (err) {
              optRef.current.onToast?.(`导入模型失败：${err instanceof Error ? err.message : String(err)}`);
            }
            continue;
          }
          const ext = extOf(filePath);
          if (IMAGE_EXTENSIONS[ext] && optRef.current.onImportImageFile) {
            try {
              const payload = await invoke<{ name: string; bytes: number[] }>("read_local_file_bytes", { path: filePath });
              const imageFile = new File([new Uint8Array(payload.bytes)], payload.name, { type: IMAGE_EXTENSIONS[ext] });
              optRef.current.onImportImageFile(imageFile);
            } catch (err) {
              optRef.current.onToast?.(`读取拖入图片失败：${err instanceof Error ? err.message : String(err)}`);
            }
            continue;
          }
          if (!RECORD_EXTENSIONS.has(ext)) continue;
          try {
            const payload = await invoke<{ name: string; bytes: number[] }>("read_local_file_bytes", { path: filePath });
            recordFiles.push(new File([new Uint8Array(payload.bytes)], payload.name));
          } catch (err) {
            optRef.current.onToast?.(`读取拖入文件失败：${err instanceof Error ? err.message : String(err)}`);
          }
        }

        if (importedModelName) {
          await refreshNativeKataGoProbe();
          restartKataEngine();
          optRef.current.onToast?.(`已导入并启用 KataGo 权重：${importedModelName}`);
        }
        if (recordFiles.length > 0) {
          optRef.current.onImportRecordFiles(recordFiles);
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
