import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AlertTriangle,
  BookOpen,
  Camera,
  ChevronDown,
  Copy,
  Download,
  LoaderCircle,
  Minus,
  PenTool,
  Puzzle,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Upload,
  X,
} from "lucide-react";
import type { AppMode, Tab } from "../app-shell-types";
import { useEngineLoadState } from "../features/ai/engine-load-store";
import { isKataProcessReady, nativeKataGoInfo, subscribeKataProcessReady } from "../features/ai/native-engine";
import type { AiEngineChoice } from "../features/ai/useEngineSwitch";

export interface DesktopTitleBarProps {
  tab: Tab;
  mode: AppMode;
  generatorOpen: boolean;
  onSwitchMode: (mode: AppMode) => void;
  aiEngineChoice: AiEngineChoice;
  kataActive: boolean;
  nativeEngineReady: boolean;
  enginePackReady: boolean;
  hasUpdate: boolean;
  quickDrawerOpen: boolean;
  enginePopoverOpen?: boolean;
  onToggleEnginePopover?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenCapture?: () => void;
  onOpenQuickDrawer: () => void;
  onOpenExport: () => void;
  onSaveRecord: () => void;
  onOpenImport: () => void;
}

const TAB_TITLES: Record<Tab, string> = {
  record: "棋盘工作台",
  library: "棋谱与题库",
  duel: "人机对弈",
  settings: "偏好设置",
};

export const shortModelTag = (name: string | undefined): string => {
  if (!name) return "";
  if (/28b|b28/i.test(name)) return "b28";
  if (/b18|20x/i.test(name)) return "b18";
  if (/b10/i.test(name)) return "b10";
  return name.slice(0, 14);
};

/**
 * Custom frameless Windows title bar rendered only in Tauri desktop builds.
 * Keeps window chrome unified with the app canvas and surfaces live engine state.
 */
