// Fields shared by the guided bricks (MDM, Playwright). Inputs, selects and text
// areas get their look from `.tc-brick` in index.css.
import { tr } from '../../i18n';
import React from 'react';
import { Combobox, type ComboOptions } from './Combobox';

/** What a brick still needs, written by the generators in utils and on the server: `Step 2 (Click): Element is required.` */
export function brickMsg(text: string): string {
  const step = /^Step (\d+) \((.+?)\): ([\s\S]*)$/.exec(text);
  if (step) return tr('Step {0} ({1}): {2}', step[1], tr(step[2]), brickMsg(step[3]));
  const about = /^(.+?) (is required\.|is not valid JSON\.|is not a number\.|is true or false\.|is sent twice\.|has no value: fill it in or remove it\.)$/.exec(text);
  return about ? tr(`{0} ${about[2]}`, tr(about[1])) : tr(text);
}

/** Help text whose `names` are set as code. */
export function Hint({ children }: { children: string }) {
  return <>{children.split('`').map((t, i) => i % 2 ? <code key={i}>{t}</code> : t)}</>;
}

/** A titled part of a brick panel. */
export function Section({ title, hint, actions, children }: { title: string; hint?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="tc-brick-section">
      <header>
        <h3>{title}</h3>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
      </header>
      {hint && <p className="tc-brick-help lead">{hint}</p>}
      {children}
    </section>
  );
}

export function Choice({ active, onClick, icon, title, text }: { active: boolean; onClick: () => void; icon?: React.ReactNode; title: string; text?: string }) {
  return (
    <button type="button" className="tc-choice" onClick={onClick} aria-pressed={active}>
      {icon && <span className="icon">{icon}</span>}
      <span className="min-w-0">
        <span className="title"><Hint>{title}</Hint></span>
        {text && <span className="text"><Hint>{text}</Hint></span>}
      </span>
    </button>
  );
}

export function Check({ checked, onChange, children, hint }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div>
      <label className="tc-brick-check"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /> <span>{children}</span></label>
      {hint && <div className="tc-brick-help" style={{ paddingLeft: 22 }}>{hint}</div>}
    </div>
  );
}

/**
 * A brick input: a fixed value (picked from `options` or typed) or a JS
 * expression. Passing `secrets` also offers the Orchestrator secrets.
 */
export function ValueInput<V extends { kind: string; value: string }>({ value, onChange, options, placeholder, label, secrets, example = 'value', multiline }: {
  value: V | undefined; onChange: (v: V) => void; label: string;
  options?: ComboOptions; placeholder?: string; secrets?: string[];
  /** Placeholder of the fixed value (`placeholder` is the expression's). */
  example?: string;
  /** JSON and long expressions. */
  multiline?: boolean;
}) {
  const v = value || { kind: options ? 'const' : 'expr', value: '' };
  const update = (patch: { kind?: string; value: string }) => onChange({ ...v, ...patch } as V);
  const picks = v.kind === 'secret' && secrets?.length
    ? [...secrets, ...(v.value && !secrets.includes(v.value) ? [v.value] : [])].map(s => ({ value: s, label: s })) : undefined;
  return (
    <div className="tc-brick-joined">
      <select aria-label={tr('{0}: value or expression', label)} value={v.kind} onChange={e => update({ kind: e.target.value, value: '' })}
        style={{ width: 104, flexShrink: 0 }} title={tr('A fixed value, or a JavaScript expression over `item` (the input)')}>
        <option value="const">{tr('value')}</option>
        <option value="expr">{tr('expression')}</option>
        {secrets && <option value="secret">{tr('secret')}</option>}
      </select>
      {v.kind === 'const' && options ? (
        <Combobox label={label} value={v.value} onChange={value => update({ value })} options={options} style={{ flex: 1, minWidth: 0 }} />
      ) : multiline && v.kind !== 'secret' ? (
        <textarea aria-label={label} value={v.value} onChange={e => update({ value: e.target.value })} spellCheck={false} rows={Math.min(12, Math.max(2, v.value.split('\n').length))}
          placeholder={v.kind === 'expr' ? (placeholder || 'item') : example} style={{ flex: 1, minWidth: 0, fontFamily: 'var(--font-mono)', resize: 'vertical' }} />
      ) : picks ? (
        <select aria-label={label} value={v.value} onChange={e => update({ value: e.target.value })} style={{ flex: 1, minWidth: 0 }}>
          <option value="">{tr('choose…')}</option>
          {picks.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : (
        <input aria-label={label} value={v.value} onChange={e => update({ value: e.target.value })}
          placeholder={v.kind === 'expr' ? (placeholder || 'item.id') : v.kind === 'secret' ? tr('SECRET_NAME') : example} spellCheck={false}
          style={{ flex: 1, minWidth: 0, fontFamily: v.kind === 'const' ? undefined : 'var(--font-mono)' }} />
      )}
    </div>
  );
}
