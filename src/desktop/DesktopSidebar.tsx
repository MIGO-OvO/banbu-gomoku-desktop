import {
  Camera,
  Download,
  Library,
  PenTool,
  Puzzle,
  Settings,
  Swords,
} from "lucide-react";
import type { AppMode, Tab } from "../app-shell-types";

export interface DesktopSidebarProps {
  tab: Tab;
  mode: AppMode;
  duelRunning: boolean;
  onSelectResearch: () => void;
  onSelectPuzzles: () => void;
  onSelectDuel: () => void;
  onSelectLibrary: () => void;
  onOpenCapture: () => void;
  onOpenImport: () => void;
  onSelectSettings: () => void;
}

/**
 * Semantic, desktop-native left navigation rail.
 * Replaces the Android `.bottom-nav` CSS `order` hack with true DOM order:
 * Primary domains (研究 / 残局 / 对弈 / 图库) at top, utilities (抓图录题 / 导入 / 设置) at bottom.
 */
export function DesktopSidebar({
  tab,
  mode,
  duelRunning,
  onSelectResearch,
  onSelectPuzzles,
  onSelectDuel,
  onSelectLibrary,
  onOpenCapture,
  onOpenImport,
  onSelectSettings,
}: DesktopSidebarProps) {
  const inResearch = tab === "record" && mode !== "puzzle";
  const inPuzzles = tab === "record" && mode === "puzzle";

  return (
    <nav className="desk-sidebar" aria-label="主导航">
      <div className="desk-sidebar-group">
        <button
          type="button"
          className={`desk-nav-item${inResearch ? " is-active" : ""}`}
          aria-current={inResearch ? "page" : undefined}
          onClick={onSelectResearch}
          title="研究 · 打谱与读谱"
        >
          <PenTool size={18} aria-hidden="true" />
          <span>研究</span>
        </button>

        <button
          type="button"
          className={`desk-nav-item${inPuzzles ? " is-active" : ""}`}
          aria-current={inPuzzles ? "page" : undefined}
          onClick={onSelectPuzzles}
          title="残局 · 题库练习"
        >
          <Puzzle size={18} aria-hidden="true" />
          <span>残局</span>
        </button>

        <button
          type="button"
          className={`desk-nav-item${tab === "duel" ? " is-active" : ""}`}
          aria-current={tab === "duel" ? "page" : undefined}
          onClick={onSelectDuel}
          title="对弈 · AI 实战与挑战"
        >
          <Swords size={18} aria-hidden="true" />
          <span>对弈</span>
          {duelRunning && tab !== "duel" && (
            <i className="desk-nav-dot" aria-label="对局进行中" />
          )}
        </button>

        <button
          type="button"
          className={`desk-nav-item${tab === "library" ? " is-active" : ""}`}
          aria-current={tab === "library" ? "page" : undefined}
          onClick={onSelectLibrary}
          title="图库 · 棋谱与题集"
        >
          <Library size={18} aria-hidden="true" />
          <span>图库</span>
        </button>
      </div>

      <div className="desk-sidebar-divider" aria-hidden="true" />

      <div className="desk-sidebar-group desk-sidebar-group--bottom">
        <button
          type="button"
          className="desk-nav-item desk-nav-item--capture"
          onClick={onOpenCapture}
          title="多窗口抓图录入残局题 (Ctrl+Shift+C)"
        >
          <Camera size={18} aria-hidden="true" />
          <span>抓题</span>
        </button>

        <button
          type="button"
          className="desk-nav-item"
          onClick={onOpenImport}
          title="导入棋谱或题库文件"
        >
          <Download size={18} aria-hidden="true" />
          <span>导入</span>
        </button>

        <button
          type="button"
          className={`desk-nav-item${tab === "settings" ? " is-active" : ""}`}
          aria-current={tab === "settings" ? "page" : undefined}
          onClick={onSelectSettings}
          title="设置与模型中心"
        >
          <Settings size={18} aria-hidden="true" />
          <span>设置</span>
        </button>
      </div>
    </nav>
  );
}
