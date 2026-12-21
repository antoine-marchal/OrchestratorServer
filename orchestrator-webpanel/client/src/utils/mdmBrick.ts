// MDM brick — a guided node that calls the integration API of a subscribed MDM.
//
// The brick is an ordinary `jsbackend` or `javascript` node whose `data.mdm`
// holds the guided configuration. The node's code is GENERATED from it, so the
// server, the workers, git materialisation and the execution views run it like
// any other code node, and the user can still tweak the code: `codeHash`
// remembers what was generated, so the editor knows when the code was edited
// by hand and asks before regenerating over it.

export type MdmMode = 'jsbackend' | 'javascript';

export type MdmAction = 'upsert' | 'resolve' | 'translate' | 'get' | 'search' | 'transition' | 'xref' | 'link';

/** A brick input: a fixed value, or a JS expression over `item` (the current input element). */
export interface MdmValue { kind: 'const' | 'expr'; value: string }

export type MdmOutput = 'result' | 'record' | 'goldenId' | 'localId' | 'merge' | 'custom';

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
  /** upsert: MDM attribute ← expression. */
  attributes: { attribute: string; value: MdmValue }[];
  qualityMode: 'record' | 'reject';
  matchOnly: boolean;
  output: MdmOutput;
  /** output === 'custom': expression over `res` (the MDM answer) and `item`. */
  outputExpr: string;
  /** Hash of the code generated last; differs from the node's code once it is edited by hand. */
  codeHash?: string;
}

export interface MdmActionDef {
  id: MdmAction;
  label: string;
  verb: string;
  help: string;
  /** Inputs the action needs, in display order. */
  params: { key: string; label: string; kind: 'system' | 'state' | 'relation' | 'text'; required: boolean; help?: string }[];
  needsEntity: boolean;
  outputs: MdmOutput[];
}

export const MDM_ACTIONS: MdmActionDef[] = [
  {
    id: 'upsert', label: 'Upsert record', verb: 'POST /records/upsert',
    help: 'Create or update the golden record seen from a source system. Matches by golden id, xref, then match keys; only attributes the system is authoritative for are written.',
    needsEntity: true,
    params: [
      { key: 'system', label: 'Source system', kind: 'system', required: true },
      { key: 'localId', label: 'Local id in that system', kind: 'text', required: true, help: 'Identifier of the object in the source system' },
      { key: 'state', label: 'Initial state (creation only)', kind: 'state', required: false },
    ],
    outputs: ['record', 'goldenId', 'result', 'merge', 'custom'],
  },
  {
    id: 'resolve', label: 'Resolve local id', verb: 'GET /records/resolve',
    help: 'Find the golden record behind an identifier of a system.',
    needsEntity: true,
    params: [
      { key: 'system', label: 'System', kind: 'system', required: true },
      { key: 'localId', label: 'Local id', kind: 'text', required: true },
    ],
    outputs: ['record', 'goldenId', 'merge', 'custom'],
  },
  {
    id: 'translate', label: 'Translate id between systems', verb: 'GET /records/translate',
    help: 'Turn the identifier of an object in one system into its identifier in another (e.g. 3DX → ERP).',
    needsEntity: true,
    params: [
      { key: 'from', label: 'From system', kind: 'system', required: true },
      { key: 'localId', label: 'Local id in the source system', kind: 'text', required: true },
      { key: 'to', label: 'To system', kind: 'system', required: true },
    ],
    outputs: ['localId', 'result', 'goldenId', 'merge', 'custom'],
  },
  {
    id: 'get', label: 'Read golden record', verb: 'GET /records/:id',
    help: 'Read a golden record from its golden id.',
    needsEntity: false,
    params: [{ key: 'id', label: 'Golden id', kind: 'text', required: true }],
    outputs: ['record', 'merge', 'custom'],
  },
  {
    id: 'search', label: 'Search records', verb: 'GET /records',
    help: 'List golden records of an entity, filtered by text, state or system.',
    needsEntity: true,
    params: [
      { key: 'q', label: 'Text (label, local id)', kind: 'text', required: false },
      { key: 'state', label: 'State', kind: 'state', required: false },
      { key: 'system', label: 'Known in system', kind: 'system', required: false },
      { key: 'limit', label: 'Max results', kind: 'text', required: false },
    ],
    outputs: ['result', 'merge', 'custom'],
  },
  {
    id: 'transition', label: 'Change lifecycle state', verb: 'POST /records/:id/transition',
    help: 'Move a golden record to another lifecycle state (checked against the transitions and their required attributes).',
    needsEntity: true,
    params: [
      { key: 'id', label: 'Golden id', kind: 'text', required: true },
      { key: 'to', label: 'Target state', kind: 'state', required: true },
      { key: 'comment', label: 'Comment', kind: 'text', required: false },
    ],
    outputs: ['record', 'goldenId', 'merge', 'custom'],
  },
  {
    id: 'xref', label: 'Add cross-reference', verb: 'POST /records/:id/xrefs',
    help: 'Record the identifier a system gave to a golden record (after creating it there, for instance).',
    needsEntity: false,
    params: [
      { key: 'id', label: 'Golden id', kind: 'text', required: true },
      { key: 'system', label: 'System', kind: 'system', required: true },
      { key: 'localId', label: 'Local id', kind: 'text', required: true },
      { key: 'url', label: 'URL in that system', kind: 'text', required: false },
    ],
    outputs: ['record', 'goldenId', 'merge', 'custom'],
  },
  {
    id: 'link', label: 'Link records', verb: 'POST /records/:id/links',
    help: 'Link two golden records through a relation of the model (the digital thread).',
    needsEntity: true,
    params: [
      { key: 'id', label: 'Source golden id', kind: 'text', required: true },
      { key: 'relationId', label: 'Relation', kind: 'relation', required: true },
      { key: 'targetId', label: 'Target golden id', kind: 'text', required: true },
    ],
    outputs: ['record', 'merge', 'custom'],
  },
];

