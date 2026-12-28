import { Sk, SkTable } from '../Skeleton';
import { FlowIcon, TagTitle } from '../Shell';
import { tr, trx } from '../../i18n';
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus, Play, Pencil, Trash2, Zap, Search,
  GitBranch, Loader2, MoreHorizontal, ExternalLink, FolderPen, TextCursorInput, UserPen,
  Upload, Copy, ChevronDown, ChevronRight,
  CornerDownRight,
} from 'lucide-react';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import { useServerWorkers, canUseWorker } from '../../hooks/useServerWorkers';
import BranchSelect from './BranchSelect';
import StatusBadge from './StatusBadge';
import CreateFlowModal from './CreateFlowModal';
import ScheduleModal from './ScheduleModal';
import { importOrArtifacts } from '../../utils/orFile';
import { describeCron } from '../../utils/cronText';
import { WorkerSelect, workerName } from './WorkerSelect';
import { deleteFlowAsking, exportItems } from './flowActions';
import { ask, copyText, toast } from '../feedback';
import { useStored } from '../../hooks/useStored';
import { openInNewTab } from '../../hooks/useRunActions';
import { useContextMenu, type ContextMenuItem } from '../ContextMenu';
import { History } from 'lucide-react';
import type { OrchestratorFlow } from '../../store/flowLibraryStore';
import type { FlowVariant } from '../../types/flows';
import { useAuth } from '../../hooks/useAuth';
import { LazyRows } from '../filters/lazyRows';
import { usersApi } from '../../api';

function formatDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

function formatRelativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return tr('just now');
  if (diff < 3600000) return tr('{0}m ago', Math.floor(diff / 60000));
  if (diff < 86400000) return tr('{0}h ago', Math.floor(diff / 3600000));
  return tr('{0}d ago', Math.floor(diff / 86400000));
}

/** When a flow starts by itself, in words. Opens its triggers for those who may change them. */
const TriggerCell: React.FC<{ cron: { cron: string; enabled: boolean; timezone: string } | null; others: number; onOpen?: () => void }> = ({ cron, others, onOpen }) => {
  const text = cron ? describeCron(cron.cron) : others ? tr('{0} trigger(s)', others) : '';
  const body = text ? <>
    <span className={`tc-sched-dot${cron && !cron.enabled ? ' disabled' : ''}`} />
    <span>{text}{cron && !cron.enabled ? tr(' · paused') : ''}{cron && others ? ` +${others}` : ''}</span>
  </> : <span className="tc-dash">—</span>;
  const title = cron ? `${cron.cron} · ${cron.timezone}` : undefined;
  return onOpen
    ? <button type="button" className="tc-sched-pill is-button" title={title ?? tr('Add a trigger')} aria-label={text ? tr('Triggers: {0}', text) : tr('Add a trigger')} onClick={onOpen}>{body}</button>
    : <span className="tc-sched-pill" title={title}>{body}</span>;
};

