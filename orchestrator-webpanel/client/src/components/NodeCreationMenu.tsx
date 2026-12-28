import { tr } from '../i18n';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { NODE_TYPES, nodeTypeIconClass } from '../constants/nodeTypes';

interface NodeCreationMenuProps {
  onAddNode: (type: string, position?: { x: number; y: number }) => void;
  /** Screen point (clientX/Y) the context menu opens at. */
  position?: { x: number; y: number };
  flowPosition?: { x: number; y: number };
  type: 'dropdown' | 'context';
  onClose?: () => void;
}

// Node types grouped by what they do, so the 11 entries scan as three short lists.
const GROUPS: { label: string; ids: string[] }[] = [
  { label: tr('code'), ids: ['javascript', 'jsbackend', 'python', 'groovy', 'shell', 'batch', 'powershell'] },
  { label: tr('integration'), ids: ['mdm', 'playwright'] },
  { label: tr('control'), ids: ['goto', 'flow'] },
  { label: tr('data & notes'), ids: ['variable', 'comment'] },
];

const MARGIN = 8;

const NodeCreationMenu: React.FC<NodeCreationMenuProps> = ({ onAddNode, position, flowPosition, type, onClose }) => {
  const isContextMenu = type === 'context';
  const ref = useRef<HTMLDivElement>(null);
  // Correction applied after measuring, so the menu opens at the pointer but
  // never runs past the window edge (it flips up / left when it would).
  const [shift, setShift] = useState<{ dx: number; dy: number } | null>(null);
  const [q, setQ] = useState('');

  const grouped = GROUPS.map(g => ({ ...g, types: g.ids.map(id => NODE_TYPES.find(t => t.id === id)).filter(Boolean) as typeof NODE_TYPES }));
  const listed = new Set(GROUPS.flatMap(g => g.ids));
  const others = NODE_TYPES.filter(t => !listed.has(t.id));
  if (others.length) grouped.push({ label: tr('other'), ids: [], types: others });
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = grouped
    .map(g => ({ ...g, types: g.types.filter(t => words.every(w => `${tr(t.label)} ${t.id} ${tr(t.hint)}`.toLowerCase().includes(w))) }))
    .filter(g => g.types.length);
  const add = (id: string) => onAddNode(id, isContextMenu ? flowPosition : undefined);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    if (isContextMenu && position) {
      // Land the top-left corner on the pointer whatever the containing block is.
      dx = position.x - r.left;
      dy = position.y - r.top;
      const maxBottom = window.innerHeight - MARGIN;
      const maxRight = window.innerWidth - MARGIN;
      if (position.y + r.height > maxBottom) {
        // Open upward from the pointer when there is room, else pin to the bottom edge.
        dy = position.y - r.height >= MARGIN ? position.y - r.height - r.top : maxBottom - r.height - r.top;
      }
      if (position.x + r.width > maxRight) {
        dx = position.x - r.width >= MARGIN ? position.x - r.width - r.left : maxRight - r.width - r.left;
      }
      if (r.top + dy < MARGIN) dy = MARGIN - r.top;
      if (r.left + dx < MARGIN) dx = MARGIN - r.left;
    }
    setShift({ dx, dy });
    // Ready to type a name. Deferred a frame: the canvas takes focus back on the
    // right-click's mouseup otherwise.
    const raf = requestAnimationFrame(() => el.querySelector('input')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, [isContextMenu, position?.x, position?.y]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') || []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    const typing = e.target instanceof HTMLInputElement;
    e.stopPropagation(); // Delete, Ctrl+V… are for the search field, not for the canvas
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) ref.current?.querySelector('input')?.focus(); else items[i - 1].focus(); }
    else if (e.key === 'Home' && !typing) { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === 'End' && !typing) { e.preventDefault(); items[items.length - 1]?.focus(); }
    else if (e.key === 'Enter' && typing) { e.preventDefault(); if (shown[0]) add(shown[0].types[0].id); }
    else if (e.key === 'Escape') { e.preventDefault(); if (q) setQ(''); else onClose?.(); }
  };

  const style: React.CSSProperties = isContextMenu && position
    ? {
        position: 'fixed',
        left: 0,
        top: 0,
        right: 'auto',
        transform: shift ? `translate(${shift.dx}px, ${shift.dy}px)` : undefined,
        visibility: shift ? 'visible' : 'hidden',
        pointerEvents: 'auto',
        maxHeight: `calc(100vh - ${MARGIN * 2}px)`,
      }
    : { maxHeight: 'calc(100vh - 180px)' };

  return (
    <div
      ref={ref}
      role="menu"
      data-guide="node-menu"
      aria-label={tr('Add node')}
      className="tc-canvas-menu tc-node-menu absolute right-0 mt-2"
      style={style}
      onKeyDown={onKeyDown}
      // A click on the menu leaves the keyboard in its search field.
      onMouseDown={(e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); }}
      onClick={(e) => isContextMenu && e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <label className="search">
        <Search size={13} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={tr('Search a node type…')} aria-label={tr('Search a node type…')} spellCheck={false} autoComplete="off" />
      </label>
      {!shown.length && <p className="none">{tr('No node type matches "{0}"', q)}</p>}
      {shown.map((g, gi) => (
        <div key={g.label} role="group" aria-label={g.label} className={gi ? 'tc-canvas-menu-group' : undefined}>
          <div className="tc-canvas-menu-caption" aria-hidden="true">{g.label}</div>
          {g.types.map((nodeType) => (
            <button
              key={nodeType.id}
              type="button"
              role="menuitem"
              onClick={() => add(nodeType.id)}
            >
              {nodeType.icon && React.createElement(nodeType.icon, {
                size: 14,
                className: nodeTypeIconClass(nodeType.id),
              })}
              <span className="text"><span>{tr(nodeType.label)}</span><span className="tc-menu-hint">{tr(nodeType.hint)}</span></span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
};

export default NodeCreationMenu;
