import type { Scope } from './definitions';
import { normContent, sanitizeEdgesForSave, sanitizeNodesForSave } from '../../../utils/flowSanitize';

type Graph = Pick<Scope['definition'], 'nodes' | 'edges'>;

export function fingerprint(scopes: Scope[]) {
  // This includes hidden values and routing IDs locally, never in the prompt.
  return JSON.stringify(scopes.map(({ definition, path, session, library, parents }) =>
    [session, library, path, parents, definition.updatedAt, definition.activeBranch, normContent(definition.nodes, definition.edges)]));
}

// Resolve writes using only locally discovered references. A library reference
// owns its graph, whereas a session also needs snapshots in its ancestors.
export function stageChanges(scopes: Scope[], target: number, graph: Graph) {
  const links = new Map<number, Map<string, number>>();
  const sessions = new Map<string, Graph>();
  const visited = new Set<number>();
  const stack = new Set<number>();
  let owner: number | undefined;
  let shared = false;
  function trace(index: number) {
    if (stack.has(index)) throw new Error('Cannot update a circular session reference.');
    if (visited.has(index)) return;
    visited.add(index);
    stack.add(index);
    const scope = scopes[index];
    if (!scope || scope.unavailable) throw new Error('The referenced flow is unavailable. Refresh the library.');
    if (scope.parents.length > 1) shared = true;
    if (!index || scope.library) {
      if (owner !== undefined && owner !== index) throw new Error('This session is linked to multiple flows. Edit it separately.');
      owner = index;
    } else {
      for (const parent of scope.parents) {
        const children = links.get(parent.index) ?? new Map<string, number>();
        children.set(parent.id, index);
        links.set(parent.index, children);
        trace(parent.index);
      }
    }
    stack.delete(index);
  }
  trace(target);
  if (owner === undefined) throw new Error('Cannot resolve the target flow.');
  const staged = new Map<number, Graph>();
  function build(index: number): Graph {
    const cached = staged.get(index);
    if (cached) return cached;
    const { definition, session } = scopes[index];
    const result = index === target ? { nodes: graph.nodes, edges: graph.edges } : {
      edges: definition.edges,
      nodes: definition.nodes.map(node => {
        const child = links.get(index)?.get(node.id);
        if (child === undefined) return node;
        const next = build(child);
        const original = scopes[child].session ? {} : scopes[child].definition;
        const code = JSON.stringify({ ...original, nodes: sanitizeNodesForSave(next.nodes), edges: sanitizeEdgesForSave(next.edges) });
        return { ...node, data: { ...node.data, code } };
      }),
    };
    staged.set(index, result);
    if (index && session) sessions.set(session, result);
    return result;
  }
  const result = build(owner);
  return { result, sessions, owner: scopes[owner], shared, path: scopes[target].path };
}
