import { SkCode, SkPage } from '../Skeleton';
import { tr, trx, locale } from '../../i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import '@xyflow/react/dist/style.css';
import {
  Activity,
  AlertCircle,
  Bot,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderOutput,
  FolderPen,
  Download,
  Edit3,
  GanttChartSquare,
  GitBranch,
  GripHorizontal,
  GripVertical,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  TextCursorInput,
  Zap,
  StopCircle,
  Trash2,
} from 'lucide-react';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import { ClearExecutionsButton } from './ClearExecutionsButton';
import { useServerWorkers, canUseWorker } from '../../hooks/useServerWorkers';
import { useNodeStatuses, type NodeExecStatus } from '../../hooks/useNodeStatuses';
import BranchSelect from './BranchSelect';
import { useFlowStore } from '../../store/sessionFlowStore';
import { useSessionStore } from '../../store/sessionStore';
import { apiClient, executionsApi, usersApi } from '../../api';
import StatusBadge from './StatusBadge';
import ScheduleModal from './ScheduleModal';
import { OlderRuns } from './OlderRuns';
import { useRunHistory } from '../../hooks/useRunHistory';
import { ExecutionFilesButton } from './ExecutionFilesButton';
import { OutputPathsDialog } from './OutputPathsDialog';
import { TransferModal } from './TransferModal';
import ArtifactsPanel from './ArtifactsPanel';
import { RunFailure } from './RunFailure';
import { WorkerSelect, workerName } from './WorkerSelect';
import { deleteFlowAsking, exportItems } from './flowActions';
import { ask, copyText, toast } from '../feedback';
import { useContextMenu } from '../ContextMenu';
import { runTarget, useRunActions } from '../../hooks/useRunActions';
import { describeCron } from '../../utils/cronText';
import FlowEditor from '../FlowEditor';
import SessionTabs from '../SessionTabs';
import { leaveOpenPanel } from '../../store/uiStore';
import { EditorLayout } from '../editor/EditorLayout';
import { AssistantContext, ASSISTANT_SHORTCUT, useAssistantState } from '../editor/assistant/context';
import ExecutionGraph from '../execution/ExecutionGraph';
import ExecutionNodeTree from '../execution/ExecutionNodeTree';
import ExecutionTimeline from '../execution/ExecutionTimeline';
import { lastNodeDurations, computeNodeRuns, type NodeRun } from '../../utils/execTiming';
import { scopeKeyOf, scopeMatchesOrDescends, nodeIdOfScope, NODE_SCOPE_SEP } from '../../utils/execScope';
import { ansiToHtml } from '../../utils/ansiToHtml';
import { sanitizeNodesForSave, sanitizeEdgesForSave, normContent } from '../../utils/flowSanitize';
import type { OrchestratorFlow } from '../../store/flowLibraryStore';
import type { FlowExecution } from '../../types/flows';
import { executionColumns, useFilters, applyFilters, FilterPill, ActiveFilters } from '../filters/columnFilters';
import { useAuth } from '../../hooks/useAuth';

type TabId = 'executions' | 'edit';

function formatDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '-';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return tr('just now');
  if (diff < 3600000) return tr('{0}m ago', Math.floor(diff / 60000));
  if (diff < 86400000) return tr('{0}h ago', Math.floor(diff / 3600000));
  return tr('{0}d ago', Math.floor(diff / 86400000));
}

function formatLogTimestamp(timestamp: number): string {
  const d = new Date(timestamp);
  const pad = (value: number, size = 2) => value.toString().padStart(size, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

// Max log rows mounted at once before the panel windows to the tail (see
// showAllLogs). Large enough to cover normal runs, small enough to stay smooth.
const LOG_RENDER_CAP = 2000;

// Persist the executions-tab layout (panel visibility + sizes) across reloads.
// One localStorage key per setting under this prefix.
const LAYOUT_PREFIX = 'orchestrator-exec-layout:';
function usePersistedState<T>(key: string, fallback: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const storageKey = LAYOUT_PREFIX + key;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw != null ? (JSON.parse(raw) as T) : fallback;
    } catch { return fallback; }
  });
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* quota / private mode */ }
  }, [storageKey, value]);
  return [value, setValue];
}

const HIDDEN_LOG_TYPES_KEY = 'orchestrator_hidden_log_types';
const EXEC_COLS = executionColumns<FlowExecution>();
const SIDEBAR_COLS = [EXEC_COLS.id, EXEC_COLS.status, EXEC_COLS.trigger, EXEC_COLS.by, EXEC_COLS.branch, EXEC_COLS.worker, EXEC_COLS.started, EXEC_COLS.duration];
const SIDEBAR_PILLS = [EXEC_COLS.status, EXEC_COLS.trigger, EXEC_COLS.by, EXEC_COLS.branch, EXEC_COLS.worker, EXEC_COLS.started, EXEC_COLS.duration];

const LOG_TYPE_DEFS = [
  { key: 'input',  label: tr('Input'),  color: 'var(--accent-text)' },
  { key: 'log',    label: tr('Log'),    color: 'var(--text-2)' },
  { key: 'output', label: tr('Output'), color: 'var(--ok)' },
  { key: 'error',  label: tr('Error'),  color: 'var(--err)' },
  { key: 'flow',   label: tr('Flow'),   color: 'var(--warn)' },
] as const;

const logTypes = new Map<string, typeof LOG_TYPE_DEFS[number]>(LOG_TYPE_DEFS.map(t => [t.key, t]));

function getNodeDepth(nodeId: string | null | undefined, parentMap: Map<string, string>): number {
  if (!nodeId) return 0;
  let d = 0, cur = nodeId;
  const seen = new Set<string>();
  while (parentMap.has(cur) && !seen.has(cur)) { seen.add(cur); d++; cur = parentMap.get(cur)!; }
  return d;
}


const ResizeHandleV: React.FC<{ width: number; setWidth: (w: number) => void }> = ({ width, setWidth }) => {
  const drag = useRef<{ x: number; w: number } | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!drag.current) return;
      setWidth(Math.min(Math.max(drag.current.w + (e.clientX - drag.current.x), 120), 480));
    };
    const onUp = () => {
      if (!drag.current) return;
      drag.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [setWidth]);
  return (
    <div
      onMouseDown={e => {
        drag.current = { x: e.clientX, w: width };
        document.body.style.cursor = 'ew-resize';
        document.body.style.userSelect = 'none';
      }}
      title={tr('Drag to resize')}
      className="flex items-center justify-center shrink-0"
      style={{ width: 9, cursor: 'ew-resize', background: 'var(--surface)', borderRight: '1px solid var(--border)' }}
    >
      <GripVertical size={12} style={{ color: 'var(--text-mute)' }} />
    </div>
  );
};

const ResizeHandle: React.FC<{ height: number; setHeight: (h: number) => void; title?: string }> = ({ height, setHeight, title }) => {
  const drag = useRef<{ y: number; h: number } | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!drag.current) return;
      setHeight(Math.min(Math.max(drag.current.h + (e.clientY - drag.current.y), 120), 700));
    };
    const onUp = () => {
      if (!drag.current) return;
      drag.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [setHeight]);
  return (
    <div
      onMouseDown={e => {
        drag.current = { y: e.clientY, h: height };
        document.body.style.cursor = 'ns-resize';
        document.body.style.userSelect = 'none';
      }}
      title={title ?? tr('Drag to resize')}
      className="flex items-center justify-center shrink-0"
      style={{ height: 9, cursor: 'ns-resize', background: 'var(--surface)', borderBottom: '1px solid var(--border)' }}
    >
      <GripHorizontal size={12} style={{ color: 'var(--text-mute)' }} />
    </div>
  );
};

