import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, Bot, Database, History, KeyRound, LayoutDashboard, Pencil, Play, Plus, Search, Server, Settings, SunMoon, Users, Zap } from 'lucide-react';
import { tr, trv } from '../i18n';
import { executionsApi, secretsApi } from '../api';
import { useAuth } from '../hooks/useAuth';
import { runPath } from '../hooks/useRunActions';
import type { ServerWorker } from '../hooks/useServerWorkers';
import { useTheme } from '../context/ThemeContext';
import { useFlowLibraryStore } from '../store/flowLibraryStore';
import { leaveOpenPanel, useUIStore } from '../store/uiStore';
import { toast } from './feedback';
import { FlowIcon } from './Shell';

interface Entry {
  key: string; group: string; label: string; detail?: string;
  icon: React.ComponentType<{ size?: number }>;
  run: () => void;
  /** Only offered once something is typed: one of these exists per flow. */
  onDemand?: boolean;
}

const PAGE = 40;
const EXECUTION_ID = /^\d{8,14}_\w+$/;

/** 0 is the best match, null is none. Every word typed must be there, in any order. */
function rank(e: Entry, words: string[]): number | null {
  const label = e.label.toLowerCase();
  const text = `${label} ${e.detail?.toLowerCase() ?? ''}`;
  if (!words.every(w => text.includes(w))) return null;
  if (label.startsWith(words[0])) return 0;
  if (words.every(w => label.split(/[\s\-_./]+/).some(part => part.startsWith(w)))) return 1;
  return words.every(w => label.includes(w)) ? 2 : 3;
}

