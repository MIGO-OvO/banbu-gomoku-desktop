import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface PanelSelectProps {
  label?: string;
  value: string;
  options: ReadonlyArray<readonly [string, string]>;
  onChange: (value: string) => void;
  ariaLabel: string;
}

export const PanelSelect = memo(function PanelSelect({
  label,
  value,
  options,
  onChange,
  ariaLabel,
}: PanelSelectProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number; bottom: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", closeOnScroll);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", closeOnScroll);
    };
  }, [open]);

  const selected = options.find(([optionValue]) => optionValue === value);
  const toggle = () => {
    if (open) { setOpen(false); return; }
    const box = rootRef.current?.getBoundingClientRect();
    if (!box) return;
    setAnchor({ left: box.left, top: box.top, width: box.width, bottom: box.bottom });
    setOpen(true);
    window.setTimeout(() => {
      const settled = rootRef.current?.getBoundingClientRect();
      if (settled) setAnchor({ left: settled.left, top: settled.top, width: settled.width, bottom: settled.bottom });
    }, 240);
  };

  const menuWidth = Math.max(anchor?.width ?? 0, 96);
  const menuLeft = Math.min(Math.max(8, anchor?.left ?? 8), Math.max(8, window.innerWidth - menuWidth - 8));
  const menuEstimate = options.length * 32 + 12;
  const dropDown = !!anchor && anchor.top < menuEstimate + 16;

  return (
    <div className="panel-select" ref={rootRef}>
      {label && <small>{label}</small>}
      <button
        type="button"
        className="panel-select-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
      >
        {selected?.[1] ?? value}
        <i aria-hidden="true">▾</i>
      </button>
      {open && anchor && createPortal(
        <div
          ref={menuRef}
          className="panel-select-menu"
          data-drop={dropDown ? "down" : "up"}
          role="listbox"
          aria-label={ariaLabel}
          style={{ left: menuLeft, top: dropDown ? anchor.bottom + 6 : anchor.top - 6, width: menuWidth }}
        >
          {options.map(([optionValue, optionLabel]) => (
            <button
              key={optionValue}
              type="button"
              role="option"
              aria-selected={optionValue === value}
              className={optionValue === value ? "selected" : ""}
              onClick={() => {
                setOpen(false);
                if (optionValue !== value) onChange(optionValue);
              }}
            >
              {optionLabel}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
});
