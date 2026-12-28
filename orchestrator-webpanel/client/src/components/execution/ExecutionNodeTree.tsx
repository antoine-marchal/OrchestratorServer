import { tr, trx } from '../../i18n';
import type { Edge, Node } from '../../types/xyflow';
import React, { useMemo, useState } from 'react';
import { Code2, Hash, GitBranch, FileCode, Server, Coffee, Terminal, TerminalSquare, MessageSquare, CornerRightDown, ChevronRight, ChevronDown, ArrowDownLeft, ArrowUpRight, Loader2, CheckCircle2, AlertCircle, RefreshCw, SkipForward, Clock, } from 'lucide-react';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import { formatDurationShort, type NodeRun } from '../../utils/execTiming';
import { scopeKey } from '../../utils/execScope';

// `scope` is the full node-instance key (ancestor chain + own id) so A.F1 and
// B.F1 select independently. `nodeId` kept for the run-window filter.
export interface SelectedRun { scope: string; nodeId: string; idx: number; start: number; end: number }

const HIDDEN_TYPES = new Set(['comment', 'variable']);
export const isVisibleInTree = (n: Node) => !HIDDEN_TYPES.has(n.data?.type || '');

export function NodeIcon({ type }: { type: string }) {
  switch (type) {
    case 'variable': return <Hash className="w-3.5 h-3.5 text-purple-500 shrink-0" />;
    case 'flow': return <GitBranch className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
    case 'javascript': return <FileCode className="w-3.5 h-3.5 text-yellow-500 shrink-0" />;
    case 'jsbackend': return <Server className="w-3.5 h-3.5 text-blue-500 shrink-0" />;
    case 'groovy': return <Coffee className="w-3.5 h-3.5 text-red-500 shrink-0" />;
    case 'batch': return <Terminal className="w-3.5 h-3.5 text-gray-400 shrink-0" />;
    case 'powershell': return <TerminalSquare className="w-3.5 h-3.5 text-blue-400 shrink-0" />;
    case 'python': return <Code2 className="w-3.5 h-3.5 text-yellow-400 shrink-0" />;
    case 'goto': return <CornerRightDown className="w-3.5 h-3.5 text-yellow-600 shrink-0" />;
    case 'comment': return <MessageSquare className="w-3.5 h-3.5 text-gray-500 shrink-0" />;
    default: return <Code2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />;
  }
}

export type NodeExecStatus = 'pending' | 'running' | 'success' | 'failed' | 'skipped' | 'retrying';

export function StatusIcon({ status }: { status?: NodeExecStatus }) {
  switch (status) {
    case 'running': return <Loader2 className="w-3 h-3 animate-spin" style={{ color: 'var(--accent-text)' }} />;
    case 'success': return <CheckCircle2 className="w-3 h-3" style={{ color: 'var(--ok)' }} />;
    case 'failed': return <AlertCircle className="w-3 h-3" style={{ color: 'var(--err)' }} />;
    case 'retrying': return <RefreshCw className="w-3 h-3 animate-spin" style={{ color: 'var(--warn)' }} />;
    case 'skipped': return <SkipForward className="w-3 h-3" style={{ color: 'var(--text-3)' }} />;
    case 'pending': return <Clock className="w-3 h-3" style={{ color: 'var(--text-3)' }} />;
    default: return null;
  }
}

interface NodeRelations {
  preds: { id: string; label: string }[];
  succs: { id: string; label: string }[];
}

export function topologicalSort(nodes: Node[], edges: Edge[]): Node[] {
  const nodeById = new Map<string, Node>();
  for (const n of nodes) nodeById.set(n.id, n);

  const inDegree = new Map<string, number>();
  const successors = new Map<string, string[]>();
  for (const n of nodes) { inDegree.set(n.id, 0); successors.set(n.id, []); }
  for (const e of edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
    successors.get(e.source)!.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
  }

  const queue: Node[] = nodes.filter(n => inDegree.get(n.id) === 0);
  const sorted: Node[] = [];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const node = queue.shift()!;
    if (visited.has(node.id)) continue;
    visited.add(node.id);
    sorted.push(node);
    for (const succId of successors.get(node.id) || []) {
      const deg = (inDegree.get(succId) || 1) - 1;
      inDegree.set(succId, deg);
      if (deg === 0) { const s = nodeById.get(succId); if (s) queue.push(s); }
    }
  }
  for (const n of nodes) { if (!visited.has(n.id)) sorted.push(n); }
  return sorted;
}

