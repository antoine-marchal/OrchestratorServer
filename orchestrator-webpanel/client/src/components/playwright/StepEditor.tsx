// The step list of the Playwright assistant: add, reorder, configure. Each
// step's form is rendered from its definition (PW_STEPS in utils/playwrightBrick).
import React, { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CopyPlus, Eye, EyeOff, Plus, Trash2, X } from 'lucide-react';
import { Hint, ValueInput } from '../brick/brickUi';
import { JsField } from './JsField';
import {
  PW_BY_LABELS, PW_GROUPS, PW_STEPS, constant, css, describeStep, newStep, setupCount, stepDef,
  type PwBy, type PwField, type PwPair, type PwParamDef, type PwProblem, type PwStep, type PwTarget,
} from '../../utils/playwrightBrick';

const mono: React.CSSProperties = { minWidth: 0, fontFamily: 'var(--font-mono)' };

const BY_PLACEHOLDER: Record<PwBy, string> = {
  css: '#orders .row', role: 'button', text: 'Read more', label: 'Email', placeholder: 'Search…', testid: 'submit', title: 'Close', alt: 'Logo', xpath: '//table//tr[2]',
};

function TargetInput({ value, onChange, label, many }: { value: PwTarget | undefined; onChange: (t: PwTarget) => void; label: string; many?: boolean }) {
  const t = value || css();
  const set = (patch: Partial<PwTarget>) => onChange({ ...t, ...patch });
  const position = t.nth && t.nth !== 'first' && t.nth !== 'last';
  const hasExact = !['css', 'xpath', 'testid'].includes(t.by);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <select aria-label={`${label}: find by`} value={t.by} onChange={e => set({ by: e.target.value as PwBy })} style={{ width: 100, flexShrink: 0 }}>
          {(Object.keys(PW_BY_LABELS) as PwBy[]).map(b => <option key={b} value={b}>{PW_BY_LABELS[b]}</option>)}
        </select>
        <select aria-label={`${label}: value or expression`} value={t.value.kind} onChange={e => set({ value: { ...t.value, kind: e.target.value as 'const' | 'expr' } })}
          style={{ width: 96, flexShrink: 0 }} title="A fixed text, or a JavaScript expression">
          <option value="const">value</option>
          <option value="expr">expression</option>
        </select>
        <input aria-label={label} value={t.value.value} onChange={e => set({ value: { ...t.value, value: e.target.value } })} spellCheck={false}
          placeholder={t.value.kind === 'expr' ? "'#row-' + item.id" : BY_PLACEHOLDER[t.by]} style={{ ...mono, flex: '1 1 160px' }} />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: 'var(--text-3)' }}>
        {t.by === 'role' && (
          <input aria-label={`${label}: accessible name`} value={t.name || ''} onChange={e => set({ name: e.target.value })} placeholder="visible name (Log in)" style={{ width: 170 }} />
        )}
        {hasExact && (
          <label className="flex items-center gap-1"><input type="checkbox" checked={!!t.exact} onChange={e => set({ exact: e.target.checked })} /> exact</label>
        )}
        <select aria-label={`${label}: which match`} value={position ? 'n' : t.nth || ''} onChange={e => set({ nth: e.target.value === 'n' ? '2' : e.target.value })} style={{ width: 'auto' }}>
          <option value="">{many ? 'every match' : 'only match'}</option>
          <option value="first">first match</option>
          <option value="last">last match</option>
          <option value="n">match number…</option>
        </select>
        {position && <input aria-label={`${label}: match number`} type="number" min={1} value={t.nth} onChange={e => set({ nth: e.target.value || '1' })} style={{ width: 60 }} />}
        <input aria-label={`${label}: iframe selector`} value={t.frame || ''} onChange={e => set({ frame: e.target.value })} spellCheck={false}
          placeholder="inside iframe (CSS), if any" style={{ ...mono, flex: 1, minWidth: 140 }} />
      </div>
    </div>
  );
}

