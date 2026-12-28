import { tr } from '../i18n';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Right-click menu shared by the canvas, the file tree, the artifacts folder and
// the flows list. Rendered in a portal at the pointer, kept inside the window
// (opens up/left when it would overflow), driven by arrows/Home/End/Enter,
// closed by Escape, a click outside, scroll or resize.

export type ContextMenuItem =
  | {
      label: string;
      icon?: React.ComponentType<{ size?: number; className?: string; style?: React.CSSProperties }>;
      iconClassName?: string;
      onSelect: () => void;
      danger?: boolean;
      disabled?: boolean;
      /** Shortcut hint shown on the right (e.g. "Ctrl+C"). */
      hint?: string;
    }
  | 'separator'
  | { caption: string };

export interface ContextMenuState { x: number; y: number; items: ContextMenuItem[]; label?: string }

const MARGIN = 8;

export function useContextMenu() {
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const open = useCallback((e: React.MouseEvent | MouseEvent, items: ContextMenuItem[], label?: string) => {
    e.preventDefault();
    e.stopPropagation();
    const visible = items.filter((it, i, all) => it !== 'separator' || (i > 0 && i < all.length - 1 && all[i - 1] !== 'separator'));
    if (!visible.some((it) => typeof it === 'object' && 'onSelect' in it)) return;
    setMenu({ x: e.clientX, y: e.clientY, items: visible, label });
  }, []);
  /** The same menu from a button, under it. */
  const openBelow = useCallback((e: React.MouseEvent<HTMLElement>, items: ContextMenuItem[], label?: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    open({ preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation(), clientX: r.left, clientY: r.bottom + 4 } as MouseEvent, items, label);
  }, [open]);
  const close = useCallback(() => setMenu(null), []);
  const element = menu ? <ContextMenu {...menu} onClose={close} /> : null;
  return { open, openBelow, close, element, isOpen: !!menu };
}

export const ContextMenu: React.FC<ContextMenuState & { onClose: () => void }> = ({ x, y, items, label, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const maxRight = window.innerWidth - MARGIN;
    const maxBottom = window.innerHeight - MARGIN;
    let left = x;
    let top = y;
    if (left + width > maxRight) left = x - width >= MARGIN ? x - width : Math.max(MARGIN, maxRight - width);
    if (top + height > maxBottom) top = y - height >= MARGIN ? y - height : Math.max(MARGIN, maxBottom - height);
    setPos({ left, top });
    const raf = requestAnimationFrame(() => (el.querySelector('[role="menuitem"]:not(:disabled)') as HTMLElement | null)?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    const onScroll = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const list = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') || []);
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
    else if (e.key === 'Tab') { e.preventDefault(); onClose(); }
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label || tr('Actions')}
      className="tc-canvas-menu tc-context-menu"
      style={{ position: 'fixed', left: pos?.left ?? x, top: pos?.top ?? y, visibility: pos ? 'visible' : 'hidden', maxHeight: `calc(100vh - ${MARGIN * 2}px)`, zIndex: 1000 }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {items.map((it, i) => {
        if (it === 'separator') return <div key={`s${i}`} role="separator" className="tc-context-sep" />;
        if ('caption' in it) return <div key={`c${i}`} className="tc-canvas-menu-caption" aria-hidden="true">{it.caption}</div>;
        const Icon = it.icon;
        return (
          <button
            key={`${it.label}${i}`}
            type="button"
            role="menuitem"
            disabled={it.disabled}
            className={it.danger ? 'is-danger' : undefined}
            onClick={() => { onClose(); it.onSelect(); }}
          >
            {Icon ? <Icon size={14} className={it.iconClassName} /> : <span style={{ width: 14 }} />}
            <span style={{ flex: 1 }}>{it.label}</span>
            {it.hint && <span className="tc-context-hint">{it.hint}</span>}
          </button>
        );
      })}
    </div>,
    document.body,
  );
};

export default ContextMenu;
