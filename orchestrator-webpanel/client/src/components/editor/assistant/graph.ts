import type { Scope } from './definitions';
import { z } from 'zod';
import type { Edge, Node } from '../../../types/xyflow';
import { getLayoutedElements } from '../../../utils/flowLayout';
import { extractEdit } from './edit';
import { sanitizeVariableName } from '../../../store/utils/variableUtils';
import type { Reply } from '../../../api/ai';
import { validateBackend } from './backend';

const id = z.string().min(1).max(160);
const pair = z.union([
  z.tuple([id, id]),
  z.strictObject({ source: id, target: id }).transform(e => [e.source, e.target] as const),
  z.strictObject({ sourceId: id, targetId: id }).transform(e => [e.sourceId, e.targetId] as const),
]);
const newNode = z.strictObject({
  id: id.regex(/^[a-zA-Z0-9_-]+$/),
  label: z.string().trim().min(1).max(128),
  type: z.enum(['javascript', 'jsbackend', 'python', 'groovy', 'powershell', 'batch', 'shell', 'variable', 'goto']),
  code: z.string().max(80000).optional(),
  value: z.union([z.string().max(8000), z.number(), z.boolean(), z.null()]).transform(String).optional(),
  // The runtime evaluates expressions. Accept a single numeric comparison,
  // never arbitrary model-supplied JavaScript in the condition.
  conditions: z.array(z.strictObject({
    expr: z.string().trim().max(80).regex(/^(?:ninput|input)\s*(?:<=?|>=?|===|!==)\s*-?\d+(?:\.\d+)?$/),
    goto: id,
    forwardInput: z.literal(true),
  })).length(1).optional(),
});

// Recover a literal initializer such as "int = 0" without executing it.
// Never guess a binding for expressions, multiple statements or conflicting names.
function normalizeVariable(node: z.infer<typeof newNode>) {
  if (node.type !== 'variable' || node.code === undefined || node.value !== undefined) return node;
  const match = node.code.trim().match(/^(?:(?:let|const|var)\s+)?([A-Za-z_]\w*)\s*=\s*([\s\S]+?)\s*;?$/);
  if (!match || (/^[A-Za-z_]\w*$/.test(node.label) && node.label !== match[1])) return node;
  const literal = match[2];
  if (literal.length > 8000) return node;
  try { JSON.parse(literal); } catch { return node; }
  return { ...node, label: match[1], value: literal, code: undefined };
}
const coordinate = z.number().min(-100000).max(100000);
const update = z.strictObject({
  id,
  type: z.string().optional(),
  label: newNode.shape.label.optional(),
  code: newNode.shape.code,
  value: newNode.shape.value,
  conditions: newNode.shape.conditions,
  description: z.string().max(4000).optional(),
  onError: z.enum(['stop', 'continue', 'retry']).optional(),
  retry: z.strictObject({
    maxAttempts: z.number().int().positive(),
    delaySec: z.number().nonnegative(),
    backoff: z.enum(['fixed', 'linear', 'exponential']),
  }).optional(),
});
const delta = z.strictObject({
  nodes: z.array(newNode).max(50).default([]),
  update: z.array(update).max(100).default([]),
  connect: z.array(pair).max(150).default([]),
  disconnect: z.array(pair).max(150).default([]),
  move: z.array(z.strictObject({ id, x: coordinate, y: coordinate })).max(200).default([]),
  layout: z.enum(['LR', 'TB']).optional(),
});

function checkVariable(label: string, variables: Set<string>) {
  if (variables.has(label) || sanitizeVariableName(label) !== label || !/^[A-Za-z_]\w*$/.test(label) ||
    /^(input|output|arguments|eval|class|function|return|var|let|const|new|import|export|default|if|else|while|for|try|catch|throw|this|await|yield|true|false|null|undefined|process|global|console|constructor|__.*)$/.test(label)) {
    throw new Error('Variable "' + label + '" needs a unique identifier such as counter.');
  }
}

function checkScript(type: string, code: string) {
  if (!code.trim()) throw new Error('Expected a non-empty script.');
  if (type === 'jsbackend') validateBackend(code);
  if (type === 'javascript' && /(?:^|[;\n])\s*(?:let|var|const)\s+(?:input|output)\b/.test(code)) {
    throw new Error('Do not redeclare input or output. Read input directly.');
  }
}

function reachable(edges: Edge[], from: string, to: string) {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const current = stack.pop()!;
    if (current === to) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of edges) if (edge.source === current) stack.push(edge.target);
  }
  return false;
}

