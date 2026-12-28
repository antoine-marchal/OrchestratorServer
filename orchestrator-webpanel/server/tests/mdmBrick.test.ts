import { existsSync } from 'fs';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { pathToFileURL } from 'url';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MDM_ACTIONS, MDM_ROUTES_LEFT_OUT, type MdmActionDef } from '../src/domain/mdm/catalog';
import { brickNodeData, defaultConfig, defaultParams, generateMdmCode, hashCode, isCodeTweaked, outputsOf, validateConfig, type MdmBrickConfig, type MdmValue } from '../src/domain/mdm/brick';
import { relayPath } from '../src/http/routes/mdm';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const expr = (value: string): MdmValue => ({ kind: 'expr', value });
const fixed = (value: string): MdmValue => ({ kind: 'const', value });

let server: Server, url = '';
let calls: { method: string; url: string; body: any; auth?: string }[] = [];
let answer: (method: string, url: string, body: any) => { status?: number; body: unknown } = () => ({ body: {} });
beforeAll(async () => {
  server = createServer((req, res) => {
    let text = '';
    req.on('data', d => { text += d; }).on('end', () => {
      const body = text ? JSON.parse(text) : undefined;
      calls.push({ method: req.method!, url: req.url!.replace('/api/v1/', ''), body, auth: req.headers.authorization });
      const a = answer(req.method!, req.url!, body);
      res.writeHead(a.status ?? 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(a.body));
    });
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

const config = (partial: Partial<MdmBrickConfig>) => defaultConfig({ connectionId: 'c1', connectionName: 'Demo', url, secretName: 'KEY', ...partial });
/** Runs the brick as its node would, flow variables around the code included. */
async function run(partial: Partial<MdmBrickConfig>, input: unknown, variables = 'let item = 1, result = 2, MDM = 3, mdm = 4;') {
  calls = [];
  const c = config(partial);
  expect(validateConfig(c)).toEqual([]);
  const code = generateMdmCode(c).replaceAll('${{ secrets.KEY }}', 'k-123');
  const log: string[] = [];
  const fn = new AsyncFunction('input', 'console', c.mode === 'jsbackend' ? `let output = ""; ${variables}\n${code}\nreturn output;` : code);
  return { output: await fn(input, { log: (m: string) => log.push(m) }), log };
}

const sample = (d: MdmActionDef): Record<string, MdmValue> => Object.fromEntries(d.params.map(p => [p.key,
  p.options ? fixed(p.options[0]) : p.kind === 'json' ? fixed('{"a":1}') : p.kind === 'number' ? fixed('2') : p.kind === 'boolean' ? fixed('true') : expr('item.x')]));

describe('MDM brick', () => {
  it.each(MDM_ACTIONS.map(a => a.id))('action "%s" generates valid code in both modes', id => {
    const d = MDM_ACTIONS.find(a => a.id === id)!;
    for (const mode of ['jsbackend', 'javascript'] as const) for (const each of [false, true]) for (const output of outputsOf(d)) for (const extra of [{}, { when: 'item.ok', keepGoing: true, notFound: 'null' as const, allPages: true, strict: false }]) {
      const c = config({ action: id, entity: 'PART', params: sample(d), attributes: d.attributes ? [{ attribute: 'na me', value: expr('item.n') }] : [], mode, each, output, ...extra });
      expect(validateConfig(c)).toEqual([]);
      const code = generateMdmCode(c);
      expect(() => new AsyncFunction('input', `let output; ${code}`), code).not.toThrow();
      expect(code).not.toMatch(/\{\w+\}`/); // no path input left unreplaced
    }
  });

  // The MDM keeps its reference next to this repository on a development machine.
  const reference = path.resolve(process.env.MDM_REPO || path.join(__dirname, '../../../../MDM'), 'client/src/apiDoc.ts');
  it.skipIf(!existsSync(reference))('covers every route of the MDM API reference', async () => {
    const { API } = await import(pathToFileURL(reference).href);
    const documented: string[] = API.flatMap((g: any) => g.routes.map((r: any) => `${r.method} ${r.path.replace(/^\/api\/v1/, '')}`));
    const known = [...MDM_ACTIONS.map(a => a.verb), ...MDM_ROUTES_LEFT_OUT];
    expect(documented.filter(r => !known.includes(r))).toEqual([]);
    expect(known.filter(r => r !== 'any route' && !documented.includes(r))).toEqual([]);
  });

  it('upserts each element, sending only what is filled in', async () => {
    answer = () => ({ body: { record: { a: 1, _mdm: { goldenId: 'g1' } }, created: true } });
    const { output } = await run({
      action: 'upsert', entity: 'PART', each: true, output: 'goldenId', qualityMode: 'reject',
      params: { system: fixed('PLM'), localId: expr('item.id'), context: expr('null'), url: expr('item.url') },
      attributes: [{ attribute: 'mass', value: expr('item.mass ?? null') }],
    }, [{ id: 7 }]);
    expect(output).toEqual(['g1']);
    expect(calls).toEqual([{ method: 'POST', url: 'records/upsert?format=public', auth: 'ApiKey k-123',
      body: { entity: 'PART', system: 'PLM', localId: '7', context: null, attributes: { mass: null }, qualityMode: 'reject' } }]);
  });

  it('stops on an empty identifier instead of sending it', async () => {
    await expect(run({ action: 'get', params: { id: expr('item.nope') } }, {})).rejects.toThrow('Golden id is empty');
    expect(calls).toEqual([]);
  });

  it('encodes identifiers in paths and queries', async () => {
    answer = () => ({ body: { _mdm: { goldenId: 'g' } } });
    await run({ action: 'xrefDelete', params: { id: fixed('a/b'), system: fixed('s1'), localId: expr('item.id') } }, { id: 'x?y/z' });
    expect(calls[0].url).toBe('records/a%2Fb/xrefs/s1%3A%3Ax%3Fy%2Fz?format=public');
    await run({ action: 'resolve', entity: 'PART', params: { system: fixed('MES'), localId: fixed('A&B') } }, {});
    expect(calls[0].url).toBe('records/resolve?entity=PART&system=MES&localId=A%26B');
  });

  it('answers null for an unknown id, but not for an unknown system', async () => {
    const c = { action: 'resolve', entity: 'PART', notFound: 'null' as const, params: { system: fixed('MES'), localId: fixed('1') } };
    answer = () => ({ status: 404, body: { error: { message: 'No PART known as MES:1' } } });
    expect((await run(c, {})).output).toBeNull();
    answer = () => ({ status: 404, body: { error: { message: 'Unknown system "MES"' } } });
    await expect(run(c, {})).rejects.toThrow('Unknown system');
  });

  it('keeps going after an element in error when asked, with the details of the refusal', async () => {
    answer = (_m, _u, b) => (b.localId === '1' ? { status: 422, body: { error: { message: 'Quality', details: ['mass'] } } } : { body: { record: { _mdm: { goldenId: 'g2' } } } });
    const c = { action: 'upsert', entity: 'PART', each: true, output: 'goldenId' as const, params: { system: fixed('PLM'), localId: expr('item') } };
    const { output } = await run({ ...c, keepGoing: true }, [1, 2]);
    expect(output[0].item).toBe(1);
    expect(output[0].error).toMatch(/HTTP 422: Quality \["mass"\]/);
    expect(output[1]).toBe('g2');
    await expect(run(c, [1, 2])).rejects.toThrow('HTTP 422');
  });

  it('skips what does not meet the condition and hands it on', async () => {
    const { output } = await run({ action: 'get', when: 'item.go', params: { id: expr('item.id') } }, { go: false });
    expect(output).toEqual({ go: false });
    expect(calls).toEqual([]);
  });

  it('reads every page', async () => {
    answer = (_m, u) => { const o = Number(new URL(u, url).searchParams.get('offset')); return { body: { records: Array.from({ length: Math.min(1000, 1500 - o) }, (_, i) => o + i), total: 1500 } }; };
    const { output } = await run({ action: 'search', entity: 'PART', allPages: true, output: 'list', params: { where: fixed('{"material":"Ti"}') } }, {});
    expect(output).toHaveLength(1500);
    expect(output[1499]).toBe(1499);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain('a.material=Ti');
  });

  it('fails when a bulk or an import is partly refused, unless told otherwise', async () => {
    answer = () => ({ body: { total: 2, ok: 1, failed: 1, results: [{ index: 0, ok: true }, { index: 1, ok: false, error: 'bad' }] } });
    const c = { action: 'bulk', entity: 'PART', params: { system: fixed('PLM'), localId: expr('item.id') }, output: 'list' as const };
    await expect(run(c, [{ id: 1 }, { id: 2 }])).rejects.toThrow('element 1: bad');
    expect((await run({ ...c, strict: false }, [{ id: 1 }, { id: 2 }])).output).toHaveLength(2);
    expect(calls[0].body.items.map((i: any) => i.localId)).toEqual(['1', '2']);

    answer = () => ({ body: { system: 'PLM', logins: { created: 0, updated: 0, unchanged: 0, skipped: [{ name: 'bob', reason: 'mastered by MDM' }] }, warnings: [] } });
    await expect(run({ action: 'iamImport', params: { 'pno.logins': expr('item.logins') } }, { logins: [{ login: 'bob' }] })).rejects.toThrow('logins bob: mastered by MDM');
    expect(calls[0].body).toEqual({ pno: { logins: [{ login: 'bob' }] } });
  });

  it('calls any route', async () => {
    await run({ action: 'call', params: { method: fixed('PATCH'), path: fixed('/api/v1/x/y?z=1'), body: fixed('{"a":1}') } }, {});
    expect(calls[0]).toMatchObject({ method: 'PATCH', url: 'x/y?z=1', body: { a: 1 } });
  });

  it('gives the golden id to the next brick whatever the action', async () => {
    answer = () => ({ body: { n: 1, _mdm: { goldenId: 'g9' } } });
    const first = (await run({ action: 'resolve', entity: 'PART', output: 'merge', params: { system: fixed('MES'), localId: fixed('1') } }, { k: 1 })).output;
    expect(first).toMatchObject({ k: 1, _mdm: { goldenId: 'g9' } });
    await run({ action: 'get', params: defaultParams('get') }, first);
    expect(calls[0].url).toBe('records/g9?format=public');
  });

  it('says what is missing, and knows when the code was edited', () => {
    const texts = (c: Partial<MdmBrickConfig>) => validateConfig(config(c)).map(p => p.text);
    expect(texts({ action: 'upsert', params: { system: fixed('PLM') } })).toEqual(['Choose an entity.', 'Local id is required with a source system.']);
    expect(texts({ action: 'iamImport', params: { 'pno.logins': fixed('[oops') } })).toEqual(['People is not valid JSON.']);
    expect(texts({ action: 'nope' })).toEqual(['Unknown action "nope".']);
    const node = brickNodeData(config({ action: 'ping' }));
    expect(node.mdm.codeHash).toBe(hashCode(node.code));
    expect(isCodeTweaked(node.code, node.mdm)).toBe(false);
    expect(isCodeTweaked(node.code + ' ', node.mdm)).toBe(true);
  });
});

describe('MDM relay', () => {
  const at = (p: string, method = 'GET') => relayPath(`/api/v1/mdm/connections/1/proxy/${p}`, method);
  it('passes the path as it was encoded', () => {
    expect(at('records/g/xrefs/s%3A%3Aa%2Fb?format=public', 'DELETE')).toBe('records/g/xrefs/s%3A%3Aa%2Fb?format=public');
    expect(at('iam/import', 'POST')).toBe('iam/import');
    expect(at('auth/me')).toBe('auth/me');
  });
  it.each(['auth/login', 'authProxy', 'records/../auth/login', 'records/%2e%2e/auth/login', 'records\\..\\auth', 'records/%', '', '/records'])('refuses %s', p => {
    expect(() => at(p, 'POST')).toThrow();
  });
});
