// MDM brick — a guided node that calls the API of a subscribed MDM.
//
// The brick is an ordinary `jsbackend` or `javascript` node whose `data.mdm`
// holds the guided configuration. The node's code is GENERATED from it, so the
// server, the workers, git materialisation and the execution views run it like
// any other code node, and the user can still tweak the code: `codeHash`
// remembers what was generated, so the editor knows when the code was edited
// by hand and asks before regenerating over it.
//
// Used by the editor (client/src/utils/mdmBrick.ts re-exports this file) and by
// POST /mdm/brick, which builds the same node for scripts. Keep it free of Node
// and DOM imports.
import { MDM_ACTIONS, type MdmActionDef, type MdmParamDef } from './catalog';

export type MdmMode = 'jsbackend' | 'javascript';
export type MdmAction = string;

/** A brick input: a fixed value, or a JS expression over `item` (the current input element). */
export interface MdmValue { kind: 'const' | 'expr'; value: string }

export type MdmOutput = 'result' | 'record' | 'goldenId' | 'localId' | 'list' | 'merge' | 'custom';

export interface MdmBrickConfig {
  connectionId: string;
  connectionName: string;
  url: string;
  secretName: string;
  mode: MdmMode;
  action: MdmAction;
  /** Entity code (PART, DOCUMENT…). */
  entity: string;
  /** Run the action once per element of `input` (an array) instead of once. */
  each: boolean;
  params: Record<string, MdmValue>;
  /** upsert, bulk: MDM attribute ← expression. */
  attributes: { attribute: string; value: MdmValue }[];
  qualityMode: 'record' | 'reject';
  matchOnly: boolean;
  /** Steward edit without system: the attributes sent replace all the others. */
  replace?: boolean;
  output: MdmOutput;
  /** output === 'custom': expression over `res` (the MDM answer) and `item`. */
  outputExpr: string;
  /** Condition over `item`; when false the MDM is not called and the input goes through. */
  when?: string;
  /** What to do when the MDM knows nothing by that id. */
  notFound?: 'fail' | 'null';
  /** each: an element in error becomes { error, item } instead of stopping the node. */
  keepGoing?: boolean;
  /** Fail when the MDM refused some of the lines sent. */
  strict?: boolean;
  /** Lists: read every page. */
  allPages?: boolean;
  /** Seconds before a call is given up; '' waits without limit. */
  timeout?: string;
  /** Backend JS: accept the certificate of an internal authority. */
  insecureTls?: boolean;
  /** Hash of the code generated last; differs from the node's code once it is edited by hand. */
  codeHash?: string;
}

export const actionDef = (a: MdmAction): MdmActionDef => MDM_ACTIONS.find(x => x.id === a) || MDM_ACTIONS[0];

export function outputsOf(d: MdmActionDef): MdmOutput[] {
  if (d.returns === 'translation') return ['localId', 'result', 'goldenId', 'merge', 'custom'];
  if (d.returns === 'record') return ['record', 'goldenId', 'result', 'merge', 'custom'];
  return [...(d.list ? ['list' as const] : []), 'result', 'merge', 'custom'];
}

export const MDM_OUTPUT_LABELS: Record<MdmOutput, string> = {
  record: 'The golden record',
  goldenId: 'The golden id only',
  localId: 'The translated local id only',
  list: 'The list only',
  result: 'The raw MDM answer',
  merge: 'The input, enriched with `_mdm`',
  custom: 'A custom expression',
};

export const MDM_MODE_LABELS: Record<MdmMode, { label: string; help: string }> = {
  jsbackend: {
    label: 'Backend JS',
    help: 'Runs in a Node process on the server or on the flow\'s worker. Calls the MDM directly with the API key secret — use it in scheduled and triggered flows.',
  },
  javascript: {
    label: 'Frontend JS',
    help: 'Runs in your browser when run from the editor (through the Orchestrator relay, which signs in to the MDM for you) and in-process on the server during a flow run.',
  },
};

