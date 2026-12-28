// A value picked from a list, or typed: filters as you type, and shows more of a
// long list as it is scrolled.
import { tr } from '../../i18n';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';

export interface ComboOption {
  value: string;
  label: string;
  /** Shown in the field instead of the value, for values nobody reads (ids). */
  text?: string;
}
/** A list, or a function of the text typed when the list is too long to build. */
export type ComboOptions = ComboOption[] | ((typed: string) => ComboOption[]);

const PAGE = 50;

export function Combobox({ value, onChange, options, label, placeholder = tr('choose or type…'), style }: {
  value: string; onChange: (v: string) => void; options: ComboOptions; label: string; placeholder?: string; style?: React.CSSProperties;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  /** Text typed since the list opened; null: nothing, the whole list is shown. */
  const [typed, setTyped] = useState<string | null>(null);
  const [at, setAt] = useState(-1);
  const [shown, setShown] = useState(PAGE);
  const list = useRef<HTMLDivElement>(null);

  const found = useMemo(() => {
    if (!open) return [];
    const q = (typed ?? '').trim().toLowerCase();
    if (typeof options === 'function') return options(q);
    return q ? options.filter(o => `${o.value} ${o.label} ${o.text ?? ''}`.toLowerCase().includes(q)) : options;
  }, [open, typed, options]);
  const picked = useMemo(() => (typeof options === 'function' ? undefined : options.find(o => o.value === value)), [options, value]);
  const text = typed ?? picked?.text ?? value;

  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const show = () => { if (!open) { setOpen(true); setTyped(null); setShown(PAGE); setAt(-1); } };
  const close = () => { setOpen(false); setTyped(null); };
  const pick = (o: ComboOption) => { onChange(o.value); close(); };
  const move = (i: number) => {
    const next = Math.max(0, Math.min(found.length - 1, i));
    if (next >= shown) setShown(next + PAGE);
    setAt(next);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (open) move(at + 1); else show(); }
    else if (e.key === 'ArrowUp' && open) { e.preventDefault(); move(at - 1); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); if (found[at]) pick(found[at]); else close(); }
    // Closes the list, not the panel around it.
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); }
  };

  return (
    <div className="tc-combo" style={style}>
      <input role="combobox" aria-label={label} aria-expanded={open} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined}
        value={text} placeholder={placeholder} spellCheck={false} autoComplete="off" title={picked?.label}
        onFocus={show} onClick={show} onBlur={close} onKeyDown={onKeyDown}
        onChange={e => { setOpen(true); setTyped(e.target.value); setShown(PAGE); setAt(-1); onChange(e.target.value); }} />
      {open && (found.length > 0 || typed !== null) && (
        <div id={id} ref={list} role="listbox" aria-label={label} className="tc-combo-list"
          onMouseDown={e => e.preventDefault()}
          onScroll={e => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 80 && shown < found.length) setShown(n => n + PAGE); }}>
          {found.slice(0, shown).map((o, i) => (
            <div key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value} data-at={i === at || undefined} onClick={() => pick(o)}>{o.label}</div>
          ))}
          {!found.length && <div className="none">{tr('Not in the list: kept as typed')}</div>}
        </div>
      )}
    </div>
  );
}