/** Ctrl+K: go to anything, or act on a flow, from any page. */
const Palette: React.FC<{ onClose: () => void; workers: ServerWorker[] }> = ({ onClose, workers }) => {
  const navigate = useNavigate();
  const { flows, executions, executeFlow, saveErrors } = useFlowLibraryStore();
  const { canEdit, canAccessAdmin, canManageUsers, canManageSchedules } = useAuth();
  const { toggleTheme } = useTheme();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const [shown, setShown] = useState(PAGE);
  const [secrets, setSecrets] = useState<string[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (canAccessAdmin) secretsApi.list<any>().then(d => setSecrets([...new Set<string>((Array.isArray(d) ? d : d.secrets ?? []).map((s: any) => s.name))].sort())).catch(() => { /* the palette works without them */ });
  }, [canAccessAdmin]);

  const entries = useMemo<Entry[]>(() => {
    const go = (path: string) => async () => { if (await leaveOpenPanel()) navigate(path); };
    const run = async (id: string, name: string) => {
      // On the page of the flow, its own button also saves the edits in progress.
      const button = window.location.hash.startsWith(`#/flows/${id}?`) ? document.querySelector<HTMLButtonElement>('[data-guide="flow-execute"]') : null;
      if (button) { button.click(); return; }
      if (saveErrors[id]) { toast.err(tr('"{0}" has changes that are not saved: save or discard them first.', name)); return; }
      if (!await leaveOpenPanel()) return;
      try { navigate(runPath({ flowId: id, id: await executeFlow(id) })); } catch (err) { toast.err(err, tr('Execution failed')); }
    };
    const recent = [...flows].sort((a, b) => (b.lastExecution?.startTime || b.updatedAt || '').localeCompare(a.lastExecution?.startTime || a.updatedAt || ''));
    const pages = tr('Pages'), actions = tr('Actions');
    return [
      ...recent.map(f => ({ key: `f${f.id}`, group: tr('Flows'), label: f.name, detail: f.namespace, icon: FlowIcon, run: go(`/flows/${f.id}?tab=executions`) })),
      ...recent.flatMap(f => canEdit ? [
        { key: `r${f.id}`, group: actions, label: tr('Run {0}', f.name), detail: f.namespace, icon: Play, onDemand: true, run: () => void run(f.id, f.name) },
        { key: `e${f.id}`, group: actions, label: tr('Edit {0}', f.name), detail: f.namespace, icon: Pencil, onDemand: true, run: go(`/flows/${f.id}?tab=edit`) },
        ...(canManageSchedules ? [{ key: `t${f.id}`, group: actions, label: tr('Triggers of {0}', f.name), detail: f.namespace, icon: Zap, onDemand: true, run: go(`/flows/${f.id}?tab=executions&triggers=1`) }] : []),
      ] : []),
      { key: 'home', group: pages, label: tr('Home'), icon: LayoutDashboard, run: go('/home') },
      { key: 'flows', group: pages, label: tr('Flows'), icon: FlowIcon, run: go('/flows') },
      { key: 'executions', group: pages, label: tr('Executions'), icon: Activity, run: go('/executions') },
      { key: 'workers', group: pages, label: tr('Workers'), icon: Server, run: go('/workers') },
      ...(canAccessAdmin ? [
        { key: 'secrets', group: pages, label: tr('Secrets'), icon: KeyRound, run: go('/secrets') },
        ...(canManageUsers ? [{ key: 'users', group: pages, label: tr('Users'), icon: Users, run: go('/access') }] : []),
        { key: 'mdm', group: pages, label: tr('MDM connections'), icon: Database, run: go('/settings?tab=mdm') },
        ...(canManageUsers ? [{ key: 'ai', group: pages, label: tr('AI assistant'), icon: Bot, run: go('/settings?tab=ai') }] : []),
      ] : []),
      { key: 'settings', group: pages, label: tr('Settings'), icon: Settings, run: go('/settings') },
      ...(canEdit ? [{ key: 'new', group: actions, label: tr('New flow'), icon: Plus, run: go('/flows?new=1') }] : []),
      { key: 'failed', group: actions, label: tr('Failed executions'), icon: Activity, run: go('/executions?status=FAILED') },
      { key: 'theme', group: actions, label: tr('Light or dark theme'), icon: SunMoon, run: toggleTheme },
      ...workers.map(w => ({ key: `w${w._id}`, group: tr('Workers'), label: w.name, detail: trv(w.status), icon: Server, onDemand: true, run: go('/workers') })),
      ...secrets.map(s => ({ key: `s${s}`, group: tr('Secrets'), label: s, icon: KeyRound, onDemand: true, run: go(`/secrets?q=${encodeURIComponent(s)}`) })),
      ...executions.map(e => ({ key: `x${e.id}`, group: tr('Executions'), label: e.displayName || e.id, detail: `${e.flowName} · ${trv(e.status).toLowerCase()}${e.displayName ? ` · ${e.id}` : ''}`, icon: History, onDemand: true, run: go(runPath(e)) })),
    ];
  }, [flows, executions, workers, secrets, canEdit, canAccessAdmin, canManageUsers, canManageSchedules, saveErrors, navigate, executeFlow, toggleTheme]);

  const found = useMemo(() => {
    const text = q.trim().toLowerCase();
    if (!text) return [...entries.filter(e => e.key.startsWith('f') && flows.some(f => `f${f.id}` === e.key)).slice(0, 6), ...entries.filter(e => !e.onDemand && !flows.some(f => `f${f.id}` === e.key))];
    const words = text.split(/\s+/);
    const ranked = entries.map(e => ({ e, r: rank(e, words) })).filter((x): x is { e: Entry; r: number } => x.r !== null);
    // The best groups first; inside a group, the best matches first.
    const best = new Map<string, number>();
    for (const { e, r } of ranked) best.set(e.group, Math.min(best.get(e.group) ?? 9, r));
    const order = [...new Set(ranked.map(x => x.e.group))];
    const result = ranked.sort((a, b) => best.get(a.e.group)! - best.get(b.e.group)! || order.indexOf(a.e.group) - order.indexOf(b.e.group) || a.r - b.r).map(x => x.e);
    if (EXECUTION_ID.test(q.trim()) && !executions.some(e => e.id === q.trim())) {
      const id = q.trim();
      result.push({ key: 'by-id', group: tr('Executions'), label: tr('Open execution {0}', id), icon: History, run: async () => {
        if (!await leaveOpenPanel()) return;
        executionsApi.get(id).then(e => navigate(runPath({ flowId: e.flowId, id })), err => toast.err(err));
      } });
    }
    return result;
  }, [q, entries, flows, executions, navigate]);

  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const choose = (e?: Entry) => { if (e) { onClose(); e.run(); } };
  const move = (i: number) => {
    const next = Math.max(0, Math.min(found.length - 1, i));
    if (next >= shown) setShown(next + PAGE);
    setAt(next);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(at + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(at - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(found[at]); }
  };

  return (
    <dialog ref={dialog} className="tc-dialog tc-palette" aria-label={tr('Search or act')} onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === dialog.current) onClose(); }}>
      <label className="field">
        <Search size={15} />
        <input autoFocus role="combobox" aria-expanded aria-controls="palette-list" aria-autocomplete="list" aria-activedescendant={found[at] ? `palette-${at}` : undefined}
          value={q} spellCheck={false} autoComplete="off" placeholder={tr('Flow, execution, secret, page or action…')} aria-label={tr('Search or act')}
          onChange={e => { setQ(e.target.value); setAt(0); setShown(PAGE); }} onKeyDown={onKeyDown} />
        <kbd>Esc</kbd>
      </label>
      <div ref={list} id="palette-list" role="listbox" aria-label={tr('Results')} className="results"
        onScroll={e => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 120 && shown < found.length) setShown(n => n + PAGE); }}>
        {found.slice(0, shown).map((e, i) => (
          <React.Fragment key={e.key}>
            {found[i - 1]?.group !== e.group && <div className="tc-canvas-menu-caption" role="presentation">{e.group}</div>}
            <div id={`palette-${i}`} data-i={i} role="option" aria-selected={i === at} className="row" onMouseMove={() => { if (i !== at) setAt(i); }} onClick={() => choose(e)}>
              <e.icon size={14} /><span className="name">{e.label}</span>{e.detail && <span className="detail">{e.detail}</span>}
            </div>
          </React.Fragment>
        ))}
        {!found.length && <p className="none">{tr('Nothing matches "{0}"', q)}</p>}
      </div>
    </dialog>
  );
};

/** The palette and its shortcut. Monaco keeps Ctrl+K, the start of its own shortcuts. */
export const CommandPalette: React.FC<{ workers: ServerWorker[] }> = ({ workers }) => {
  const open = useUIStore(s => s.paletteOpen);
  const setOpen = useUIStore(s => s.setPaletteOpen);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return;
      if ((e.target as HTMLElement).closest?.('.monaco-editor') || document.querySelector('dialog[open]:not(.tc-palette)')) return;
      e.preventDefault();
      setOpen(!useUIStore.getState().paletteOpen);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);
  return open ? <Palette workers={workers} onClose={() => setOpen(false)} /> : null;
};
