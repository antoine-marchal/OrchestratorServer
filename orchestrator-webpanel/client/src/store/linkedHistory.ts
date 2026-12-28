import { tr } from '../i18n';
import { useSessionStore } from './sessionStore';
import { normContent } from '../utils/flowSanitize';
import { addToHistoryWithState } from './actions/historyActions';
import type { FlowState } from './types';

type Graph = Pick<FlowState, 'nodes' | 'edges'>;
type Changes = Map<string, Graph>;
const linked = new WeakMap<Graph, { before: Changes; after: Changes }>();

export function checkSessions(changes: Changes) {
  const before: Changes = new Map();
  for (const id of changes.keys()) {
    const current = useSessionStore.getState().getSession(id)?.flowState;
    if (!current || Object.values(current.nodeLoading ?? {}).some(Boolean)) {
      throw new Error(tr('A linked sub-flow is unavailable or running. Refresh and retry.'));
    }
    before.set(id, { nodes: current.nodes, edges: current.edges });
  }
  return before;
}

export function updateSessions(changes: Changes, parentEntry?: Graph) {
  if (!changes.size) return;
  const before = checkSessions(changes);
  if (parentEntry) linked.set(parentEntry, { before, after: changes });
  useSessionStore.setState(state => ({
    sessions: state.sessions.map(session => {
      const graph = changes.get(session.id);
      if (!graph) return session;
      const current = session.flowState;
      const previous = addToHistoryWithState(current.nodes, current.edges, current);
      const history = addToHistoryWithState(graph.nodes, graph.edges, { ...current, ...previous });
      return { ...session, flowState: { ...current, ...graph, ...history } };
    }),
  }));
  useSessionStore.getState().saveSessions();
}

// Only replay a grouped edit while its live children still match the step.
export function replayLinked(state: FlowState, direction: -1 | 1) {
  const pair = linked.get(state.history[state.historyIndex + (direction === 1 ? 1 : 0)]);
  if (!pair) return true;
  const expected = direction === 1 ? pair.before : pair.after;
  for (const [id, graph] of expected) {
    const current = useSessionStore.getState().getSession(id)?.flowState;
    if (!current) continue; // closed sessions use the restored embedded snapshot
    if (Object.values(current.nodeLoading ?? {}).some(Boolean) ||
      normContent(current.nodes, current.edges) !== normContent(graph.nodes, graph.edges)) return false;
  }
  const changes = direction === 1 ? pair.after : pair.before;
  updateSessions(new Map([...changes].filter(([id]) => useSessionStore.getState().getSession(id))));
  return true;
}