export function buildRelations(nodes: Node[], edges: Edge[]): Record<string, NodeRelations> {
  const labelById = new Map<string, string>();
  for (const n of nodes) labelById.set(n.id, n.data?.label || n.id);
  const map: Record<string, NodeRelations> = {};
  for (const n of nodes) map[n.id] = { preds: [], succs: [] };
  for (const e of edges || []) {
    const srcLabel = labelById.get(e.source) || e.source;
    const tgtLabel = labelById.get(e.target) || e.target;
    if (map[e.source]) map[e.source].succs.push({ id: e.target, label: tgtLabel });
    if (map[e.target]) map[e.target].preds.push({ id: e.source, label: srcLabel });
  }
  return map;
}

function summarize(items: { label: string }[]): string {
  if (!items.length) return '';
  if (items.length === 1) return items[0].label;
  return `${items[0].label} +${items.length - 1}`;
}

/** The name of a node comes first: its links share what it leaves, and never more than 45% of the row. */
export const nameStyle = (rel: NodeRelations): React.CSSProperties => ({ flex: '1 0 auto', maxWidth: rel.preds.length || rel.succs.length ? '55%' : '85%' });

export function RelationBadge({ direction, items }: { direction: 'in' | 'out'; items: { id: string; label: string }[] }) {
  if (!items.length) return null;
  const Icon = direction === 'in' ? ArrowDownLeft : ArrowUpRight;
  const tooltip = items.map(i => `${direction === 'in' ? '← ' : '→ '}${i.label}`).join('\n');
  return (
    <span
      title={tooltip}
      className="flex items-center gap-0.5 min-w-0 text-[11px] leading-none px-1 py-0.5 rounded-sm"
      style={{ background: 'var(--surface-2)', color: direction === 'in' ? 'var(--text-3)' : 'var(--accent)', fontFamily: 'var(--font-mono)' }}
    >
      <Icon className="w-2.5 h-2.5 shrink-0" />
      <span className="truncate" style={{ maxWidth: 60 }}>{summarize(items)}</span>
    </span>
  );
}

interface NodeItemProps {
  node: Node;
  depth: number;
  /** Ancestor flow-node scope of this node (SEP-joined). '' at the root. */
  scopePrefix: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  relations: Record<string, NodeRelations>;
  statuses: Record<string, NodeExecStatus | undefined>;
  runsByNode?: Map<string, NodeRun[]>;
  selectedRun?: SelectedRun | null;
  onSelectRun?: (scope: string, nodeId: string, idx: number, run: NodeRun) => void;
}

