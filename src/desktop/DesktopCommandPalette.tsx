import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CornerDownLeft, Search } from "lucide-react";

export interface CommandPaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  shortcut?: string;
  keywords?: string[];
  icon?: ReactNode;
  run: () => void;
}

export interface DesktopCommandPaletteProps {
  open: boolean;
  items: CommandPaletteItem[];
  onClose: () => void;
}

/**
 * Keyboard-first desktop Command Palette (Ctrl+K).
 * Consolidates 40+ scattered low-frequency sheets/modals into one searchable launcher.
 */
export function DesktopCommandPalette({ open, items, onClose }: DesktopCommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const tokens = q.split(/\s+/);
    return items.filter((item) => {
      const hay = [
        item.label,
        item.group,
        item.hint ?? "",
        ...(item.keywords ?? []),
      ].join(" ").toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIndex((prev) => (filtered.length === 0 ? 0 : Math.min(prev, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
        return;
      }
      if (event.key === "Enter" && filtered[activeIndex]) {
        event.preventDefault();
        const item = filtered[activeIndex];
        onClose();
        item.run();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, filtered, activeIndex, onClose]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>("[data-cmd-active='true']");
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

  const grouped: Array<{ group: string; entries: Array<{ item: CommandPaletteItem; index: number }> }> = [];
  filtered.forEach((item, index) => {
    let bucket = grouped.find((g) => g.group === item.group);
    if (!bucket) {
      bucket = { group: item.group, entries: [] };
      grouped.push(bucket);
    }
    bucket.entries.push({ item, index });
  });

  return (
    <div
      className="desk-cmd-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="desk-cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
      >
        <div className="desk-cmd-input-row">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="搜索功能、棋谱操作、AI 引擎或设置…"
            aria-label="搜索命令"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="desk-kbd">Esc</kbd>
        </div>

        <div className="desk-cmd-list" ref={listRef} role="listbox">
          {filtered.length === 0 ? (
            <div className="desk-cmd-empty">未找到匹配的命令，换个关键词试试。</div>
          ) : (
            grouped.map((section) => (
              <div key={section.group} className="desk-cmd-group">
                <div className="desk-cmd-group-label">{section.group}</div>
                {section.entries.map(({ item, index }) => {
                  const selected = index === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-cmd-active={selected ? "true" : "false"}
                      className={`desk-cmd-item${selected ? " is-selected" : ""}`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => {
                        onClose();
                        item.run();
                      }}
                    >
                      <span className="desk-cmd-item-icon" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span className="desk-cmd-item-copy">
                        <b>{item.label}</b>
                        {item.hint && <small>{item.hint}</small>}
                      </span>
                      {item.shortcut && <kbd className="desk-kbd">{item.shortcut}</kbd>}
                      {selected && <CornerDownLeft size={13} className="desk-cmd-enter" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="desk-cmd-foot">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}
