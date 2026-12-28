import { tr, trx } from '../../i18n';
import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowRightLeft, Check as CheckIcon, ChevronRight, Copy, Database, FileCode, Loader2, LogOut, Plus, Server, Trash2, Wand2, X, Zap } from 'lucide-react';
import { Check, Choice, Section, ValueInput , brickMsg } from '../brick/brickUi';
import { BrickPanel, type BrickThen } from '../brick/BrickPanel';
import { Combobox, type ComboOption, type ComboOptions } from '../brick/Combobox';
import { useContextMenu } from '../ContextMenu';
import type { NodeView } from '../../utils/nodeViews';
import { syntaxError } from '../../utils/playwrightScripts';
import { mdmApi, type MdmAttribute, type MdmConnection, type MdmModel } from '../../api/mdmApi';
import {
  MDM_ACTIONS, MDM_MODE_LABELS, MDM_OUTPUT_LABELS, actionDef, canBeMissing, defaultConfig, defaultParams, describe, fieldAccess, generateMdmCode, outputsOf, validateConfig,
  type MdmBrickConfig, type MdmMode, type MdmParamKind, type MdmSection, type MdmValue,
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

const GROUPS = [...new Set(MDM_ACTIONS.map(a => a.group))];
const BOOLEANS: ComboOption[] = [{ value: 'true', label: 'true' }, { value: 'false', label: 'false' }];
const byId = (list: { _id: string; name: string; code?: string }[] = []): ComboOption[] =>
  list.map(x => ({ value: x._id, label: x.code && x.code !== x.name ? `${x.code} — ${x.name}` : x.name, text: x.code || x.name }));
const byName = (list: { name: string; title: string }[] = []): ComboOption[] =>
  list.map(x => ({ value: x.name, label: x.title && x.title !== x.name ? `${x.name} — ${x.title}` : x.name }));

export const MdmBrickPanel: React.FC<Props> = ({ initial, onSubmit, onSwitch, onClose }) => {
  const [section, setSection] = useState<MdmSection>('connection');
  const [search, setSearch] = useState('');
  const menu = useContextMenu();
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

  // Keep url / secret in step with the connection as it is now (edited in Settings → MDM).
  useEffect(() => {
    const c = connections?.find(x => x._id === cfg.connectionId);
    if (c && (c.url !== cfg.url || c.secretName !== cfg.secretName || c.name !== cfg.connectionName)) chooseConnection(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connections]);

  const def = actionDef(cfg.action);
  const outputs = outputsOf(def);
  /** The bulk action already takes the whole list. */
  const each = cfg.each && def.id !== 'bulk';
  const entity = model?.entities.find(e => e.code === cfg.entity) || null;
  const sysById = useMemo(() => new Map((model?.systems || []).map(s => [s._id, s])), [model]);
  const systemOptions = useMemo((): ComboOption[] => {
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
    .map(r => ({ value: r._id, label: r.name, text: r.name }));
  /** ORGANISATION.SPACE: far too many pairs to list, so they are built from what is typed. */
  const contextOptions = (typed: string): ComboOption[] => {
    const [org, space = ''] = typed.split('.');
    const out: ComboOption[] = [];
    for (const o of model?.orgs || []) {
      if (!`${o.name} ${o.title}`.toLowerCase().includes(org)) continue;
      for (const s of model?.spaces || []) {
        if (`${s.name} ${s.title}`.toLowerCase().includes(space)) out.push({ value: `${o.name}.${s.name}`, label: `${o.name}.${s.name}` });
        if (out.length >= 500) return out;
      }
    }
    return out;
  };
  const listFor = (kind: MdmParamKind): ComboOptions | undefined => {
    switch (kind) {
      case 'boolean': return BOOLEANS;
      case 'system': return systemOptions;
      case 'systemId': return byId(model?.systems);
      case 'state': return stateOptions;
      case 'relation': return relationOptions;
      case 'entityId': return byId(model?.entities);
      case 'lifecycle': return byId(model?.lifecycles);
      case 'contract': return byId(model?.contracts);
      case 'subscription': return byId(model?.subscriptions);
      case 'context': return model?.orgs?.length ? contextOptions : undefined;
      case 'org': return byName(model?.orgs);
      case 'space': return byName(model?.spaces);
      case 'role': return byName(model?.roles);
      default: return undefined;
    }
  };
  /** Nothing to offer: a plain field. */
  const optionsFor = (kind: MdmParamKind) => { const l = listFor(kind); return Array.isArray(l) && !l.length ? undefined : l; };
  /** What an attribute expects, when its name does not say it. */
  const attributeHint = (a?: MdmAttribute): string => {
    if (!a) return '';
    if (a.type === 'reference') return `Golden id of a ${model?.entities.find(e => e._id === a.refEntityId)?.code || 'record'}: get it with “Resolve local id” in a brick placed before.`;
    return '';
  };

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
    set({ action: a, params: defaultParams(a, cfg.params), output: outputsOf(d).includes(cfg.output) ? cfg.output : outputsOf(d)[0] });
  };

  const query = search.trim().toLowerCase();
  const matches = MDM_ACTIONS.filter(a => !query || query.split(/\s+/).every(w => `${a.label} ${a.verb} ${a.help} ${a.group} ${tr(a.label)} ${tr(a.help)}`.toLowerCase().includes(w)));
  const errors = validateConfig(cfg);
  const code = useMemo(() => generateMdmCode(cfg), [cfg]);
  const syntax = useMemo(() => (errors.length ? null : syntaxError(code)), [errors.length, code]);
  const fallback = `MDM · ${describe(cfg)}`;
  const dirty = label !== saved.label || JSON.stringify(cfg) !== JSON.stringify(saved.cfg);
  const at = (s: MdmSection) => errors.filter(e => e.section === s).map(e => brickMsg(e.text));
  const filled = def.params.filter(p => cfg.params[p.key]?.value).length;

  const apply = (then: BrickThen) => {
    // Another view asked for: with nothing (valid) to apply, just go there.
    if (then !== 'close' && then !== 'stay' && initial && (!dirty || errors.length || syntax)) { onSwitch(then); return; }
    const name = label.trim() || fallback;
    onSubmit({ config: cfg, code, label: name, then });
    setLabel(name);
    setSaved({ cfg, label: name });
  };

  return (
    <BrickPanel
      name={tr('MDM brick')} icon={<Database size={15} style={{ color: 'var(--accent-text)' }} />}
      nodeId={initial?.nodeId} views={initial?.views ?? []} label={label} onLabel={setLabel} fallback={fallback}
      code={code} codeTitle={MDM_MODE_LABELS[cfg.mode].label} syntax={syntax} dirty={dirty} codeTweaked={!!initial?.codeTweaked} onApply={apply} onClose={onClose}
      current={section} onCurrent={id => setSection(id as MdmSection)}
      groups={[{ caption: tr('mdm brick'), sections: [
        { id: 'connection', label: tr('Connection'), icon: Database, summary: cfg.connectionName || tr('no MDM'), problems: at('connection') },
        { id: 'action', label: tr('Action'), icon: Zap, summary: describe(cfg), problems: at('action') },
        { id: 'inputs', label: tr('Inputs'), icon: ArrowRightLeft, summary: tr('{0} of {1}{2}', filled, def.params.length, def.attributes ? tr(', {0} attributes', cfg.attributes.length) : ''), problems: at('inputs') },
        { id: 'output', label: tr('Output'), icon: LogOut, summary: tr(MDM_OUTPUT_LABELS[cfg.output]).replace(/`/g, ''), problems: at('output') },
      ] }]}>
          {/* ── 1. Mode & MDM ── */}
          {section === 'connection' && <>
            <Section title={tr('Run as')}>
              <div className="tc-brick-cards">
                {(Object.keys(MDM_MODE_LABELS) as MdmMode[]).map(m => (
                  <Choice key={m} active={cfg.mode === m} onClick={() => set({ mode: m })}
                    icon={m === 'jsbackend' ? <Server size={16}/> : <FileCode size={16}/>}
                    title={tr(MDM_MODE_LABELS[m].label)} text={tr(MDM_MODE_LABELS[m].help)} />
                ))}
              </div>
            </Section>
            <Section title={tr('MDM')}>
              {connections === null ? <div className="tc-brick-help"><Loader2 size={12} className="animate-spin inline" />{' '}{tr('loading…')}</div>
                : connections.length === 0 ? (
                  <div className="tc-brick-help" style={{ marginTop: 0 }}>
                    {trx('{0} Add one in {1}.', connError || tr('No MDM is subscribed yet.'), <a href="#/settings?tab=mdm" style={{ color: 'var(--accent-text)' }}>{tr('Settings → MDM')}</a>)}
                  </div>
                ) : (
                  <div className="tc-brick-cards">
                    {connections.map(c => (
                      <Choice key={c._id} active={cfg.connectionId === c._id} onClick={() => chooseConnection(c)}
                        icon={<Database size={15} style={{ color: 'var(--accent-text)' }} />} title={c.name}
                        text={`${c.url}${c.secretName ? tr(' · key {0}', c.secretName) : tr(' · user token')}${c.description ? ` — ${c.description}` : ''}`} />
                    ))}
                  </div>
                )}
              {cfg.connectionId && (
                <div className="tc-brick-help">
                  {modelLoading ? <><Loader2 size={12} className="animate-spin inline" />{' '}{tr('reading the MDM model…')}</>
                    : modelError ? <span style={{ color: 'var(--err)' }}><AlertCircle size={12} className="inline" />{' '}{trx('{0} — you can still type codes by hand.', modelError)}</span>
                    : model ? <span style={{ color: 'var(--ok)' }}><CheckIcon size={12} className="inline" />{' '}{trx('{0} entities · {1} systems', model.entities.length, model.systems.length)}</span> : null}
                </div>
              )}
            </Section>
            <Section title={tr('Calls')}>
              <div className="tc-brick-grid">
                <span className="lbl">{tr('Time limit')}</span>
                <div>
                  <input aria-label={tr('Time limit in seconds')} inputMode="numeric" value={cfg.timeout ?? ''} onChange={e => set({ timeout: e.target.value.trim() })} placeholder={tr('none')} style={{ width: 104 }} />
                  <div className="tc-brick-help">{trx('Seconds per call. Empty: no limit.{0}', cfg.mode === 'javascript' && tr(' From the browser, the Orchestrator relay stops at 30 seconds.'))}</div>
                </div>
              </div>
              {cfg.mode === 'jsbackend' && (
                <Check checked={!!cfg.insecureTls} onChange={insecureTls => set({ insecureTls })}
                  hint={tr("For an MDM behind an internal authority the machine does not know. Applies to every call of this node; installing the authority's certificate on the machine is safer.")}>
                  {tr('Do not check the MDM certificate')}
                </Check>
              )}
            </Section>
          </>}

          {/* ── 2. Action ── */}
          {section === 'action' && <>
            <Section title={tr('Action')}>
              <input type="search" aria-label={tr('Search an action')} value={search} onChange={e => setSearch(e.target.value)} placeholder={tr('Search {0} actions: resolve, import, POST /records…', MDM_ACTIONS.length)} style={{ width: '100%', marginBottom: 6 }} />
              {GROUPS.map(g => {
                const list = matches.filter(a => a.group === g);
                if (!list.length) return null;
                return (
                  <details key={`${g}${query ? '?' : ''}`} className="tc-brick-group" open={!!query || g === def.group}>
                    <summary><ChevronRight size={13} /> {tr(g)} <span className="n">{list.length}</span></summary>
                    <div className="tc-brick-cards">
                      {list.map(a => (
                        <div key={a.id} className="grid" onContextMenu={e => menu.open(e, [
                          { label: tr('Choose this action'), icon: CheckIcon, onSelect: () => chooseAction(a.id) },
                          { label: tr('Copy its route'), icon: Copy, onSelect: () => void navigator.clipboard?.writeText(a.verb) },
                        ], tr(a.label))}>
                          <Choice active={cfg.action === a.id} onClick={() => chooseAction(a.id)} title={tr(a.label)} text={a.verb} />
                        </div>
                      ))}
                    </div>
                  </details>
                );
              })}
              {!matches.length && <div className="tc-brick-help">{trx('No action for “{0}”. Any other route can be called with “Any API call”.', search)}</div>}
              {menu.element}
            </Section>
            <Section title={tr(def.label)}>
              <div className="tc-brick-help lead" style={{ marginTop: 0 }}>{tr(def.help)}</div>
              <div className="tc-brick-help">{trx('Right needed by the API key: {0}.', tr(def.right))}</div>
              {def.destructive && <div className="tc-brick-help" style={{ color: 'var(--warn)' }}><AlertCircle size={12} className="inline" />{' '}{trx('Cannot be undone.{0}', cfg.each && tr(' It runs on every element of the list.'))}</div>}
            </Section>
            {def.entity && (
              <Section title={tr('Entity')} hint={def.entity === 'pick' ? tr('Only used to offer its states and relations.') : !def.needsEntity ? tr('Empty: every entity.') : undefined}>
                <Combobox label={tr('Entity')} value={cfg.entity} onChange={entity => set({ entity })} placeholder="PART"
                  options={(model?.entities || []).map(e => ({ value: e.code, label: `${e.code} — ${e.name}` }))} />
              </Section>
            )}
            <Section title={tr('When it runs')}>
              {def.id === 'bulk'
                ? <div className="tc-brick-help" style={{ marginTop: 0 }}>{trx('The whole input list is sent; {0} is each element.', <code>item</code>)}</div>
                : <Check checked={cfg.each} onChange={each => set({ each })}
                    hint={<>{trx('Off: one call, {0} is the whole input. On: {1} is each element and the output is a list.', <code>item</code>, <code>item</code>)}</>}>
                    {tr('Run once per element when the input is a list')}
                  </Check>}
              {each && <Check checked={!!cfg.keepGoing} onChange={keepGoing => set({ keepGoing })}
                hint={<>{trx('Its result becomes {0}. Off: the node stops at the first error, what was already sent stays.', <code>{'{ error, item }'}</code>)}</>}>
                {tr('Go on after an element in error')}
              </Check>}
              <div className="tc-brick-grid" style={{ marginTop: 8 }}>
                <span className="lbl">{tr('Only if')}</span>
                <div>
                  <input aria-label={tr('Condition')} value={cfg.when || ''} onChange={e => set({ when: e.target.value })} placeholder="item.status === 'RELEASED'" spellCheck={false} style={{ width: '100%', fontFamily: 'var(--font-mono)' }} />
                  <div className="tc-brick-help">{trx('Expression over {0}. When it is false the MDM is not called{1}. Empty: always.', <code>item</code>, def.id === 'bulk' ? tr(' for that element') : <> {trx('and {0} is the output', <code>item</code>)}</>)}</div>
                </div>
              </div>
            </Section>
          </>}

          {/* ── 3. Inputs ── */}
          {section === 'inputs' && <>
            <Section title={tr('Parameters')} hint={<>
              {trx('A fixed value, or a JavaScript expression over {0}, {1} ({2}).', <code>item</code>, each || def.id === 'bulk' ? tr('the current element of the input list') : tr('the node input'), <code>item.partNumber</code>)}
            </>}>
              {!def.params.length && <div className="tc-brick-help">{tr('This action takes no parameter.')}</div>}
              <div className="tc-brick-grid">
              {def.params.map(p => (
                <React.Fragment key={p.key}>
                  <span className="lbl">{tr(p.label)}{p.required && <span style={{ color: 'var(--err)' }}> *</span>}</span>
                  <div>
                    <ValueInput label={tr(p.label)} value={cfg.params[p.key]} onChange={v => setParam(p.key, v)} multiline={p.kind === 'json'}
                      options={p.options ? p.options.map(o => ({ value: o, label: o })) : optionsFor(p.kind)} placeholder={p.kind === 'json' ? 'item' : undefined} example={p.kind === 'json' ? 'JSON' : 'value'} />
                    {p.help && <div className="tc-brick-help">{tr(p.help)}</div>}
                  </div>
                </React.Fragment>
              ))}
              </div>
            </Section>
            {def.attributes && <>
              <Section title={tr('Attributes sent')} actions={<>
                <button type="button" className="tc-btn ghost" onClick={prefillAttributes} disabled={!entity}
                  title={tr("Fill from the entity's attributes and the field mapping of the source system")}><Wand2 size={12} />{' '}{tr('Prefill from mapping')}</button>
                <button type="button" className="tc-btn" onClick={() => set({ attributes: [...cfg.attributes, { attribute: '', value: { kind: 'expr', value: '' } }] })}><Plus size={12} />{' '}{tr('Attribute')}</button>
              </>}>
                {cfg.attributes.length === 0 && <div className="tc-brick-help">{tr('No attribute: the upsert only registers the cross-reference. Use “Prefill from mapping”.')}</div>}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {cfg.attributes.map((a, i) => {
                    const attr = entity?.attributes.find(x => x.name === a.attribute);
                    const change = (attributes: typeof cfg.attributes) => set({ attributes });
                    const update = (patch: Partial<typeof a>) => change(cfg.attributes.map((x, j) => j === i ? { ...x, ...patch } : x));
                    const hint = attributeHint(attr);
                    return (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 170px) minmax(0, 1fr) 28px', gap: 8, alignItems: 'start' }}
                        onContextMenu={e => {
                          if ((e.target as HTMLElement).closest('input, textarea') && window.getSelection()?.toString()) return;
                          menu.open(e, [
                            { label: tr('Add an attribute below'), icon: Plus, onSelect: () => change([...cfg.attributes.slice(0, i + 1), { attribute: '', value: { kind: 'expr', value: '' } }, ...cfg.attributes.slice(i + 1)]) },
                            { label: tr('Use item.{0}', a.attribute || tr('field')), icon: Wand2, disabled: !a.attribute, onSelect: () => update({ value: { kind: 'expr', value: fieldAccess('item', a.attribute) } }) },
                            'separator',
                            { label: tr('Remove'), icon: X, danger: true, onSelect: () => change(cfg.attributes.filter((_, j) => j !== i)) },
                            { label: tr('Remove all attributes'), icon: Trash2, danger: true, onSelect: () => change([]) },
                          ], a.attribute || 'Attribute');
                        }}>
                        <Combobox label={tr('MDM attribute')} value={a.attribute} onChange={attribute => update({ attribute })} placeholder={tr('attribute')}
                          options={(entity?.attributes || []).filter(x => x.name === a.attribute || !cfg.attributes.some(y => y.attribute === x.name))
                            .map(x => ({ value: x.name, label: `${x.name}${x.required ? ' *' : ''} · ${x.type}` }))} />
                        <div>
                          <ValueInput label={tr('Value of {0}', a.attribute || tr('attribute'))} value={a.value} onChange={v => update({ value: v })} placeholder={attr ? fieldAccess('item', attr.name) : 'item.field'}
                            options={attr?.enumValues?.length ? attr.enumValues.map(x => ({ value: x, label: x })) : attr?.type === 'boolean' ? BOOLEANS : undefined} />
                          {hint && <div className="tc-brick-help">{hint}</div>}
                        </div>
                        <button type="button" className="tc-icon-btn" title={tr('Remove attribute')} aria-label={tr('Remove attribute')} onClick={() => set({ attributes: cfg.attributes.filter((_, j) => j !== i) })}><X size={13} /></button>
                      </div>
                    );
                  })}
                </div>
              </Section>
              <Section title={tr('Rules')}>
                <div className="flex flex-col gap-1">
                  <Check checked={cfg.qualityMode === 'reject'} onChange={on => set({ qualityMode: on ? 'reject' : 'record' })}>{tr('Reject invalid records (quality gate)')}</Check>
                  <Check checked={cfg.matchOnly} onChange={matchOnly => set({ matchOnly })}>{tr('Match only, never create')}</Check>
                  {!cfg.params.system?.value && <Check checked={!!cfg.replace} onChange={replace => set({ replace })}>{tr('Replace every attribute: those not sent are emptied')}</Check>}
                </div>
              </Section>
            </>}
            {menu.element}
          </>}

          {/* ── 4. Output & code ── */}
          {section === 'output' && <>
            <Section title={tr('Node output')}>
              <div className="tc-brick-cards">
                {outputs.map(o => <Choice key={o} active={cfg.output === o} onClick={() => set({ output: o })} title={tr(MDM_OUTPUT_LABELS[o])} />)}
              </div>
              {cfg.output === 'custom' && (
                <input aria-label={tr('Output expression')} value={cfg.outputExpr} onChange={e => set({ outputExpr: e.target.value })} spellCheck={false}
                  placeholder="({ id: res.record._id, state: res.record.state })" style={{ width: '100%', marginTop: 8, fontFamily: 'var(--font-mono)' }} />
              )}
              <div className="tc-brick-help">{trx('{0} is the MDM answer, {1} the input', <code>res</code>, <code>item</code>)}{each ? tr(' element; the node outputs the list of results') : ''}.</div>
            </Section>
            {(def.paged || canBeMissing(def) || def.refusals) && (
              <Section title={tr('Answers')}>
                {def.paged && <Check checked={!!cfg.allPages} onChange={allPages => set({ allPages })} hint={tr('By pages of 1000. Max results and Skip no longer apply.')}>{tr('Read every page')}</Check>}
                {canBeMissing(def) && <Check checked={cfg.notFound === 'null'} onChange={on => set({ notFound: on ? 'null' : 'fail' })} hint={tr('Off: the node fails.')}>{tr('Unknown in the MDM: answer null')}</Check>}
                {def.refusals && <Check checked={cfg.strict !== false} onChange={strict => set({ strict })} hint={tr('The accepted lines stay in the MDM. Off: refused lines are only written in the log.')}>{tr('Fail when the MDM refuses some lines')}</Check>}
              </Section>
            )}
          </>}
    </BrickPanel>
  );
};

export default MdmBrickPanel;
