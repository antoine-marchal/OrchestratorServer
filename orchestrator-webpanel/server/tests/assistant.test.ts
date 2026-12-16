import { describe, expect, it } from 'vitest';
import { graphReply, planGraph } from '../../client/src/components/editor/assistant/graph';
import { artifactTree, buildMessages, describeGraph, instructions, scriptBlock } from '../../client/src/components/editor/assistant/skill';
import { replay } from '../../client/src/components/editor/assistant/history';

const first = { id: 'a', type: 'custom', position: { x: 0, y: 0 },
  data: { type: 'javascript', label: 'First', code: 'return input;', output: 'private' } };
const second = { id: 'b', label: 'Second', type: 'jsbackend', code: 'output = input;' };
const link = { id: 'ab', source: 'a', target: 'b' };
const graph = planGraph(JSON.stringify({ nodes: [second], connect: [['a', 'b']] }), [first], []);

describe('Assistant edits', () => {
  const init = { id: 'varInt', label: 'Initialize int', type: 'variable', code: 'int = 0' };
  const step = { id: 'step', label: 'Increment', type: 'javascript', code: 'int++; return int;' };
  const check = { id: 'check', label: 'Repeat', type: 'goto',
    conditions: [{ expr: 'ninput < 50', goto: 'step', forwardInput: true }] };
  it('recovers only literal variable assignments, without evaluating code', () => {
    const plan = planGraph(JSON.stringify({ nodes: [init] }), [], []);
    expect(plan.nodes[0].data).toMatchObject({ label: 'int', value: '0' });
    expect(plan.nodes[0].data).not.toHaveProperty('code');
    for (const code of ['int = calculate()', 'int = 0; other = 1', 'input = 3']) {
      expect(() => planGraph(JSON.stringify({ nodes: [{ ...init, code }] }), [], [])).toThrow();
    }
    const numeric = { id: 'v', type: 'variable', label: 'counter', value: 0 };
    expect(planGraph(JSON.stringify({ nodes: [numeric] }), [], []).nodes[0].data.value).toBe('0');
  });
  it('revalidates a corrected loop, without accepting a self edge or executable conditions', async () => {
    const rejected = { text: JSON.stringify({ nodes: [init, step], connect: [['varInt', 'step'], ['step', 'step']] }), thinking: '' };
    const fixed = { nodes: [init, step, check], connect: [['varInt', 'step'], ['step', 'check']] };
    const result = await graphReply(rejected, [], [], async (_, issue) => {
      expect(issue).toContain('cyclic');
      return { text: JSON.stringify(fixed), thinking: '' };
    });
    expect(result.graph?.nodes[2].data.conditions).toEqual(check.conditions);
    expect(result.graph?.edges).toHaveLength(2);
    for (const rule of [{ expr: 'run()' }, { goto: 'missing' }, { goto: 'check' }]) {
      const bad = { ...check, conditions: [{ ...check.conditions[0], ...rule }] };
      expect(() => planGraph(JSON.stringify({ ...fixed, nodes: [init, step, bad] }), [], [])).toThrow();
    }
  });
  it('limits correction to one attempt and keeps invalid edits out of review', async () => {
    const bad = { text: JSON.stringify({ nodes: [init, { ...step, type: 'jsbackend', code: 'const input = JSON.parse(input);' }] }), thinking: '' };
    let attempts = 0;
    const result = await graphReply(bad, [], [], async () => { attempts++; return bad; });
    expect(attempts).toBe(1);
    expect(result.issue).toContain('redeclare');
    expect(result.graph).toBeUndefined();
  });
  it('creates valid nodes and keeps existing data intact', () => {
    expect(graph.nodes[0].data).toEqual(first.data);
    expect(graph.nodes[1].data.language).toBe('jsbackend');
    expect(graph.nodes[1].position.x).toBeGreaterThan(graph.nodes[0].position.x);
    expect(graph.edges[0]).toMatchObject({ source: 'a', target: 'b' });
    expect(first.position).toEqual({ x: 0, y: 0 });
  });
  it('supports moving, rearranging and rewiring', () => {
    const delta = { disconnect: [['a', 'b']], connect: [['b', 'a']], layout: 'TB', move: [{ id: 'b', x: 10, y: 25 }] };
    const plan = planGraph(JSON.stringify(delta), graph.nodes, [link]);
    expect(plan.nodes[1].position).toEqual({ x: 10, y: 25 });
    expect(plan.edges).toHaveLength(1);
    expect(plan.edges[0].source).toBe('b');
  });
  it('rejects malformed, cyclic and destructive changes', () => {
    for (const delta of [
      { nodes: [second] }, { connect: [['b', 'a']] }, { connect: [['a', 'b']] }, { connect: [['a', 'missing']] },
      { move: [{ id: 'a', x: 'x', y: 0 }] }, { delete: ['a'] },
      { nodes: [{ ...second, id: 'c', label: 'Third', workerId: 'other' }] },
      { nodes: [{ id: 'v', type: 'variable', label: 'input', value: '1' }] },
    ]) expect(() => planGraph(JSON.stringify(delta), graph.nodes, [link])).toThrow();
  });
  it('uses the right output conventions and rejects context echoes', () => {
    expect(instructions(first)).toContain('return input');
    expect(instructions(graph.nodes[1])).toContain('assign output');
    expect(scriptBlock('Example\n```js\nreturn input;\n```')).toBe('return input;');
    expect(() => scriptBlock('```json\n{"nodes":[]}\n```')).toThrow();
  });
  it('sends only graph metadata, variable identifiers, artifact paths and recent public turns', () => {
    const paths = artifactTree(['node_modules/@scope/lib/src/x.js', 'node_modules/@scope/lib/readme', 'config.json']);
    expect(paths).toBe('config.json\nnode_modules/@scope/lib/');
    const variable = { ...first, id: 'v', data: { label: 'API Limit', type: 'variable', value: 'private' } };
    const context = { ...describeGraph([first, variable], []), artifactPaths: paths };
    const turns = replay([{ prompt: 'hi', text: 'hello', thinking: 'private', model: 'local' }]);
    const messages = buildMessages(undefined, context, 'next', turns);
    expect(messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(JSON.stringify(messages)).not.toContain('private');
    expect(messages.at(-1)?.content).toContain('API_Limit');
    expect(messages.at(-1)?.content).not.toContain('return input;');
  });
});
