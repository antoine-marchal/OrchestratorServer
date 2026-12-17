import { describe, expect, it } from 'vitest';
import { detectProfile, extractEdit, resolveProfile } from '../../client/src/components/editor/assistant/edit';
import { graphReply } from '../../client/src/components/editor/assistant/graph';
import { buildMessages, describeGraph, instructions } from '../../client/src/components/editor/assistant/skill';

describe('Assistant harness profiles', () => {
  it('picks the compact harness for small models only', () => {
    for (const id of ['qwen3-8b', 'qwen3-0.6b', 'Llama-3.1-8B-Instruct', 'mistral-small-3.1', 'phi-4-mini', 'qwen2.5-coder-14b'])
      expect(detectProfile(id), id).toBe('compact');
    for (const id of ['qwen3-27b', 'qwen3-30b-a3b', 'mistral-medium-3.5', 'Mistral-Large-2411', 'llama-3.3-70b', 'gpt-4o', 'custom-model'])
      expect(detectProfile(id), id).toBe('full');
    expect(resolveProfile('full', 'qwen3-8b')).toBe('full');
    expect(resolveProfile('auto', 'qwen3-8b')).toBe('compact');
  });

  it('keeps the compact prompt short and limited to the relevant runtimes', () => {
    const compact = instructions(undefined, 'add a python step', 'compact', ['jsbackend']);
    const full = instructions(undefined, 'add a python step', 'full');
    expect(compact.length).toBeLessThan(full.length * 0.7);
    expect(compact).toContain('jsbackend:');
    expect(compact).toContain('python:');
    expect(compact).not.toContain('powershell:');
    expect(compact).toContain('```jsbackend fetch_data');
  });

  it('merges tagged script blocks into the edit', () => {
    const text = 'Adds a step.\n```json\n{"scope":0,"nodes":[{"id":"double","label":"Double","type":"jsbackend"}],"connect":[["a","double"]]}\n```\n' +
      '```jsbackend double\noutput = input.map(x => x * 2);\n```';
    const edit = extractEdit(text)!;
    expect(edit.scripts).toBe(1);
    expect(edit.raw.nodes[0].code).toBe('output = input.map(x => x * 2);');
    expect(() => extractEdit(text.replace('jsbackend double', 'jsbackend other'))).toThrow(/no matching node/);
  });

  it('repairs the broken JSON small models produce, and explains what it cannot', async () => {
    // Real qwen3-8b reply: objects in "update" lost their opening brace.
    const broken = '{"scope":0,"update":[{"id":"a","label":"Fetch"},"id":"b","label":"Count"}],"connect":[["a","b"]]}';
    expect(extractEdit(broken)!.raw.update).toEqual([{ id: 'a', label: 'Fetch' }, { id: 'b', label: 'Count' }]);
    expect(() => extractEdit('{"a": 1 "b" ]] }')).toThrow(/Invalid JSON.*Near/);
    const nodes = ['a', 'b'].map(id => ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { type: 'jsbackend', label: id.toUpperCase(), code: 'output = input;' } }));
    const issues: string[] = [];
    const result = await graphReply({ text: '{"a": 1 "b" ]] }', thinking: '' }, nodes, [], async (_, issue) => {
      issues.push(issue);
      return { text: issues.length < 2 ? '{"a": 1 "b" ]] }' : broken, thinking: '' };
    }, false, undefined, 2);
    expect(issues).toHaveLength(2);
    expect(result.graph?.changes).toContain('Rename A → Fetch');
  });

  it('keeps less history for small models', () => {
    const previous = Array.from({ length: 20 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', content: 'turn ' + i }));
    const context = { ...describeGraph([], []), artifactPaths: '' };
    expect(buildMessages(undefined, context, 'hi', previous, 'compact')).toHaveLength(8);
    expect(buildMessages(undefined, context, 'hi', previous, 'full')).toHaveLength(14);
  });
});
