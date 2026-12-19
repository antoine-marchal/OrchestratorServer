import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Check, Code2, Database, Loader2, Server, FileCode, Wand2, X } from 'lucide-react';
import { mdmApi, type MdmConnection, type MdmModel } from '../../api/mdmApi';
import {
  MDM_ACTIONS, MDM_MODE_LABELS, MDM_OUTPUT_LABELS, actionDef, defaultConfig, fieldAccess, generateMdmCode, validateConfig,
  type MdmBrickConfig, type MdmMode, type MdmValue,
} from '../../utils/mdmBrick';

export interface MdmBrickResult {
  config: MdmBrickConfig;
  code: string;
  label: string;
  /** Open the code editor right after, to tweak the generated code. */
  openCode: boolean;
}

interface Props {
  /** Existing brick being reconfigured. */
  initial?: { config: MdmBrickConfig; label: string; codeTweaked: boolean };
  onSubmit: (r: MdmBrickResult) => void;
  onClose: () => void;
}

const STEPS = ['Mode & MDM', 'Action', 'Inputs', 'Output & code'] as const;

/** Inputs of an action, keeping what was already filled and proposing the usual expressions. */
function defaultParams(action: MdmBrickConfig['action'], prev: Record<string, MdmValue>): Record<string, MdmValue> {
  const params: Record<string, MdmValue> = {};
  for (const p of actionDef(action).params) {
    const old = prev[p.key];
    if (old && old.value) params[p.key] = old;
    else if (p.key === 'localId') params[p.key] = { kind: 'expr', value: 'item.id' };
    else if (p.key === 'id') params[p.key] = { kind: 'expr', value: 'item._mdm?.goldenId ?? item.goldenId ?? item.id' };
    else if (p.key === 'targetId') params[p.key] = { kind: 'expr', value: 'item.targetGoldenId' };
  }
  return params;
}

const box: React.CSSProperties = { background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 4, fontSize: 12 };
const caption: React.CSSProperties = { fontSize: 10.5, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-3)', fontFamily: 'var(--font-mono)', marginBottom: 6 };
const help: React.CSSProperties = { fontSize: 11, color: 'var(--text-3)', marginTop: 4, lineHeight: 1.45 };