export function DesktopTitleBar(props: DesktopTitleBarProps) {
  const {
    tab,
    mode,
    generatorOpen,
    onSwitchMode,
    aiEngineChoice,
    kataActive,
    nativeEngineReady,
    enginePackReady,
    hasUpdate,
    quickDrawerOpen,
    enginePopoverOpen = false,
    onToggleEnginePopover,
    onOpenCommandPalette,
    onOpenCapture,
    onOpenQuickDrawer,
    onOpenExport,
    onSaveRecord,
    onOpenImport,
  } = props;

  const load = useEngineLoadState();
  const [kataWarm, setKataWarm] = useState(isKataProcessReady);
  const [maximized, setMaximized] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => subscribeKataProcessReady(setKataWarm), []);

  useEffect(() => {
    if (!load || load.phase === "error" || !load.startedAt) {
      setElapsedSec(0);
      return;
    }
    const update = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - (load.startedAt ?? Date.now())) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [load?.startedAt, load?.phase]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    try {
      const win = getCurrentWindow();
      void win.isMaximized().then(setMaximized).catch(() => undefined);
      void win.onResized(() => {
        void win.isMaximized().then(setMaximized).catch(() => undefined);
      }).then((fn) => {
        unlisten = fn;
      }).catch(() => undefined);
    } catch {
      // ignore in non-tauri test environments
    }
    return () => {
      unlisten?.();
    };
  }, []);

  const kataInfo = nativeKataGoInfo();
  const isError = load?.phase === "error";
  const isLoading = Boolean(load && !isError && load.percent < 100);

  let engineLabel = "Rapfi 轻量";
  let engineTone: "ready" | "loading" | "warming" | "error" = "ready";
  if (isError) {
    engineTone = "error";
    engineLabel = "引擎异常";
  } else if (isLoading && load) {
    engineTone = "loading";
    const pct = Math.round(load.percent);
    engineLabel = load.phase === "tuning-opencl"
      ? `OpenCL 调优 ${pct}%`
      : load.phase === "loading-model"
        ? `加载权重 ${pct}%`
        : `引擎准备 ${pct}%`;
    if (elapsedSec >= 3) engineLabel += ` · ${elapsedSec}s`;
  } else if (aiEngineChoice === "ikatago") {
    engineLabel = "iKataGo 云端";
  } else if (kataActive || aiEngineChoice === "kata") {
    const backend = kataInfo?.activeBackend === "opencl"
      ? "GPU"
      : kataInfo?.activeBackend === "cpu"
        ? "CPU"
        : "探测中";
    const tag = shortModelTag(kataInfo?.activeModelName);
    if (!kataWarm && !kataInfo) {
      engineTone = "warming";
      engineLabel = "KataGo 探测中";
    } else if (!kataWarm) {
      engineTone = "warming";
      engineLabel = `KataGo ${backend}${tag ? ` · ${tag}` : ""} (待命)`;
    } else {
      engineLabel = `KataGo ${backend}${tag ? ` · ${tag}` : ""}`;
    }
  } else if (nativeEngineReady) {
    engineLabel = "Rapfi AVX2";
  } else if (enginePackReady) {
    engineLabel = "Rapfi 强力";
  }

  const handleMinimize = () => {
    try { void getCurrentWindow().minimize(); } catch { /* noop */ }
  };
  const handleToggleMaximize = () => {
    try {
      const win = getCurrentWindow();
      void win.toggleMaximize().then(() => win.isMaximized().then(setMaximized)).catch(() => undefined);
    } catch { /* noop */ }
  };
  const handleClose = () => {
    try { void getCurrentWindow().close(); } catch { /* noop */ }
  };

  return (
    <header className="desktop-titlebar" data-tauri-drag-region>
      <div className="desktop-titlebar-left" data-tauri-drag-region>
        <img className="desktop-titlebar-logo" src="./icon.svg" alt="" aria-hidden="true" data-tauri-drag-region />
        <span className="desktop-titlebar-brand" data-tauri-drag-region>半步五子棋</span>
        {onOpenCommandPalette && (
          <button
            type="button"
            className="desktop-cmd-trigger"
            onClick={onOpenCommandPalette}
            title="打开命令面板 (Ctrl+K)"
            aria-label="打开命令面板"
          >
            <Search size={12} aria-hidden="true" />
            <span>搜索命令</span>
            <kbd className="desk-kbd">Ctrl K</kbd>
          </button>
        )}
      </div>

      <div className="desktop-titlebar-center" data-tauri-drag-region>
        {tab === "record" ? (
          <div className="desktop-mode-tabs" role="tablist" aria-label="工作模式">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "record"}
              className={mode === "record" ? "selected" : ""}
              onClick={() => onSwitchMode("record")}
            >
              <PenTool size={14} aria-hidden="true" />
              <span>打谱</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "review"}
              className={mode === "review" ? "selected" : ""}
              onClick={() => onSwitchMode("review")}
            >
              <BookOpen size={14} aria-hidden="true" />
              <span>读谱</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "puzzle"}
              className={mode === "puzzle" ? "selected" : ""}
              onClick={() => onSwitchMode("puzzle")}
            >
              <Puzzle size={14} aria-hidden="true" />
              <span>做题</span>
            </button>
          </div>
        ) : (
          <span className="desktop-titlebar-section" data-tauri-drag-region>
            {tab === "duel" && generatorOpen ? "棋题生成器" : TAB_TITLES[tab]}
          </span>
        )}
      </div>

      <div className="desktop-titlebar-right">
        <button
          type="button"
          className={`desktop-engine-chip is-${engineTone}${enginePopoverOpen ? " is-open" : ""}`}
          onClick={onToggleEnginePopover ?? onOpenQuickDrawer}
          aria-expanded={onToggleEnginePopover ? enginePopoverOpen : quickDrawerOpen}
          title={load?.label || "切换引擎、模型与算力后端"}
          aria-label={`当前引擎状态：${engineLabel}，点击打开引擎控制`}
        >
          {engineTone === "loading" ? (
            <LoaderCircle size={13} className="app-toast-spinner" aria-hidden="true" />
          ) : engineTone === "error" ? (
            <AlertTriangle size={13} aria-hidden="true" />
          ) : (
            <Sparkles size={13} aria-hidden="true" />
          )}
          <span>{engineLabel}</span>
          {onToggleEnginePopover && <ChevronDown size={12} aria-hidden="true" />}
        </button>

        {!(tab === "duel" && generatorOpen) && (
          <div className="desktop-titlebar-actions">
            {onOpenCapture && (
              <button
                type="button"
                className="desktop-bar-btn"
                onClick={onOpenCapture}
                title="窗口监控与抓图录题 (Ctrl+Shift+C)"
                aria-label="打开窗口监控与抓图录题"
              >
                <Camera size={15} aria-hidden="true" />
              </button>
            )}
            {tab === "record" ? (
              <>
                <button
                  type="button"
                  className="desktop-bar-btn"
                  onClick={onOpenExport}
                  title="导出棋谱"
                  aria-label="打开导出方式"
                >
                  <Upload size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`desktop-bar-btn${mode === "review" ? " is-muted" : ""}`}
                  onClick={onSaveRecord}
                  title={mode === "review" ? "读谱模式只读" : "保存棋谱"}
                  aria-label={mode === "review" ? "读谱模式无法保存棋谱" : "保存棋谱"}
                >
                  <Save size={15} aria-hidden="true" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="desktop-bar-btn"
                  onClick={onOpenImport}
                  title="导入棋谱或权重"
                  aria-label="打开导入方式"
                >
                  <Download size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="desktop-bar-btn"
                  onClick={onOpenExport}
                  title="导出"
                  aria-label="打开导出方式"
                >
                  <Upload size={15} aria-hidden="true" />
                </button>
              </>
            )}
            <button
              type="button"
              className={`desktop-bar-btn${hasUpdate ? " has-update" : ""}`}
              onClick={onOpenQuickDrawer}
              aria-expanded={quickDrawerOpen}
              aria-controls="quick-drawer"
              title={hasUpdate ? "快捷设置（有新版本）" : "快捷设置与外观"}
              aria-label="打开快捷设置"
            >
              <SlidersHorizontal size={15} aria-hidden="true" />
              {hasUpdate && <span className="desktop-bar-dot" aria-hidden="true" />}
            </button>
          </div>
        )}

        <div className="desktop-win-controls" aria-label="窗口控制">
          <button
            type="button"
            className="desktop-win-btn"
            onClick={handleMinimize}
            aria-label="最小化"
            title="最小化"
          >
            <Minus size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="desktop-win-btn"
            onClick={handleToggleMaximize}
            aria-label={maximized ? "还原窗口" : "最大化"}
            title={maximized ? "还原" : "最大化"}
          >
            {maximized ? <Copy size={12} aria-hidden="true" /> : <Square size={12} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="desktop-win-btn desktop-win-btn--close"
            onClick={handleClose}
            aria-label="关闭"
            title="关闭"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
