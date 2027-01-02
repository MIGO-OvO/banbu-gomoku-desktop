import { Ellipsis, Monitor, PenTool, Settings } from "lucide-react";
import type { Tab } from "../app-shell-types";

interface DesktopSidebarProps {
  tab: Tab;
  onOpenCapture: () => void;
  onSelectResearch: () => void;
  onMore: () => void;
  onSelectSettings: () => void;
}

export function DesktopSidebar({ tab, onOpenCapture, onSelectResearch, onMore, onSelectSettings }: DesktopSidebarProps) {
  const items = [
    { id: "monitor", label: "监控", Icon: Monitor, run: onOpenCapture },
    { id: "record", label: "棋盘", Icon: PenTool, run: onSelectResearch },
    { id: "settings", label: "设置", Icon: Settings, run: onSelectSettings },
    { id: "more", label: "更多", Icon: Ellipsis, run: onMore },
  ];
  return (
    <nav className="desk-sidebar" aria-label="主导航">
      {items.map(({ id, label, Icon, run }) => {
        const active = id === tab || (id === "more" && (tab === "library" || tab === "duel"));
        return <button key={id} type="button" onClick={run} aria-current={active ? "page" : undefined}
          className={`desk-nav-item${active ? " is-active" : ""}${id === "monitor" ? " desk-nav-item--capture" : ""}`}>
          <Icon size={18} aria-hidden="true" />{label}
        </button>;
      })}
    </nav>
  );
}