// Keep explanations and script examples out of the graph edit path. Only
// send a rejected JSON edit back once, always revalidating the replacement.
export async function graphReply(initial: Reply, nodes: Node[], edges: Edge[],
  repair: (source: string, issue: string) => Promise<Reply>, renameOnly = false, scopes?: Scope[], repairs = 1) {
  let reply = initial;
  for (let attempt = 0; ; attempt++) {
    let source = reply.text.trim();
    try {
      const edit = extractEdit(reply.text);
      if (!edit) return attempt ? { reply, issue: 'The correction did not include a JSON flow edit.' } : { reply };
      const raw = edit.raw;
      source = JSON.stringify(raw);
      // Resolve the destination before projecting title-only edits. Never
      // discard a nested scope and accidentally rename a parent with the same ID.
      const destinations = new Set<unknown>();
      if ('scope' in raw) destinations.add(raw.scope);
      let unscoped = false;
      for (const list of [raw.nodes, raw.update, raw.move]) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (item && typeof item === 'object' && 'scope' in item) {
            destinations.add(item.scope);
            delete item.scope;
          } else unscoped = true;
        }
      }
      if (destinations.size && !('scope' in raw) && (unscoped || raw.connect?.length || raw.disconnect?.length || raw.layout)) {
        throw new Error('Use a top-level scope for the entire proposal.');
      }
      if (destinations.size > 1) throw new Error('Review one flow at a time. Return one top-level scope.');
      const explicit = destinations.size === 1;
      const scope = explicit ? z.number().int().nonnegative().parse([...destinations][0]) : 0;
      const target = scopes?.[scope];
      if (scope && !target) throw new Error('Unknown scope. Use a scope number from the current flow definitions.');
      delete raw.scope;
      let local = raw;
      if (renameOnly) {
        // Some providers echo the existing node, template code and even a
        // self-edge. A title request can never change anything but labels.
        const titles = z.array(z.object({ id, label: newNode.shape.label })).min(1).max(100)
          .safeParse(raw?.update ?? raw?.nodes ?? [raw]);
        if (!titles.success) throw new Error('Provide update entries with the existing id and new label only.');
        local = { update: titles.data };
      }
      const current = target?.definition ?? { nodes, edges };
      const serialized = JSON.stringify(local);
      const graph = planGraph(serialized, current.nodes, current.edges, explicit ? undefined : scopes);
      return { reply, source: serialized, scope, graph };
    } catch (error) {
      const issue = (error as Error).message || 'Expected a valid JSON flow edit.';
      if (attempt >= repairs || source.length > 40000) return { reply, issue };
      reply = await repair(reply.text, issue);
    }
  }
}

