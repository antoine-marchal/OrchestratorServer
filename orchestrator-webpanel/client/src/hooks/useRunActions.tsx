import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, ExternalLink, Eye, RotateCcw, StopCircle, Trash2 } from 'lucide-react';
import { tr } from '../i18n';
import { useFlowLibraryStore } from '../store/flowLibraryStore';
import type { FlowExecution } from '../types/flows';
import { useAuth } from './useAuth';
import { canUseWorker, useServerWorkers } from './useServerWorkers';
import { ask, copyText, toast } from '../components/feedback';
import type { ContextMenuItem } from '../components/ContextMenu';

export const runPath = (e: { flowId: string; id: string }) => `/flows/${e.flowId}?tab=executions&exec=${e.id}`;
export const openInNewTab = (path: string) => window.open(`${window.location.pathname}${window.location.search}#${path}`, '_blank', 'noopener');
/** Where a run executed: worker and branch. */
export const runTarget = (e: { workerName?: string; branch?: string }) => `${e.workerName || tr('Server')} · ${e.branch || 'main'}`;

/** What the user may do with a run, the same on every page that lists runs. */
export function useRunActions(onDeleted?: (id: string) => void) {
  const navigate = useNavigate();
  const { flows, killExecution, deleteExecution, executeFlow } = useFlowLibraryStore();
  const { canEdit, isAdmin, role, login } = useAuth();
  const { workers } = useServerWorkers();
  const [rerunningId, setRerunningId] = useState<string | null>(null);

  const active = (e: FlowExecution) => e.status === 'RUNNING' || e.status === 'QUEUED';

  const canRerun = (e: FlowExecution) => {
    if (!canEdit || active(e) || !flows.some(f => f.id === e.flowId)) return false;
    if (!e.workerId) return true;
    const w = workers.find(x => x._id === e.workerId);
    return !!w && canUseWorker(w, role, login);
  };

  // Admins delete any run; operators only the ones they started. Mirrors routes/executions.ts.
  const canDelete = useCallback((e: { status: string; triggeredUser?: string | null }) =>
    e.status !== 'RUNNING' && (isAdmin || (role === 'operator' && !!login && e.triggeredUser === login)), [isAdmin, role, login]);

  const rerun = async (e: FlowExecution) => {
    setRerunningId(e.id);
    try {
      const id = await executeFlow(e.flowId, 'manual', { workerId: e.workerId || '', branch: e.branch });
      navigate(runPath({ flowId: e.flowId, id }));
    } catch (err) { toast.err(err, tr('Execution failed')); }
    finally { setRerunningId(null); }
  };

  const remove = async (e: FlowExecution) => {
    if (!await ask({ title: tr('Delete this execution?'), body: tr('Its logs and its output files go with it. This cannot be undone.'), action: tr('Delete'), danger: true })) return;
    try { await deleteExecution(e.id); onDeleted?.(e.id); toast.ok(tr('Execution deleted')); }
    catch (err) { toast.err(err, tr('Delete failed')); }
  };

  const items = (e: FlowExecution): ContextMenuItem[] => [
    { label: tr('Open'), icon: Eye, onSelect: () => navigate(runPath(e)) },
    { label: tr('Open in a new tab'), icon: ExternalLink, onSelect: () => openInNewTab(runPath(e)) },
    'separator',
    ...(canRerun(e) ? [{ label: tr('Re-run on {0}', runTarget(e)), icon: RotateCcw, disabled: rerunningId === e.id, onSelect: () => void rerun(e) }] : []),
    ...(e.status === 'RUNNING' && canEdit ? [{ label: tr('Kill execution'), icon: StopCircle, danger: true, onSelect: () => void killExecution(e.id) }] : []),
    { label: tr('Copy execution id'), icon: Copy, onSelect: () => void copyText(e.id) },
    ...(canDelete(e) ? ['separator' as const, { label: tr('Delete execution'), icon: Trash2, danger: true, onSelect: () => void remove(e) }] : []),
  ];

  return { canRerun, canDelete, rerun, rerunningId, remove, items, kill: killExecution, canKill: (e: FlowExecution) => e.status === 'RUNNING' && canEdit };
}