export function PairsInput({ value, onChange, label, secrets }: { value: PwPair[]; onChange: (v: PwPair[]) => void; label: string; secrets: string[] }) {
  const update = (i: number, patch: Partial<PwPair>) => onChange(value.map((p, j) => j === i ? { ...p, ...patch } : p));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {value.map((p, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 160px) minmax(0, 1fr) 28px', gap: 6, alignItems: 'center' }}>
          <input aria-label={`${label}: name ${i + 1}`} value={p.name} onChange={e => update(i, { name: e.target.value })} placeholder="X-Header" spellCheck={false} style={mono} />
          <ValueInput label={`${label}: value ${i + 1}`} value={p.value} onChange={v => update(i, { value: v })} secrets={secrets} />
          <button type="button" className="tc-icon-btn" aria-label="Remove" title="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}><X size={13} /></button>
        </div>
      ))}
      <div><button type="button" className="tc-btn ghost" onClick={() => onChange([...value, { name: '', value: constant() }])}>+ header</button></div>
    </div>
  );
}

function FieldsInput({ value, onChange }: { value: PwField[]; onChange: (v: PwField[]) => void }) {
  const update = (i: number, patch: Partial<PwField>) => onChange(value.map((f, j) => j === i ? { ...f, ...patch } : f));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {value.map((f, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr) 28px', gap: 6, alignItems: 'center' }}>
          <input aria-label={`Field ${i + 1}: name`} value={f.name} onChange={e => update(i, { name: e.target.value })} placeholder="name" spellCheck={false} style={mono} />
          <input aria-label={`Field ${i + 1}: selector`} value={f.selector} onChange={e => update(i, { selector: e.target.value })} placeholder="CSS (empty: itself)" spellCheck={false} style={mono} />
          <input aria-label={`Field ${i + 1}: attribute`} value={f.attr} onChange={e => update(i, { attr: e.target.value })} placeholder="text, or href…" spellCheck={false} style={mono} />
          <button type="button" className="tc-icon-btn" aria-label="Remove field" title="Remove field" onClick={() => onChange(value.filter((_, j) => j !== i))}><X size={13} /></button>
        </div>
      ))}
      <div><button type="button" className="tc-btn ghost" onClick={() => onChange([...value, { name: '', selector: '', attr: '' }])}>+ field</button></div>
    </div>
  );
}