function NodeItemView({ node, depth, scopePrefix, selectedId, onSelect, relations, statuses, runsByNode, selectedRun, onSelectRun }: NodeItemProps) {
  const [expanded, setExpanded] = useState(true);
  const type = node.data?.type || 'javascript';
  const isFlow = type === 'flow';
  // Full instance key for this node under its parent chain.
  const scope = scopeKey(scopePrefix, node.id);
  const isSelected = selectedId === scope;
  const status = statuses[scope];
  const libraryFlows = useFlowLibraryStore(s => s.flows);

  // Parse children + edges from flow node so sub-tree shows the right local
  // relations rather than the parent flow's edge map.
  let childNodes: Node[] = [];
  let childEdges: Edge[] = [];
  if (isFlow && node.data?.code) {
    try {
      const parsed = JSON.parse(node.data.code);
      if (Array.isArray(parsed.nodes)) childNodes = parsed.nodes;
      if (Array.isArray(parsed.edges)) childEdges = parsed.edges;
    } catch { /* ignore */ }
  }
  // flowRef fallback — pull the referenced flow's nodes/edges from the library.
  if (isFlow && childNodes.length === 0 && node.data?.flowRef) {
    const linked = libraryFlows.find(f => f.id === node.data.flowRef);
    if (linked) {
      childNodes = (linked.nodes || []) as Node[];
      childEdges = (linked.edges || []) as Edge[];
    }
  }
  const childRelations = useMemo(
    () => isFlow && childNodes.length > 0 ? buildRelations(childNodes, childEdges) : {},
    [childNodes, childEdges, isFlow],
  );

  const rel = relations[node.id] || { preds: [], succs: [] };
  // Run instances of this node *instance* (issue 1). >1 means the node was
  // revisited (goto loop) or retried, and each visit is a separable instance.
  const runs = runsByNode?.get(scope) ?? [];
  const multiRun = runs.length > 1 && !(isFlow && childNodes.length > 0);

  return (
    <div>
      <div
        className={`flex items-center gap-1 px-2 py-1 cursor-pointer rounded-xs text-xs select-none
          ${isSelected ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'hover:bg-[var(--surface-hi)] text-[var(--text)]'}`}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        // Click toggles selection: click again to clear filter.
        onClick={() => onSelect(isSelected ? null : scope)}
      >
        {isFlow && childNodes.length > 0 ? (
          <button
            onClick={e => { e.stopPropagation(); setExpanded(!expanded); }}
            className="p-0 shrink-0"
          >
            {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>
        ) : (
          <span className="w-3 h-3 shrink-0" />
        )}
        <NodeIcon type={type} />
        <span className="truncate ml-1" title={node.data?.label || node.id} style={nameStyle(rel)}>{node.data?.label || node.id}</span>
        {multiRun && (
          <span
            className="shrink-0 text-[11px] leading-none px-1 py-0.5 rounded-sm"
            style={{ background: 'var(--surface-2)', color: 'var(--warn)', fontFamily: 'var(--font-mono)' }}
            title={tr('{0} run instances', runs.length)}
          >×{runs.length}</span>
        )}
        <RelationBadge direction="in" items={rel.preds} />
        <RelationBadge direction="out" items={rel.succs} />
        <StatusIcon status={status} />
      </div>
      {/* Per-instance run rows: one selectable child per visit (issue 1). */}
      {multiRun && runs.map((run, idx) => {
        const runSelected = !!selectedRun && selectedRun.scope === scope && selectedRun.idx === idx;
        return (
          <div
            key={`${node.id}#${idx}`}
            className={`flex items-center gap-1 px-2 py-0.5 cursor-pointer rounded-xs text-[11px] select-none
              ${runSelected ? 'bg-blue-600/20 text-blue-400' : 'hover:bg-white/5 text-gray-400'}`}
            style={{ paddingLeft: `${8 + (depth + 1) * 14}px` }}
            onClick={(e) => { e.stopPropagation(); onSelectRun?.(scope, node.id, idx, run); }}
          >
            <span className="w-3 h-3 shrink-0" />
            <StatusIcon status={run.hasError ? 'failed' : 'success'} />
            <span className="truncate flex-1 ml-1">{trx('run {0}', idx + 1)}</span>
            <span className="shrink-0 text-[11px]" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
              {formatDurationShort(run.end - run.start)}
            </span>
          </div>
        );
      })}
      {isFlow && expanded && childNodes.length > 0 && (
        <div>
          {topologicalSort(childNodes, childEdges).filter(isVisibleInTree).map((child: Node) => (
            <NodeItemView
              key={child.id}
              node={child}
              depth={depth + 1}
              scopePrefix={scope}
              selectedId={selectedId}
              onSelect={onSelect}
              relations={childRelations}
              statuses={statuses}
              runsByNode={runsByNode}
              selectedRun={selectedRun}
              onSelectRun={onSelectRun}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface ExecutionNodeTreeProps {
  nodes: Node[];
  edges: Edge[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Optional per-node status overlay (running/success/failed/etc.). */
  statuses?: Record<string, NodeExecStatus | undefined>;
  /** Per-node run instances (issue 1) — renders ×N badge + selectable run rows. */
  runsByNode?: Map<string, NodeRun[]>;
  selectedRun?: SelectedRun | null;
  onSelectRun?: (scope: string, nodeId: string, idx: number, run: NodeRun) => void;
}

const ExecutionNodeTree: React.FC<ExecutionNodeTreeProps> = ({ nodes, edges, selectedId, onSelect, statuses = {}, runsByNode, selectedRun, onSelectRun }) => {
  const relations = useMemo(() => buildRelations(nodes, edges), [nodes, edges]);
  const visible = useMemo(() => topologicalSort(nodes, edges).filter(isVisibleInTree), [nodes, edges]);

  return (
    <div className="h-full overflow-y-auto py-2" style={{ background: 'var(--bg-2)', borderRight: '1px solid var(--border)' }}>
      <div className="flex items-center justify-between px-3 py-1.5">
        <span className="tc-caption">{tr('Nodes')}</span>
        {selectedId && (
          <button
            onClick={() => onSelect(null)}
            className="text-[11px] px-1.5 py-0.5 rounded-sm"
            style={{ background: 'var(--surface-2)', color: 'var(--text-3)' }}
            title={tr('Clear filter — show logs for all nodes')}
          >
            {tr('clear')}
          </button>
        )}
      </div>
      {visible.length === 0 ? (
        <div className="px-3 py-2 text-xs" style={{ color: 'var(--text-3)' }}>{tr('No nodes')}</div>
      ) : (
        visible.map(node => (
          <NodeItemView
            key={node.id}
            node={node}
            depth={0}
            scopePrefix=""
            selectedId={selectedId}
            onSelect={onSelect}
            relations={relations}
            statuses={statuses}
            runsByNode={runsByNode}
            selectedRun={selectedRun}
            onSelectRun={onSelectRun}
          />
        ))
      )}
    </div>
  );
};

export default ExecutionNodeTree;