function Choice({ active, onClick, icon, title, text }: { active: boolean; onClick: () => void; icon?: React.ReactNode; title: string; text?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', textAlign: 'left', cursor: 'pointer', borderRadius: 6, color: 'var(--text)',
        background: active ? 'var(--accent-soft)' : 'var(--surface-2)', border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}` }}>
      {icon && <span style={{ marginTop: 1, flexShrink: 0 }}>{icon}</span>}
      <span>
        <span style={{ display: 'block', fontSize: 12.5, fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{title}</span>
        {text && <span style={{ display: 'block', fontSize: 11, color: 'var(--text-3)', marginTop: 2, lineHeight: 1.4 }}>{text}</span>}
      </span>
    </button>
  );
}

/** A brick input: a fixed value (picked from the model when it can be) or a JS expression over `item`. */
function ValueInput({ value, onChange, options, placeholder, label }: {
  value: MdmValue | undefined; onChange: (v: MdmValue) => void; label: string;
  options?: { value: string; label: string }[]; placeholder?: string;
}) {
  const v = value || { kind: options ? 'const' : 'expr', value: '' };
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <select aria-label={`${label}: value or expression`} value={v.kind} onChange={e => onChange({ kind: e.target.value as MdmValue['kind'], value: '' })}
        style={{ ...box, padding: '4px 6px', width: 96, flexShrink: 0 }} title="A fixed value, or a JavaScript expression over `item` (the input)">
        <option value="const">value</option>
        <option value="expr">expression</option>
      </select>
      {v.kind === 'const' && options ? (
        <select aria-label={label} value={v.value} onChange={e => onChange({ ...v, value: e.target.value })} style={{ ...box, padding: '4px 6px', flex: 1, minWidth: 0 }}>
          <option value="">—</option>
          {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : (
        <input aria-label={label} value={v.value} onChange={e => onChange({ ...v, value: e.target.value })}
          placeholder={v.kind === 'expr' ? (placeholder || 'item.id') : 'value'} spellCheck={false}
          style={{ ...box, padding: '4px 8px', flex: 1, minWidth: 0, fontFamily: v.kind === 'expr' ? 'var(--font-mono)' : undefined }} />
      )}
    </div>
  );
}

export const MdmBrickModal: React.FC<Props> = ({ initial, onSubmit, onClose }) => {
  const [step, setStep] = useState(0);
  const [cfg, setCfg] = useState<MdmBrickConfig>(() => initial?.config
    ? { ...defaultConfig(), ...initial.config }
    : defaultConfig({ params: defaultParams('upsert', {}) }));
  const [label, setLabel] = useState(initial?.label || '');
  const [connections, setConnections] = useState<MdmConnection[] | null>(null);
  const [connError, setConnError] = useState<string | null>(null);
  const [model, setModel] = useState<MdmModel | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [modelLoading, setModelLoading] = useState(false);
  const set = (patch: Partial<MdmBrickConfig>) => setCfg(c => ({ ...c, ...patch }));
  const setParam = (key: string, v: MdmValue) => setCfg(c => ({ ...c, params: { ...c.params, [key]: v } }));

  useEffect(() => {
    mdmApi.list().then(setConnections).catch(e => { setConnections([]); setConnError(e.message); });
  }, []);

  // Load the model of the chosen MDM (entities, systems, lifecycles) for the pickers.
  useEffect(() => {
    if (!cfg.connectionId) { setModel(null); return; }
    let live = true;
    setModelLoading(true); setModelError(null);
    mdmApi.model(cfg.connectionId)
      .then(m => { if (live) setModel(m); })
      .catch(e => { if (live) { setModel(null); setModelError(e.message); } })
      .finally(() => { if (live) setModelLoading(false); });
    return () => { live = false; };
  }, [cfg.connectionId]);

  const chooseConnection = (c: MdmConnection) =>
    set({ connectionId: c._id, connectionName: c.name, url: c.url, secretName: c.secretName });

  // Keep url / secret in step with the connection as it is now (edited in Admin → MDM).
  useEffect(() => {
    const c = connections?.find(x => x._id === cfg.connectionId);
    if (c && (c.url !== cfg.url || c.secretName !== cfg.secretName || c.name !== cfg.connectionName)) chooseConnection(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connections]);

  const def = actionDef(cfg.action);
  const entity = model?.entities.find(e => e.code === cfg.entity) || null;
  const sysById = useMemo(() => new Map((model?.systems || []).map(s => [s._id, s])), [model]);
  const systemOptions = useMemo(() => {
    const all = (model?.systems || []).map(s => ({ value: s.code, label: `${s.code} — ${s.name}` }));
    if (!entity) return all;
    // Systems that represent the entity first, with their role.
    const reps = entity.representations.map(r => ({ r, s: sysById.get(r.systemId) })).filter(x => x.s);
    const known = new Set(reps.map(x => x.s!.code));
    return [
      ...reps.map(({ r, s }) => ({ value: s!.code, label: `${s!.code} — ${s!.name} (${r.role})` })),
      ...all.filter(o => !known.has(o.value)),
    ];
  }, [model, entity, sysById]);
  const lifecycle = entity?.lifecycleId ? model?.lifecycles.find(l => l._id === entity.lifecycleId) : null;
  const stateOptions = (lifecycle?.states || []).map(s => ({ value: s.key, label: `${s.key}${s.label && s.label !== s.key ? ` — ${s.label}` : ''}` }));
  const relationOptions = (model?.relations || []).filter(r => !entity || r.sourceEntityId === entity._id || r.targetEntityId === entity._id)
    .map(r => ({ value: r._id, label: r.name }));
  const optionsFor = (kind: string) => kind === 'system' ? systemOptions : kind === 'state' ? (stateOptions.length ? stateOptions : undefined)
    : kind === 'relation' ? relationOptions : undefined;

  /** Attribute mapping prefilled from the entity's representation in the source system. */
  const prefillAttributes = () => {
    if (!entity) return;
    const sys = cfg.params.system?.kind === 'const' ? model?.systems.find(s => s.code === cfg.params.system?.value) : null;
    const rep = sys ? entity.representations.find(r => r.systemId === sys._id) : null;
    const mapped = new Map((rep?.mapping || []).filter(m => m.localField).map(m => [m.attribute, m.localField]));
    set({
      attributes: entity.attributes
        .filter(a => !rep || mapped.has(a.name) || !mapped.size)
        .map(a => ({ attribute: a.name, value: { kind: 'expr', value: fieldAccess('item', mapped.get(a.name) || a.name) } })),
    });
  };

  // Sensible defaults when the action or entity changes.
  const chooseAction = (a: MdmBrickConfig['action']) => {
    const d = actionDef(a);
    set({ action: a, params: defaultParams(a, cfg.params), output: d.outputs.includes(cfg.output) ? cfg.output : d.outputs[0] });
  };

  const errors = validateConfig(cfg);
  const code = useMemo(() => generateMdmCode(cfg), [cfg]);
  const stepErrors = (i: number) => {
    if (i === 0) return errors.filter(e => /MDM|Backend JS/.test(e));
    if (i === 1) return errors.filter(e => /entity/.test(e));
    if (i === 2) return errors.filter(e => /required/.test(e));
    return errors;
  };
  const canNext = stepErrors(step).length === 0;

  const submit = (openCode: boolean) => {
    if (errors.length) return;
    if (initial?.codeTweaked && !confirm('The code of this brick was edited by hand. Regenerate it from these settings and lose those edits?')) return;
    const fallback = `${def.label}${def.needsEntity && cfg.entity ? ` ${cfg.entity}` : ''}`;
    onSubmit({ config: cfg, code, label: label.trim() || `MDM · ${fallback}`, openCode });
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label="MDM brick"
      onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <div style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', borderRadius: 8, width: '100%', maxWidth: 760, margin: '0 16px', maxHeight: 'calc(100vh - 48px)', display: 'flex', flexDirection: 'column' }}>
        {/* Header + stepper */}
        <div className="flex items-center justify-between" style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
          <h2 className="flex items-center gap-2" style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', fontFamily: 'var(--font-mono)' }}>
            <Database size={15} style={{ color: 'var(--accent-text)' }} /> {initial ? 'Configure MDM brick' : 'New MDM brick'}
          </h2>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}><X size={16} /></button>
        </div>
        <ol style={{ display: 'flex', gap: 4, padding: '10px 16px', borderBottom: '1px solid var(--border)', listStyle: 'none', margin: 0 }}>
          {STEPS.map((s, i) => {
            const reachable = i <= step || STEPS.slice(0, i).every((_, j) => stepErrors(j).length === 0);
            return (
              <li key={s} style={{ flex: 1 }}>
                <button type="button" disabled={!reachable} onClick={() => setStep(i)} aria-current={i === step ? 'step' : undefined}
                  style={{ width: '100%', padding: '6px 8px', borderRadius: 4, fontSize: 11.5, fontFamily: 'var(--font-mono)', cursor: reachable ? 'pointer' : 'default',
                    border: `1px solid ${i === step ? 'var(--accent)' : 'var(--border)'}`, background: i === step ? 'var(--surface-hi)' : 'transparent',
                    color: i === step ? 'var(--text)' : reachable ? 'var(--text-2)' : 'var(--text-3)', textAlign: 'left' }}>
                  <span style={{ color: 'var(--accent-text)' }}>{i + 1}</span> {s}
                </button>
              </li>
            );
          })}
        </ol>

        <div style={{ padding: 16, overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* ── 1. Mode & MDM ── */}
          {step === 0 && <>
            <section>
              <div style={caption}>Run as</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {(Object.keys(MDM_MODE_LABELS) as MdmMode[]).map(m => (
                  <Choice key={m} active={cfg.mode === m} onClick={() => set({ mode: m })}
                    icon={m === 'jsbackend' ? <Server size={16} className="text-blue-500" /> : <FileCode size={16} className="text-yellow-600" />}
                    title={MDM_MODE_LABELS[m].label} text={MDM_MODE_LABELS[m].help} />
                ))}
              </div>
            </section>
            <section>
              <div style={caption}>MDM</div>
              {connections === null ? <div style={help}><Loader2 size={12} className="animate-spin inline" /> loading…</div>
                : connections.length === 0 ? (
                  <div style={{ ...help, color: 'var(--warn)' }}>
                    {connError || 'No MDM is subscribed yet.'} Add one in <a href="/admin?tab=mdm" style={{ color: 'var(--accent-text)' }}>Admin → MDM</a>.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
                    {connections.map(c => (
                      <Choice key={c._id} active={cfg.connectionId === c._id} onClick={() => chooseConnection(c)}
                        icon={<Database size={15} style={{ color: 'var(--accent-text)' }} />} title={c.name}
                        text={`${c.url}${c.secretName ? ` · key ${c.secretName}` : ' · user token'}${c.description ? ` — ${c.description}` : ''}`} />
                    ))}
                  </div>
                )}
              {cfg.connectionId && (
                <div style={help}>
                  {modelLoading ? <><Loader2 size={12} className="animate-spin inline" /> reading the MDM model…</>
                    : modelError ? <span style={{ color: 'var(--err)' }}><AlertCircle size={12} className="inline" /> {modelError} — you can still type codes by hand.</span>
                    : model ? <span style={{ color: 'var(--ok)' }}><Check size={12} className="inline" /> {model.entities.length} entities · {model.systems.length} systems</span> : null}
                </div>
              )}
            </section>
          </>}

          {/* ── 2. Action ── */}
          {step === 1 && <>
            <section>
              <div style={caption}>Action</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
                {MDM_ACTIONS.map(a => (
                  <Choice key={a.id} active={cfg.action === a.id} onClick={() => chooseAction(a.id)} title={a.label} text={a.verb} />
                ))}
              </div>
              <div style={help}>{def.help}</div>
            </section>
            {def.needsEntity && (
              <section>
                <div style={caption}>Entity</div>
                {model ? (
                  <select aria-label="Entity" value={cfg.entity} onChange={e => set({ entity: e.target.value, attributes: [] })} style={{ ...box, padding: '6px 8px', width: '100%' }}>
                    <option value="">— choose —</option>
                    {model.entities.map(e => <option key={e._id} value={e.code}>{e.code} — {e.name}</option>)}
                  </select>
                ) : (
                  <input aria-label="Entity code" value={cfg.entity} onChange={e => set({ entity: e.target.value.toUpperCase() })} placeholder="PART"
                    style={{ ...box, padding: '6px 8px', width: '100%', fontFamily: 'var(--font-mono)' }} />
                )}
              </section>
            )}
            <section>
              <label className="flex items-center gap-2" style={{ fontSize: 12, color: 'var(--text)' }}>
                <input type="checkbox" checked={cfg.each} onChange={e => set({ each: e.target.checked })} />
                Run once per element when the input is a list
              </label>
              <div style={help}>Off: one call, <code>item</code> is the whole input. On: <code>item</code> is each element and the output is a list.</div>
            </section>
          </>}

          {/* ── 3. Inputs ── */}
          {step === 2 && <>
            <div style={help}>
              Each input is a fixed <b>value</b> or a JavaScript <b>expression</b> over <code>item</code> — {cfg.each ? 'the current element of the input list' : 'the node input'} (e.g. <code>item.partNumber</code>).
            </div>
            <section style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: '8px 12px', alignItems: 'center' }}>
              {def.params.map(p => (
                <React.Fragment key={p.key}>
                  <label style={{ fontSize: 12, color: 'var(--text-2)' }}>{p.label}{p.required && <span style={{ color: 'var(--err)' }}> *</span>}</label>
                  <ValueInput label={p.label} value={cfg.params[p.key]} onChange={v => setParam(p.key, v)} options={optionsFor(p.kind)} />
                </React.Fragment>
              ))}
            </section>
            {cfg.action === 'upsert' && (
              <section>
                <div className="flex items-center justify-between" style={{ marginBottom: 6 }}>
                  <div style={{ ...caption, marginBottom: 0 }}>Attributes sent</div>
                  <div className="flex gap-2">
                    <button type="button" className="tc-btn ghost" style={{ height: 24, fontSize: 11, padding: '0 8px' }} onClick={prefillAttributes} disabled={!entity}
                      title="Fill from the entity's attributes and the field mapping of the source system">
                      <Wand2 size={12} /> Prefill from mapping
                    </button>
                    <button type="button" className="tc-btn ghost" style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      onClick={() => set({ attributes: [...cfg.attributes, { attribute: '', value: { kind: 'expr', value: '' } }] })}>+ attribute</button>
                  </div>
                </div>
                {cfg.attributes.length === 0 && <div style={help}>No attribute: the upsert only registers the cross-reference. Use “Prefill from mapping”.</div>}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {cfg.attributes.map((a, i) => {
                    const attr = entity?.attributes.find(x => x.name === a.attribute);
                    const update = (patch: Partial<typeof a>) => set({ attributes: cfg.attributes.map((x, j) => j === i ? { ...x, ...patch } : x) });
                    return (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '200px 1fr 24px', gap: 8, alignItems: 'center' }}>
                        {entity ? (
                          <select aria-label="MDM attribute" value={a.attribute} onChange={e => update({ attribute: e.target.value })} style={{ ...box, padding: '4px 6px' }}>
                            <option value="">—</option>
                            {entity.attributes.map(x => <option key={x.name} value={x.name}>{x.name}{x.required ? ' *' : ''} · {x.type}</option>)}
                          </select>
                        ) : (
                          <input aria-label="MDM attribute" value={a.attribute} onChange={e => update({ attribute: e.target.value })} style={{ ...box, padding: '4px 8px', fontFamily: 'var(--font-mono)' }} />
                        )}
                        <ValueInput label={`Value of ${a.attribute || 'attribute'}`} value={a.value} onChange={v => update({ value: v })} placeholder={attr ? fieldAccess('item', attr.name) : 'item.field'} />
                        <button type="button" aria-label="Remove attribute" onClick={() => set({ attributes: cfg.attributes.filter((_, j) => j !== i) })}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}><X size={13} /></button>
                      </div>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', gap: 16, marginTop: 10, fontSize: 12, color: 'var(--text)' }}>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={cfg.qualityMode === 'reject'} onChange={e => set({ qualityMode: e.target.checked ? 'reject' : 'record' })} />
                    Reject invalid records (quality gate)
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={cfg.matchOnly} onChange={e => set({ matchOnly: e.target.checked })} />
                    Match only, never create
                  </label>
                </div>
              </section>
            )}
          </>}

          {/* ── 4. Output & code ── */}
          {step === 3 && <>
            <section>
              <div style={caption}>Node output</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 }}>
                {def.outputs.map(o => <Choice key={o} active={cfg.output === o} onClick={() => set({ output: o })} title={MDM_OUTPUT_LABELS[o]} />)}
              </div>
              {cfg.output === 'custom' && (
                <input aria-label="Output expression" value={cfg.outputExpr} onChange={e => set({ outputExpr: e.target.value })} spellCheck={false}
                  placeholder="({ id: res.record._id, state: res.record.state })" style={{ ...box, padding: '6px 8px', width: '100%', marginTop: 8, fontFamily: 'var(--font-mono)' }} />
              )}
              <div style={help}><code>res</code> is the MDM answer, <code>item</code> the input{cfg.each ? ' element; the node outputs the list of results' : ''}.</div>
            </section>
            <section>
              <div style={caption}>Node name</div>
              <input aria-label="Node name" value={label} onChange={e => setLabel(e.target.value)}
                placeholder={`MDM · ${def.label}${def.needsEntity && cfg.entity ? ` ${cfg.entity}` : ''}`} style={{ ...box, padding: '6px 8px', width: '100%' }} />
            </section>
            <section>
              <div className="flex items-center justify-between" style={caption}>
                <span>Generated code · {MDM_MODE_LABELS[cfg.mode].label}</span>
              </div>
              <pre style={{ ...box, padding: 10, margin: 0, maxHeight: 260, overflow: 'auto', fontSize: 11, fontFamily: 'var(--font-mono)', whiteSpace: 'pre' }}>{code}</pre>
              <div style={help}>The node keeps this as ordinary code: open it with “Create &amp; edit code” (or ✎ on the node) to tweak it.</div>
            </section>
            {initial?.codeTweaked && (
              <div className="flex items-center gap-2" style={{ fontSize: 12, color: 'var(--warn)' }}>
                <AlertCircle size={13} /> The current code was edited by hand: applying these settings regenerates it.
              </div>
            )}
          </>}

          {stepErrors(step).length > 0 && step > 0 && (
            <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, color: 'var(--warn)' }}>
              {stepErrors(step).map(e => <li key={e}>{e}</li>)}
            </ul>
          )}
          {step === 0 && cfg.connectionId && stepErrors(0).length > 0 && (
            <div style={{ fontSize: 11.5, color: 'var(--warn)' }}>{stepErrors(0).join(' ')}</div>
          )}
        </div>

        <div className="flex items-center justify-between" style={{ padding: '10px 16px', borderTop: '1px solid var(--border)' }}>
          <button onClick={step === 0 ? onClose : () => setStep(step - 1)} className="tc-btn ghost" style={{ height: 28, padding: '0 12px', fontSize: 12 }}>
            {step === 0 ? 'Cancel' : <><ArrowLeft size={12} /> Back</>}
          </button>
          <div className="flex gap-2">
            {step < STEPS.length - 1 ? (
              <button onClick={() => setStep(step + 1)} disabled={!canNext} className="tc-btn primary" style={{ height: 28, padding: '0 14px', fontSize: 12 }}>
                Next <ArrowRight size={12} />
              </button>
            ) : <>
              <button onClick={() => submit(true)} disabled={errors.length > 0} className="tc-btn ghost" style={{ height: 28, padding: '0 12px', fontSize: 12 }}>
                <Code2 size={12} /> {initial ? 'Apply' : 'Create'} &amp; edit code
              </button>
              <button onClick={() => submit(false)} disabled={errors.length > 0} className="tc-btn primary" style={{ height: 28, padding: '0 14px', fontSize: 12 }}>
                <Check size={12} /> {initial ? 'Apply' : 'Create brick'}
              </button>
            </>}
          </div>
        </div>
      </div>
    </div>
  );
};

export default MdmBrickModal;
