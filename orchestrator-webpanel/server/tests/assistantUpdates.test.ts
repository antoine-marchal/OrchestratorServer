import { describe, expect, it } from 'vitest';
import { graphReply, planGraph } from '../../client/src/components/editor/assistant/graph';
import { stageChanges, fingerprint } from '../../client/src/components/editor/assistant/nested';
import { collectDefinitions, readDefinitions } from '../../client/src/components/editor/assistant/definitions';
import { titleOnly } from '../../client/src/components/editor/assistant/skill';
import { validateBackend } from '../../client/src/components/editor/assistant/backend';

const node = { id: 'a', position: { x: 42, y: 120 }, type: 'custom',
  data: { type: 'jsbackend', label: 'Backend JS', code: 'output = await fetch(input);', output: 'private', workerId: 'w' } };
const other = { ...node, id: 'b', data: { type: 'variable', label: 'limit', value: 'private' } };
const links = [{ id: 'ba', source: 'b', target: 'a', animated: true }];
const plan = (update: object[]) => planGraph(JSON.stringify({ update }), [node, other], links);

describe('Scoped flow editing', () => {
  it('projects a title-only request onto labels even if the answer echoes code and a self-link', async () => {
    const prompt = 'change le titre de la brique backend js pour respecter son role';
    expect(titleOnly(prompt)).toBe(true);
    const text = JSON.stringify({ nodes: [{ id: 'a', type: 'jsbackend', label: 'Fetch page', code: '// wrong' }],
      connect: [['a', 'a']], layout: 'LR' });
    const answer = await graphReply({ text, thinking: '' }, [node, other], links, async () => { throw Error(); }, titleOnly(prompt));
    expect(answer.graph?.nodes[0]).toEqual({ ...node, data: { ...node.data, label: 'Fetch page' } });
    expect(answer.graph?.edges).toEqual(links);
    expect(answer.graph?.nodes[1]).toBe(other);
    expect(answer.source).not.toContain('wrong');
    expect(titleOnly('Rename and edit the script')).toBe(false);
  });

  it('updates properties and scripts in place, preserving the original graph and link metadata', () => {
    const code = 'const page: Response = await fetch(input); output = await page.text();';
    const result = plan([{ id: 'a', code, onError: 'retry', retry: { maxAttempts: 2, delaySec: 1, backoff: 'fixed' } },
      { id: 'b', value: 15 }]);
    expect(result.nodes[0].data).toMatchObject({ code, workerId: 'w', onError: 'retry' });
    expect(result.edits[0].before.code).toBe(node.data.code);
    expect(result.nodes[1].data.value).toBe('15');
    expect(result.edges).toEqual(links);
    expect(node.data.code).toBe('output = await fetch(input);');
  });

  it('accepts echoed types and unchanged connections without duplicating them', () => {
    const graph = planGraph(JSON.stringify({
      update: [{ id: 'a', label: 'Add Random Int', code: 'output = input + Math.random();' },
        { id: 'b', label: 'result', type: 'variable', value: 'result' }], connect: [['b', 'a']], layout: 'LR',
    }), [node, other], links);
    expect(graph.edges).toEqual(links);
    expect(graph.edits[1].after).toEqual({ label: 'result', value: 'result' });
    expect(() => plan([{ id: 'b', type: 'python', label: 'oops' }])).toThrow('Cannot change type');
  });

  it('routes a nested edit through linked and embedded flows and keeps parent IDs isolated', async () => {
    const flow = (id: string, data: object) => ({ ...node, id, data: { label: id, type: 'flow', ...data } });
    const nested = { nodes: [node, other], edges: links, description: 'keep' };
    const session = { name: 'Session', nodes: [flow('Inside', { code: JSON.stringify(nested) })], edges: [] };
    const root = { name: 'Parent', nodes: [node, flow('Orders', { linkedSessionId: 'live' }),
      flow('Alias', { linkedSessionId: 'live' })], edges: [] };
    const sources = { session: () => session, library: () => undefined };
    const { scopes } = collectDefinitions(root, sources);
    const update = [{ id: 'a', label: 'Fetch' }];
    const reply = (patch: object) => graphReply({ text: JSON.stringify(patch), thinking: '' }, root.nodes, [],
      async text => ({ text, thinking: '' }), true, scopes);
    expect((await reply({ update })).issue).toContain('scope');
    expect((await reply({ scope: 9, update })).issue).toContain('Unknown scope');
    expect((await reply({ scope: 0, update: [{ ...update[0], scope: 2 }] })).issue).toContain('one flow');
    expect((await reply({ update: [{ ...update[0], scope: 2 }] })).scope).toBe(2);
    const proposed = await reply({ scope: 2, update });
    const stage = stageChanges(scopes, proposed.scope!, proposed.graph!);
    expect(stage.path).toBe('Parent › Orders (Session) › Inside');
    expect(stage.shared).toBe(true);
    expect(stage.result.nodes[0]).toBe(node);
    expect(stage.result.nodes[1].data.code).toEqual(stage.result.nodes[2].data.code);
    const snapshot = JSON.parse(stage.result.nodes[1].data.code);
    const code = stage.sessions.get('live')!.nodes[0].data.code;
    expect(snapshot.nodes[0].data.code).toBe(code);
    expect(JSON.parse(code)).toMatchObject({ description: 'keep', edges: links });
    expect(JSON.parse(code).nodes[0].data.label).toBe('Fetch');
    expect(node.data.label).toBe('Backend JS');
    const before = fingerprint(scopes);
    session.nodes[0].data.code = '{}';
    expect(fingerprint(collectDefinitions(root, sources).scopes)).not.toBe(before);
  });

  it('rejects invalid updates atomically', () => {
    for (const fields of [{ id: 'missing', label: 'x' }, { id: 'a', label: 'limit' }, { id: 'a', workerId: 'bad' },
      { id: 'a', code: "require('fs')" }, { id: 'b', code: 'output = 42;' }, { id: 'a', type: 'shell' }]) {
      expect(() => plan([fields])).toThrow();
    }
    const flow = { ...node, data: { type: 'flow', label: 'Sub-flow', linkedSessionId: 'child' } };
    expect(() => planGraph('{"update":[{"id":"a","code":"{}"}]}', [flow], [])).toThrow();
  });

  it('expands library, live and embedded flows once, even with repeated IDs and cycles', () => {
    const flow = (id: string, data: object) => ({ ...node, id, data: { label: id, type: 'flow', ...data } });
    const root = { nodes: [flow('a', { flowRef: 'lib', linkedSessionId: 'stale' }), flow('again', { flowRef: 'lib' })], edges: [] };
    const nested = { nodes: [node, other, flow('back', { linkedSessionId: 'root' })], edges: links,
      artifacts: [{ name: 'node_modules/example/index.js', data: 'private' }] };
    const sources = {
      rootSession: 'root',
      library: (id: string) => id === 'lib' ? { nodes: [flow('a', { linkedSessionId: 'live', code: 'invalid' })], edges: [] } : undefined,
      session: (id: string) => id === 'live' ? { nodes: [flow('a', { code: JSON.stringify(nested) })], edges: [] } : undefined,
    };
    const definitions = collectDefinitions(root, sources);
    const staged = stageChanges(definitions.scopes, 3, plan([{ id: 'a', label: 'New' }]));
    expect(staged.owner.library).toBe('lib');
    expect(staged.shared).toBe(true);
    expect(staged.sessions.has('live')).toBe(true);
    expect(staged.result.nodes[0].data.code).toContain('New');
    expect(root.nodes[0].data.code).toBeUndefined();
    const text = readDefinitions(root, sources);
    const scopes = text.split('\n').map(line => JSON.parse(line));
    expect(scopes).toHaveLength(4);
    expect(scopes[0].nodes.map((n: any) => n.subflow)).toEqual([1, 1]);
    expect(scopes[3].nodes[2].subflow).toBe(0);
    expect(scopes[3].edges).toEqual([['b', 'a']]);
    expect(text).toContain('node_modules/example/');
    expect(text).toContain(node.data.code);
    expect(text).not.toContain('private');
    expect(readDefinitions(root, { ...sources, includeValues: true })).toContain('"value":"private"');
  });
});

describe('Backend JS proposals', () => {
  it('allows ESM and erasable TypeScript without matching comments, text or keys', () => {
    validateBackend("import type { Stats } from 'node:fs'; import { stat } from 'node:fs/promises'; interface Data { size: number } const f: Stats = await stat(input); output = { size: f.size } satisfies Data;");
    validateBackend("// enum A\nconst text = 'require()'; output = { require: text };");
    validateBackend("const fs = await import('node:fs'); output = fs.existsSync(input);");
  });
  it.each(["const fs = require('fs')", "module.exports = 1", "exports.x = 2", "import fs = require('fs')",
    'enum Mode {A}', 'namespace Foo {}', 'class X { constructor(public x: string) {} }', 'return input;',
    'const input = 1;', 'const x = ;', 'const enum E { A }'])('rejects %s', code => {
    expect(() => validateBackend(code)).toThrow();
    expect(() => planGraph(JSON.stringify({ nodes: [{ id: 'c', label: 'Test', type: 'jsbackend', code }] }), [], [])).toThrow();
  });
});
