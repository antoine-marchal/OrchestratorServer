import { tr } from '../i18n';
import { create } from 'zustand';
import { apiClient, executionsApi, flowsApi } from '../api';
import type { BulkDeleteResult } from '../api/executionsApi';
import type { OrchestratorFlow, FlowExecution, ExecutionStatus } from '../types/flows';

export type { OrchestratorFlow, FlowExecution };

const FLOWS_KEY = 'orchestrator-flows';
const EXECS_KEY = 'orchestrator-executions';
// Rows kept in localStorage; memory holds every page the user has loaded.
const MAX_STORED_EXECUTIONS = 500;
const SYNC_LIMIT = 100;

function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

function saveJSON(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

// Persist executions to localStorage WITHOUT their heavy detail fields (logs,
// nodes, edges). A single chatty run can be multiple MB of logs; keeping 500 of
// them in the ~5MB localStorage budget overflowed the quota, so setItem threw
// and the whole executions cache silently failed to persist. Detail is fetched
// lazily from the server (fetchExecutionDetail) when an execution is opened, so
// it never needs to live in localStorage — only the metadata does.
function stripExecForStorage(e: FlowExecution): FlowExecution {
  const { logs: _logs, nodes: _nodes, edges: _edges, ...meta } = e as any;
  return meta as FlowExecution;
}

const polls = new Map<string, ReturnType<typeof setTimeout>>();
const renameTimers = new Map<string, ReturnType<typeof setTimeout>>();

function stopPoll(execId: string) {
  const t = polls.get(execId);
  if (t !== undefined) { clearTimeout(t); polls.delete(execId); }
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

// Resolves once the first flow list has settled: runs are matched to their flow,
// so syncing them earlier would drop them all.
let flowsRequested = false;
let flowsSettled: () => void = () => {};
const flowsReady = new Promise<void>(resolve => { flowsSettled = resolve; });

// Saves in flight, by flow: only the latest one decides whether the flow is saved.
const saveSeq = new Map<string, number>();
// Requests on one flow leave one after the other: two at once could reach the server in the wrong order.
const flowQueue = new Map<string, Promise<unknown>>();
function inOrder<T>(id: string, send: () => Promise<T>): Promise<T> {
  const next = (flowQueue.get(id) ?? Promise.resolve()).then(send, send);
  flowQueue.set(id, next);
  return next;
}
// Flows created here that the server has not confirmed yet: a refresh must not drop them.
const unconfirmed = new Set<string>();
// Fields updateFlow only sends when asked to, kept until a save goes through so a retry sends them again.
const unsentFields = new Map<string, Record<string, unknown>>();

function mapServerFlow(f: any): OrchestratorFlow {
  return {
    id: f._id || f.id,
    name: f.name,
    namespace: f.namespace || 'default',
    description: f.description || '',
    workerId: f.workerId || '',
    owner: f.owner || undefined,
    activeBranch: f.activeBranch || 'main',
    variants: Array.isArray(f.variants) ? f.variants : [],
    nodes: f.nodes || [],
    edges: f.edges || [],
    artifacts: f.artifacts || [],
    outputs: f.outputs || [],
    schedule: f.schedule || null,
    crons: f.crons || [],
    triggers: f.triggers || { api: 0, event: 0 },
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    lastExecution: f.lastExecution || null,
  };
}

function mapServerExec(e: any): FlowExecution {
  return {
    id: e._id || e.id,
    displayName: e.displayName,
    flowId: e.flowId,
    flowName: e.flowName || '',
    namespace: e.namespace || 'default',
    workerId: e.workerId || '',
    workerName: e.workerName || '',
    branch: e.branch || undefined,
    jobId: e.jobId || '',
    status: e.status as ExecutionStatus,
    triggeredBy: e.triggeredBy || 'manual',
    triggeredUser: e.triggeredUser || undefined,
    startTime: e.startTime,
    endTime: e.endTime ?? null,
    duration: e.duration ?? null,
    logs: e.logs || [],
    output: e.output ?? null,
    outputFiles: e.outputFiles ?? null,
    error: e.error ?? null,
    nodes: Array.isArray(e.nodes) ? e.nodes : undefined,
    edges: Array.isArray(e.edges) ? e.edges : undefined,
  };
}

interface FlowLibraryState {
  flows: OrchestratorFlow[];
  executions: FlowExecution[];
  schedulerActive: boolean;
  // False until the first /api/v1/flows fetch settles (success or failure).
  // The FlowsList uses this to show a loading state instead of the "no flows
  // yet" empty state while the initial request is still in flight.
  loaded: boolean;
  /** Why the server refused the last save of a flow, by flow id. */
  saveErrors: Record<string, string>;
  /** Counts the times the local changes of a flow were discarded; the open editor drops its own then. */
  discards: Record<string, number>;

  loadAll: () => void;
  createFlow: (data: { name: string; namespace?: string; description?: string; workerId?: string }) => OrchestratorFlow;
  /** Resolves to false when the server refused the save (see saveErrors). */
  updateFlow: (id: string, data: Partial<OrchestratorFlow>) => Promise<boolean>;
  /** Give up the local changes of a flow that could not be saved. */
  discardUnsaved: (id: string) => void;
  // Patch a flow in the local store only (no PUT). Used when the server already
  // persisted the change via a dedicated endpoint (e.g. artifact upload) and we
  // just need the UI to reflect the authoritative response.
  setExecutionFiles: (execId: string, files: FlowExecution['outputFiles']) => void;
  updateFlowLocal: (id: string, data: Partial<OrchestratorFlow>) => void;
  deleteFlow: (id: string) => void;
  syncWorkerFlows: () => Promise<number>;

  executeFlow: (flowId: string, triggeredBy?: 'manual' | 'schedule', overrides?: { workerId?: string | null; branch?: string }) => Promise<string>;
  killExecution: (execId: string) => Promise<void>;
  renameExecution: (execId: string, displayName: string) => void;
  clearExecutions: (flowId?: string) => Promise<void>;
  deleteExecution: (execId: string) => Promise<void>;
  /** Delete an explicit set of executions (the filtered rows). Returns the server's report. */
  deleteExecutions: (execIds: string[]) => Promise<BulkDeleteResult>;
  resumePolling: () => void;

  startScheduler: () => void;
  stopScheduler: () => void;
  syncBackendExecutions: (flowId?: string) => Promise<void>;
  /** Load one page of older runs. `next` is where the following page starts, null at the end. */
  loadOlderExecutions: (q: { flowId?: string; statuses?: string[]; before?: string; limit?: number }) => Promise<{ added: number; next: string | null }>;
  /** Rejects when the server cannot give it, so that missing logs are not taken for an empty run. */
  fetchExecutionDetail: (execId: string) => Promise<void>;
}

export const useFlowLibraryStore = create<FlowLibraryState>((set, get) => {
  function getFlows() { return get().flows; }
  function getExecs() { return get().executions; }

  function persistFlows(flows: OrchestratorFlow[]) {
    saveJSON(FLOWS_KEY, flows);
    // Avoid pushing a new array reference downstream when nothing actually
    // changed — the FlowsList polls every 5s and a fresh reference every
    // tick used to make the entire table flash. Reuse existing flow objects
    // by identity when their serialized shape is unchanged.
    const current = get().flows;
    if (current.length === flows.length) {
      let allSame = true;
      const merged: OrchestratorFlow[] = [];
      for (let i = 0; i < flows.length; i++) {
        const next = flows[i];
        const prev = current[i];
        if (prev && prev.id === next.id && JSON.stringify(prev) === JSON.stringify(next)) {
          merged.push(prev);
        } else {
          merged.push(next);
          allSame = false;
        }
      }
      if (allSame) return;
      set({ flows: merged });
      return;
    }
    set({ flows });
  }

  function persistExecs(executions: FlowExecution[]) {
    // Dedupe by id (last occurrence wins — the patched/backend copy is later in
    // the merged array than an optimistic one) and sort newest-first. An
    // optimistic insert in executeFlow racing a concurrent syncBackend poll could
    // otherwise leave two rows with the same id, and every consumer renders the
    // store order, so centralizing the sort here fixes ordering everywhere.
    const byId = new Map<string, FlowExecution>();
    for (const e of executions) byId.set(e.id, e);
    const sorted = Array.from(byId.values())
      .sort((a, b) => new Date(b.startTime || 0).getTime() - new Date(a.startTime || 0).getTime());
    // Store metadata only — logs/nodes/edges are re-fetched on demand and would
    // otherwise blow the localStorage quota (see stripExecForStorage).
    saveJSON(EXECS_KEY, sorted.slice(0, MAX_STORED_EXECUTIONS).map(stripExecForStorage));
    // Same reference-stability trick as persistFlows: skip the set when the
    // payload is structurally identical, otherwise reuse existing exec
    // objects element-by-element to prevent the executions list from
    // flashing on every poll.
    const current = get().executions;
    if (current.length === sorted.length) {
      let allSame = true;
      const merged: FlowExecution[] = [];
      for (let i = 0; i < sorted.length; i++) {
        const next = sorted[i];
        const prev = current[i];
        if (prev === next || (prev && prev.id === next.id && JSON.stringify(prev) === JSON.stringify(next))) {
          merged.push(prev);
        } else {
          merged.push(next);
          allSame = false;
        }
      }
      if (allSame) return;
      set({ executions: merged });
      return;
    }
    set({ executions: sorted });
  }

  function updateExec(id: string, patch: Partial<FlowExecution>) {
    const next = getExecs().map(e => e.id === id ? { ...e, ...patch } : e);
    persistExecs(next);
  }

  function updateFlowLastExec(flowId: string, exec: FlowExecution) {
    persistFlows(getFlows().map(f =>
      f.id === flowId
        ? { ...f, lastExecution: { id: exec.id, status: exec.status, startTime: exec.startTime, endTime: exec.endTime, duration: exec.duration } }
        : f
    ));
  }

  function setSaveError(id: string, message: string | null) {
    const { [id]: previous, ...others } = get().saveErrors;
    if (message === null && previous === undefined) return;
    set({ saveErrors: message === null ? others : { ...others, [id]: message } });
  }

  /** Follow a save until the server answers, and record why it failed if it did. */
  async function trackSave(id: string, send: () => Promise<any>): Promise<{ ok: boolean; saved?: any }> {
    const seq = (saveSeq.get(id) ?? 0) + 1;
    saveSeq.set(id, seq);
    const latest = () => saveSeq.get(id) === seq;
    const discards = get().discards[id];
    try {
      let sent = false;
      const saved = await inOrder(id, async () => {
        if (get().discards[id] !== discards) return undefined; // given up while it waited its turn
        sent = true;
        return send();
      });
      if (!sent) return { ok: false };
      unconfirmed.delete(id);
      if (latest()) { unsentFields.delete(id); setSaveError(id, null); }
      return { ok: true, saved };
    } catch (err) {
      console.error(err);
      if (latest()) setSaveError(id, err instanceof Error ? err.message : tr('Unknown error'));
      return { ok: false };
    }
  }

  /** An answer that left the server before the run ended, and arrives once we know it did. */
  const isOutdated = (execId: string, answered: string): boolean => {
    const known = getExecs().find(e => e.id === execId);
    const active = (s: string) => s === 'RUNNING' || s === 'QUEUED';
    return !!known && !active(known.status) && active(answered);
  };

  function startPoll(execId: string) {
    if (polls.has(execId)) return;

    async function tick() {
      const exec = getExecs().find(e => e.id === execId);
      if (!exec || exec.status !== 'RUNNING') { stopPoll(execId); return; }

      try {
        const remoteExec: any = await executionsApi.get(execId);
        if (isOutdated(execId, remoteExec.status)) { stopPoll(execId); return; }
        const status: ExecutionStatus =
          remoteExec.status === 'SUCCESS' ? 'SUCCESS' :
          remoteExec.status === 'FAILED' ? 'FAILED' :
          remoteExec.status === 'KILLED' ? 'KILLED' : 'RUNNING';

        const updated: Partial<FlowExecution> = {
          status,
          endTime: remoteExec.endTime ?? null,
          duration: remoteExec.duration ?? null,
          output: remoteExec.output ?? null,
          outputFiles: remoteExec.outputFiles ?? null,
          error: remoteExec.error ?? null,
          logs: remoteExec.logs || [],
          nodes: Array.isArray(remoteExec.nodes) ? remoteExec.nodes : undefined,
          edges: Array.isArray(remoteExec.edges) ? remoteExec.edges : undefined,
        };
        updateExec(execId, updated);

        if (status !== 'RUNNING') {
          updateFlowLastExec(exec.flowId, { ...exec, ...updated } as FlowExecution);
          stopPoll(execId);
        } else {
          polls.set(execId, setTimeout(tick, 2000));
        }
      } catch {
        polls.set(execId, setTimeout(tick, 5000));
      }
    }

    polls.set(execId, setTimeout(tick, 1000));
  }

  return {
    flows: [],
    executions: [],
    schedulerActive: false,
    loaded: false,
    saveErrors: {},
    discards: {},

    loadAll: () => {
      flowsRequested = true;
      // First call only: hydrate from localStorage so the UI has something to
      // render before the network request comes back. Subsequent calls (the
      // FlowsList polls this every 5s) skip the hydrate — replaying it on
      // every tick was clobbering the live in-memory refs with fresh ones
      // from JSON.parse and flashing the table.
      if (get().flows.length === 0 && get().executions.length === 0) {
        const flows = loadJSON<OrchestratorFlow[]>(FLOWS_KEY, []);
        // Stored execs are metadata-only (logs/nodes/edges stripped, see
        // stripExecForStorage). Re-seed logs to [] so consumers can read
        // .logs.length before fetchExecutionDetail hydrates the real stream.
        const executions = loadJSON<FlowExecution[]>(EXECS_KEY, [])
          .map(e => ({ ...e, logs: Array.isArray(e.logs) ? e.logs : [] }));
        if (flows.length || executions.length) set({ flows, executions });
      }

      (async () => {
        try {
          const data: any = await flowsApi.list();
          const serverFlows: OrchestratorFlow[] = (data.flows || []).map(mapServerFlow);
          // Preserve in-flight optimistic edits. When the local copy's
          // updatedAt is newer than the server's, the PUT just hasn't landed
          // yet — keep the local copy to avoid flashing owner/namespace
          // back to the server's stale value for a poll tick.
          const localById = new Map(get().flows.map(f => [f.id, f]));
          const merged = serverFlows.map(sf => {
            const local = localById.get(sf.id);
            if (local && local.updatedAt && sf.updatedAt && new Date(local.updatedAt).getTime() > new Date(sf.updatedAt).getTime()) {
              // …but its schedules are the server's: no local edit changes them.
              return { ...local, schedule: sf.schedule, crons: sf.crons, triggers: sf.triggers };
            }
            return sf;
          });
          const onServer = new Set(serverFlows.map(f => f.id));
          persistFlows([...get().flows.filter(f => unconfirmed.has(f.id) && !onServer.has(f.id)), ...merged]);
        } catch { /* server may not be ready yet */ }
        finally { if (!get().loaded) set({ loaded: true }); flowsSettled(); }
      })();
    },

    createFlow: (data) => {
      const now = new Date().toISOString();
      const flow: OrchestratorFlow = {
        id: uid(),
        name: data.name,
        namespace: data.namespace ?? 'default',
        description: data.description ?? '',
        workerId: data.workerId || '',
        nodes: [],
        edges: [],
        schedule: null,
        createdAt: now,
        updatedAt: now,
        lastExecution: null,
      };
      persistFlows([flow, ...getFlows()]);

      // Upsert on server using the same local id (PUT = upsert)
      unconfirmed.add(flow.id);
      void trackSave(flow.id, () => flowsApi.update(flow.id, {
        name: flow.name, namespace: flow.namespace,
        description: flow.description, nodes: [], edges: [],
        workerId: flow.workerId || '',
      }));

      return flow;
    },

    updateFlow: async (id, data) => {
      const existing = getFlows().find(f => f.id === id);
      if (!existing) return false;
      const updated = { ...existing, ...data, updatedAt: new Date().toISOString() };
      persistFlows(getFlows().map(f => f.id === id ? updated : f));

      // Callers that need the server to have the latest definition before acting
      // (e.g. executeFlow) await the result. Most fire and forget: a refused save
      // then shows in the SaveErrorBar.
      // NOTE: artifacts are deliberately omitted unless the caller explicitly set
      // them in `data`. Autosave (nodes/edges) must NOT send the store's artifact
      // list — it can be stale (e.g. a git push or another tab just added one),
      // and sending it would clobber the server's flow.artifacts back to the old
      // set. Artifacts are managed via the dedicated upload/delete endpoints,
      // restore/checkout, and push-sync. Import passes artifacts explicitly.
      const body: any = {
        name: updated.name, namespace: updated.namespace,
        description: updated.description, nodes: updated.nodes, edges: updated.edges,
        workerId: updated.workerId || '',
        owner: updated.owner,
        variants: updated.variants || [],
      };
      const extra = {
        ...unsentFields.get(id),
        ...('artifacts' in data ? { artifacts: data.artifacts || [] } : {}),
        ...(data.outputs ? { outputs: data.outputs } : {}),
      };
      unsentFields.set(id, extra);
      const { ok, saved } = await trackSave(id, () => flowsApi.update(id, { ...body, ...extra }));
      // Keep the server revision for conditional edits, unless another local
      // change superseded this save while the request was in flight.
      if (saved?.updatedAt && getFlows().find(f => f.id === id) === updated) {
        get().updateFlowLocal(id, { updatedAt: saved.updatedAt });
      }
      return ok;
    },

    discardUnsaved: (id) => {
      saveSeq.set(id, (saveSeq.get(id) ?? 0) + 1); // a late answer no longer counts
      unsentFields.delete(id);
      unconfirmed.delete(id);
      set({ discards: { ...get().discards, [id]: (get().discards[id] ?? 0) + 1 } });
      setSaveError(id, null);
      get().updateFlowLocal(id, { updatedAt: '' }); // no longer newer than the server's copy
      get().loadAll();
    },

    updateFlowLocal: (id, data) => {
      const existing = getFlows().find(f => f.id === id);
      if (!existing) return;
      persistFlows(getFlows().map(f => f.id === id ? { ...f, ...data } : f));
    },

    deleteFlow: (id) => {
      unconfirmed.delete(id);
      set({ discards: { ...get().discards, [id]: (get().discards[id] ?? 0) + 1 } }); // a save still waiting would create it again
      saveSeq.set(id, (saveSeq.get(id) ?? 0) + 1);
      unsentFields.delete(id);
      setSaveError(id, null);
      persistFlows(getFlows().filter(f => f.id !== id));
      getExecs().filter(e => e.flowId === id && e.status === 'RUNNING').forEach(e => stopPoll(e.id));
      inOrder(id, () => flowsApi.remove(id)).catch(console.error);
    },

    syncWorkerFlows: async () => {
      await get().syncBackendExecutions().catch(() => {});
      return 0;
    },

    executeFlow: async (flowId, triggeredBy = 'manual', overrides) => {
      const flow = getFlows().find(f => f.id === flowId);
      if (!flow) throw new Error(tr('Flow not found'));

      const body: any = { triggeredBy };
      if (overrides && Object.prototype.hasOwnProperty.call(overrides, 'workerId')) body.workerId = overrides.workerId || '';
      if (overrides?.branch) body.branch = overrides.branch;
      const data: any = await flowsApi.execute(flowId, body);
      const executionId: string = data.executionId;

      const ovWorkerId = overrides && Object.prototype.hasOwnProperty.call(overrides, 'workerId') ? (overrides.workerId || '') : (flow.workerId || '');
      const storedUser = (() => { try { return JSON.parse(localStorage.getItem('orchestrator_user') || '{}'); } catch { return {}; } })();
      const exec: FlowExecution = {
        id: executionId,
        flowId,
        flowName: flow.name,
        namespace: flow.namespace,
        workerId: ovWorkerId,
        workerName: '',
        branch: overrides?.branch || flow.activeBranch || 'main',
        jobId: '',
        status: 'RUNNING',
        triggeredBy,
        triggeredUser: storedUser?.login || undefined,
        startTime: new Date().toISOString(),
        endTime: null,
        duration: null,
        logs: [],
        output: null,
        error: null,
      };
      persistExecs([exec, ...getExecs()]);
      updateFlowLastExec(flowId, exec);
      startPoll(executionId);

      return executionId;
    },

    killExecution: async (execId) => {
      const exec = getExecs().find(e => e.id === execId);
      if (!exec || exec.status !== 'RUNNING') return;

      try { await executionsApi.kill(execId); } catch { /* best effort */ }

      const endTime = new Date().toISOString();
      const updated: Partial<FlowExecution> = {
        status: 'KILLED',
        endTime,
        duration: new Date(endTime).getTime() - new Date(exec.startTime).getTime(),
      };
      updateExec(execId, updated);
      updateFlowLastExec(exec.flowId, { ...exec, ...updated } as FlowExecution);
      stopPoll(execId);
    },

    renameExecution: (execId, displayName) => {
      const normalized = displayName.trim() || undefined;
      updateExec(execId, { displayName: normalized });

      const existingTimer = renameTimers.get(execId);
      if (existingTimer) clearTimeout(existingTimer);

      renameTimers.set(execId, setTimeout(async () => {
        renameTimers.delete(execId);
        const exec = getExecs().find(e => e.id === execId);
        if (!exec) return;
        try {
          const updated: any = await executionsApi.rename(execId, exec.displayName || '');
          updateExec(execId, { displayName: updated.displayName });
        } catch (err) {
          console.error(tr('Failed to rename execution'), err);
        }
      }, 500));
    },

    clearExecutions: async (flowId) => {
      const removed = getExecs().filter(e => !flowId || e.flowId === flowId);
      removed.forEach(e => stopPoll(e.id));

      const url = flowId ? `/api/v1/executions?flowId=${encodeURIComponent(flowId)}` : '/api/v1/executions';
      await apiClient.delete(url);

      persistExecs(getExecs().filter(e => flowId && e.flowId !== flowId));

      if (flowId) {
        persistFlows(getFlows().map(f => f.id === flowId ? { ...f, lastExecution: null } : f));
      } else {
        persistFlows(getFlows().map(f => ({ ...f, lastExecution: null })));
      }
    },

    deleteExecution: async (execId) => {
      const exec = getExecs().find(e => e.id === execId);
      if (!exec) return;
      // Backend is authoritative: it enforces the role/author rules and may
      // reject with 403 (not your execution) or 409 (still running). Let the
      // error propagate so the caller can surface it; only touch local state
      // once the server confirms the delete.
      await executionsApi.remove(execId);
      stopPoll(execId);
      const remaining = getExecs().filter(e => e.id !== execId);
      persistExecs(remaining);

      // Repoint the flow's lastExecution if it pointed at the deleted row.
      const flow = getFlows().find(f => f.id === exec.flowId);
      if (flow && flow.lastExecution && flow.lastExecution.id === execId) {
        const latest = remaining
          .filter(e => e.flowId === exec.flowId)
          .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())[0];
        persistFlows(getFlows().map(f => f.id === exec.flowId
          ? { ...f, lastExecution: latest
              ? { id: latest.id, status: latest.status, startTime: latest.startTime, endTime: latest.endTime, duration: latest.duration }
              : null }
          : f));
      }
    },

    deleteExecutions: async (execIds) => {
      // Chunk to the server's per-request cap.
      const total: BulkDeleteResult = { deleted: 0, deletedIds: [], skipped: { running: 0, forbidden: 0, notFound: 0 } };
      for (let i = 0; i < execIds.length; i += 1000) {
        const r = await executionsApi.removeMany(execIds.slice(i, i + 1000));
        total.deleted += r.deleted;
        total.deletedIds.push(...r.deletedIds);
        total.skipped.running += r.skipped.running;
        total.skipped.forbidden += r.skipped.forbidden;
        total.skipped.notFound += r.skipped.notFound;
      }
      if (!total.deletedIds.length) return total;

      const gone = new Set(total.deletedIds);
      const before = getExecs();
      before.filter(e => gone.has(e.id)).forEach(e => stopPoll(e.id));
      const remaining = before.filter(e => !gone.has(e.id));
      persistExecs(remaining);

      // Repoint lastExecution of flows that pointed at a deleted row.
      persistFlows(getFlows().map(f => {
        if (!f.lastExecution || !gone.has(f.lastExecution.id)) return f;
        const latest = remaining
          .filter(e => e.flowId === f.id)
          .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())[0];
        return { ...f, lastExecution: latest
          ? { id: latest.id, status: latest.status, startTime: latest.startTime, endTime: latest.endTime, duration: latest.duration }
          : null };
      }));
      return total;
    },

    resumePolling: () => {
      const running = getExecs().filter(e => e.status === 'RUNNING');
      running.forEach(e => startPoll(e.id));
      get().syncBackendExecutions().catch(console.error);
    },

    startScheduler: () => {
      if (schedulerTimer) return;
      schedulerTimer = setInterval(() => {
        get().syncBackendExecutions().catch(console.error);
      }, 30_000);
      set({ schedulerActive: true });
    },

    stopScheduler: () => {
      if (schedulerTimer) { clearInterval(schedulerTimer); schedulerTimer = null; }
      set({ schedulerActive: false });
    },

    syncBackendExecutions: async (flowId) => {
      if (!get().loaded) {
        if (!flowsRequested) get().loadAll();
        await flowsReady;
      }
      const askedAt = Date.now();
      const localExecs = getExecs();
      const knownById = new Map(localExecs.map(e => [e.id, e]));
      const knownFlowIds = new Set(getFlows().map(f => f.id));

      try {
        const query = flowId ? `?flowId=${encodeURIComponent(flowId)}&limit=${SYNC_LIMIT}` : `?limit=${SYNC_LIMIT}`;
        const data: any = await executionsApi.list(query);
        const backendExecs: any[] = data.executions || [];

        // Build the next executions array in one pass and persist it ONCE.
        // The previous implementation called updateExec per backend row,
        // which fired N persistExecs/set() calls per poll — even when the
        // dedupe inside persistExecs reused most refs, the cascade of N
        // store updates re-rendered the list N times and made it flash.
        const newExecs: FlowExecution[] = [];
        // Store only the metadata patch per id — NOT a copy merged onto the
        // snapshot taken at the top of this function. The detail fetch
        // (fetchExecutionDetail) can land logs/nodes/edges onto an exec WHILE
        // this network request is in flight; composing from the stale snapshot
        // would clobber those back to empty (the "logs flash then vanish" bug).
        // We re-read the live store at compose time and apply just this patch.
        const patchById = new Map<string, Partial<FlowExecution>>();
        const stoppedRunningIds: string[] = [];

        for (const bExec of backendExecs) {
          const id = bExec._id || bExec.id;
          if (!id || !knownFlowIds.has(bExec.flowId)) continue;

          if (knownById.has(id)) {
            const prev = knownById.get(id)!;
            if (isOutdated(id, bExec.status)) continue;
            // The list endpoint is metadata-only — logs/nodes/edges are fetched
            // lazily via fetchExecutionDetail. Only patch them when the row
            // happens to carry them, so we never clobber already-fetched detail.
            const patch: Partial<FlowExecution> = {
              displayName: bExec.displayName,
              status: bExec.status,
              endTime: bExec.endTime,
              duration: bExec.duration,
              output: bExec.output,
              outputFiles: bExec.outputFiles ?? null,
              error: bExec.error,
              workerId: bExec.workerId || '',
              workerName: bExec.workerName || '',
              branch: bExec.branch || prev.branch,
            };
            if (Array.isArray(bExec.nodes) && bExec.nodes.length) patch.nodes = bExec.nodes;
            if (Array.isArray(bExec.edges) && bExec.edges.length) patch.edges = bExec.edges;
            if (Array.isArray(bExec.logs) && bExec.logs.length > 0) patch.logs = bExec.logs;
            patchById.set(id, patch);
            if (bExec.status !== 'RUNNING') stoppedRunningIds.push(id);
          } else {
            newExecs.push(mapServerExec(bExec));
          }
        }

        // Runs of this window that the server no longer has were deleted elsewhere.
        // A run started seconds ago may simply have missed this answer: keep it.
        const answered = new Set(backendExecs.map(e => e._id || e.id));
        const windowStart = backendExecs.length < SYNC_LIMIT ? '' : backendExecs[backendExecs.length - 1].startTime;
        const deletedElsewhere = (e: FlowExecution) =>
          !answered.has(e.id) && knownById.has(e.id) && (!flowId || e.flowId === flowId) &&
          e.startTime > windowStart && askedAt - new Date(e.startTime).getTime() > 30_000;

        // Compose from the LIVE store (not the stale snapshot) so a concurrent
        // detail fetch that already wrote logs/nodes/edges survives this poll.
        const merged = [
          ...newExecs,
          ...getExecs().filter(e => !deletedElsewhere(e)).map(e => {
            const patch = patchById.get(e.id);
            return patch ? { ...e, ...patch } : e;
          }),
        ];
        persistExecs(merged);

        // A patched exec may be the one a flow's lastExecution points at. If this
        // sync saw it finish before startPoll's tick did, stopPoll below cancels
        // that tick — so refresh lastExecution here or the header badge stays
        // stuck on RUNNING.
        for (const id of patchById.keys()) {
          const exec = merged.find(e => e.id === id);
          if (!exec) continue;
          const last = getFlows().find(f => f.id === exec.flowId)?.lastExecution;
          if (last && last.id === id && (last.status !== exec.status || last.endTime !== exec.endTime)) {
            updateFlowLastExec(exec.flowId, exec);
          }
        }

        for (const id of stoppedRunningIds) stopPoll(id);

        for (const exec of newExecs) {
          const flow = getFlows().find(f => f.id === exec.flowId);
          if (flow && (!flow.lastExecution || new Date(exec.startTime) > new Date(flow.lastExecution.startTime))) {
            updateFlowLastExec(exec.flowId, exec);
          }
          if (exec.status === 'RUNNING') startPoll(exec.id);
        }
      } catch (err) {
        console.error('[flowLibraryStore] syncBackendExecutions failed:', err);
      }
    },

    loadOlderExecutions: async ({ flowId, statuses = [], before, limit = 100 }) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (flowId) params.set('flowId', flowId);
      if (statuses.length) params.set('status', statuses.join(','));
      if (before) params.set('before', before);
      const data: any = await executionsApi.list(`?${params}`);
      const rows: any[] = data.executions || [];
      const known = new Set(getExecs().map(e => e.id));
      const flowIds = new Set(getFlows().map(f => f.id));
      const older = rows.filter(r => !known.has(r._id || r.id) && flowIds.has(r.flowId)).map(mapServerExec);
      if (older.length) persistExecs([...getExecs(), ...older]);
      const last = rows.at(-1)?.startTime ?? null;
      return { added: older.length, next: rows.length < limit ? null
        // a whole page within one millisecond: step over it rather than stop there
        : last === before ? new Date(Date.parse(last) - 1).toISOString() : last };
    },

    setExecutionFiles: (execId, outputFiles) => updateExec(execId, { outputFiles }),

    // Pull the heavy detail (logs + node/edge graph) for one execution. The list
    // endpoint returns metadata only; this fills in the rest when the user opens
    // an execution. RUNNING execs are kept fresh by startPoll instead.
    fetchExecutionDetail: async (execId) => {
      const d: any = await executionsApi.get(execId);
      // Opened from a link: an older run that no loaded page contains.
      if (!getExecs().some(e => e.id === execId)) { persistExecs([...getExecs(), mapServerExec(d)]); return; }
      if (isOutdated(execId, d.status)) return;
      updateExec(execId, {
        logs: d.logs || [],
        nodes: Array.isArray(d.nodes) ? d.nodes : undefined,
        edges: Array.isArray(d.edges) ? d.edges : undefined,
        output: d.output ?? null,
        outputFiles: d.outputFiles ?? null,
        error: d.error ?? null,
        status: d.status as ExecutionStatus,
        endTime: d.endTime ?? null,
        duration: d.duration ?? null,
      });
    },
  };
});