const FlowsList: React.FC = () => {
  const navigate = useNavigate();
  const { flows, executions, loaded, createFlow, executeFlow, updateFlow, updateFlowLocal, syncBackendExecutions, loadAll } = useFlowLibraryStore();
  const { workers: serverWorkers } = useServerWorkers();
  const { canEdit, isViewer, role, login, isAdmin } = useAuth();
  const [users, setUsers] = useState<Array<{ _id: string; login: string; role: string }>>([]);
  useEffect(() => {
    if (!canEdit) return;
    usersApi.list().then((data: any) => {
      setUsers(Array.isArray(data) ? data : []);
    }).catch(() => { /* operator may still get users; ignore errors */ });
  }, [canEdit]);
  const adminLogins = useMemo(
    () => new Set(users.filter(u => u.role === 'admin').map(u => u.login)),
    [users],
  );
  const canEditFlow = useCallback((flow: OrchestratorFlow): boolean => {
    if (!canEdit) return false;
    if (isAdmin) return true;
    // operator: cannot edit a flow owned by an admin
    if (flow.owner && adminLogins.has(flow.owner)) return false;
    return true;
  }, [canEdit, isAdmin, adminLogins]);
  void role;

  // Live-tail backend so cron/API-trigger executions update the row badges
  // (lastExecution status / time) without a manual refresh. Polls every 5s
  // while the user is on /flows. We also re-fetch the flows themselves so
  // changes from outside the UI (e.g., a manual DB edit) appear too.
  //
  // The first tick runs immediately on mount. App.tsx only calls loadAll()
  // when a JWT already exists at app-mount time; after a fresh login the
  // effect there has already run (and bailed), so without this the list
  // stayed on "no flows yet" until the first 5s interval fired.
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      try { await syncBackendExecutions(); } catch { /* network blip */ }
      try { loadAll(); } catch { /* same */ }
    };
    tick();
    const interval = setInterval(tick, 5000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [syncBackendExecutions, loadAll]);

  const [search, setSearch] = useStored('orchestrator_flows_search', '');
  const [params, setParams] = useSearchParams();
  const [showCreate, setShowCreate] = useState(false);
  // "New flow" asked for from another page
  useEffect(() => {
    if (!params.has('new')) return;
    if (canEdit) setShowCreate(true);
    setParams({}, { replace: true });
  }, [params, canEdit, setParams]);
  const [scheduleFlow, setScheduleFlow] = useState<OrchestratorFlow | null>(null);
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renamingNsId, setRenamingNsId] = useState<string | null>(null);
  const [renameNsValue, setRenameNsValue] = useState('');
  const [renamingOwnerId, setRenamingOwnerId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useStored<string[]>('orchestrator_flows_collapsed', []);
  const collapsedNamespaces = useMemo(() => new Set(collapsed), [collapsed]);
  const [scheduleVariant, setScheduleVariant] = useState<{ flow: OrchestratorFlow; variant: FlowVariant } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  // Most-recent execution matching a specific worker/branch config.
  const lastExecFor = useCallback((flowId: string, workerId: string, branch: string) => {
    let best: typeof executions[number] | null = null;
    for (const e of executions) {
      if (e.flowId !== flowId) continue;
      if ((e.workerId || '') !== (workerId || '')) continue;
      if ((e.branch || 'main') !== (branch || 'main')) continue;
      if (!best || new Date(e.startTime).getTime() > new Date(best.startTime).getTime()) best = e;
    }
    return best;
  }, [executions]);

  // Last run of the flow's own row. The store only holds the runs loaded so far,
  // so an older one comes from the flow itself. That field covers every variant:
  // with variants it could belong to another row, and is left out.
  const lastExecOf = (flow: OrchestratorFlow) =>
    lastExecFor(flow.id, flow.workerId || '', flow.activeBranch || 'main') ?? (flow.variants?.length ? null : flow.lastExecution);

  // Cron of a flow row (no variantId) or of one of its variants.
  const scheduleFor = (flow: OrchestratorFlow, variantId?: string) =>
    flow.crons?.find(c => c.variantId === variantId) ?? null;

  const genVariantId = () => `v_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  const addVariant = useCallback((flow: OrchestratorFlow) => {
    const v: FlowVariant = { id: genVariantId(), workerId: flow.workerId || '', branch: flow.activeBranch || 'main' };
    updateFlow(flow.id, { variants: [...(flow.variants || []), v] });
  }, [updateFlow]);

  const patchVariant = useCallback((flow: OrchestratorFlow, variantId: string, patch: Partial<FlowVariant>) => {
    updateFlow(flow.id, { variants: (flow.variants || []).map(v => v.id === variantId ? { ...v, ...patch } : v) });
  }, [updateFlow]);

  const removeVariant = useCallback(async (flow: OrchestratorFlow, variantId: string) => {
    if (!await ask({ title: tr('Remove this run configuration?'), body: tr('The flow and its history stay. The triggers of this configuration stop.'), action: tr('Remove'), danger: true })) return;
    updateFlow(flow.id, { variants: (flow.variants || []).filter(v => v.id !== variantId) });
  }, [updateFlow]);

  const executeVariant = useCallback(async (flow: OrchestratorFlow, variant: FlowVariant) => {
    const key = `${flow.id}:${variant.id}`;
    setRunningIds(prev => new Set(prev).add(key));
    try {
      const execId = await executeFlow(flow.id, 'manual', { workerId: variant.workerId, branch: variant.branch });
      navigate(`/flows/${flow.id}?tab=executions&exec=${execId}`);
    } catch (err) {
      toast.err(err, tr('Execution failed'));
    } finally {
      setRunningIds(prev => { const s = new Set(prev); s.delete(key); return s; });
    }
  }, [executeFlow, navigate]);

  const toggleNamespace = (ns: string) => setCollapsed(prev => prev.includes(ns) ? prev.filter(x => x !== ns) : [...prev, ns]);

  const startRename = useCallback((flow: OrchestratorFlow) => {
    setRenamingId(flow.id);
    setRenameValue(flow.name);
  }, []);

  const commitRename = useCallback((flowId: string) => {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== flows.find(f => f.id === flowId)?.name) {
      updateFlow(flowId, { name: trimmed });
    }
    setRenamingId(null);
  }, [renameValue, flows, updateFlow]);

  const startRenameNs = useCallback((flow: OrchestratorFlow) => {
    setRenamingNsId(flow.id);
    setRenameNsValue(flow.namespace || 'default');
  }, []);

  const commitRenameNs = useCallback((flowId: string) => {
    const trimmed = renameNsValue.trim();
    if (trimmed && trimmed !== (flows.find(f => f.id === flowId)?.namespace || 'default')) {
      updateFlow(flowId, { namespace: trimmed });
    }
    setRenamingNsId(null);
  }, [renameNsValue, flows, updateFlow]);

  const filtered = flows.filter(f => {
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      f.name.toLowerCase().includes(q) ||
      f.namespace.toLowerCase().includes(q) ||
      (f.description?.toLowerCase().includes(q) ?? false)
    );
  });

  // Group flows by namespace (mirrors WorkersPanel's group UX). Empty namespace
  // falls under the literal 'default' bucket so it still gets a header row.
  const groupedFlows: Record<string, OrchestratorFlow[]> = {};
  for (const f of filtered) {
    const key = f.namespace || 'default';
    (groupedFlows[key] = groupedFlows[key] || []).push(f);
  }
  const namespaceKeys = Object.keys(groupedFlows).sort((a, b) => a.localeCompare(b));

  const firstLoad = !loaded && flows.length === 0;
  const stats = {
    total: flows.length,
    running: flows.filter(f => f.lastExecution?.status === 'RUNNING').length,
    failed: flows.filter(f => f.lastExecution?.status === 'FAILED').length,
    scheduled: flows.filter(f => f.crons?.some(c => c.enabled)).length,
  };

  const handleExecute = useCallback(async (flowId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRunningIds(prev => new Set(prev).add(flowId));
    try {
      const execId = await executeFlow(flowId);
      navigate(`/flows/${flowId}?tab=executions&exec=${execId}`);
    } catch (err) {
      toast.err(err, tr('Execution failed'));
    } finally {
      setRunningIds(prev => { const s = new Set(prev); s.delete(flowId); return s; });
    }
  }, [executeFlow, navigate]);

  // Actions of a flow: right-click on its row, or its "…" button.
  const rowMenu = useContextMenu();
  const flowItems = (flow: OrchestratorFlow, canRun: boolean): ContextMenuItem[] => {
    const editable = canEditFlow(flow);
    const fake = { stopPropagation() {} } as React.MouseEvent;
    const executions = `/flows/${flow.id}?tab=executions`;
    return [
      { label: tr('Open executions'), icon: History, onSelect: () => navigate(executions) },
      { label: tr('Open in a new tab'), icon: ExternalLink, onSelect: () => openInNewTab(executions) },
      ...(editable ? [{ label: tr('Edit flow'), icon: Pencil, onSelect: () => navigate(`/flows/${flow.id}?tab=edit`) }] : []),
      ...(!isViewer && canRun ? [{ label: tr('Execute'), icon: Play, disabled: runningIds.has(flow.id), onSelect: () => { void handleExecute(flow.id, fake); } }] : []),
      'separator',
      ...(editable && isAdmin ? [{ label: tr('Triggers…'), icon: Zap, onSelect: () => setScheduleFlow(flow) }] : []),
      ...(editable ? [{ label: tr('Add a run configuration'), icon: Plus, onSelect: () => addVariant(flow) }] : []),
      'separator',
      ...(editable ? [
        { label: tr('Rename'), icon: TextCursorInput, onSelect: () => startRename(flow) },
        { label: tr('Change namespace'), icon: FolderPen, onSelect: () => startRenameNs(flow) },
        ...(isAdmin ? [{ label: tr('Change owner'), icon: UserPen, onSelect: () => setRenamingOwnerId(flow.id) }] : []),
      ] : []),
      ...(canEdit ? [{ label: tr('Duplicate'), icon: Copy, onSelect: () => handleDuplicate(flow, fake) }] : []),
      ...exportItems(flow),
      { label: tr('Copy flow id'), icon: Copy, onSelect: () => void copyText(flow.id) },
      ...(editable ? ['separator' as const, { label: tr('Delete flow…'), icon: Trash2, danger: true, onSelect: () => void deleteFlowAsking(flow) }] : []),
    ];
  };
  const variantItems = (flow: OrchestratorFlow, variant: FlowVariant, canRun: boolean): ContextMenuItem[] => {
    const editable = canEditFlow(flow);
    return [
      ...(!isViewer && canRun ? [{ label: tr('Run this configuration'), icon: Play, onSelect: () => void executeVariant(flow, variant) }] : []),
      ...(editable && isAdmin ? [{ label: tr('Triggers…'), icon: Zap, onSelect: () => setScheduleVariant({ flow, variant }) }] : []),
      ...(editable ? ['separator' as const, { label: tr('Remove this configuration'), icon: Trash2, danger: true, onSelect: () => void removeVariant(flow, variant.id) }] : []),
    ];
  };

  const handleCreate = useCallback(async (data: { name: string; namespace: string; description: string; workerId: string }) => {
    const flow = createFlow(data);
    navigate(`/flows/${flow.id}?tab=edit`);
  }, [createFlow, navigate]);

  const handleDuplicate = useCallback((flow: OrchestratorFlow, e: React.MouseEvent) => {
    e.stopPropagation();
    // If the duplicating user can't use the source flow's worker, drop the
    // assignment: server (local) is always authorized. Falls through to the
    // first authorized online worker only if some future policy forbids server.
    let dupWorkerId = flow.workerId || '';
    if (dupWorkerId) {
      const srcWorker = serverWorkers.find(w => w._id === dupWorkerId);
      if (!srcWorker || !canUseWorker(srcWorker, role, login)) {
        dupWorkerId = '';
      }
    }
    const duplicate = createFlow({
      name: tr('{0} copy', flow.name),
      namespace: flow.namespace,
      description: flow.description,
      workerId: dupWorkerId,
    });
    updateFlow(duplicate.id, {
      nodes: JSON.parse(JSON.stringify(flow.nodes || [])),
      edges: JSON.parse(JSON.stringify(flow.edges || [])),
      outputs: [...(flow.outputs || [])],
    });
    navigate(`/flows/${duplicate.id}?tab=edit`);
  }, [createFlow, updateFlow, navigate]);

  const handleImport = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = JSON.parse(ev.target?.result as string);
        const flow = createFlow({
          name: data.name || file.name.replace(/\.or$/, ''),
          namespace: data.namespace || 'default',
          description: data.description || '',
          workerId: '',
        });
        if (data.nodes || data.edges) {
          updateFlow(flow.id, { nodes: data.nodes || [], edges: data.edges || [], ...(Array.isArray(data.outputs) ? { outputs: data.outputs } : {}) });
        }
        // Artifacts go in their own request: embedded bodies (artifactsEmbedded)
        // are stored by the server, which answers with the refs we keep locally.
        if (Array.isArray(data.artifacts) && data.artifacts.length) {
          importOrArtifacts(flow.id, data.artifacts)
            .then((refs) => updateFlowLocal(flow.id, { artifacts: refs }))
            .catch((err) => toast.err(tr('Flow imported, but its artifacts were not: {0}', err?.message || err)));
        }
        navigate(`/flows/${flow.id}?tab=edit`);
      } catch {
        toast.err(tr('Failed to parse .or file'));
      }
    };
    reader.readAsText(file);
    if (importInputRef.current) importInputRef.current.value = '';
  }, [createFlow, updateFlow, updateFlowLocal, navigate]);

  return (
    <div className="tc-page">
      {rowMenu.element}
      {/* Page header */}
      <div className="tc-page-header">
        <div className="tc-page-title">
          <TagTitle>{tr('Flows')}</TagTitle>
          <span className="subtitle">
            {search ? (
              <>{trx('{0} of {1} flow', <span className="num">{filtered.length}</span>, flows.length)}{flows.length !== 1 ? 's' : ''}</>
            ) : (
              <>{trx('{0} flow', <span className="num">{flows.length}</span>)}{flows.length !== 1 ? 's' : ''}</>
            )}
          </span>
        </div>
        {canEdit && (
          <div className="tc-toolbar">
            <input
              ref={importInputRef}
              type="file"
              accept=".or"
              className="hidden"
              onChange={handleImport}
            />
            <button className="tc-btn ghost" onClick={() => importInputRef.current?.click()}>
              <Upload size={13} />{tr('Import .or')}
            </button>
            <button data-guide={showCreate ? undefined : 'new-flow'} className="tc-btn primary" onClick={() => setShowCreate(true)}>
              <Plus size={13} />{tr('New flow')}
            </button>
          </div>
        )}
      </div>

      {/* Stats strip */}
      <div className="tc-stats">
        <div className="tc-stat">
          <span className="tc-stat-label">{tr('total')}</span>
          <span className="tc-stat-value">{firstLoad ? <Sk w={40} h={22} /> : stats.total}</span>
        </div>
        <div className="tc-stat">
          <span className="tc-stat-label">{tr('running')}</span>
          <span className={`tc-stat-value${stats.running ? ' warn' : ''}`}>{firstLoad ? <Sk w={40} h={22} /> : stats.running}</span>
        </div>
        <div className="tc-stat">
          <span className="tc-stat-label">{tr('last run failed')}</span>
          <span className={`tc-stat-value${stats.failed ? ' err' : ''}`}>{firstLoad ? <Sk w={40} h={22} /> : stats.failed}</span>
        </div>
        <div className="tc-stat">
          <span className="tc-stat-label">{tr('scheduled')}</span>
          <span className="tc-stat-value">{firstLoad ? <Sk w={40} h={22} /> : stats.scheduled}</span>
        </div>
      </div>

      {/* Search */}
      <div className="tc-search">
        <span className="icon"><Search size={14} /></span>
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={tr('Search flows by name, namespace or description…')}
        />
      </div>

      {/* Table */}
      {!loaded && flows.length === 0 ? <SkTable cols={7} /> : filtered.length === 0 ? (
        <div className="tc-card">
          <div className="tc-empty">
            {search ? tr('// no flow matches "{0}"', search) : <>
              <p style={{ margin: 0 }}>{tr('No flow yet. A flow chains steps — call a service, run a script, transform data — and runs them on demand or on a schedule.')}</p>
              {canEdit && <button className="tc-btn" style={{ margin: '14px auto 0' }} onClick={() => setShowCreate(true)}><Plus size={13} />{tr('Create your first flow')}</button>}
            </>}
          </div>
        </div>
      ) : (
        <div className="tc-card tc-table-scroll">
          <table className="tc-table">
            <thead>
              <tr>
                <th>{tr('Flow')}</th>
                <th>{tr('Branch')}</th>
                <th>{tr('Worker')}</th>
                <th>{tr('Last Execution')}</th>
                <th>{tr('Duration')}</th>
                <th>{tr('Triggers')}</th>
                <th style={{ textAlign: 'right' }}>{tr('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              <LazyRows colSpan={7} resetKey={[search, collapsedNamespaces.size]} rows={namespaceKeys.flatMap(ns => {
                const isCollapsed = collapsedNamespaces.has(ns);
                const nsFlows = groupedFlows[ns];
                const header = (
                  <tr
                    key={`__ns_${ns}`}
                    className="tc-ns-header"
                    onClick={() => toggleNamespace(ns)}
                    style={{ cursor: 'pointer', background: 'var(--surface-2)' }}
                  >
                    <td colSpan={7} style={{ padding: '8px 14px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                        {isCollapsed ? <ChevronRight size={13} style={{ color: 'var(--text-3)' }} /> : <ChevronDown size={13} style={{ color: 'var(--text-3)' }} />}
                        <span style={{ color: 'var(--accent-text)' }}>[{ns}]</span>
                        <span style={{ color: 'var(--text-3)' }}>{trx('{0} flow', nsFlows.length)}{nsFlows.length !== 1 ? 's' : ''}</span>
                      </div>
                    </td>
                  </tr>
                );
                if (isCollapsed) return [header];
                const rows = nsFlows.flatMap(flow => {
                // May the user run this flow's own worker? (server is always ok)
                const flowWorker = flow.workerId ? serverWorkers.find(w => w._id === flow.workerId) : null;
                const canRun = !flow.workerId || (!!flowWorker && canUseWorker(flowWorker, role, login));
                const variants = flow.variants || [];
                const mainRow = (
                  <tr key={flow.id} onClick={() => navigate(`/flows/${flow.id}?tab=executions`)} onContextMenu={e => rowMenu.open(e, flowItems(flow, canRun), flow.name)}>
                    <td>
                      <div className="tc-flow-cell">
                        <span className="tc-flow-icon"><FlowIcon size={15} /></span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          {renamingId === flow.id ? (
                            <input
                              autoFocus
                              value={renameValue}
                              onChange={e => setRenameValue(e.target.value)}
                              onBlur={() => commitRename(flow.id)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') commitRename(flow.id);
                                if (e.key === 'Escape') setRenamingId(null);
                              }}
                              onClick={e => e.stopPropagation()}
                              style={{ background: 'var(--surface-2)', border: '1px solid var(--accent)', borderRadius: 4, color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 13, padding: '2px 6px', width: '100%' }}
                            />
                          ) : (
                            <Link className="tc-flow-name" to={`/flows/${flow.id}?tab=executions`} onClick={e => e.stopPropagation()}>{flow.name}</Link>
                          )}
                          <div className="tc-flow-ns">
                            {renamingNsId === flow.id ? (
                              <input
                                autoFocus
                                value={renameNsValue}
                                onChange={e => setRenameNsValue(e.target.value)}
                                onBlur={() => commitRenameNs(flow.id)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') commitRenameNs(flow.id);
                                  if (e.key === 'Escape') setRenamingNsId(null);
                                }}
                                onClick={e => e.stopPropagation()}
                                style={{ background: 'var(--surface-2)', border: '1px solid var(--accent)', borderRadius: 3, color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 11, padding: '1px 4px', width: 140 }}
                              />
                            ) : (
                              <span
                                onClick={e => e.stopPropagation()}
                                onDoubleClick={canEditFlow(flow) ? e => { e.stopPropagation(); startRenameNs(flow); } : undefined}
                                title={canEditFlow(flow) ? tr('Double-click to rename namespace') : undefined}
                                style={{ cursor: canEditFlow(flow) ? 'text' : undefined }}
                              >
                                {flow.namespace}
                              </span>
                            )}
                            {' · '}
                            {renamingOwnerId === flow.id ? (
                              <select
                                autoFocus
                                value={flow.owner || ''}
                                onClick={e => e.stopPropagation()}
                                onChange={e => {
                                  const newOwner = e.target.value;
                                  if (newOwner && newOwner !== flow.owner) updateFlow(flow.id, { owner: newOwner });
                                  setRenamingOwnerId(null);
                                }}
                                onBlur={() => setRenamingOwnerId(null)}
                                style={{ background: 'var(--surface-2)', border: '1px solid var(--accent)', borderRadius: 3, color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 11, padding: '1px 4px' }}
                              >
                                {users.filter(u => u.role !== 'viewer').map(u => (
                                  <option key={u._id} value={u.login}>{u.login} ({u.role})</option>
                                ))}
                              </select>
                            ) : (
                              <span
                                onClick={e => e.stopPropagation()}
                                onDoubleClick={isAdmin ? e => { e.stopPropagation(); setRenamingOwnerId(flow.id); } : undefined}
                                title={isAdmin ? tr('Double-click to change owner') : undefined}
                                style={{ cursor: isAdmin ? 'pointer' : undefined, color: 'var(--text-3)' }}
                              >
                                {trx('by {0}', flow.owner || '—')}
                              </span>
                            )}
                          </div>
                          {flow.description && <div className="tc-flow-desc" title={flow.description}>{flow.description}</div>}
                        </div>
                      </div>
                    </td>

                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 3 }} title={tr('Active git branch')}>
                        <GitBranch size={12} style={{ color: 'var(--text-3)' }} />
                        {canEditFlow(flow) ? (
                          <BranchSelect
                            flowId={flow.id}
                            activeBranch={flow.activeBranch}
                            onChanged={() => loadAll()}
                            style={{
                              height: 26, padding: '0 6px', borderRadius: 5,
                              background: 'var(--bg-2)', color: 'var(--text)',
                              border: '1px solid var(--border)', fontSize: 11,
                              fontFamily: 'var(--font-mono)', cursor: 'pointer', maxWidth: 130,
                            }}
                          />
                        ) : (
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--accent-text)' }}>{flow.activeBranch || 'main'}</span>
                        )}
                      </div>
                    </td>

                    <td>
                      {canEditFlow(flow)
                        ? <WorkerSelect value={flow.workerId} workers={serverWorkers} label={tr('Run this flow on')} onChange={workerId => updateFlow(flow.id, { workerId })} />
                        : <span className="tc-duration" style={{ color: 'var(--text-3)' }}>{workerName(serverWorkers, flow.workerId)}</span>}
                    </td>

                    {(() => {
                      const le = lastExecOf(flow);
                      const sched = scheduleFor(flow);
                      return (
                        <>
                          <td>
                            {le ? (
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                                <StatusBadge status={le.status} />
                                <span className="tc-reltime">{formatRelativeTime(le.startTime)}</span>
                              </div>
                            ) : (
                              <span className="tc-dash">—</span>
                            )}
                          </td>
                          <td>
                            <span className="tc-duration">{formatDuration(le?.duration ?? null)}</span>
                          </td>
                          <td onClick={e => e.stopPropagation()}>
                            <TriggerCell cron={sched} others={(flow.triggers?.api ?? 0) + (flow.triggers?.event ?? 0)}
                              onOpen={isAdmin && canEditFlow(flow) ? () => setScheduleFlow(flow) : undefined} />
                          </td>
                        </>
                      );
                    })()}

                    <td onClick={e => e.stopPropagation()}>
                      <div className="tc-row-actions">
                        {!isViewer && canRun && (
                          <button
                            className="tc-icon-btn"
                            onClick={e => handleExecute(flow.id, e)}
                            disabled={runningIds.has(flow.id)}
                            title={tr('Execute flow')}
                            aria-label={tr('Run {0}', flow.name)}
                          >
                            {runningIds.has(flow.id) ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                          </button>
                        )}
                        {canEditFlow(flow) && (
                          <button
                            className="tc-icon-btn"
                            onClick={e => { e.stopPropagation(); navigate(`/flows/${flow.id}?tab=edit`); }}
                            title={tr('Edit flow')}
                            aria-label={tr('Edit {0}', flow.name)}
                          >
                            <Pencil size={14} />
                          </button>
                        )}
                        <button className="tc-icon-btn" onClick={e => rowMenu.openBelow(e, flowItems(flow, canRun), flow.name)}
                          title={tr('More actions')} aria-label={tr('More actions on {0}', flow.name)} aria-haspopup="menu">
                          <MoreHorizontal size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
                const subRows = [
                  ...variants.map(variant => {
                    const runKey = `${flow.id}:${variant.id}`;
                    const editable = canEditFlow(flow);
                    const subLabel = `${flow.name} · ${workerName(serverWorkers, variant.workerId)} · ${variant.branch}`;
                    const vWorker = variant.workerId ? serverWorkers.find(w => w._id === variant.workerId) : null;
                    const vCanRun = !variant.workerId || (!!vWorker && canUseWorker(vWorker, role, login));
                    const le = lastExecFor(flow.id, variant.workerId || '', variant.branch || 'main');
                    const sched = scheduleFor(flow, variant.id);
                    return (
                      <tr key={runKey} onClick={e => e.stopPropagation()} style={{ cursor: 'default' }}
                        onContextMenu={e => rowMenu.open(e, variantItems(flow, variant, vCanRun), subLabel)}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 30 }}>
                            <CornerDownRight size={13} style={{ color: 'var(--text-3)' }} />
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-3)' }}>{tr('run configuration')}</span>
                          </div>
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 3 }} title={tr('Branch of this configuration')}>
                            <GitBranch size={12} style={{ color: 'var(--text-3)' }} />
                            {editable ? (
                              <BranchSelect
                                flowId={flow.id}
                                activeBranch={variant.branch}
                                onSelect={b => patchVariant(flow, variant.id, { branch: b })}
                                style={{
                                  height: 26, padding: '0 6px', borderRadius: 5,
                                  background: 'var(--bg-2)', color: 'var(--text)',
                                  border: '1px solid var(--border)', fontSize: 11,
                                  fontFamily: 'var(--font-mono)', cursor: 'pointer', maxWidth: 130,
                                }}
                              />
                            ) : (
                              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--accent-text)' }}>{variant.branch}</span>
                            )}
                          </div>
                        </td>
                        <td>
                          {editable
                            ? <WorkerSelect value={variant.workerId} workers={serverWorkers} label={tr('Worker of this configuration')} onChange={workerId => patchVariant(flow, variant.id, { workerId })} />
                            : <span className="tc-duration" style={{ color: 'var(--text-3)' }}>{workerName(serverWorkers, variant.workerId)}</span>}
                        </td>
                        <td>
                          {le ? (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                              <StatusBadge status={le.status} />
                              <span className="tc-reltime">{formatRelativeTime(le.startTime)}</span>
                            </div>
                          ) : (
                            <span className="tc-dash">—</span>
                          )}
                        </td>
                        <td>
                          <span className="tc-duration">{formatDuration(le?.duration ?? null)}</span>
                        </td>
                        <td>
                          <TriggerCell cron={sched} others={0} onOpen={isAdmin && editable ? () => setScheduleVariant({ flow, variant }) : undefined} />
                        </td>
                        <td onClick={e => e.stopPropagation()}>
                          <div className="tc-row-actions">
                            {!isViewer && vCanRun && (
                              <button
                                className="tc-icon-btn"
                                disabled={runningIds.has(runKey)}
                                onClick={e => { e.stopPropagation(); executeVariant(flow, variant); }}
                                title={tr('Run this configuration')}
                              >
                                {runningIds.has(runKey) ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                              </button>
                            )}
                            <button className="tc-icon-btn" onClick={e => rowMenu.openBelow(e, variantItems(flow, variant, vCanRun), subLabel)}
                              title={tr('More actions')} aria-label={tr('More actions on {0}', subLabel)} aria-haspopup="menu">
                              <MoreHorizontal size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }),
                ].filter(Boolean);
                return [mainRow, ...subRows];
                });
                return [header, ...rows];
              })} />
            </tbody>
          </table>
        </div>
      )}

      {showCreate && <CreateFlowModal onClose={() => setShowCreate(false)} onCreate={handleCreate} />}
      {scheduleFlow && (
        <ScheduleModal
          flow={scheduleFlow}
          onClose={() => setScheduleFlow(null)}
          onSaved={loadAll}
        />
      )}
      {scheduleVariant && (
        <ScheduleModal
          flow={scheduleVariant.flow}
          variant={scheduleVariant.variant}
          onClose={() => setScheduleVariant(null)}
          onSaved={loadAll}
        />
      )}
    </div>
  );
};

export default FlowsList;