export const MDM_OUTPUT_LABELS: Record<MdmOutput, string> = {
  record: 'The golden record',
  goldenId: 'The golden id only',
  localId: 'The translated local id only',
  result: 'The raw MDM answer',
  merge: 'The input, enriched with `_mdm`',
  custom: 'A custom expression',
};

export const actionDef = (a: MdmAction): MdmActionDef => MDM_ACTIONS.find(x => x.id === a) || MDM_ACTIONS[0];

export const MDM_MODE_LABELS: Record<MdmMode, { label: string; help: string }> = {
  jsbackend: {
    label: 'Backend JS',
    help: 'Runs in a Node process on the server or on the flow\'s worker. Calls the MDM directly with the API key secret — use it in scheduled and triggered flows.',
  },
  javascript: {
    label: 'Frontend JS',
    help: 'Runs in your browser when run from the editor (through the Orchestrator relay, with your own rights) and in-process on the server during a flow run.',
  },
};

export function defaultConfig(partial: Partial<MdmBrickConfig> = {}): MdmBrickConfig {
  return {
    connectionId: '', connectionName: '', url: '', secretName: '',
    mode: 'jsbackend', action: 'upsert', entity: '', each: false,
    params: {}, attributes: [], qualityMode: 'record', matchOnly: false,
    output: 'record', outputExpr: 'res', ...partial,
  };
}

/* ─── code generation ─────────────────────────────────────────────────────── */

const js = (v: unknown) => JSON.stringify(v);

/** Expression text for a brick value. Empty → undefined. */
export function valueCode(v: MdmValue | undefined): string {
  if (!v || !v.value.trim()) return 'undefined';
  if (v.kind === 'expr') return `(${v.value.trim()})`;
  return js(v.value);
}

const has = (v: MdmValue | undefined) => !!v && !!v.value.trim();

/** JS identifier-safe property access: item.name or item["local field"]. */
export function fieldAccess(base: string, field: string): string {
  return field.split('.').map(p => /^[A-Za-z_$][\w$]*$/.test(p) ? `.${p}` : `[${js(p)}]`).reduce((acc, p) => acc + p, base);
}

function callCode(c: MdmBrickConfig): string {
  const p = c.params;
  const enc = (v: MdmValue | undefined) => `encodeURIComponent(${valueCode(v)})`;
  switch (c.action) {
    case 'upsert': {
      const attrs = c.attributes.filter(a => a.attribute && has(a.value))
        .map(a => `      ${/^[A-Za-z_$][\w$]*$/.test(a.attribute) ? a.attribute : js(a.attribute)}: ${valueCode(a.value)},`).join('\n');
      const lines = [
        `    entity: ${js(c.entity)},`,
        `    system: ${valueCode(p.system)},`,
        `    localId: String(${valueCode(p.localId)}),`,
        `    attributes: {\n${attrs || '      // MDM attribute: item.sourceField,'}\n    },`,
        has(p.state) ? `    state: ${valueCode(p.state)},` : '',
        `    qualityMode: ${js(c.qualityMode)},`,
        c.matchOnly ? '    matchOnly: true,' : '',
      ].filter(Boolean).join('\n');
      return `await mdm('POST', 'records/upsert?format=public', {\n${lines}\n  })`;
    }
    case 'resolve':
      return `await mdm('GET', \`records/resolve?entity=${c.entity}&system=\${${enc(p.system)}}&localId=\${${enc(p.localId)}}\`)`;
    case 'translate':
      return `await mdm('GET', \`records/translate?entity=${c.entity}&from=\${${enc(p.from)}}&to=\${${enc(p.to)}}&localId=\${${enc(p.localId)}}\`)`;
    case 'get':
      return `await mdm('GET', \`records/\${${enc(p.id)}}?format=public\`)`;
    case 'search': {
      const qs = [
        `entity: ${js(c.entity)}`,
        has(p.q) ? `q: ${valueCode(p.q)}` : '',
        has(p.state) ? `state: ${valueCode(p.state)}` : '',
        has(p.system) ? `system: ${valueCode(p.system)}` : '',
        `limit: ${has(p.limit) ? valueCode(p.limit) : '100'}`,
      ].filter(Boolean).join(', ');
      return `await mdm('GET', 'records?' + new URLSearchParams({ ${qs} }))`;
    }
    case 'transition':
      return `await mdm('POST', \`records/\${${enc(p.id)}}/transition\`, { to: ${valueCode(p.to)}, comment: ${has(p.comment) ? `String(${valueCode(p.comment)})` : "''"} })`;
    case 'xref':
      return `await mdm('POST', \`records/\${${enc(p.id)}}/xrefs\`, { system: ${valueCode(p.system)}, localId: String(${valueCode(p.localId)}), url: ${has(p.url) ? `String(${valueCode(p.url)})` : "''"} })`;
    case 'link':
      return `await mdm('POST', \`records/\${${enc(p.id)}}/links\`, { relationId: ${valueCode(p.relationId)}, targetId: ${valueCode(p.targetId)} })`;
  }
}