// Only materialize whitelisted operations. Never spread provider data onto
// existing nodes, especially run state, worker assignments and file paths.
export function planGraph(source: string, current: Node[], links: Edge[], implicitScopes?: Scope[]) {
  const result = delta.safeParse(JSON.parse(source));
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error('Invalid flow edit at ' + (issue.path.join('.') || 'root') + '. ' + issue.message);
  }
  const patch = result.data;
  if (implicitScopes && implicitScopes.length > 1) {
    const ids = new Set([...patch.update, ...patch.move].map(item => item.id));
    for (const pair of [...patch.connect, ...patch.disconnect]) for (const key of pair) ids.add(key);
    for (const item of [...patch.update, ...patch.nodes]) if (item.conditions) ids.add(item.conditions[0].goto);
    if (implicitScopes.slice(1).some(s => s.definition.nodes.some(n => ids.has(n.id)))) {
      throw new Error('Specify the top-level numeric scope for IDs found in sub-flows. Use scope 0 for the parent.');
    }
  }
  patch.nodes = patch.nodes.map(normalizeVariable);
  const changes: string[] = [];
  const edits: { id: string; label: string; before: Record<string, unknown>; after: Record<string, unknown> }[] = [];
  let nodes = [...current], edges = [...links];
  const index = new Map(nodes.map(n => [n.id, n]));
  const labels = new Set(nodes.map(n => n.data.label));
  const variables = new Set(nodes.filter(n => n.data.type === 'variable').map(n => sanitizeVariableName(String(n.data.label))));
  function lookup(key: string) {
    const node = index.get(key);
    if (!node || node.type === 'comment') throw new Error('Unknown flow node: ' + key);
    return node;
  }
  const updated = new Set<string>();
  for (const { id, type: reportedType, ...fields } of patch.update) {
    const node = index.get(id);
    if (!node || updated.has(id)) throw new Error('Unknown or repeated update ID: ' + id);
    updated.add(id);
    const { type, label } = node.data;
    if (reportedType !== undefined && reportedType !== type) {
      throw new Error('Cannot change type of ' + id + ' from ' + type + ' to ' + reportedType + '. Omit type in update.');
    }
    if (fields.label && fields.label !== label) {
      if (labels.has(fields.label)) throw new Error('Label already in use: ' + fields.label);
      if (type === 'variable') {
        variables.delete(sanitizeVariableName(label));
        checkVariable(fields.label, variables);
        variables.add(fields.label);
        changes.push('Check references to variable ' + label + ' in scripts.');
      }
      labels.add(fields.label);
      changes.push('Rename ' + label + ' → ' + fields.label);
    }
    if (fields.code !== undefined) {
      if (!['javascript', 'jsbackend', 'python', 'groovy', 'powershell', 'batch', 'shell', 'playwright'].includes(type)) {
        throw new Error('Only script nodes accept code. Use its subflow scope to edit its contents.');
      }
      if (node.data.codeFilePath) throw new Error('An external file overrides the script for ' + label + '.');
      checkScript(type, fields.code);
    }
    if (fields.value !== undefined && type !== 'variable' && type !== 'comment') throw new Error('Only variables and comments accept value.');
    if (fields.conditions && type !== 'goto') throw new Error('Only goto nodes accept conditions.');
    if (fields.retry && (fields.onError ?? node.data.onError) !== 'retry') throw new Error('Set onError to retry before configuring retries.');
    const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(fields)) {
      if (JSON.stringify(value) === JSON.stringify(node.data[field])) continue;
      before[field] = node.data[field] ?? null;
      after[field] = value;
      if (field !== 'label') changes.push('Update ' + field + ' · ' + label);
    }
    if (!Object.keys(after).length) continue;
    edits.push({ id, label, before, after });
    index.set(id, { ...node, data: { ...node.data, ...after } });
  }
  nodes = nodes.map(n => index.get(n.id)!);
  for (const { id, label, type, code, value, conditions } of patch.nodes) {
    if (index.has(id)) throw new Error('Existing ID ' + id + ' belongs in update, e.g. {"update":[{"id":"' + id + '","label":"New title"}]}. Omit unchanged fields and links.');
    if (id in Object.prototype || labels.has(label)) throw new Error('Duplicate node ID or label: ' + label);
    if (conditions && type !== 'goto') throw new Error('Only goto nodes accept conditions.');
    if (type === 'variable') {
      checkVariable(label, variables);
      if (value === undefined || code !== undefined) {
        throw new Error('Variable "' + label + '" needs a unique identifier such as counter and a literal value field, never code.');
      }
      variables.add(label);
    } else if (type === 'goto') {
      if (!conditions || code !== undefined || value !== undefined) throw new Error('A goto needs one numeric condition and no code or value.');
    } else if (!code?.trim() || value !== undefined) throw new Error('Expected script for ' + label);
    else checkScript(type, code);
    const node: Node = { id, type: 'custom', draggable: true, position: { x: 100, y: 100 },
      data: type === 'variable' ? { label, type, value } : type === 'goto' ? { label, type, conditions } : { label, type, language: type, code } };
    nodes.push(node);
    index.set(id, node);
    labels.add(label);
    changes.push('Add ' + label + ' · ' + type);
  }
  for (const node of [...patch.nodes, ...patch.update]) {
    if (!node.conditions) continue;
    const rule = node.conditions[0];
    const target = lookup(rule.goto);
    if (['goto', 'variable', 'flow'].includes(target.data.type)) throw new Error('The goto must target a script.');
    changes.push('If ' + rule.expr + ', forward input to ' + target.data.label);
  }
  for (const [from, to] of patch.disconnect) {
    const matches = edges.filter(e => e.source === from && e.target === to);
    if (matches.length !== 1) throw new Error('Expected exactly one existing connection.');
    edges = edges.filter(e => e !== matches[0]);
    changes.push('Disconnect ' + lookup(from).data.label + ' → ' + lookup(to).data.label);
  }
  for (const [source, target] of patch.connect) {
    const start = lookup(source), end = lookup(target);
    if (edges.some(e => e.source === source && e.target === target && links.includes(e))) continue;
    if (edges.some(e => e.source === source && e.target === target) || reachable(edges, target, source)) {
      throw new Error('Duplicate or cyclic connection: ' + source + ' → ' + target + '. Use a bounded loop in the script or a conditional goto, never a back edge.');
    }
    edges.push({ id: 'ai-' + crypto.getRandomValues(new Uint32Array(4)).join('-'), source, target });
    changes.push('Connect ' + start.data.label + ' → ' + end.data.label);
  }
  for (const node of [...patch.nodes, ...patch.update]) {
    if (node.conditions && !reachable(edges, node.conditions[0].goto, node.id)) {
      throw new Error('The loop must connect the step to its check. Jump back via the condition only.');
    }
  }
  if (patch.layout || patch.nodes.length) {
    const arranged = getLayoutedElements(nodes.filter(n => n.type !== 'comment'), edges, patch.layout ?? 'LR');
    const positions = new Map(arranged.map(n => [n.id, n]));
    nodes = nodes.map(n => positions.get(n.id) ?? n);
    changes.push(patch.layout === 'TB' ? 'Arrange top to bottom' : 'Arrange left to right');
  }
  for (const { id, x, y } of patch.move) {
    changes.push('Move ' + lookup(id).data.label + ' to ' + x + ', ' + y);
    nodes = nodes.map(n => n.id === id ? { ...n, position: { x, y } } : n);
  }
  if (!changes.length) throw new Error('No changes proposed.');
  if (!current.length && nodes.length) {
    const roots = nodes.filter(n => !edges.some(e => e.target === n.id));
    if (roots.length !== 1) throw new Error('A new flow needs one entry point. Ask to connect all nodes.');
    nodes = nodes.map(n => n === roots[0] ? { ...n, data: { ...n.data, isStarterNode: true } } : n);
  }
  const reframe = !!(patch.nodes.length || patch.layout || patch.move.length);
  return { nodes, edges, changes, additions: patch.nodes, edits, reframe };
}
