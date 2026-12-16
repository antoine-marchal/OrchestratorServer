import type { Edge, Node } from '../../../types/xyflow';
import { artifactTree, describeGraph } from './skill';

interface Definition {
  nodes: Node[];
  edges: Edge[];
  name?: string;
  updatedAt?: string;
  activeBranch?: string;
  description?: string;
  artifacts?: { name: string }[];
}
interface Sources {
  library: (id: string) => Definition | undefined;
  session: (id: string) => Definition | undefined;
  rootSession?: string | null;
  rootFlow?: string;
  includeValues?: boolean;
}

export interface Scope {
  definition: Definition;
  path: string;
  session?: string;
  library?: string;
  unavailable?: boolean;
  parents: { index: number; id: string }[];
}

export function readDefinitions(root: Definition, sources: Sources) {
  return collectDefinitions(root, sources).text;
}

// Expand live references once. A flat list keeps IDs local to their own graph
// and avoids repeating shared subflows or infinitely expanding a cycle.
export function collectDefinitions(root: Definition, sources: Sources, expand = true) {
  const queue: Scope[] = [{ definition: root, session: sources.rootSession ?? undefined, path: root.name || 'Current flow', parents: [] }];
  if (!expand) return { text: '', scopes: queue };
  const known = new Map<string, number>();
  if (sources.rootSession) known.set('session:' + sources.rootSession, 0);
  if (sources.rootFlow) known.set('library:' + sources.rootFlow, 0);
  const sections: string[] = [];
  let length = 0;

  function child({ id, data }: Node, index: number) {
    const parent = { index, id };
    function reuse(key: string) {
      const existing = known.get(key)!;
      if (existing) queue[existing].parents.push(parent);
      return existing;
    }
    let key: string | undefined;
    let definition: Definition | undefined;
    // Same priority as resolveFlowNodeContent: library, live session, snapshot.
    if (data.flowRef) {
      key = 'library:' + data.flowRef;
      if (known.has(key)) return reuse(key);
      definition = sources.library(data.flowRef);
    }
    if (!definition && data.linkedSessionId) {
      key = 'session:' + data.linkedSessionId;
      if (known.has(key)) return reuse(key);
      definition = sources.session(data.linkedSessionId);
    }
    if (!definition && typeof data.code === 'string') {
      key = undefined;
      try { definition = JSON.parse(data.code); } catch { return 'unavailable'; }
    }
    if (!definition || !Array.isArray(definition.nodes) || !Array.isArray(definition.edges)) return 'unavailable';
    const next = queue.length;
    if (key) known.set(key, next);
    const title = definition.name && definition.name !== data.label ? data.label + ' (' + definition.name + ')' : data.label;
    queue.push({
      definition, parents: [parent], path: queue[index].path + ' › ' + (title || id),
      session: key?.startsWith('session:') ? data.linkedSessionId : undefined,
      library: key?.startsWith('library:') ? data.flowRef : undefined,
      unavailable: !!data.flowRef && !key,
    });
    return next;
  }

  for (const [scope, { definition, path }] of queue.entries()) {
    const { nodes, edges, name, description, artifacts } = definition;
    const graph = describeGraph(nodes, edges);
    const section = JSON.stringify({
      scope, path, name, description,
      nodes: graph.nodes.map((meta, i) => {
        const { data } = nodes[i];
        return {
          ...meta, description: data.description,
          code: ['flow', 'variable', 'goto', 'comment'].includes(meta.type) ? undefined : data.code,
          subflow: meta.type === 'flow' ? child(nodes[i], scope) : undefined,
          externalFile: !!data.codeFilePath || undefined,
          value: meta.type === 'comment' || (meta.type === 'variable' && sources.includeValues) ? data.value : undefined,
          conditions: data.conditions, onError: data.onError, retry: data.retry,
        };
      }),
      edges: graph.edges,
      artifactPaths: artifacts && artifactTree(artifacts.map(a => a.name)),
    });
    length += section.length;
    if (length > 150000) throw new Error('The recursive flow is too large. Open a smaller sub-flow or a script.');
    sections.push(section);
  }
  return { text: sections.join('\n'), scopes: queue };
}