/** Shapes `res` (the MDM answer) into the brick output. */
function outputCode(c: MdmBrickConfig): string {
  // upsert/transition/xref/link answer { record, … } or the record itself; resolve/get answer the public record.
  const record = c.action === 'upsert' ? 'res.record' : ['transition', 'xref', 'link'].includes(c.action) ? '(res.record || res)' : 'res';
  switch (c.output) {
    case 'record': return record;
    case 'goldenId': return c.action === 'translate' ? 'res.goldenId' : `(${record}._mdm?.goldenId ?? ${record}._id)`;
    case 'localId': return 'res.localId';
    case 'merge': return `(item && typeof item === 'object' && !Array.isArray(item) ? { ...item, _mdm: res } : { value: item, _mdm: res })`;
    case 'custom': return `(${c.outputExpr.trim() || 'res'})`;
    default: return 'res';
  }
}

function describe(c: MdmBrickConfig): string {
  const d = actionDef(c.action);
  return `${d.label}${d.needsEntity && c.entity ? ` · ${c.entity}` : ''}`;
}

/** Generate the node code for a brick configuration. */
export function generateMdmCode(c: MdmBrickConfig): string {
  const d = actionDef(c.action);
  const proxy = `/api/v1/mdm/connections/${c.connectionId}/proxy`;
  const keyLine = c.secretName
    ? `  key: '\${{ secrets.${c.secretName} }}',   // Orchestrator secret, resolved when the node runs`
    : `  key: '',   // no API key secret on this MDM connection: calls carry the user's token`;
  const header = [
    `// ── MDM brick · ${c.connectionName || 'MDM'} · ${describe(c)}`,
    `// ${d.verb} — generated from the brick settings (⚙ MDM on the node).`,
    `// You can edit this code; reconfiguring the brick asks before overwriting your edits.`,
  ].join('\n');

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
  const r = await fetch(url, { method, headers, credentials: 'include', body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!r.ok) throw new Error('MDM ' + method + ' ' + path + ' → HTTP ' + r.status + ': ' + ((data && data.error && data.error.message) || text));
  return data;
}`;

  const call = callCode(c);
  const out = outputCode(c);
  const run = (indent: string) => (c.each
    ? `const items = Array.isArray(input) ? input : [input];
const results = [];
for (const item of items) {
  const res = ${call.replace(/\n/g, '\n  ')};
  results.push(${out});
}
console.log('MDM ${c.action}: ' + results.length + ' item(s)');
const result = results;`
    : `const item = input;
const res = ${call};
const result = ${out};`).replace(/^/gm, indent).replace(/^\s+$/gm, '');

  if (c.mode === 'jsbackend') {
    const tls = `// MDM behind an internal CA? Uncomment to skip certificate checks for this node:\n// process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';`;
    return `${header}\n\n${tls}\n\n${client}\n\n${run('')}\n\noutput = result;\n`;
  }
  // Frontend JS: the editor runs plain functions — keep everything inside an async IIFE.
  return `${header}\n\nreturn (async () => {\n${(client + '\n\n' + run('')).replace(/^/gm, '  ').replace(/^\s+$/gm, '')}\n\n  return result;\n})();\n`;
}

/** Small stable hash (FNV-1a) to tell generated code from hand-edited code. */
export function hashCode(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

export const isCodeTweaked = (code: string | undefined, cfg: { codeHash?: string } | undefined): boolean =>
  !!cfg?.codeHash && hashCode(code || '') !== cfg.codeHash;

/** What is missing before the brick can be generated. */
export function validateConfig(c: MdmBrickConfig): string[] {
  const errs: string[] = [];
  if (!c.connectionId) errs.push('Choose an MDM.');
  const d = actionDef(c.action);
  if (d.needsEntity && !c.entity) errs.push('Choose an entity.');
  for (const p of d.params) if (p.required && !has(c.params[p.key])) errs.push(`${p.label} is required.`);
  if (c.output === 'custom' && !c.outputExpr.trim()) errs.push('Write the output expression.');
  if (c.mode === 'jsbackend' && !c.secretName) errs.push('Backend JS needs an API key secret on the MDM connection (Admin → MDM).');
  return errs;
}
