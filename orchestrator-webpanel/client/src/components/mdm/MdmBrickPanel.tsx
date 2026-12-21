import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowRightLeft, Check as CheckIcon, Database, FileCode, Loader2, LogOut, Plus, Server, Wand2, X, Zap } from 'lucide-react';
import { Check, Choice, Section, ValueInput } from '../brick/brickUi';
import { BrickPanel, type BrickThen } from '../brick/BrickPanel';
import type { NodeView } from '../../utils/nodeViews';
import { mdmApi, type MdmConnection, type MdmModel } from '../../api/mdmApi';
import {
  MDM_ACTIONS, MDM_MODE_LABELS, MDM_OUTPUT_LABELS, actionDef, defaultConfig, fieldAccess, generateMdmCode, validateConfig,
  type MdmBrickConfig, type MdmMode, type MdmValue,
} from '../../utils/mdmBrick';

export interface MdmBrickResult {
  config: MdmBrickConfig;
  code: string;
  label: string;
  then: BrickThen;
}

interface Props {
  /** Existing brick being reconfigured. */
  initial?: { nodeId: string; views: NodeView[]; config: MdmBrickConfig; label: string; codeTweaked: boolean };
  onSubmit: (r: MdmBrickResult) => void;
  /** Leave the settings for another view of the node, as it is. */
  onSwitch: (view: NodeView) => void;
  onClose: () => void;
}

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