export function defaultConfig(partial: Partial<MdmBrickConfig> = {}): MdmBrickConfig {
  return {
    connectionId: '', connectionName: '', url: '', secretName: '',
    mode: 'jsbackend', action: 'upsert', entity: '', each: false,
    params: {}, attributes: [], qualityMode: 'record', matchOnly: false, replace: false,
    output: 'record', outputExpr: 'res', when: '', notFound: 'fail', keepGoing: false, strict: true, allPages: false,
    timeout: '60', insecureTls: false, ...partial,
  };
}

/** Inputs of an action, keeping what was already filled and proposing the usual expressions. */
export function defaultParams(action: MdmAction, prev: Record<string, MdmValue> = {}): Record<string, MdmValue> {
  const params: Record<string, MdmValue> = {};
  for (const p of actionDef(action).params) {
    const old = prev[p.key];
    if (old?.value) params[p.key] = old;
    else if (p.suggest) params[p.key] = { kind: 'expr', value: p.suggest };
  }
  return params;
}

/* ─── code generation ─────────────────────────────────────────────────────── */

const js = (v: unknown) => JSON.stringify(v);
const has = (v: MdmValue | undefined) => !!v && !!v.value.trim();
const IDENT = /^[A-Za-z_$][\w$]*$/;
const prop = (name: string) => (IDENT.test(name) ? name : js(name));

const parsed = (text: string): { ok: boolean; value?: unknown } => { try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false }; } };

/** Expression text for a brick value. Empty → undefined. */
export function valueCode(v: MdmValue | undefined, kind: MdmParamDef['kind'] = 'text'): string {
  if (!v || !v.value.trim()) return 'undefined';
  if (v.kind === 'expr') return `(${v.value.trim()})`;
  if (kind === 'number') return js(Number(v.value));
  if (kind === 'boolean') return String(v.value === 'true');
  if (kind === 'json') { const p = parsed(v.value); return p.ok ? js(p.value) : js(v.value); }
  return js(v.value);
}

/** JS identifier-safe property access: item.name or item["local field"]. */
export function fieldAccess(base: string, field: string): string {
  return field.split('.').map(p => IDENT.test(p) ? `.${p}` : `[${js(p)}]`).reduce((acc, p) => acc + p, base);
}

/** A param as sent: identifiers are text for the MDM, and a required one is never sent empty. */
function argCode(p: MdmParamDef, v: MdmValue | undefined): string {
  const code = valueCode(v, p.kind);
  if (v?.kind !== 'expr') return code;
  if (p.required) return `${p.kind === 'text' ? 'mdmNeedText' : 'mdmNeed'}(${js(p.label)}, ${code})`;
  return p.kind === 'text' ? `mdmText(${code})` : code;
}

const indentBy = (s: string, n: number) => s.replace(/\n/g, `\n${' '.repeat(n)}`);

function objectCode(rows: [string, string][]): string {
  const flat = `{ ${rows.map(([k, v]) => `${prop(k)}: ${v}`).join(', ')} }`;
  if (!rows.length) return '{}';
  return flat.length <= 90 && !flat.includes('\n') ? flat : `{\n${rows.map(([k, v]) => `  ${prop(k)}: ${indentBy(v, 2)},`).join('\n')}\n}`;
}

/** Path template → a JS string: a literal, or a template with the encoded inputs. */
function pathCode(d: MdmActionDef, c: MdmBrickConfig): string {
  if (!d.path.includes('{')) return js(d.path);
  const byKey = new Map(d.params.map(p => [p.key, p]));
  return `\`${d.path.replace(/\{(\w+)\}/g, (_m, k: string) => {
    const p = byKey.get(k)!, v = c.params[k];
    return v?.kind === 'const' ? encodeURIComponent(v.value.trim()).replace(/[`\\$]/g, '\\$&') : `\${encodeURIComponent(${argCode(p, v)})}`;
  })}\``;
}