const ExecutionsTab: React.FC<{ flow: OrchestratorFlow; highlightId?: string; onSelectExec: (id: string) => void; onOpenNode?: (nodeId: string) => void }> = ({
  flow,
  highlightId,
  onSelectExec,
  onOpenNode,
}) => {
  const flowId = flow.id;
  const { executions, clearExecutions, renameExecution, syncBackendExecutions, fetchExecutionDetail, flows } = useFlowLibraryStore();
  const { isAdmin } = useAuth();
  const runs = useRunActions(id => { void history.refresh(); if (selectedId === id) setSelectedId(null); });
  const canDeleteExec = runs.canDelete;
  const menu = useContextMenu();
  const flowExecs = executions.filter(e => e.flowId === flowId);
  const { filters: execFilters, setFilter: setExecFilter, clearAll: clearExecFilters } = useFilters();
  const shownExecs = applyFilters(flowExecs, SIDEBAR_COLS, execFilters);
  const history = useRunHistory({ flowId, statuses: execFilters.status?.kind === 'facet' ? execFilters.status.values : [] });
  // Every filter but the status only sees the runs already loaded.
  const partialFilter = Object.keys(execFilters).some(k => k !== 'status');
  const pillProps = { rows: flowExecs, cols: SIDEBAR_COLS, filters: execFilters, setFilter: setExecFilter };

  // Panel visibility + sizes persist across reloads (per-user, localStorage).
  const [showGraph, setShowGraph] = usePersistedState('showGraph', true);
  const [showTimeline, setShowTimeline] = usePersistedState('showTimeline', false);
  const [graphHeight, setGraphHeight] = usePersistedState('graphHeight', 280);
  const [timelineHeight, setTimelineHeight] = usePersistedState('timelineHeight', 240);
  const [nodeTreeWidth, setNodeTreeWidth] = usePersistedState('nodeTreeWidth', 220);
  const [execListWidth, setExecListWidth] = usePersistedState('execListWidth', 320);
  const [selectedId, setSelectedId] = useState<string | null>(highlightId || flowExecs[0]?.id || null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // Selected node id from the structure tree — when set, log pane filters
  // to entries with `nodeId === selectedNodeId`. Toggle off by clicking the
  // same node again or hitting "clear".
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  // A specific run-instance of a node (issue 1). When a node executes more than
  // once (goto loop / retry), each visit is a distinct instance; selecting one
  // scopes the log pane to that run's time window so the two A's in A->B->A->C
  // no longer collapse together.
  // `scope` is the full node-instance key (ancestor chain + id); `nodeId` is the
  // bare id used to scope the run's log window.
  const [selectedRun, setSelectedRun] = useState<{ scope: string; nodeId: string; idx: number; start: number; end: number } | null>(null);
  // Live per-node execution status (SSE stream, owned here via useNodeStatuses)
  // so the graph, timeline and node tree all share the same running/retrying/
  // success/error state — even when the graph panel is toggled off. `nodeStatuses`
  // is the flattened (id -> status) view the timeline/tree consume; the graph
  // takes the full map (status + attempt).
  const nodeStatusMap = useNodeStatuses(selectedId);
  const nodeStatuses = useMemo(() => {
    const flat: Record<string, NodeExecStatus> = {};
    for (const [id, st] of Object.entries(nodeStatusMap)) flat[id] = st.status;
    return flat;
  }, [nodeStatusMap]);
  // Log-type visibility (INPUT / LOG / OUTPUT / ERROR / FLOW) is remembered
  // across executions and visits.
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(HIDDEN_LOG_TYPES_KEY) || '[]');
      return new Set(Array.isArray(raw) ? raw.filter((k: unknown) => typeof k === 'string') : []);
    } catch { return new Set(); }
  });
  useEffect(() => {
    try { localStorage.setItem(HIDDEN_LOG_TYPES_KEY, JSON.stringify([...hiddenTypes])); } catch { /* storage unavailable */ }
  }, [hiddenTypes]);
  const [collapsedFlowNodes, setCollapsedFlowNodes] = useState<Set<string>>(new Set());
  // Cap how many log rows we mount at once. A run with thousands of lines mounts
  // thousands of (non-trivial) DOM rows, which janks the panel and on big runs
  // made it look like the logs never loaded. By default we render the most
  // recent LOG_RENDER_CAP lines (the tail is what users want live); the banner
  // lets them mount the whole stream on demand.
  const [showAllLogs, setShowAllLogs] = useState(false);
  // True while the detail fetch (logs + graph) for the selected exec is in
  // flight — drives a small loading state in the log pane so a slow fetch shows
  // a spinner instead of a premature "No logs yet…".
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logsAttempt, setLogsAttempt] = useState(0);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlightId) setSelectedId(highlightId);
  }, [highlightId]);

  // Switching executions clears the node filter and collapse state so we don't
  // carry stale selections from a different flow snapshot.
  useEffect(() => {
    setSelectedNodeId(null);
    setSelectedRun(null);
    setCollapsedFlowNodes(new Set());
    setShowAllLogs(false);
  }, [selectedId]);

  // Executions are listed metadata-only; pull the heavy detail (logs + graph)
  // when one is opened. RUNNING ones keep refreshing via the per-exec poller, but the
  // list may be the first to say that a run ended, and it carries no logs: read the
  // detail again at the end, or a very fast run stays with what it had when opened.
  const selectedStatus = flowExecs.find(e => e.id === selectedId)?.status;
  const selectedEnded = !!selectedStatus && selectedStatus !== 'RUNNING' && selectedStatus !== 'QUEUED';
  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    setLogsLoading(true);
    setLogsError(null);
    fetchExecutionDetail(selectedId)
      .catch(err => { if (!cancelled) setLogsError(err instanceof Error ? err.message : tr('Unknown error')); })
      .finally(() => { if (!cancelled) setLogsLoading(false); });
    return () => { cancelled = true; };
  }, [selectedId, selectedEnded, fetchExecutionDetail, logsAttempt]);

  // Live-tail executions while the user is on this tab. This catches executions
  // started by cron / API triggers (anything not initiated from this browser),
  // surfaces them in the list, and pumps logs/status updates without a refresh
  // click. Cheap: one GET /api/v1/executions every 3s + the per-exec poller
  // already handles RUNNING ones once discovered.
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      try { await syncBackendExecutions(flowId); } catch { /* network blip is fine */ }
    };
    // First tick immediately so we don't wait 3s on tab open.
    tick();
    const interval = setInterval(tick, 3000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [flowId, syncBackendExecutions]);

  const selectedExec = flowExecs.find(e => e.id === selectedId);
  const selectedLabel = selectedExec ? (selectedExec.displayName || selectedExec.id) : '';

  // If nothing is selected yet (or the selected one disappeared), pick the
  // newest exec so a freshly-discovered cron/API run lands as the default
  // selection and the user sees it instantly.
  useEffect(() => {
    if (!selectedId && flowExecs.length > 0) setSelectedId(flowExecs[0].id);
  }, [flowExecs.length, selectedId]);

  // Auto-scroll the log pane to the bottom as new lines arrive — but only when
  // the user is already near the bottom (within 80px). Otherwise, scrolling up
  // to read earlier output of a live run would keep yanking them back down.
  // Switching to a different execution always jumps to the bottom.
  const lastScrolledExecId = useRef<string | null>(null);
  useEffect(() => {
    const el = logRef.current;
    if (!el) return;
    const execChanged = lastScrolledExecId.current !== (selectedExec?.id ?? null);
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (execChanged || nearBottom) el.scrollTop = el.scrollHeight;
    lastScrolledExecId.current = selectedExec?.id ?? null;
  }, [selectedExec?.logs.length, selectedExec?.id]);

  // An execution is pinned to an immutable snapshot (reconstructed server-side
  // from its git commit) and may have run on a DIFFERENT branch than the one
  // currently checked out. Falling back to the live flow.nodes/edges (active
  // branch) for such a run renders a graph/timeline that doesn't match what
  // actually executed — its nodes show "not run" and branch-only nodes vanish,
  // while the logs/SSE statuses are from the real (other-branch) run. So only
  // fall back to the live doc when the run is on the active branch (or carries
  // no branch info — legacy inline executions); otherwise wait for the pinned
  // snapshot to hydrate (fetchExecutionDetail) and render nothing meanwhile.
  const execOnActiveBranch = useMemo(
    () => !selectedExec?.branch || selectedExec.branch === (flow.activeBranch || 'main'),
    [selectedExec?.branch, flow.activeBranch],
  );
  // Hoist exec nodes/edges so memos below can depend on them.
  const execNodes = useMemo(
    () => (selectedExec?.nodes?.length ? selectedExec.nodes : (execOnActiveBranch ? flow.nodes : [])) ?? [],
    [selectedExec, flow.nodes, execOnActiveBranch],
  );
  const execEdges = useMemo(
    () => (selectedExec?.edges?.length ? selectedExec.edges : (execOnActiveBranch ? flow.edges : [])) ?? [],
    [selectedExec, flow.edges, execOnActiveBranch],
  );

  // Stable identity for the graph's flow definition. Without this the inline
  // object was new on every render (the exec list polls every 3s, SSE pushes
  // status constantly), forcing ExecutionGraph to rebuild its whole node set
  // each time — which is what made some nodes intermittently not paint.
  const graphDefinition = useMemo(
    () => ({ nodes: execNodes, edges: execEdges }),
    [execNodes, execEdges],
  );

  // Per-node duration (ms) of the LATEST run — fed to the execution graph badge.
  // (The timeline panel derives its own per-run segments from the log stream.)
  const nodeDurations = useMemo(
    () => (selectedExec ? lastNodeDurations(selectedExec.logs) : {}),
    [selectedExec?.id, selectedExec?.logs],
  );

  // Per-node run instances derived from the log stream (input markers open a new
  // run; see computeNodeRuns). Drives the node tree's per-instance children and
  // the ×N badge so revisited nodes are separable (issue 1).
  const runsByNode = useMemo(
    () => (selectedExec ? computeNodeRuns(selectedExec.logs) : new Map<string, NodeRun[]>()),
    [selectedExec?.id, selectedExec?.logs],
  );

  // Resolve a flow node's inner nodes — embedded JSON `code` first, then a
  // `flowRef` lookup in the library so a flownode pointing at another flow
  // still contributes its children to the parent/name maps.
  const resolveInnerNodes = (n: any): any[] => {
    if (n?.data?.code) {
      try {
        const inner = JSON.parse(n.data.code);
        if (Array.isArray(inner?.nodes)) return inner.nodes;
      } catch { /* fall through */ }
    }
    if (n?.data?.flowRef) {
      const linked = flows.find(f => f.id === n.data.flowRef);
      if (linked) return linked.nodes || [];
    }
    return [];
  };

  // Map child-node-id → parent-flow-node-id (for depth + collapse filtering).
  const parentMap = useMemo(() => {
    const map = new Map<string, string>();
    const walk = (nodes: any[], parentId: string | null) => {
      for (const n of nodes) {
        if (parentId) map.set(n.id, parentId);
        if (n?.data?.type === 'flow') {
          const inner = resolveInnerNodes(n);
          if (inner.length) walk(inner, n.id);
        }
      }
    };
    walk(execNodes, null);
    return map;
  }, [execNodes, flows]);

  // Map node-id → human label (including inner nodes of flow nodes).
  const nodeNameMap = useMemo(() => {
    const map = new Map<string, string>();
    const walk = (nodes: any[]) => {
      for (const n of nodes) {
        map.set(n.id, n.data?.label || n.id);
        if (n?.data?.type === 'flow') {
          const inner = resolveInnerNodes(n);
          if (inner.length) walk(inner);
        }
      }
    };
    walk(execNodes);
    return map;
  }, [execNodes, flows]);

  const handleSelect = (id: string) => {
    setSelectedId(id);
    onSelectExec(id);
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([syncBackendExecutions(flowId), history.refresh()]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const [isExporting, setIsExporting] = useState(false);
  const exportSelectedLogs = async () => {
    if (!selectedExec || isExporting) return;
    setIsExporting(true);
    // Pull the freshest logs before building the file — the in-store copy may be
    // a stale/windowed snapshot, and a still-running exec keeps appending.
    let logs = selectedExec.logs || [];
    try {
      const d: any = await executionsApi.get(selectedExec.id);
      if (Array.isArray(d?.logs)) logs = d.logs;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (!logs.length) { toast.err(tr('The logs could not be loaded: {0}', reason)); return; }
      if (!await ask({ title: tr('Export an incomplete log?'), body: tr('The full log could not be loaded ({0}). Only the {1} lines already on this page can be exported.', reason, logs.length), action: tr('Export these lines') })) return;
    } finally { setIsExporting(false); }
    // eslint-disable-next-line no-control-regex
    const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '');
    const lines = logs.map(log => {
      const ts   = formatLogTimestamp(log.timestamp);
      const name = log.nodeId ? (nodeNameMap.get(log.nodeId) ?? log.nodeId) : '';
      const type = log.type === 'input' ? 'INPUT' : log.type === 'output' ? 'OUTPUT' : log.type === 'error' ? 'ERROR' : log.type === 'flow' ? 'FLOW' : 'LOG';
      const depth = getNodeDepth(log.nodeId, parentMap);
      const indent = '  '.repeat(depth);
      const msg  = stripAnsi(log.message || '');
      return `${indent}${ts}  ${name.padEnd(24)}  ${type.padEnd(6)}  ${msg}`;
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedLabel.replace(/[^a-z0-9_-]/gi, '_')}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (flowExecs.length === 0 && (history.counts ? history.counts.total > 0 : !history.error)) return <SkCode lines={9} />;
  if (flowExecs.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3" style={{ color: 'var(--text-3)' }}>
        <Activity className="w-8 h-8" />
        <p className="text-sm">{tr('No executions yet — hit Execute to run this flow')}</p>
      </div>
    );
  }

  return (
    <div className="h-full flex overflow-hidden">
      {menu.element}
      <div className="shrink-0 overflow-auto" style={{ width: execListWidth, borderColor: 'var(--border)' }}>
        <div className="sticky top-0 z-10 px-3 py-2 border-b" style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-2">
            <button
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="tc-icon-btn"
              style={{ border: '1px solid var(--border)' }}
              title={tr('Refresh executions')}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
            <ClearExecutionsButton
              shown={shownExecs}
              filtered={Object.keys(execFilters).length > 0}
              isAdmin={isAdmin}
              canDelete={canDeleteExec}
              onClearAll={async () => { await clearExecutions(flowId); setSelectedId(null); await history.refresh(); }}
              onDeleted={(ids) => { void history.refresh(); if (selectedId && ids.includes(selectedId)) setSelectedId(null); }}
              style={{ flex: 1, justifyContent: 'center', height: 30, fontSize: 11 }}
            />
          </div>
        </div>
        <div className="tc-flow-filters">
          <label className="tc-filter-search">
            <Search size={12} />
            <input
              value={execFilters.id?.kind === 'text' ? execFilters.id.q : ''}
              onChange={e => setExecFilter('id', e.target.value ? { kind: 'text', q: e.target.value } : undefined)}
              placeholder={tr('Search execution id or name…')}
              aria-label={tr('Search executions')}
            />
          </label>
          <div className="tc-filter-pills">
            {SIDEBAR_PILLS.map(c => <FilterPill key={c.key} col={c} {...pillProps} />)}
          </div>
          <ActiveFilters cols={SIDEBAR_COLS.filter(c => c.key !== 'id')} filters={execFilters} setFilter={setExecFilter}
            clearAll={clearExecFilters} total={partialFilter ? flowExecs.length : history.counts?.total ?? flowExecs.length} shown={partialFilter ? shownExecs.length : Math.max(history.total ?? 0, shownExecs.length)} />
        </div>
        {shownExecs.length === 0 && !history.loading && (
          <div style={{ padding: '16px 14px', fontSize: 12, color: 'var(--text-2)' }}>
            {trx('No executions match these filters · {0}', <button className="tc-filter-link" onClick={clearExecFilters}>{tr('clear filters')}</button>)}
          </div>
        )}
        {shownExecs.map(exec => (
          <div
            key={exec.id}
            onClick={() => handleSelect(exec.id)}
            onContextMenu={e => menu.open(e, runs.items(exec), exec.displayName || exec.id)}
            style={{
              padding: '10px 14px',
              borderBottom: '1px solid var(--border)',
              cursor: 'pointer',
              background: exec.id === selectedId ? 'var(--accent-soft)' : 'transparent',
              transition: 'background 100ms',
            }}
          >
            <div className="flex items-center justify-between mb-1">
              <StatusBadge status={exec.status} size="sm" />
              <div className="flex items-center gap-1">
                <ExecutionFilesButton exec={exec} canDelete={canDeleteExec(exec)} />
                {runs.canKill(exec) && (
                  <button
                    onClick={e => { e.stopPropagation(); runs.kill(exec.id); }}
                    className="tc-btn danger" style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  >
                    <StopCircle className="w-3 h-3" />{tr('Kill')}
                  </button>
                )}
                {canDeleteExec(exec) && (
                  <button
                    onClick={e => { e.stopPropagation(); void runs.remove(exec); }}
                    className="tc-icon-btn danger" title={tr('Delete execution')}
                    style={{ height: 22, padding: '0 6px' }}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
            <p className="font-mono text-xs mt-1 truncate" style={{ color: 'var(--text-2)', fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 500 }}>{exec.displayName || `${exec.id.slice(0, 16)}...`}</p>
            <div className="flex items-center mt-1 text-xs" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)', flexWrap: 'wrap', columnGap: 6, rowGap: 2 }}>
              <span>{formatRelative(exec.startTime)}</span>
              <span>·</span>
              <span>{formatDuration(exec.duration)}</span>
              <span>·</span>
              <span>{exec.triggeredBy}{exec.triggeredUser ? ` · ${exec.triggeredUser}` : ''}</span>
              <span>·</span>
              <span style={{ color: exec.workerName ? 'var(--text-2)' : 'var(--text-3)' }}>
                {exec.workerName || tr('server')}
              </span>
              {exec.branch && (
                <>
                  <span>·</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--accent-text)' }}>
                    <GitBranch size={10} />{exec.branch}
                  </span>
                </>
              )}
            </div>
          </div>
        ))}
        <OlderRuns history={history} partial={partialFilter} />
      </div>

      <ResizeHandleV width={execListWidth} setWidth={setExecListWidth} />

      <div className="flex-1 flex flex-col overflow-hidden" style={{ background: 'var(--bg)' }}>
        {selectedExec ? (
          <>
            <div className="px-4 py-2 border-b flex items-center gap-3 shrink-0" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
              <StatusBadge status={selectedExec.status} />
              {selectedExec.status === 'SUCCESS' && (selectedExec.logs || []).some(l => l.type === 'error' || (l.type === 'flow' && /fail/i.test(l.message))) && (
                <span
                  className="tc-status warn"
                  title={tr('The flow completed, but one or more nodes errored (on-error: continue)')}
                >
                  <span className="dot" />
                  {tr('completed with errors')}
                </span>
              )}
              <input
                value={selectedLabel}
                onChange={e => renameExecution(selectedExec.id, e.target.value)}
                style={{
                  minWidth: 0, flex: 1, borderRadius: 6, border: '1px solid var(--border)',
                  padding: '3px 8px', fontFamily: 'var(--font-mono)', fontSize: 11,
                  outline: 'none', background: 'var(--surface-2)', color: 'var(--text)',
                }}
                title={tr('Execution id: {0}', selectedExec.id)}
              />
              <ExecutionFilesButton key={selectedExec.id} exec={selectedExec} canDelete={canDeleteExec(selectedExec)} />
              {runs.canRerun(selectedExec) && (
                <button className="tc-btn tc-run-tool" onClick={() => runs.rerun(selectedExec)} disabled={runs.rerunningId === selectedExec.id}
                  title={tr('Same worker and branch: {0}. Runs the current version of that branch.', runTarget(selectedExec))}>
                  <RotateCcw size={13} className={runs.rerunningId === selectedExec.id ? 'animate-spin' : ''} />{tr('Re-run')}
                </button>
              )}
              <button
                onClick={() => setShowGraph(g => !g)}
                className="tc-btn ghost tc-run-tool"
                aria-pressed={showGraph}
                title={showGraph ? tr('Hide flow graph') : tr('Show flow graph')}
              >
                <GitBranch size={13} />{tr('Graph')}
              </button>
              <button
                onClick={() => setShowTimeline(t => !t)}
                className="tc-btn ghost tc-run-tool"
                aria-pressed={showTimeline}
                title={showTimeline ? tr('Hide timeline') : tr('Show execution timeline (Gantt)')}
              >
                <GanttChartSquare size={13} />{tr('Timeline')}
              </button>
              <button
                onClick={exportSelectedLogs}
                disabled={isExporting}
                className="tc-btn ghost tc-run-tool"
                title={tr('Export logs (fetches the complete log first)')}
              >
                {isExporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}{tr('Logs')}
              </button>
              {selectedExec.status === 'RUNNING' && (
                <span className="ml-auto flex items-center gap-1 text-xs" style={{ color: 'var(--accent-text)', fontFamily: 'var(--font-mono)' }}>
                  <Loader2 size={11} className="animate-spin" />{tr('Live')}
                </span>
              )}
            </div>

            {selectedExec.status === 'FAILED' && !logsLoading && (() => {
              const last = [...(selectedExec.logs || [])].reverse().find(l => l.type === 'error' && l.nodeId);
              const id = last?.nodeId;
              return (
                <RunFailure
                  exec={selectedExec}
                  nodeName={id ? nodeNameMap.get(id) : undefined}
                  onOpenNode={id && onOpenNode && flow.nodes.some(n => n.id === id) ? () => onOpenNode(id) : undefined}
                  onOnlyLogs={last ? () => { setSelectedRun(null); setSelectedNodeId(scopeKeyOf(last)); } : undefined}
                />
              );
            })()}

            {(() => {
              const hasNodes = execNodes.length > 0;
              // `selectedNodeId` is a node-instance scope key. Selecting a flow
              // node surfaces logs from its whole sub-graph: a log matches when
              // its own scope equals or descends from the selected scope. This
              // keeps A.F1 distinct from B.F1 — selecting one shows only its logs.
              const nodeFilteredLogs = selectedNodeId
                ? selectedExec.logs.filter(l => !!l.nodeId && scopeMatchesOrDescends(scopeKeyOf(l), selectedNodeId))
                : selectedExec.logs;
              // When a specific run-instance is selected, scope to that exact
              // instance's logs within the run's time window (issue 1).
              const runFilteredLogs = selectedRun
                ? nodeFilteredLogs.filter(l => scopeKeyOf(l) === selectedRun.scope && l.timestamp >= selectedRun.start && l.timestamp <= selectedRun.end)
                : nodeFilteredLogs;
              const typedLogs = hiddenTypes.size > 0
                ? runFilteredLogs.filter(l => !hiddenTypes.has(l.type))
                : runFilteredLogs;
              // Hide entries nested under a collapsed flow-node *instance*. The
              // collapsed marker row itself (scope === c) stays visible.
              const visibleLogs = collapsedFlowNodes.size > 0
                ? typedLogs.filter(l => {
                    if (!l.nodeId) return true;
                    const k = scopeKeyOf(l);
                    for (const c of collapsedFlowNodes) {
                      if (k.startsWith(c + NODE_SCOPE_SEP)) return false;
                    }
                    return true;
                  })
                : typedLogs;
              // Window very large log streams: mount only the tail unless the
              // user explicitly asks for the whole thing. Keeps the panel
              // responsive on multi-thousand-line runs.
              const renderedLogs = (!showAllLogs && visibleLogs.length > LOG_RENDER_CAP)
                ? visibleLogs.slice(-LOG_RENDER_CAP)
                : visibleLogs;
              const logsTruncated = renderedLogs.length < visibleLogs.length;
              const toggleType = (k: string) => setHiddenTypes(prev => {
                const next = new Set(prev);
                if (next.has(k)) next.delete(k); else next.add(k);
                return next;
              });
              return (
                <>
                  {showGraph && hasNodes && (
                    <div className="shrink-0">
                      <div style={{ height: graphHeight, background: 'var(--bg-2)' }}>
                        <ExecutionGraph
                          executionId={selectedExec.id}
                          flowDefinition={graphDefinition}
                          selectedNodeId={selectedNodeId}
                          onNodeSelect={id => setSelectedNodeId(id)}
                          statuses={nodeStatusMap}
                          nodeDurations={nodeDurations}
                        />
                      </div>
                      <ResizeHandle height={graphHeight} setHeight={setGraphHeight} title={tr('Drag to resize the flow graph')} />
                    </div>
                  )}
                  {showTimeline && hasNodes && (
                    <div className="shrink-0">
                      <div style={{ height: timelineHeight }}>
                        <ExecutionTimeline
                          exec={selectedExec}
                          nodes={execNodes}
                          edges={execEdges}
                          parentMap={parentMap}
                          nodeNameMap={nodeNameMap}
                          statuses={nodeStatuses}
                          selectedNodeId={selectedNodeId}
                          onSelect={id => setSelectedNodeId(id)}
                        />
                      </div>
                      <ResizeHandle height={timelineHeight} setHeight={setTimelineHeight} title={tr('Drag to resize the timeline')} />
                    </div>
                  )}
                  <div className="flex-1 flex overflow-hidden">
                    {hasNodes && (
                      <>
                        <div style={{ width: nodeTreeWidth, flexShrink: 0, overflow: 'hidden' }}>
                          <ExecutionNodeTree
                            nodes={execNodes}
                            edges={execEdges}
                            selectedId={selectedNodeId}
                            onSelect={(id) => { setSelectedNodeId(id); setSelectedRun(null); }}
                            statuses={nodeStatuses}
                            runsByNode={runsByNode}
                            selectedRun={selectedRun}
                            onSelectRun={(scope, nodeId, idx, run) => {
                              if (selectedRun && selectedRun.scope === scope && selectedRun.idx === idx) {
                                setSelectedRun(null);
                              } else {
                                setSelectedNodeId(scope);
                                setSelectedRun({ scope, nodeId, idx, start: run.start, end: run.end });
                              }
                            }}
                          />
                        </div>
                        <ResizeHandleV width={nodeTreeWidth} setWidth={setNodeTreeWidth} />
                      </>
                    )}
                    <div
                      ref={logRef}
                      className="flex-1 overflow-auto p-3"
                      style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, lineHeight: 1.6, color: 'var(--text)' }}
                    >
                      {/* Filter bar */}
                      <div className="flex items-center gap-2 mb-2 flex-wrap" style={{ fontSize: 11, minHeight: 22 }}>
                        {selectedNodeId ? (
                          <>
                            <span style={{ color: 'var(--text-3)' }}>{tr('Node:')}</span>
                            <code style={{ color: 'var(--accent-text)' }}>{nodeNameMap.get(nodeIdOfScope(selectedNodeId)) ?? nodeIdOfScope(selectedNodeId)}</code>
                            {selectedRun && (
                              <code style={{ color: 'var(--warn)' }}>
                                {tr(' · run {0}/{1}', selectedRun.idx + 1, (runsByNode.get(selectedRun.scope) ?? []).length)}
                              </code>
                            )}
                            <button
                              onClick={() => { setSelectedNodeId(null); setSelectedRun(null); }}
                              style={{ color: 'var(--text-3)', background: 'none', border: '1px solid var(--border)', cursor: 'pointer', fontSize: 11, padding: '0px 5px', borderRadius: 3 }}
                            >{tr('clear')}</button>
                          </>
                        ) : (
                          <span style={{ color: 'var(--text-mute)', fontSize: 11, fontStyle: 'italic' }}>{tr('all nodes')}</span>
                        )}
                        <span style={{ marginLeft: 'auto', color: 'var(--text-mute)', fontSize: 11 }}>
                          {visibleLogs.length}/{selectedExec.logs.length}
                        </span>
                        <div className="flex items-center gap-1">
                          {LOG_TYPE_DEFS.map(t => (
                            <button
                              key={t.key}
                              onClick={() => toggleType(t.key)}
                              style={{
                                padding: '1px 6px',
                                borderRadius: 3,
                                border: `1px solid ${hiddenTypes.has(t.key) ? 'var(--border)' : t.color}`,
                                background: hiddenTypes.has(t.key) ? 'transparent' : 'var(--surface-2)',
                                color: hiddenTypes.has(t.key) ? 'var(--text-mute)' : t.color,
                                fontSize: 11,
                                fontFamily: 'var(--font-mono)',
                                cursor: 'pointer',
                                letterSpacing: '0.04em',
                              }}
                            >{t.label}</button>
                          ))}
                        </div>
                      </div>
                      {/* Log rows */}
                      {visibleLogs.length === 0 ? (
                        (logsLoading && (selectedExec.logs?.length ?? 0) === 0) ? (
                          <SkCode lines={9} />
                        ) : (
                          logsError && !selectedExec.logs?.length ? (
                            <p role="alert" style={{ color: 'var(--err)' }}>
                              {tr('The logs could not be loaded: {0}', logsError)}{' '}
                              <button className="tc-filter-link" onClick={() => setLogsAttempt(n => n + 1)}>{tr('Retry')}</button>
                            </p>
                          ) : (
                            <p style={{ color: 'var(--text-3)', fontStyle: 'italic' }}>
                              {selectedExec.logs?.length ? tr('No logs match the current filters')
                                : selectedExec.status === 'RUNNING' || selectedExec.status === 'QUEUED' ? tr('No logs yet...') : tr('This run wrote no logs.')}
                            </p>
                          )
                        )
                      ) : (
                        <div className="space-y-0.5">
                          {logsTruncated && (
                            <button
                              onClick={() => setShowAllLogs(true)}
                              style={{
                                width: '100%', marginBottom: 6, padding: '4px 8px', borderRadius: 4,
                                border: '1px solid var(--border)', background: 'var(--surface-2)',
                                color: 'var(--accent-text)', fontSize: 11, fontFamily: 'var(--font-mono)',
                                cursor: 'pointer', letterSpacing: '0.04em',
                              }}
                              title={tr('Mount every log line (may be slow on very large runs)')}
                            >
                              {trx('Showing last {0} of {1} lines — click to load all', renderedLogs.length.toLocaleString(locale), visibleLogs.length.toLocaleString(locale))}
                            </button>
                          )}
                          {renderedLogs.map((log, i) => {
                            const prev = i > 0 ? renderedLogs[i - 1] : null;
                            const repeatMeta = !!prev &&
                              formatLogTimestamp(prev.timestamp) === formatLogTimestamp(log.timestamp) &&
                              prev.nodeId === log.nodeId;
                            const { color: typeColor, label } = logTypes.get(log.type) ?? logTypes.get('log')!;
                            const nodeName = log.nodeId ? (nodeNameMap.get(log.nodeId) ?? log.nodeId) : null;
                            const depth = getNodeDepth(log.nodeId, parentMap);
                            const isFlowMarker = log.type === 'flow' && typeof log.message === 'string' && log.message.startsWith('[flow] ');
                            const logScope = scopeKeyOf(log);
                            const isCollapsed = isFlowMarker && !!log.nodeId && collapsedFlowNodes.has(logScope);
                            return (
                              <div
                                key={i}
                                className="grid gap-x-4 leading-5"
                                style={{
                                  gridTemplateColumns: '148px 108px 76px minmax(0,1fr)',
                                  alignItems: 'baseline',
                                  paddingLeft: depth * 14,
                                }}
                              >
                                <span
                                  className="select-none whitespace-nowrap"
                                  style={{ color: 'var(--text-mute)', fontSize: 11, visibility: repeatMeta ? 'hidden' : 'visible' }}
                                >
                                  {formatLogTimestamp(log.timestamp)}
                                </span>
                                <span
                                  className="select-none truncate"
                                  style={{ color: 'var(--text-3)', fontSize: 11, visibility: repeatMeta ? 'hidden' : 'visible' }}
                                  title={nodeName ?? ''}
                                >
                                  {nodeName ?? ''}
                                </span>
                                <span className="tc-caption select-none" style={{ color: typeColor }}>{label}</span>
                                {isFlowMarker && log.nodeId ? (
                                  <div
                                    className="flex items-center gap-1 min-w-0 cursor-pointer select-none"
                                    style={{ color: typeColor }}
                                    onClick={() => setCollapsedFlowNodes(prev => {
                                      const next = new Set(prev);
                                      if (next.has(logScope)) next.delete(logScope); else next.add(logScope);
                                      return next;
                                    })}
                                  >
                                    {isCollapsed
                                      ? <ChevronRight size={11} style={{ flexShrink: 0 }} />
                                      : <ChevronDown size={11} style={{ flexShrink: 0 }} />
                                    }
                                    <span className="min-w-0 whitespace-pre-wrap wrap-break-word" dangerouslySetInnerHTML={{ __html: ansiToHtml(log.message) }} />
                                  </div>
                                ) : (
                                  <span
                                    className="min-w-0 whitespace-pre-wrap wrap-break-word"
                                    style={{ color: typeColor }}
                                    dangerouslySetInnerHTML={{ __html: ansiToHtml(log.message) }}
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              );
            })()}
          </>
        ) : (
          <div className="h-full flex items-center justify-center text-sm" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
            {tr('Select an execution to view logs')}
          </div>
        )}
      </div>
    </div>
  );
};

// Graph sanitizers + fingerprint live in utils/flowSanitize so every save path
// (autosave here, manual version in FlowEditor, set-main in SessionTabs) strips
// the exact same transient UI/run state.

const EditorTab: React.FC<{ flow: OrchestratorFlow; openNodeId?: string | null; onNodeOpened?: () => void }> = ({ flow, openNodeId, onNodeOpened }) => {
  const { nodes, edges } = useFlowStore();
  const { sessions, activeSessionId, createSession, switchSession, updateActiveFlowState, getCanonicalSession } = useSessionStore();
  const { updateFlow, updateFlowLocal } = useFlowLibraryStore();

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const saveError = useFlowLibraryStore(s => s.saveErrors[flow.id]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initializedRef = useRef<string | null>(null);
  const hydratedRef = useRef(false);
  // Fingerprint of the definition the session was last synced to (hydrate or
  // autosave). Lets us detect external changes (e.g. a git push) vs local edits.
  const lastSyncedRef = useRef<string>('');
  const [showVersions, setShowVersions] = useState(false);
  const assistant = useAssistantState();
  const [transfer, setTransfer] = useState<{ mode: 'upload' | 'download'; items: Array<{ name: string; pct: number; done: boolean; error?: string }> } | null>(null);
  const artifacts = flow.artifacts || [];
  const artifactPaths = useMemo(() => flow.artifacts?.map(a => a.name) ?? [], [flow.artifacts]);

  useEffect(() => {
    if (initializedRef.current === flow.id) return;
    initializedRef.current = flow.id;
    hydratedRef.current = false;

    const flowSessions = sessions.filter(s => s.linkedFlowId === flow.id);
    const canonical = getCanonicalSession(flow.id);

    if (!canonical) {
      // First time entering this flow: create its one canonical root session.
      createSession(flow.name, flow.id, { isFlowRoot: true }).then(() => {
        updateActiveFlowState({ nodes: flow.nodes || [], edges: flow.edges || [], history: [], historyIndex: -1 });
        lastSyncedRef.current = normContent(flow.nodes || [], flow.edges || []);
        hydratedRef.current = true;
      });
      return;
    }

    // Hydrate the library definition INTO the canonical session ONLY — never the
    // active session, which may be a child flow-node editor whose content must
    // survive a refresh. Also normalise the single-root invariant: mark the
    // canonical session as the flow root and clear the flag on any others (covers
    // sessions migrated from before isFlowRoot existed).
    // If no session in this workspace is main yet (e.g. a flow created before
    // auto-main existed), promote the canonical one — main sessions can't be
    // closed, guaranteeing every workspace keeps an undeletable root tab.
    const scopeHasMain = flowSessions.some(s => s.isMain);
    useSessionStore.setState(state => ({
      sessions: state.sessions.map(s => {
        if (s.linkedFlowId !== flow.id) return s;
        if (s.id === canonical.id) {
          return { ...s, isFlowRoot: true, ...(scopeHasMain ? {} : { isMain: true }), flowState: { ...s.flowState, nodes: flow.nodes || [], edges: flow.edges || [], history: [], historyIndex: -1 } };
        }
        return s.isFlowRoot ? { ...s, isFlowRoot: false } : s;
      }),
    }));

    // If the user isn't on any session of this workspace, focus the canonical
    // one. Otherwise leave them where they are.
    if (!flowSessions.some(s => s.id === activeSessionId)) {
      switchSession(canonical.id);
    }
    lastSyncedRef.current = normContent(flow.nodes || [], flow.edges || []);
    hydratedRef.current = true;
  }, [flow.id]);

  // Adopt external changes to the flow definition (e.g. a git push, picked up by
  // the library poll) into the canonical editor session — but only when the
  // session has no unsaved local edits, so we never clobber active typing.
  // Without this the session stays on its first-hydrated snapshot and the
  // autosave below would PUT stale content, reverting the external change.
  useEffect(() => {
    if (!hydratedRef.current) return;
    const canonical = getCanonicalSession(flow.id);
    if (!canonical) return;
    const serverContent = normContent(flow.nodes || [], flow.edges || []);
    if (serverContent === lastSyncedRef.current) return; // no external change
    const sessionContent = normContent(canonical.flowState.nodes || [], canonical.flowState.edges || []);
    if (sessionContent !== lastSyncedRef.current) return; // local edits pending — keep them
    useSessionStore.setState(state => ({
      sessions: state.sessions.map(s =>
        s.id === canonical.id
          ? { ...s, flowState: { ...s.flowState, nodes: flow.nodes || [], edges: flow.edges || [], history: [], historyIndex: -1 } }
          : s),
    }));
    useSessionStore.getState().saveSessions();
    lastSyncedRef.current = serverContent;
  }, [flow.nodes, flow.edges, flow.id]);

  // While the editor is open, poll the flow library so a new commit (git push,
  // another user's save, a branch rewrite) is picked up without leaving the tab.
  // loadAll() refreshes flow.nodes/edges from the server; the adopt effect above
  // then syncs the canvas — but only when there are no local unsaved edits, so
  // in-progress work is never clobbered.
  useEffect(() => {
    const t = setInterval(() => { useFlowLibraryStore.getState().loadAll(); }, 5000);
    return () => clearInterval(t);
  }, [flow.id]);

  // The edit waiting for the autosave delay. Leaving the canvas sends it at once:
  // the delay is there to group keystrokes, not to lose the last one.
  const pendingSave = useRef<(() => void) | null>(null);
  useEffect(() => () => pendingSave.current?.(), [flow.id]);
  // Changes discarded: drop the edit still waiting too, and let the server's version in (effect above).
  const discards = useFlowLibraryStore(s => s.discards[flow.id]);
  useEffect(() => {
    if (!discards) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    pendingSave.current = null;
    const canonical = getCanonicalSession(flow.id);
    if (canonical) lastSyncedRef.current = normContent(canonical.flowState.nodes || [], canonical.flowState.edges || []);
  }, [discards]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    // Only the canonical session's edits propagate to the library flow
    // definition. A child flow-node editor session never overwrites the flow.
    const canonical = getCanonicalSession(flow.id);
    if (!canonical || canonical.id !== activeSessionId) { pendingSave.current?.(); return; }

    // Skip work entirely when nothing the server cares about changed — e.g. the
    // edit was a selection/drag-highlight. This is the main guard against the
    // "saves on every click" churn: no fingerprint change => no timer, no PUT.
    const fingerprint = normContent(nodes, edges);
    if (fingerprint === lastSyncedRef.current) { pendingSave.current = null; return; }

    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    const save = () => {
      pendingSave.current = null;
      // Persist sanitized content only (no transient UI/run state).
      const cleanNodes = sanitizeNodesForSave(nodes);
      const cleanEdges = sanitizeEdgesForSave(edges);
      lastSyncedRef.current = normContent(cleanNodes, cleanEdges);
      setSaveState('saving');
      void updateFlow(flow.id, { nodes: cleanNodes, edges: cleanEdges }).then(ok => {
        setSaveState(ok ? 'saved' : 'idle'); // refused: saveError tells it, until a save goes through
        if (saveTimer.current) clearTimeout(saveTimer.current);
        if (ok) saveTimer.current = setTimeout(() => setSaveState('idle'), 2000);
      });
    };
    pendingSave.current = save;
    autosaveTimer.current = setTimeout(save, 800);
    return () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); };
  }, [nodes, edges, activeSessionId]);

  // A node asked for from a run: opened once the flow's own tab is there to show it.
  useEffect(() => {
    if (!openNodeId) return;
    const t = setInterval(() => {
      const canonical = hydratedRef.current ? useSessionStore.getState().getCanonicalSession(flow.id) : null;
      if (!canonical) return;
      clearInterval(t);
      if (useSessionStore.getState().activeSessionId !== canonical.id) switchSession(canonical.id);
      useSessionStore.getState().openNodeEditor(openNodeId);
      onNodeOpened?.();
    }, 50);
    return () => clearInterval(t);
  }, [openNodeId, flow.id]);

  const handleArtifactDownload = async (a: { name: string; sha?: string }) => {
    if (!a.sha) return;
    const patch = (p: Partial<{ pct: number; done: boolean; error?: string }>) =>
      setTransfer(prev => prev ? { ...prev, items: prev.items.map((u, i) => i === 0 ? { ...u, ...p } : u) } : prev);
    setTransfer({ mode: 'download', items: [{ name: a.name, pct: 0, done: false }] });
    try {
      const blob = await apiClient.downloadBinary(
        `/api/v1/flows/${flow.id}/artifacts/${a.sha}/raw`,
        (pct) => patch({ pct }),
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = a.name.split('/').pop() || a.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      patch({ pct: 100, done: true });
    } catch (err: any) {
      console.error('artifact download failed', err);
      patch({ done: true, error: err?.message || 'failed' });
    }
    setTimeout(() => setTransfer(prev => (prev && prev.items.some(u => u.error)) ? prev : null), 1200);
  };

  return (
    <AssistantContext.Provider value={assistant}>
    <div className="h-full flex flex-col" style={{ background: 'var(--bg)' }}>
      <div className="shrink-0 flex items-center justify-between px-3 py-1.5 border-b" style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}>
        <SessionTabs flowId={flow.id} compact />
        <div className="flex items-center gap-2 ml-3 shrink-0">
          {saveState === 'saving' ? (
            <span style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>{tr('Saving…')}</span>
          ) : saveError !== undefined ? (
            <span className="flex items-center gap-1" title={saveError} style={{ color: 'var(--err)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
              <AlertCircle size={12} />{tr('Not saved')}
            </span>
          ) : saveState === 'saved' && (
            <span className="flex items-center gap-1 text-xs" style={{ color: 'var(--ok)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
              <CheckCircle2 size={12} />{tr('Saved')}
            </span>
          )}
          <button className={'tc-btn ' + (assistant.open ? 'primary' : 'ghost')} aria-pressed={assistant.open}
            onClick={assistant.toggle} title={tr('AI assistant ({0})', ASSISTANT_SHORTCUT)}
            style={{ height: 26, padding: '0 10px', gap: 6, fontSize: 12 }}>
            <Bot size={14} />{' '}{tr('Assistant')}
            <kbd style={{ fontFamily: 'var(--font-mono)', fontSize: 11, opacity: .7 }}>{ASSISTANT_SHORTCUT}</kbd>
          </button>
        </div>
      </div>


      <TransferModal transfer={transfer} onClose={() => setTransfer(null)} />


      <div className="flex-1 min-h-0">
        <EditorLayout
          artifactPaths={artifactPaths}
          graphPanel={
            <FlowEditor
              embedded
              flowId={flow.id}
              versionsVisible={showVersions}
              onToggleVersions={() => setShowVersions(v => !v)}
            />
          }
          flowId={flow.id}
          showVersions={showVersions}
          onToggleVersions={() => setShowVersions(v => !v)}
          treeExtra={
            <ArtifactsPanel
              variant="tree"
              flowId={flow.id}
              artifacts={artifacts}
              onArtifacts={(next) => updateFlowLocal(flow.id, { artifacts: next })}
              onDownload={handleArtifactDownload}
            />
          }
        />
      </div>
    </div>
    </AssistantContext.Provider>
  );
};

const FlowDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { flows, loaded, executeFlow, updateFlow } = useFlowLibraryStore();
  const { workers: serverWorkers } = useServerWorkers();
  const { canEdit, isViewer, isAdmin, canManageSchedules, role, login } = useAuth();

  const rawTabParam = searchParams.get('tab');
  const tabParam: TabId = !isViewer && rawTabParam === 'edit' ? 'edit' : 'executions';
  // Schedule tab was removed — fall through to edit if a deep link still uses it.
  const highlightExec = searchParams.get('exec') || undefined;
  const [activeTab, setActiveTab] = useState<TabId>(tabParam);
  const [showSchedule, setShowSchedule] = useState(false);
  // Flow whose output paths are being chosen: going to another flow closes the dialog.
  const [outputsFor, setOutputsFor] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [openNodeId, setOpenNodeId] = useState<string | null>(null);
  const menu = useContextMenu();
  const [renamingName, setRenamingName] = useState(false);
  const [nameValue, setNameValue] = useState('');
  const [renamingNs, setRenamingNs] = useState(false);
  const [nsValue, setNsValue] = useState('');

  const flow = flows.find(f => f.id === id);
  const assignedWorker = flow?.workerId ? serverWorkers.find(w => w._id === flow.workerId) : undefined;
  // May the user run this flow's worker? (server always ok). Gates the Execute button.
  const canRunFlow = !flow?.workerId || (!!assignedWorker && canUseWorker(assignedWorker, role, login));

  const [adminLogins, setAdminLogins] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!canEdit) return;
    usersApi.list().then((data: any) => {
      const list = Array.isArray(data) ? data : [];
      setAdminLogins(new Set(list.filter((u: any) => u.role === 'admin').map((u: any) => u.login)));
    }).catch(() => { /* ignore */ });
  }, [canEdit]);
  const canEditThisFlow = useMemo(() => {
    if (!canEdit || !flow) return false;
    if (isAdmin) return true;
    if (flow.owner && adminLogins.has(flow.owner)) return false;
    return true;
  }, [canEdit, isAdmin, adminLogins, flow]);

  useEffect(() => {
    setActiveTab(tabParam);
    if (!rawTabParam || rawTabParam === 'overview') {
      const p = new URLSearchParams(searchParams);
      p.set('tab', tabParam);
      setSearchParams(p, { replace: true });
    }
  }, [tabParam, rawTabParam]);

  // "Triggers of …" asked for from the palette
  useEffect(() => {
    if (!searchParams.has('triggers')) return;
    if (canManageSchedules) setShowSchedule(true);
    const p = new URLSearchParams(searchParams);
    p.delete('triggers');
    setSearchParams(p, { replace: true });
  }, [searchParams]);

  const switchTab = async (tab: TabId) => {
    if (!await leaveOpenPanel()) return;
    setActiveTab(tab);
    const p = new URLSearchParams(searchParams);
    p.set('tab', tab);
    setSearchParams(p, { replace: true });
  };

  const handleExecute = async () => {
    if (!id) return;
    if (activeTab === 'edit' && !await leaveOpenPanel()) return; // it goes to the run: settings not applied would be lost
    setRunning(true);
    try {
      // Flush any pending editor edits to the server BEFORE dispatching.
      // The server reads the flow definition from its own DB, while the editor
      // persists via a debounced (800ms), fire-and-forget autosave. Executing
      // right after an edit would otherwise dispatch the previously-persisted
      // version. Push the canonical session's live state and await the PUT so
      // the execution always runs the latest definition.
      //
      // Only flush while the Edit tab is active: there the EditorTab has
      // hydrated the canonical session from the (server-synced) library flow,
      // so it is authoritative and holds the latest live edits. When the editor
      // hasn't been opened this load, the persisted session may carry a stale
      // flowState — flushing it would clobber newer server state, so we skip.
      const canonical = activeTab === 'edit' ? useSessionStore.getState().getCanonicalSession(id) : null;
      if (canonical) {
        const fs = canonical.flowState;
        // Running now would silently run the previous version.
        if (!await updateFlow(id, { nodes: sanitizeNodesForSave(fs.nodes || []), edges: sanitizeEdgesForSave(fs.edges || []) })) {
          throw new Error(tr('The flow was not run, because its latest changes could not be saved: {0}', useFlowLibraryStore.getState().saveErrors[id] ?? ''));
        }
      }
      const execId = await executeFlow(id);
      const p = new URLSearchParams(searchParams);
      p.set('tab', 'executions');
      p.set('exec', execId);
      setSearchParams(p, { replace: true });
      setActiveTab('executions');
    } catch (err) {
      toast.err(err, tr('Execution failed'));
    } finally {
      setRunning(false);
    }
  };

  const handleExecSelect = (execId: string) => {
    const p = new URLSearchParams(searchParams);
    p.set('exec', execId);
    setSearchParams(p, { replace: true });
  };

  if (!flow && !loaded) return <SkPage kind="detail" />;
  if (!flow) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4" style={{ color: 'var(--text-3)' }}>
        <AlertCircle className="w-10 h-10" style={{ color: 'var(--err)' }} />
        <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>{tr('Flow not found')}</p>
        <button onClick={() => navigate('/flows')} style={{ color: 'var(--accent-text)', fontSize: 13, background: 'none', border: 'none', cursor: 'pointer' }}>{tr('Back to Flows')}</button>
      </div>
    );
  }

  const tabs: { id: TabId; label: string; icon: React.ElementType }[] = [
    { id: 'executions', label: tr('Executions'), icon: Activity },
    ...(!isViewer ? [{ id: 'edit' as TabId, label: tr('Edit'), icon: Edit3 }] : []),
  ];

  const otherTriggers = (flow.crons?.filter(c => c.variantId && c.enabled).length ?? 0) + (flow.triggers?.api ?? 0) + (flow.triggers?.event ?? 0);
  const triggersText = flow.schedule
    ? `${describeCron(flow.schedule.cron)}${flow.schedule.enabled ? '' : tr(' · paused')}${otherTriggers ? ` +${otherTriggers}` : ''}`
    : otherTriggers ? tr('{0} active', otherTriggers) : tr('none');
  const triggersTitle = flow.schedule ? `${flow.schedule.cron} · ${flow.schedule.timezone}` : tr('When this flow starts by itself');
  const moreItems = () => [
    ...(canEditThisFlow ? [
      { label: tr('Rename'), icon: TextCursorInput, onSelect: () => { setNameValue(flow.name); setRenamingName(true); } },
      { label: tr('Change namespace'), icon: FolderPen, onSelect: () => { setNsValue(flow.namespace || 'default'); setRenamingNs(true); } },
      'separator' as const,
    ] : []),
    ...exportItems(flow),
    { label: tr('Copy flow id'), icon: Copy, onSelect: () => void copyText(flow.id) },
    ...(canEditThisFlow ? ['separator' as const, { label: tr('Delete flow…'), icon: Trash2, danger: true, onSelect: () => { void deleteFlowAsking(flow).then(ok => { if (ok) navigate('/flows'); }); } }] : []),
  ];

  return (
    <div className="h-full flex flex-col" style={{ background: 'var(--bg)' }}>
      {menu.element}
      <div className="shrink-0" style={{ background: 'var(--bg-2)' }}>
        <div className="tc-detail-bar">
          <button
            onClick={() => navigate('/flows')}
            className="tc-btn ghost"
            style={{ height: 28, padding: '0 10px', gap: 6 }}
          >
            <ArrowLeft size={14} />
            {tr('Flows')}
          </button>

          <span style={{ color: 'var(--text-mute)', fontFamily: 'var(--font-mono)' }}>/</span>
          {renamingNs ? (
            <input
              autoFocus
              value={nsValue}
              onChange={e => setNsValue(e.target.value)}
              onBlur={() => {
                const t = nsValue.trim();
                if (t && t !== (flow.namespace || 'default')) updateFlow(flow.id, { namespace: t });
                setRenamingNs(false);
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') { const t = nsValue.trim(); if (t && t !== (flow.namespace || 'default')) updateFlow(flow.id, { namespace: t }); setRenamingNs(false); }
                if (e.key === 'Escape') setRenamingNs(false);
              }}
              style={{ background: 'var(--surface-2)', border: '1px solid var(--accent)', borderRadius: 3, color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 12, padding: '1px 5px', width: 140 }}
            />
          ) : (
            <span
              style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-3)', fontSize: 12, cursor: canEditThisFlow ? 'text' : 'default' }}
              onDoubleClick={canEditThisFlow ? () => { setNsValue(flow.namespace || 'default'); setRenamingNs(true); } : undefined}
              title={canEditThisFlow ? tr('Double-click to rename namespace') : undefined}
            >
              {flow.namespace}
            </span>
          )}
          <span style={{ color: 'var(--text-mute)', fontFamily: 'var(--font-mono)' }}>/</span>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              {renamingName ? (
                <input
                  autoFocus
                  value={nameValue}
                  onChange={e => setNameValue(e.target.value)}
                  onBlur={() => {
                    const t = nameValue.trim();
                    if (t && t !== flow.name) updateFlow(flow.id, { name: t });
                    setRenamingName(false);
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { const t = nameValue.trim(); if (t && t !== flow.name) updateFlow(flow.id, { name: t }); setRenamingName(false); }
                    if (e.key === 'Escape') setRenamingName(false);
                  }}
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--accent)', borderRadius: 4, color: 'var(--text)', fontFamily: 'var(--font-mono)', fontWeight: 500, fontSize: 15, padding: '1px 6px', minWidth: 120 }}
                />
              ) : (
                <h1
                  style={{ margin: 0, fontFamily: 'var(--font-mono)', fontWeight: 500, fontSize: 15, color: 'var(--text)', cursor: canEditThisFlow ? 'text' : 'default' }}
                  onDoubleClick={canEditThisFlow ? () => { setNameValue(flow.name); setRenamingName(true); } : undefined}
                  title={canEditThisFlow ? tr('Double-click to rename') : undefined}
                >
                  {flow.name}
                </h1>
              )}
              {activeTab === 'executions' && flow.lastExecution && <StatusBadge status={flow.lastExecution.status} />}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button type="button" className="tc-btn ghost" style={{ height: 28 }} aria-haspopup="menu" onClick={e => menu.openBelow(e, moreItems(), flow.name)}>
              {tr('More')}<ChevronDown size={13} />
            </button>
            {canEdit && canRunFlow && (
              <button
                onClick={handleExecute}
                disabled={running}
                data-guide="flow-execute"
                title={tr('Execute flow')}
                className="tc-btn primary"
                style={{ height: 28 }}
              >
                {running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                {running ? tr('Running…') : tr('Execute')}
              </button>
            )}
          </div>
        </div>

        <div className="tc-flow-tabs" style={{ paddingLeft: 12 }}>
          {tabs.map(tab => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => switchTab(tab.id)}
                aria-current={activeTab === tab.id ? 'page' : undefined}
                data-guide={tab.id === 'edit' && activeTab !== 'edit' ? 'flow-tab-edit' : undefined}
                className={`tc-flow-tab${activeTab === tab.id ? ' active' : ''}`}
              >
                <Icon size={13} />
                {tab.label}
              </button>
            );
          })}
          <div className="tc-flow-facts">
            <label className="fact">
              <span className="k">{tr('Runs on')}</span>
              {assignedWorker && <span className={`tc-worker-dot ${assignedWorker.status === 'online' ? '' : 'off'}`} />}
              {canEditThisFlow
                ? <WorkerSelect className="" value={flow.workerId} workers={serverWorkers} label={tr('Run this flow on')} onChange={workerId => updateFlow(flow.id, { workerId })} />
                : <span className="v">{workerName(serverWorkers, flow.workerId)}</span>}
            </label>
            <label className="fact">
              <span className="k">{tr('Branch')}</span>
              {canEditThisFlow
                ? <BranchSelect flowId={flow.id} activeBranch={flow.activeBranch} onChanged={() => useFlowLibraryStore.getState().loadAll()} />
                : <span className="v">{flow.activeBranch || 'main'}</span>}
            </label>
            {canManageSchedules ? (
              <button type="button" className="fact" data-guide="flow-schedule" title={triggersTitle} onClick={() => setShowSchedule(true)}>
                <Zap size={12} /><span className="k">{tr('Triggers')}</span><span className="v">{triggersText}</span>
              </button>
            ) : <span className="fact" title={triggersTitle}><Zap size={12} /><span className="k">{tr('Triggers')}</span><span className="v">{triggersText}</span></span>}
            {canEditThisFlow && (
              <button type="button" className="fact" onClick={() => setOutputsFor(flow.id)}
                title={flow.outputs?.length ? tr('Output files kept with each run: {0}', flow.outputs.join(', ')) : tr('Choose files to keep with each run')}>
                <FolderOutput size={12} /><span className="k">{tr('Files kept')}</span><span className="v">{flow.outputs?.length || tr('none')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'executions' && (
          <ExecutionsTab flow={flow} highlightId={highlightExec} onSelectExec={handleExecSelect}
            onOpenNode={canEditThisFlow ? id => { setOpenNodeId(id); switchTab('edit'); } : undefined} />
        )}
        {activeTab === 'edit' && <EditorTab flow={flow} openNodeId={openNodeId} onNodeOpened={() => setOpenNodeId(null)} />}
      </div>

      {outputsFor === flow.id && (
        <OutputPathsDialog flow={flow} machine={assignedWorker ? tr('worker {0}', assignedWorker.name) : flow.workerId ? tr('the worker') : tr('the server')} onClose={() => setOutputsFor(null)} />
      )}
      {showSchedule && (
        <ScheduleModal flow={flow} onClose={() => setShowSchedule(false)} onSaved={() => useFlowLibraryStore.getState().loadAll()} />
      )}
    </div>
  );
};

export default FlowDetail;