function ParamInput({ def, value, onChange, secrets }: { def: PwParamDef; value: any; onChange: (v: unknown) => void; secrets: string[] }) {
  switch (def.kind) {
    case 'target': return <TargetInput label={def.label} many={def.many} value={value} onChange={onChange} />;
    case 'value': return <ValueInput label={def.label} value={value} onChange={onChange} placeholder={def.placeholder} secrets={secrets} />;
    case 'pairs': return <PairsInput label={def.label} value={value || []} onChange={onChange} secrets={secrets} />;
    case 'fields': return <FieldsInput value={value || []} onChange={onChange} />;
    case 'select': return (
      <select aria-label={def.label} value={value ?? ''} onChange={e => onChange(e.target.value)} style={{ width: '100%' }}>
        {def.options!.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
    case 'js': return (
      <JsField label={def.label} value={value ?? ''} onChange={onChange} placeholder={def.placeholder} />
    );
    default: return (
      <input aria-label={def.label} type={def.kind === 'number' ? 'number' : 'text'} value={value ?? ''} onChange={e => onChange(e.target.value)} placeholder={def.placeholder}
        spellCheck={false} style={{ width: def.kind === 'number' ? 120 : '100%' }} />
    );
  }
}

function StepForm({ step, onChange, secrets }: { step: PwStep; onChange: (patch: Partial<PwStep>) => void; secrets: string[] }) {
  const def = stepDef(step.type)!;
  const label: React.CSSProperties = { fontSize: 12.5, color: 'var(--text-2)', paddingTop: 6 };
  const setParam = (key: string, v: unknown) => onChange({ params: { ...step.params, [key]: v } });
  return (
    <div style={{ padding: '12px 14px 14px', borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="tc-brick-help" style={{ marginTop: 0 }}><Hint>{def.help}</Hint></div>
      <div className="tc-brick-grid">
        {def.params.map(p => p.kind === 'bool' ? (
          <label key={p.key} className="flex items-center gap-2" style={{ gridColumn: '-2 / -1' }}>
            <input type="checkbox" checked={!!step.params[p.key]} onChange={e => setParam(p.key, e.target.checked)} /> {p.label}
          </label>
        ) : (
          <React.Fragment key={p.key}>
            <span style={label}>{p.label}{p.required && <span style={{ color: 'var(--err)' }}> *</span>}</span>
            <div>
              <ParamInput def={p} value={step.params[p.key]} onChange={v => setParam(p.key, v)} secrets={secrets} />
              {p.help && <div className="tc-brick-help"><Hint>{p.help}</Hint></div>}
            </div>
          </React.Fragment>
        ))}
        {def.saves && <>
          <span style={label}>Save as{def.saves === 'required' && <span style={{ color: 'var(--err)' }}> *</span>}</span>
          <div className="flex items-center" style={{ gap: 6 }}>
            <code style={{ fontSize: 12, color: 'var(--text-3)' }}>data.</code>
            <input aria-label="Save as" value={step.saveAs || ''} onChange={e => onChange({ saveAs: e.target.value })} spellCheck={false}
              placeholder={def.saves === 'optional' ? `${def.saveHint} (empty: not saved)` : def.saveHint} style={{ ...mono, flex: 1 }} />
          </div>
        </>}
        <span style={label}>Only if</span>
        <input aria-label="Only if" value={step.when || ''} onChange={e => onChange({ when: e.target.value })} spellCheck={false} placeholder="always — or data.count > 0" style={{ ...mono, width: '100%' }} />
        <span style={label}>On failure</span>
        <div className="flex items-center" style={{ gap: 14, fontSize: 12, color: 'var(--text)', flexWrap: 'wrap' }}>
          <label className="flex items-center gap-2"><input type="checkbox" checked={!!step.optional} onChange={e => onChange({ optional: e.target.checked })} /> carry on</label>
          {def.timed && (
            <label className="flex items-center gap-2">give up after
              <input aria-label="Timeout in ms" type="number" min={0} value={step.timeout || ''} onChange={e => onChange({ timeout: e.target.value })} placeholder="default" style={{ width: 90 }} /> ms
            </label>
          )}
        </div>
      </div>
    </div>
  );
}

function StepPicker({ onPick, onClose }: { onPick: (type: string) => void; onClose?: () => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const match = PW_STEPS.filter(s => !q || `${s.label} ${s.help} ${s.group}`.toLowerCase().includes(q));
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 6, padding: 14, background: 'var(--surface)', display: 'flex', flexDirection: 'column', gap: 10 }}
      onKeyDown={e => { if (e.key === 'Escape' && onClose) { e.stopPropagation(); onClose(); } }}>
      <div className="flex items-center" style={{ gap: 8 }}>
        <input autoFocus aria-label="Search a step" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search: click, table, download…" style={{ flex: 1, padding: '6px 8px' }}
          onKeyDown={e => { if (e.key === 'Enter' && match.length) { e.preventDefault(); onPick(match[0].type); } }} />
        {onClose && <button type="button" className="tc-icon-btn" aria-label="Close the step list" title="Close the step list" onClick={onClose}><X size={14} /></button>}
      </div>
      {PW_GROUPS.map(g => {
        const defs = match.filter(s => s.group === g);
        return defs.length > 0 && (
          <div key={g}>
            <div className="tc-tree-caption" style={{ marginBottom: 6 }}>{g}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {defs.map(s => (
                <button key={s.type} type="button" className="tc-btn ghost" title={s.help} onClick={() => onPick(s.type)}>{s.label}</button>
              ))}
            </div>
          </div>
        );
      })}
      {match.length === 0 && <div className="tc-brick-help">No step matches. “Playwright code” can do anything else.</div>}
    </div>
  );
}

export function StepEditor({ steps, onChange, problems, secrets, hasUrl }: {
  steps: PwStep[]; onChange: (steps: PwStep[]) => void; problems: PwProblem[]; secrets: string[]; hasUrl: boolean;
}) {
  const [open, setOpen] = useState<string | null>(() => steps.find(s => problems.some(p => p.stepId === s.id))?.id ?? (steps.length === 1 ? steps[0].id : null));
  const [picking, setPicking] = useState(false);
  const head = setupCount(steps);

  const update = (id: string, patch: Partial<PwStep>) => onChange(steps.map(s => s.id === id ? { ...s, ...patch } : s));
  const move = (i: number, by: number) => {
    const next = [...steps];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  const add = (type: string) => {
    const step = newStep(type);
    // Preparation steps only make sense ahead of the page: put them there.
    onChange(stepDef(type)?.group === 'before opening' ? [...steps.slice(0, head), step, ...steps.slice(head)] : [...steps, step]);
    setOpen(step.id);
    setPicking(false);
  };
  const duplicate = (i: number) => {
    const copy = { ...structuredClone(steps[i]), id: newStep(steps[i].type).id };
    onChange([...steps.slice(0, i + 1), copy, ...steps.slice(i + 1)]);
    setOpen(copy.id);
  };

  const opening = <div style={{ fontSize: 11, color: 'var(--text-3)', fontFamily: 'var(--font-mono)', display: 'flex', alignItems: 'center', gap: 8 }}>
    <span style={{ flex: 1, height: 1, background: 'var(--border)' }} /> the page opens here <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
  </div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {hasUrl && head === 0 && steps.length > 0 && opening}
      {steps.map((s, i) => {
        const def = stepDef(s.type);
        const expanded = open === s.id;
        const wrong = problems.some(p => p.stepId === s.id);
        const title = def?.label || s.type;
        return (
          <React.Fragment key={s.id}>
            <div className="tc-step" data-open={expanded || undefined} data-wrong={wrong || undefined} data-off={s.disabled || undefined}>
              <div className="summary-row flex items-center" style={{ gap: 2, padding: '4px 6px 4px 4px' }}>
                <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : s.id)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text)', textAlign: 'left', padding: '4px 2px', fontSize: 12.5 }}>
                  {expanded ? <ChevronDown size={13} style={{ flexShrink: 0 }} /> : <ChevronRight size={13} style={{ flexShrink: 0 }} />}
                  <span style={{ color: 'var(--accent-text)', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>{i + 1}</span>
                  <span style={{ fontWeight: 600, flexShrink: 0, textDecoration: s.disabled ? 'line-through' : undefined }}>{title}</span>
                  <span className="truncate" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>{describeStep(s)}</span>
                  {def?.saves && s.saveAs?.trim() && <span style={{ marginLeft: 'auto', flexShrink: 0, color: 'var(--text-2)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>→ {s.saveAs}</span>}
                </button>
                <button type="button" className="tc-icon-btn" disabled={i === 0} aria-label={`Move step ${i + 1} up`} onClick={() => move(i, -1)}><ArrowUp size={13} /></button>
                <button type="button" className="tc-icon-btn" disabled={i === steps.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => move(i, 1)}><ArrowDown size={13} /></button>
                <button type="button" className="tc-icon-btn" aria-label={`Duplicate step ${i + 1}`} title="Duplicate" onClick={() => duplicate(i)}><CopyPlus size={13} /></button>
                <button type="button" className="tc-icon-btn" aria-label={s.disabled ? `Enable step ${i + 1}` : `Disable step ${i + 1}`} title={s.disabled ? 'Enable' : 'Disable'} onClick={() => update(s.id, { disabled: !s.disabled })}>
                  {s.disabled ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
                <button type="button" className="tc-icon-btn" aria-label={`Delete step ${i + 1}`} title="Delete" onClick={() => onChange(steps.filter(x => x.id !== s.id))}><Trash2 size={13} /></button>
              </div>
              {expanded && def && <StepForm step={s} onChange={patch => update(s.id, patch)} secrets={secrets} />}
            </div>
            {hasUrl && head > 0 && i === head - 1 && opening}
          </React.Fragment>
        );
      })}
      {picking || steps.length === 0
        ? <StepPicker onPick={add} onClose={steps.length ? () => setPicking(false) : undefined} />
        : <div><button type="button" className="tc-btn" onClick={() => setPicking(true)}><Plus size={13} /> Add a step</button></div>}
    </div>
  );
}