/** The fields of one upsert. */
function upsertCode(c: MdmBrickConfig, d: MdmActionDef): string {
  const rows: [string, string][] = [['entity', js(c.entity)]];
  for (const p of d.params) {
    const v = c.params[p.key];
    // A system without the id of its object would register nothing usable.
    if (has(v)) rows.push([p.key, argCode(p.key === 'localId' && has(c.params.system) ? { ...p, required: true } : p, v)]);
  }
  rows.push(['attributes', objectCode(c.attributes.filter(a => a.attribute && has(a.value)).map(a => [a.attribute, valueCode(a.value)]))]);
  rows.push(['qualityMode', js(c.qualityMode)]);
  if (c.matchOnly) rows.push(['matchOnly', 'true']);
  if (c.replace && !has(c.params.system)) rows.push(['replace', 'true']);
  return `{\n${rows.map(([k, v]) => `  ${prop(k)}: ${indentBy(v, 2)},`).join('\n')}\n}`;
}

function callCode(c: MdmBrickConfig, d: MdmActionDef): string {
  if (d.id === 'call') {
    const body = has(c.params.body) ? `, ${valueCode(c.params.body, 'json')}` : '';
    return `mdm(${valueCode(c.params.method)}, String(${valueCode(c.params.path)}).replace(/^\\/?(api\\/v1\\/)?/, '')${body})`;
  }
  if (d.id === 'upsert') return `mdm('POST', 'records/upsert?format=public', ${upsertCode(c, d)})`;
  if (d.id === 'bulk') return `mdmBulk(items.map(item => (${upsertCode(c, d)})))`;

  const path = pathCode(d, c);
  const query: [string, string][] = d.entity === 'query' && c.entity ? [['entity', js(c.entity)]] : [];
  const body: [string, string][] = [], nested = new Map<string, [string, string][]>();
  let raw = '', where = '';
  for (const p of d.params) {
    const v = c.params[p.key];
    if (!has(v) || p.in === 'path') continue;
    if (p.in === 'raw') raw = argCode(p, v);
    else if (p.in === 'attrs') where = valueCode(v, p.kind);
    else if (p.in === 'query') { if (!(d.paged && c.allPages && (p.key === 'limit' || p.key === 'offset'))) query.push([p.key, argCode(p, v)]); }
    else if (p.key.includes('.')) { const [a, b] = p.key.split('.'); nested.set(a, [...(nested.get(a) ?? []), [b, argCode(p, v)]]); }
    else body.push([p.key, argCode(p, v)]);
  }
  for (const [k, rows] of nested) body.push([k, objectCode(rows)]);
  if (d.id === 'iamImport' && !nested.size) body.push(['pno', '{}']);
  if (d.paged && c.allPages) query.push(['limit', '1000'], ['offset', 'offset']);
  else if (d.paged && !has(c.params.limit)) query.push(['limit', '100']);

  let q = query.length ? objectCode(query) : '';
  if (where) q = `{ ...${q || '{}'}, ...mdmFilters(${where}) }`;
  const target = q ? `${path} + mdmQuery(${q})` : path;
  if (d.paged && c.allPages) return `mdmPages(${js(d.list)}, offset => ${target})`;
  const sends = !['GET', 'DELETE'].includes(d.method);
  return `mdm('${d.method}', ${target}${sends ? `, ${raw || objectCode(body)}` : ''})`;
}

/** Shapes `res` (the MDM answer) into the brick output. */
function outputCode(c: MdmBrickConfig, d: MdmActionDef): string {
  const output = outputsOf(d).includes(c.output) ? c.output : outputsOf(d)[0];
  // A write answers { record, … } or the record itself; a read, the public record.
  const record = d.id === 'upsert' ? 'res.record' : ['resolve', 'get'].includes(d.id) ? 'res' : '(res.record ?? res)';
  const goldenId = d.returns === 'translation' ? 'res.goldenId' : `(${record}._mdm?.goldenId ?? ${record}._id)`;
  const orNull = canBeMissing(d) && c.notFound === 'null' ? 'res && ' : '';
  switch (output) {
    case 'record': return `${orNull}${record}`;
    case 'goldenId': return `${orNull}${goldenId}`;
    case 'localId': return `${orNull}res.localId`;
    case 'list': return `res.${d.list}`;
    case 'merge': {
      // `_mdm.goldenId` is there whatever the action, for the brick that comes next.
      const found = d.returns ? `${orNull}({ ...res, goldenId: ${goldenId} })` : 'res';
      return `{ ...(item && typeof item === 'object' && !Array.isArray(item) ? item : { value: item }), _mdm: ${found} }`;
    }
    case 'custom': return `(${c.outputExpr.trim() || 'res'})`;
    default: return 'res';
  }
}