export const MdmBrickPanel: React.FC<Props> = ({ initial, onSubmit, onSwitch, onClose }) => {
  const [section, setSection] = useState('connection');
  const [start] = useState<MdmBrickConfig>(() => initial?.config
    ? { ...defaultConfig(), ...initial.config }
    : defaultConfig({ params: defaultParams('upsert', {}) }));
  const [cfg, setCfg] = useState(start);
  const [label, setLabel] = useState(initial?.label || '');
  const [saved, setSaved] = useState({ cfg: start, label });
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
  const fallback = `MDM · ${def.label}${def.needsEntity && cfg.entity ? ` ${cfg.entity}` : ''}`;
  const dirty = label !== saved.label || JSON.stringify(cfg) !== JSON.stringify(saved.cfg);
  const about = (re: RegExp) => errors.filter(e => re.test(e));
  const filled = def.params.filter(p => cfg.params[p.key]?.value).length;

  const apply = (then: BrickThen) => {
    // Another view asked for: with nothing (valid) to apply, just go there.
    if (then !== 'close' && then !== 'stay' && initial && (!dirty || errors.length)) { onSwitch(then); return; }
    const name = label.trim() || fallback;
    onSubmit({ config: cfg, code, label: name, then });
    setLabel(name);
    setSaved({ cfg, label: name });
  };

  return (
    <BrickPanel
      name="MDM brick" icon={<Database size={15} style={{ color: 'var(--accent-text)' }} />}
      nodeId={initial?.nodeId} views={initial?.views ?? []} label={label} onLabel={setLabel} fallback={fallback}
      code={code} codeTitle={MDM_MODE_LABELS[cfg.mode].label} dirty={dirty} codeTweaked={!!initial?.codeTweaked} onApply={apply} onClose={onClose}
      current={section} onCurrent={setSection}
      groups={[{ caption: 'mdm brick', sections: [
        { id: 'connection', label: 'Connection', icon: Database, summary: cfg.connectionName || 'no MDM', problems: about(/MDM/) },
        { id: 'action', label: 'Action', icon: Zap, summary: `${def.label}${def.needsEntity && cfg.entity ? ` ${cfg.entity}` : ''}`, problems: about(/entity/) },
        { id: 'inputs', label: 'Inputs', icon: ArrowRightLeft, summary: `${filled} of ${def.params.length}${cfg.action === 'upsert' ? `, ${cfg.attributes.length} attributes` : ''}`, problems: about(/is required/) },
        { id: 'output', label: 'Output', icon: LogOut, summary: MDM_OUTPUT_LABELS[cfg.output], problems: about(/output/) },
      ] }]}>
          {/* ── 1. Mode & MDM ── */}
          {section === 'connection' && <>
            <Section title="Run as">
              <div className="tc-brick-cards">
                {(Object.keys(MDM_MODE_LABELS) as MdmMode[]).map(m => (
                  <Choice key={m} active={cfg.mode === m} onClick={() => set({ mode: m })}
                    icon={m === 'jsbackend' ? <Server size={16}/> : <FileCode size={16}/>}
                    title={MDM_MODE_LABELS[m].label} text={MDM_MODE_LABELS[m].help} />
                ))}
              </div>
            </Section>
            <Section title="MDM">
              {connections === null ? <div className="tc-brick-help"><Loader2 size={12} className="animate-spin inline" /> loading…</div>
                : connections.length === 0 ? (
                  <div className="tc-brick-help" style={{ marginTop: 0 }}>
                    {connError || 'No MDM is subscribed yet.'} Add one in <a href="/admin?tab=mdm" style={{ color: 'var(--accent-text)' }}>Admin → MDM</a>.
                  </div>
                ) : (
                  <div className="tc-brick-cards">
                    {connections.map(c => (
                      <Choice key={c._id} active={cfg.connectionId === c._id} onClick={() => chooseConnection(c)}
                        icon={<Database size={15} style={{ color: 'var(--accent-text)' }} />} title={c.name}
                        text={`${c.url}${c.secretName ? ` · key ${c.secretName}` : ' · user token'}${c.description ? ` — ${c.description}` : ''}`} />
                    ))}
                  </div>
                )}
              {cfg.connectionId && (
                <div className="tc-brick-help">
                  {modelLoading ? <><Loader2 size={12} className="animate-spin inline" /> reading the MDM model…</>
                    : modelError ? <span style={{ color: 'var(--err)' }}><AlertCircle size={12} className="inline" /> {modelError} — you can still type codes by hand.</span>
                    : model ? <span style={{ color: 'var(--ok)' }}><CheckIcon size={12} className="inline" /> {model.entities.length} entities · {model.systems.length} systems</span> : null}
                </div>
              )}
            </Section>
          </>}

          {/* ── 2. Action ── */}
          {section === 'action' && <>
            <Section title="Action">
              <div className="tc-brick-cards">
                {MDM_ACTIONS.map(a => (
                  <Choice key={a.id} active={cfg.action === a.id} onClick={() => chooseAction(a.id)} title={a.label} text={a.verb} />
                ))}
              </div>
              <div className="tc-brick-help">{def.help}</div>
            </Section>
            {def.needsEntity && (
              <Section title="Entity">
                {model ? (
                  <select aria-label="Entity" value={cfg.entity} onChange={e => set({ entity: e.target.value, attributes: [] })} style={{ width: '100%' }}>
                    <option value="">— choose —</option>
                    {model.entities.map(e => <option key={e._id} value={e.code}>{e.code} — {e.name}</option>)}
                  </select>
                ) : (
                  <input aria-label="Entity code" value={cfg.entity} onChange={e => set({ entity: e.target.value.toUpperCase() })} placeholder="PART"
                    style={{ width: '100%', fontFamily: 'var(--font-mono)' }} />
                )}
              </Section>
            )}
            <Section title="Lists">
              <Check checked={cfg.each} onChange={each => set({ each })}
                hint={<>Off: one call, <code>item</code> is the whole input. On: <code>item</code> is each element and the output is a list.</>}>
                Run once per element when the input is a list
              </Check>
            </Section>
          </>}

          {/* ── 3. Inputs ── */}
          {section === 'inputs' && <>
            <Section title="Parameters" hint={<>
              A fixed value, or a JavaScript expression over <code>item</code>, {cfg.each ? 'the current element of the input list' : 'the node input'} (<code>item.partNumber</code>).
            </>}>
              <div className="tc-brick-grid">
              {def.params.map(p => (
                <React.Fragment key={p.key}>
                  <span className="lbl">{p.label}{p.required && <span style={{ color: 'var(--err)' }}> *</span>}</span>
                  <ValueInput label={p.label} value={cfg.params[p.key]} onChange={v => setParam(p.key, v)} options={optionsFor(p.kind)} />
                </React.Fragment>
              ))}
              </div>
            </Section>
            {cfg.action === 'upsert' && <>
              <Section title="Attributes sent" actions={<>
                <button type="button" className="tc-btn ghost" onClick={prefillAttributes} disabled={!entity}
                  title="Fill from the entity's attributes and the field mapping of the source system"><Wand2 size={12} /> Prefill from mapping</button>
                <button type="button" className="tc-btn" onClick={() => set({ attributes: [...cfg.attributes, { attribute: '', value: { kind: 'expr', value: '' } }] })}><Plus size={12} /> Attribute</button>
              </>}>
                {cfg.attributes.length === 0 && <div className="tc-brick-help">No attribute: the upsert only registers the cross-reference. Use “Prefill from mapping”.</div>}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {cfg.attributes.map((a, i) => {
                    const attr = entity?.attributes.find(x => x.name === a.attribute);
                    const update = (patch: Partial<typeof a>) => set({ attributes: cfg.attributes.map((x, j) => j === i ? { ...x, ...patch } : x) });
                    return (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 170px) minmax(0, 1fr) 28px', gap: 8, alignItems: 'center' }}>
                        {entity ? (
                          <select aria-label="MDM attribute" value={a.attribute} onChange={e => update({ attribute: e.target.value })}>
                            <option value="">—</option>
                            {entity.attributes.map(x => <option key={x.name} value={x.name}>{x.name}{x.required ? ' *' : ''} · {x.type}</option>)}
                          </select>
                        ) : (
                          <input aria-label="MDM attribute" value={a.attribute} onChange={e => update({ attribute: e.target.value })} style={{ fontFamily: 'var(--font-mono)' }} />
                        )}
                        <ValueInput label={`Value of ${a.attribute || 'attribute'}`} value={a.value} onChange={v => update({ value: v })} placeholder={attr ? fieldAccess('item', attr.name) : 'item.field'} />
                        <button type="button" className="tc-icon-btn" title="Remove attribute" aria-label="Remove attribute" onClick={() => set({ attributes: cfg.attributes.filter((_, j) => j !== i) })}><X size={13} /></button>
                      </div>
                    );
                  })}
                </div>
              </Section>
              <Section title="Rules">
                <div className="flex flex-col gap-1">
                  <Check checked={cfg.qualityMode === 'reject'} onChange={on => set({ qualityMode: on ? 'reject' : 'record' })}>Reject invalid records (quality gate)</Check>
                  <Check checked={cfg.matchOnly} onChange={matchOnly => set({ matchOnly })}>Match only, never create</Check>
                </div>
              </Section>
            </>}
          </>}

          {/* ── 4. Output & code ── */}
          {section === 'output' && <>
            <Section title="Node output">
              <div className="tc-brick-cards">
                {def.outputs.map(o => <Choice key={o} active={cfg.output === o} onClick={() => set({ output: o })} title={MDM_OUTPUT_LABELS[o]} />)}
              </div>
              {cfg.output === 'custom' && (
                <input aria-label="Output expression" value={cfg.outputExpr} onChange={e => set({ outputExpr: e.target.value })} spellCheck={false}
                  placeholder="({ id: res.record._id, state: res.record.state })" style={{ width: '100%', marginTop: 8, fontFamily: 'var(--font-mono)' }} />
              )}
              <div className="tc-brick-help"><code>res</code> is the MDM answer, <code>item</code> the input{cfg.each ? ' element; the node outputs the list of results' : ''}.</div>
            </Section>
          </>}
    </BrickPanel>
  );
};

export default MdmBrickPanel;
