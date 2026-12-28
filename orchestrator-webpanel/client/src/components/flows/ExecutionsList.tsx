import { SkTable } from '../Skeleton';
import { ErrorBox, TagTitle } from '../Shell';
import { tr, trx, locale } from '../../i18n';
import { ExecutionFilesButton } from './ExecutionFilesButton';
import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, RefreshCw, Trash2, Eye, RotateCcw, GitBranch } from 'lucide-react';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import { ClearExecutionsButton } from './ClearExecutionsButton';
import StatusBadge from './StatusBadge';
import ExecIdCell from './ExecIdCell';
import ExecutionsChart from './ExecutionsChart';
import type { ExecutionStatus } from '../../types/flows';
import { useAuth } from '../../hooks/useAuth';
import { runPath, runTarget, useRunActions } from '../../hooks/useRunActions';
import { useStored } from '../../hooks/useStored';
import { useContextMenu } from '../ContextMenu';
import { executionColumns, useFilters, applyFilters, FilterHeader, ActiveFilters, looksLikeIp } from '../filters/columnFilters';
import type { FlowExecution } from '../../types/flows';
import { LoadMoreRow, useLazyRows } from '../filters/lazyRows';
import { useRunHistory } from '../../hooks/useRunHistory';
import { OlderRuns } from './OlderRuns';

const COLS = executionColumns<FlowExecution>();
const COL_LIST = [COLS.id, COLS.flow, COLS.status, COLS.worker, COLS.branch, COLS.trigger, COLS.by, COLS.started, COLS.duration];

function formatDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '—';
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

const ALL_STATUSES: ExecutionStatus[] = ['RUNNING', 'SUCCESS', 'FAILED', 'KILLED', 'QUEUED'];
const CHIP_LABELS: Record<string, string> = {
  ALL: tr('All'), RUNNING: tr('Running'), SUCCESS: tr('Success'),
  FAILED: tr('Failed'), KILLED: tr('Killed'), QUEUED: tr('Queued'),
};