/** Actions that look something up, for which "unknown" may be a normal answer. */
export const canBeMissing = (d: MdmActionDef): boolean => ['resolve', 'translate', 'get', 'details', 'upsert', 'user', 'modelGet', 'iamAccess'].includes(d.id);

const usesEntity = (c: MdmBrickConfig, d: MdmActionDef) => !!d.entity && !!c.entity;
export const describe = (c: MdmBrickConfig): string => { const d = actionDef(c.action); return `${d.label}${usesEntity(c, d) ? ` · ${c.entity}` : ''}`; };

/** Helpers of the generated code, written only when it calls them. */
const HELPERS: { name: string; code: string }[] = [
  { name: 'mdmNeed', code: `// An empty identifier must stop here, not reach the MDM as "undefined".
function mdmNeed(name, value) {
  if (value === undefined || value === null || value === '') throw new Error('MDM brick: ' + name + ' is empty');
  return value;
}` },
  { name: 'mdmNeedText', code: 'const mdmNeedText = (name, value) => String(mdmNeed(name, value));' },
  { name: 'mdmText', code: 'const mdmText = value => (value === undefined || value === null ? undefined : String(value));' },
  { name: 'mdmQuery', code: `function mdmQuery(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  return q.size ? '?' + q : '';
}` },
  { name: 'mdmFilters', code: "const mdmFilters = attributes => Object.fromEntries(Object.entries(attributes || {}).map(([k, v]) => ['a.' + k, v]));" },
  { name: 'mdmPages', code: `async function mdmPages(list, path) {
  const rows = [];
  for (;;) {
    const page = await mdm('GET', path(rows.length));
    rows.push(...page[list]);
    if (!page[list].length || rows.length >= page.total) return { [list]: rows, total: rows.length };
  }
}` },
  { name: 'mdmBulk', code: `async function mdmBulk(items) {
  const all = { total: 0, ok: 0, failed: 0, results: [] };
  for (let i = 0; i < items.length; i += 5000) {
    const r = await mdm('POST', 'records/bulk', { items: items.slice(i, i + 5000) });
    for (const k of ['total', 'ok', 'failed']) all[k] += r[k];
    all.results.push(...r.results.map(x => ({ ...x, index: x.index + i })));
  }
  return all;
}` },
  { name: 'mdmOrNull', code: `// Unknown id → null. An unknown entity or system stays an error: it is a mistake in the settings.
const mdmOrNull = call => call.catch(e => { if (e.status === 404 && !/Unknown /.test(e.message)) return null; throw e; });` },
];

const REFUSED: Record<NonNullable<MdmActionDef['refusals']>, string> = {
  iam: "Object.entries(res).flatMap(([kind, r]) => (r?.skipped || []).map(s => kind + ' ' + s.name + ': ' + s.reason))",
  bulk: "res.results.filter(r => !r.ok).map(r => 'element ' + r.index + ': ' + r.error)",
  ids: "res.failed.map(f => f.id + ': ' + f.error)",
};

function refusedCode(d: MdmActionDef, strict: boolean): string {
  if (!d.refusals) return '';
  return `const refused = ${REFUSED[d.refusals]};
${d.refusals === 'iam' ? `for (const [kind, r] of Object.entries(res)) if (r?.skipped) console.log(kind + ': ' + r.created + ' created, ' + r.updated + ' updated, ' + r.unchanged + ' unchanged, ' + r.skipped.length + ' refused');
for (const w of res.warnings || []) console.log('warning: ' + w);
` : ''}${strict
    ? "if (refused.length) throw new Error('MDM: ' + refused.length + ' line(s) refused, the others were accepted. ' + refused.slice(0, 20).join(' · '));"
    : "for (const line of refused) console.log('refused: ' + line);"}
`;
}

