// The settings panel of a brick: sections on the left with what each one holds,
// the fields of the current one, and the code they generate on the right.
import { tr, trx } from '../../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Code2, PanelRight, type LucideIcon } from 'lucide-react';
import { SnippetEditor } from '../editor/SnippetEditor';
import type { NodeView } from '../../utils/nodeViews';
import { NodeViewSwitch } from './NodeViewSwitch';
import { EditorPanel } from './EditorPanel';
import { ask } from '../feedback';

/** What happens once the settings are applied. */
export type BrickThen = 'close' | 'stay' | NodeView;

export interface BrickSection {
  id: string;
  label: string;
  icon: LucideIcon;
  /** What it currently holds, in a few words. */
  summary?: string;
  problems: string[];
}

interface Props {
  name: string;
  icon: React.ReactNode;
  nodeId?: string;
  views: NodeView[];
  label: string;
  onLabel: (v: string) => void;
  /** Name given when the field is left empty. */
  fallback: string;
  groups: { caption: string; sections: BrickSection[] }[];
  current: string;
  onCurrent: (id: string) => void;
  code: string;
  codeTitle: string;
  /** The generated code does not parse. */
  syntax?: string | null;
  dirty: boolean;
  codeTweaked: boolean;
  onApply: (then: BrickThen) => void;
  onClose: () => void;
  children: React.ReactNode;
}

export const BrickPanel: React.FC<Props> = ({
  name, icon, nodeId, views, label, onLabel, fallback, groups, current, onCurrent, code, codeTitle, syntax, dirty, codeTweaked, onApply, onClose, children,
}) => {
  const editing = !!nodeId;
  const body = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  const [codeChoice, setCodeChoice] = useState<boolean | null>(null);
  const [tried, setTried] = useState(editing);
  const showCode = codeChoice ?? wide;
  const sections = groups.flatMap(g => g.sections);
  const wrong = sections.filter(s => s.problems.length);
  const count = wrong.reduce((n, s) => n + s.problems.length, 0);
  const here = sections.find(s => s.id === current);

  useEffect(() => {
    if (!body.current) return;
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 1080));
    ro.observe(body.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { form.current?.scrollTo(0, 0); }, [current]);

  const showProblem = () => {
    setTried(true);
    if (!wide) setCodeChoice(false);
    if (wrong.length && !here?.problems.length) onCurrent(wrong[0].id);
  };
  const apply = async (then: BrickThen, force = false): Promise<boolean> => {
    if (editing && !dirty && !force) { if (then === 'close') onClose(); else if (then !== 'stay') onApply(then); return true; }
    if (count || syntax) { showProblem(); return false; }
    if (codeTweaked && !await ask({
      title: tr('Regenerate code'),
      body: tr('The code of this node was edited by hand. Regenerate it from these settings and lose those edits?'),
      action: tr('Regenerate code'), danger: true,
    })) return false;
    onApply(then);
    return true;
  };
  const switchTo = async (view: NodeView) => {
    // Settings that cannot be applied yet: leaving loses them.
    if (dirty && (count || syntax)) {
      if (await ask({ title: tr('These settings are incomplete. Leave without applying them?'), action: tr('Discard'), danger: true })) onApply(view);
      return;
    }
    apply(view);
  };

  return (
    <EditorPanel name={name} nodeId={nodeId} dirty={dirty} onSave={() => { if (editing) apply('stay'); }} onClose={onClose} beforeRun={() => apply('stay')}
      heading={<>
        {icon}
        <input className="tc-brick-name" aria-label={tr('Node name')} value={label} onChange={e => onLabel(e.target.value)} placeholder={fallback} title={tr('Node name')} spellCheck={false} />
        <NodeViewSwitch views={views} current="settings" onSwitch={switchTo} />
      </>}
      tools={<>
        {count > 0
          ? <button type="button" className="tc-btn ghost" style={{ color: 'var(--warn)' }} onClick={showProblem} title={tr('Go to what is missing')}><AlertCircle size={12} />{' '}{trx('{0} to fill in', count)}</button>
          : editing && <span className="tc-brick-state" aria-live="polite">{dirty ? tr('not applied') : tr('up to date')}</span>}
        <button type="button" className="tc-btn ghost" aria-pressed={showCode} onClick={() => setCodeChoice(!showCode)} title={tr('Show the code these settings generate')}
          style={showCode ? { color: 'var(--accent-text)' } : undefined}><PanelRight size={12} />{' '}{tr('Preview')}</button>
      </>}
      primary={editing ? (
        <button type="button" className={`tc-btn${dirty ? ' primary' : ''}`} onClick={() => apply('close')} title={dirty ? tr('Apply and return to the graph (Ctrl+S applies and stays)') : tr('Return to the graph (Esc)')}>
          <Check size={12} /> {dirty ? tr('Apply') : tr('Done')}
        </button>
      ) : <>
        <button type="button" className="tc-btn" onClick={() => apply('code')} title={tr('Create the node, then open its code')}><Code2 size={12} />{' '}{tr('Create & edit code')}</button>
        <button type="button" className="tc-btn primary" onClick={() => apply('close')}><Check size={12} />{' '}{tr('Create node')}</button>
      </>}>

      {codeTweaked && (
        <div className="tc-brick-notice">
          <AlertCircle size={13} />
          <span>{tr('The code of this node was edited by hand. Applying settings regenerates it and drops those edits.')}</span>
          {!dirty && <button type="button" className="tc-btn ghost" onClick={() => apply('stay', true)}>{tr('Regenerate code')}</button>}
        </div>
      )}

      <div ref={body} className="tc-brick-body" data-wide={wide || undefined}>
        <nav className="tc-brick-nav" aria-label={tr('Sections')}>
          {groups.map(g => (
            <div key={g.caption} className="group">
              <div className="tc-tree-caption">{g.caption}</div>
              {g.sections.map(s => {
                const Icon = s.icon;
                return (
                  <button key={s.id} type="button" aria-current={s.id === current ? 'true' : undefined} onClick={() => { onCurrent(s.id); if (!wide) setCodeChoice(false); }}>
                    <Icon size={14} />
                    <span className="min-w-0 flex-1">
                      <span className="name">{s.label}</span>
                      {s.summary && <span className="summary" title={s.summary}>{s.summary}</span>}
                    </span>
                    {tried && s.problems.length > 0 && <AlertCircle size={13} role="img" aria-label={tr('{0} to fill in', s.problems.length)} style={{ color: 'var(--warn)' }} />}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div ref={form} className="tc-brick-form" hidden={showCode && !wide}>
          <div className="inner">
            {tried && !!here?.problems.length && (
              <ul className="tc-brick-problems" role="status">{here.problems.map(p => <li key={p}>{p}</li>)}</ul>
            )}
            {children}
          </div>
        </div>

        {showCode && (
          <aside className="tc-brick-code" aria-label={tr('Generated code')}>
            <div className="head"><span className="tc-tree-caption">{tr('generated code')}</span><span>{codeTitle}</span></div>
            {syntax && <div role="alert" className="tc-brick-error"><AlertCircle size={13} /> <span>{trx('An expression or script is not valid JavaScript: {0}', syntax)}</span></div>}
            <div className="flex-1 min-h-0"><SnippetEditor name={`preview/${nodeId || 'new'}`} value={code} readOnly label={tr('Generated code')} /></div>
          </aside>
        )}
      </div>
      {syntax && !showCode && <div role="alert" className="tc-brick-error"><AlertCircle size={13} /> <span>{trx('An expression or script is not valid JavaScript: {0}', syntax)}</span></div>}
    </EditorPanel>
  );
};