const ExecutionsList: React.FC = () => {
  const navigate = useNavigate();
  const { executions, clearExecutions, syncBackendExecutions } = useFlowLibraryStore();
  const { isAdmin } = useAuth();
  const runs = useRunActions(() => void history.refresh());
  const menu = useContextMenu();

  const [search, setSearch] = useStored('orchestrator_executions_search', '');
  const { filters, setFilter, clearAll } = useFilters('orchestrator_filters_executions');
  // A link to one status replaces the filters kept from the last visit.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const status = params.get('status');
    if (!status) return;
    clearAll(); setSearch('');
    setFilter('status', { kind: 'facet', values: [status] });
    setParams({}, { replace: true });
  }, [params]);
  const statusSel = filters.status?.kind === 'facet' ? filters.status.values : [];
  const statusFilter: ExecutionStatus | 'ALL' | 'MIXED' = statusSel.length === 0 ? 'ALL' : statusSel.length === 1 ? statusSel[0] as ExecutionStatus : 'MIXED';
  const setStatusFilter = (s: ExecutionStatus | 'ALL') => setFilter('status', s === 'ALL' ? undefined : { kind: 'facet', values: [s] });
  const history = useRunHistory({ statuses: statusSel });
  // Every other filter only sees the runs already loaded.
  const partial = !!search || Object.keys(filters).some(k => k !== 'status');
  const [, setTick] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setTick(n => n + 1), 3000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    syncBackendExecutions();
    const t = setInterval(syncBackendExecutions, 5000);
    return () => clearInterval(t);
  }, [syncBackendExecutions]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([syncBackendExecutions(), history.refresh()]);
    } finally {
      setIsRefreshing(false);
      setTick(n => n + 1);
    }
  };

  const searched = executions.filter(e => {
    const matchSearch = !search ||
      (e.displayName || '').toLowerCase().includes(search.toLowerCase()) ||
      e.flowName.toLowerCase().includes(search.toLowerCase()) ||
      e.namespace.toLowerCase().includes(search.toLowerCase()) ||
      e.id.toLowerCase().includes(search.toLowerCase());
    return matchSearch;
  });
  const filtered = applyFilters(searched, COL_LIST, filters);
  const fh = { rows: searched, cols: COL_LIST, filters, setFilter };
  const lazy = useLazyRows(filtered, [search, filters]);

  // Counts come from the server: the list only holds the pages loaded so far.
  const { counts } = history;
  const countOf = (s: ExecutionStatus | 'ALL') => counts ? (s === 'ALL' ? counts.total : counts.byStatus[s] ?? 0).toLocaleString(locale) : '…';
  const matching = partial || history.total === null ? filtered.length : Math.max(history.total, filtered.length);
  const older = !partial && history.hasOlder;
  const loadMore = () => {
    if (lazy.hasMore) lazy.more();
    else void history.loadOlder().then(added => { if (added) lazy.more(); });
  };
  const waiting = filtered.length === 0 && (counts ? older || history.loading : !history.error);

  return (
    <div className="tc-page">
      {menu.element}
      {/* Page header */}
      <div className="tc-page-header">
        <div className="tc-page-title">
          <TagTitle>{tr('Executions')}</TagTitle>
          <span className="subtitle">
            {trx('{0} total', <span className="num">{countOf('ALL')}</span>)}
          </span>
        </div>
        <div className="tc-toolbar">
          <ClearExecutionsButton
            shown={filtered}
            filtered={!!search || Object.keys(filters).length > 0}
            isAdmin={isAdmin}
            canDelete={runs.canDelete}
            onClearAll={async () => { await clearExecutions(); await history.refresh(); }}
            onDeleted={() => void history.refresh()}
          />
          <button
            className="tc-btn ghost"
            onClick={handleRefresh}
            disabled={isRefreshing}
            title={tr('Refresh executions')}
          >
            <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Filter chips */}
      <div className="tc-chips">
        {(['ALL', ...ALL_STATUSES] as const).map(s => (
          <button
            key={s}
            className={`tc-chip${statusFilter === s ? ' active' : ''}`}
            onClick={() => setStatusFilter(s)}
          >
            {CHIP_LABELS[s]}
            <span className="count">{countOf(s)}</span>
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="tc-search">
        <span className="icon"><Search size={14} /></span>
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={tr('Search by execution ID, flow name, namespace…')}
        />
      </div>

      <ActiveFilters cols={COL_LIST} filters={filters} setFilter={setFilter} clearAll={clearAll} total={partial ? searched.length : counts?.total ?? searched.length} shown={matching} />
      {history.error && <div style={{ marginBottom: 12 }}><ErrorBox error={tr('The run history could not be loaded: {0}', history.error)} onRetry={() => void history.refresh()} /></div>}

      {/* Chart for current filter */}
      {filtered.length > 0 && <ExecutionsChart executions={filtered}
        note={history.hasOlder ? tr('{0} of {1} runs loaded', history.loaded.toLocaleString(locale), (history.total ?? 0).toLocaleString(locale)) : undefined} />}

      {/* Table */}
      {waiting ? <SkTable cols={9} /> : filtered.length === 0 ? (
        <div className="tc-card">
          <div className="tc-empty">
            {search || Object.keys(filters).length > 0 ? <>{trx('// no execution matches the filters · {0}', <button className="tc-filter-link" onClick={() => { clearAll(); setSearch(''); }}>{tr('clear filters')}</button>)}</> : tr('// no execution yet')}
          </div>
        </div>
      ) : (
        <div className="tc-card">
          <div className="tc-table-scroll">
            <table className="tc-table">
              <thead>
                <tr>
                  <th><FilterHeader col={COLS.id} {...fh} /></th>
                  <th><FilterHeader col={COLS.flow} {...fh} /></th>
                  <th><FilterHeader col={COLS.status} {...fh} /></th>
                  <th><FilterHeader col={COLS.worker} {...fh} /></th>
                  <th><FilterHeader col={COLS.branch} {...fh} /></th>
                  <th><FilterHeader col={COLS.trigger} {...fh} /></th>
                  <th><FilterHeader col={COLS.by} {...fh} /></th>
                  <th><FilterHeader col={COLS.started} {...fh} /></th>
                  <th><FilterHeader col={COLS.duration} {...fh} /></th>
                  <th style={{ textAlign: 'right' }}>{tr('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {lazy.shown.map(exec => {
                  return (
                    <tr
                      key={exec.id}
                      onClick={() => navigate(runPath(exec))}
                      onContextMenu={e => menu.open(e, runs.items(exec), exec.flowName)}
                    >
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <ExecIdCell id={exec.id} />
                          {exec.displayName && (
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-3)' }}>
                              {exec.displayName}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="tc-flow-name">{exec.flowName}</div>
                        <div className="tc-flow-ns">{exec.namespace}</div>
                      </td>
                      <td><StatusBadge status={exec.status} /></td>
                      <td>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: exec.workerName ? 'var(--text-2)' : 'var(--text-3)' }}>
                          {exec.workerName || tr('server')}
                        </span>
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontFamily: 'var(--font-mono)', fontSize: 11, color: exec.branch ? 'var(--accent)' : 'var(--text-3)' }}>
                          {exec.branch ? <><GitBranch size={11} />{exec.branch}</> : '—'}
                        </span>
                      </td>
                      <td>
                        <span className="tc-trigger">{exec.triggeredBy}</span>
                      </td>
                      <td>
                        {exec.triggeredUser
                          ? <span className={looksLikeIp(exec.triggeredUser) ? 'tc-by-ip' : 'tc-by-user'}>{exec.triggeredUser}</span>
                          : <span className="tc-dash">—</span>}
                      </td>
                      <td>
                        <span className="tc-reltime">{formatRelative(exec.startTime)}</span>
                      </td>
                      <td>
                        <span className="tc-duration">{formatDuration(exec.duration)}</span>
                      </td>
                      <td onClick={e => e.stopPropagation()}>
                        <div className="tc-row-actions">
                          <ExecutionFilesButton exec={exec} canDelete={runs.canDelete(exec)} />
                          <button className="tc-icon-btn" onClick={() => navigate(runPath(exec))} title={tr('View execution')} aria-label={tr('View execution')}>
                            <Eye size={14} />
                          </button>
                          {runs.canKill(exec) && (
                            <button className="tc-icon-btn danger" onClick={() => runs.kill(exec.id)} title={tr('Kill execution')}>
                              <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}>{tr('Kill')}</span>
                            </button>
                          )}
                          {runs.canRerun(exec) && (
                            <button className="tc-icon-btn" onClick={() => runs.rerun(exec)} disabled={runs.rerunningId === exec.id}
                              title={tr('Re-run on {0}', runTarget(exec))} aria-label={tr('Re-run on {0}', runTarget(exec))}>
                              <RotateCcw size={14} className={runs.rerunningId === exec.id ? 'animate-spin' : ''} />
                            </button>
                          )}
                          {runs.canDelete(exec) && (
                            <button className="tc-icon-btn danger" onClick={() => runs.remove(exec)} title={tr('Delete execution')} aria-label={tr('Delete execution')}>
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                <LoadMoreRow colSpan={COL_LIST.length + 1} shown={lazy.shown} total={matching} hasMore={lazy.hasMore || older} more={loadMore} />
              </tbody>
            </table>
          </div>
        </div>
      )}
      {partial && <OlderRuns history={history} partial />}
    </div>
  );
};

export default ExecutionsList;