function runCode(c: MdmBrickConfig, d: MdmActionDef): string {
  const call = callCode(c, d), out = outputCode(c, d), when = c.when?.trim();
  const awaited = canBeMissing(d) && c.notFound === 'null' ? `await mdmOrNull(${call})` : `await ${call}`;
  const once = `const res = ${awaited};\n${refusedCode(d, c.strict !== false)}`;
  if (d.id === 'bulk') {
    return `const ${when ? 'all' : 'items'} = Array.isArray(input) ? input : [input];
${when ? `const items = all.filter(item => (${when}));\n` : ''}const item = input;
${once}console.log('MDM bulk: ' + res.ok + ' of ' + res.total + ' element(s) written');
const result = ${out};`;
  }
  if (!c.each) {
    return when
      ? `const item = input;
let result = item;   // the condition is false: the input goes through
if (${when}) {
  ${indentBy(once, 2).trimEnd()}
  result = ${indentBy(out, 2)};
} else console.log('MDM ${d.id}: skipped, the condition is false');`
      : `const item = input;\n${once}const result = ${out};`;
  }
  const body = `${once}results.push(${out});`;
  return `const items = Array.isArray(input) ? input : [input];
const results = [];
${c.keepGoing ? 'let failed = 0;\n' : ''}for (const item of items) {
${when ? `  if (!(${when})) { results.push(item); continue; }\n` : ''}${c.keepGoing
    ? `  try {\n    ${indentBy(body, 4)}\n  } catch (e) {\n    failed++;\n    console.log('MDM ${d.id}: ' + e.message);\n    results.push({ error: e.message, item });\n  }`
    : `  ${indentBy(body, 2)}`}
}
console.log('MDM ${d.id}: ' + results.length + ' item(s)'${c.keepGoing ? " + (failed ? ', ' + failed + ' in error' : '')" : ''});
const result = results;`;
}

/** Generate the node code for a brick configuration. */
export function generateMdmCode(c: MdmBrickConfig): string {
  const d = actionDef(c.action);
  const proxy = `/api/v1/mdm/connections/${c.connectionId}/proxy`;
  const keyLine = c.secretName
    ? `  key: '\${{ secrets.${c.secretName} }}',   // Orchestrator secret, resolved when the node runs`
    : `  key: '',   // no API key secret on this MDM connection: calls carry the user's token`;
  const header = [
    `// ── MDM brick · ${oneLine(c.connectionName) || 'MDM'} · ${oneLine(describe(c))}`,
    `// ${d.verb} — generated from the brick settings (⚙ MDM on the node).`,
    `// You can edit this code; reconfiguring the brick asks before overwriting your edits.`,
  ].join('\n');
  const seconds = Number(c.timeout) > 0 ? Number(c.timeout) : 0;

  const client = `const MDM = {
  url: ${js(c.url)},
${keyLine}
  relay: ${js(proxy)},   // used from the browser, where secrets are not resolved
};

async function mdm(method, path, body) {
  const key = MDM.key && !MDM.key.startsWith('$' + '{{') && MDM.key !== 'undefined' ? MDM.key : '';
  const browser = typeof window !== 'undefined' && typeof localStorage !== 'undefined';
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let url = MDM.url + '/api/v1/' + path;
  if (browser && !key) {
    url = MDM.relay + '/' + path;
    const jwt = localStorage.getItem('orchestrator_jwt');
    if (jwt) headers.Authorization = 'Bearer ' + jwt;
  } else if (key) {
    headers.Authorization = 'ApiKey ' + key;
  }
  const r = await fetch(url, { method, headers, credentials: 'include', body: body === undefined ? undefined : JSON.stringify(body)${seconds ? `, signal: AbortSignal.timeout(${Math.round(seconds * 1000)})` : ''} });
  const answer = await r.text();
  let data = answer;
  try { data = answer ? JSON.parse(answer) : null; } catch { /* not JSON */ }
  if (!r.ok) {
    const details = data?.error?.details ? ' ' + JSON.stringify(data.error.details).slice(0, 1000) : '';
    throw Object.assign(new Error('MDM ' + method + ' ' + path + ' → HTTP ' + r.status + ': ' + (data?.error?.message || answer) + details), { status: r.status });
  }
  return data;
}`;

  const run = runCode(c, d);
  let used = run;
  const helpers = [...HELPERS].reverse().filter(h => { const on = new RegExp(`\\b${h.name}\\(`).test(used); if (on) used += h.code; return on; }).reverse();
  const all = [client, ...helpers.map(h => h.code), run].join('\n\n');

  if (c.mode === 'jsbackend') {
    const tls = c.insecureTls ? "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';   // MDM behind an internal authority: certificates are not checked in this node\n\n" : '';
    // A block: flow variables are declared around this code, and one of them may be called `item` or `result`.
    return `${header}\n\n${tls}{\n${all.replace(/^(?=.)/gm, '  ')}\n\n  output = result;\n}\n`;
  }
  // Frontend JS: the editor runs plain functions — keep everything inside an async IIFE.
  return `${header}\n\nreturn (async () => {\n${all.replace(/^(?=.)/gm, '  ')}\n\n  return result;\n})();\n`;
}

/** Text put in a comment: never lets a name close it, nor a secret be written there. */
const oneLine = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\$\{\{/g, '{{');

/** Small stable hash (FNV-1a) to tell generated code from hand-edited code. */
export function hashCode(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

export const isCodeTweaked = (code: string | undefined, cfg: { codeHash?: string } | undefined): boolean =>
  !!cfg?.codeHash && hashCode(code || '') !== cfg.codeHash;

export type MdmSection = 'connection' | 'action' | 'inputs' | 'output';
export interface MdmProblem { section: MdmSection; text: string }

/** What is missing before the brick can be generated. */
export function validateConfig(c: MdmBrickConfig): MdmProblem[] {
  const out: MdmProblem[] = [];
  const add = (section: MdmSection, text: string) => out.push({ section, text });
  const d = MDM_ACTIONS.find(a => a.id === c.action);
  if (!c.connectionId) add('connection', 'Choose an MDM.');
  if (c.mode === 'jsbackend' && c.connectionId && !c.secretName) add('connection', 'Backend JS needs an API key secret on the MDM connection (Settings → MDM).');
  if (c.timeout && !(Number(c.timeout) > 0)) add('connection', 'The time limit is a number of seconds.');
  if (!d) { add('action', `Unknown action "${c.action}".`); return out; }
  if (d.needsEntity && !c.entity) add('action', 'Choose an entity.');
  for (const p of d.params) {
    const v = c.params[p.key];
    if (p.required && !has(v)) add('inputs', `${p.label} is required.`);
    if (!has(v) || v!.kind !== 'const') continue;
    if (p.kind === 'json' && !parsed(v!.value).ok) add('inputs', `${p.label} is not valid JSON.`);
    if (p.kind === 'number' && !Number.isFinite(Number(v!.value))) add('inputs', `${p.label} is not a number.`);
    if (p.kind === 'boolean' && !/^(true|false)$/.test(v!.value)) add('inputs', `${p.label} is true or false.`);
    if (p.kind === 'choice' && !p.options!.includes(v!.value)) add('inputs', `${p.label} is one of ${p.options!.join(', ')}.`);
  }
  if (d.attributes) {
    if (has(c.params.system) && !has(c.params.localId)) add('inputs', 'Local id is required with a source system.');
    const names = c.attributes.map(a => a.attribute).filter(Boolean);
    for (const n of new Set(names.filter((x, i) => names.indexOf(x) !== i))) add('inputs', `${n} is sent twice.`);
    for (const a of c.attributes) if (!a.attribute !== !has(a.value)) add('inputs', a.attribute ? `${a.attribute} has no value: fill it in or remove it.` : 'An attribute has a value but no name.');
  }
  if (c.output === 'custom' && !c.outputExpr.trim()) add('output', 'Write the output expression.');
  return out;
}

/** The node a configuration makes, as the editor stores it. */
export function brickNodeData(c: MdmBrickConfig) {
  const code = generateMdmCode(c);
  return { type: c.mode, language: c.mode, code, mdm: { ...c, codeHash: hashCode(code) } };
}
