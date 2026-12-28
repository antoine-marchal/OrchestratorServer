import { useCallback, useEffect, useRef, useState } from 'react';
import { executionsApi } from '../api';
import type { ExecutionCounts } from '../api/executionsApi';
import { useFlowLibraryStore } from '../store/flowLibraryStore';
import { tr } from '../i18n';

/**
 * The whole run history of the server, for a list that loads it page by page:
 * exact counts, and older runs on demand. `statuses` narrows both, so choosing
 * "Failed" brings the failed runs themselves, however old they are.
 */
export function useRunHistory({ flowId, statuses }: { flowId?: string; statuses: string[] }) {
  const executions = useFlowLibraryStore(s => s.executions);
  const loadOlderExecutions = useFlowLibraryStore(s => s.loadOlderExecutions);
  const [counts, setCounts] = useState<ExecutionCounts | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try { setCounts(await executionsApi.stats(flowId)); setError(null); }
    catch (err) { setError(err instanceof Error ? err.message : tr('Unknown error')); }
  }, [flowId]);

  useEffect(() => {
    setCounts(null);
    void refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  // Where the next page starts, per selection: each one goes back in time on its own.
  const key = `${flowId ?? ''}|${[...statuses].sort().join(',')}`;
  const cursors = useRef(new Map<string, string | null>());
  const busy = useRef(false);

  const loaded = executions.filter(e => (!flowId || e.flowId === flowId) && (!statuses.length || statuses.includes(e.status))).length;
  const total = counts ? (statuses.length ? statuses.reduce((n, s) => n + (counts.byStatus[s] ?? 0), 0) : counts.total) : null;
  const hasOlder = total !== null && total > loaded && cursors.current.get(key) !== null;

  /** Resolves to true when it brought runs that were not loaded yet. */
  const loadOlder = useCallback(async (limit = 100): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setLoading(true);
    try {
      // The first pages may hold only runs the live sync already brought: go on until something is new.
      for (;;) {
        const { added, next } = await loadOlderExecutions({ flowId, statuses, before: cursors.current.get(key) ?? undefined, limit });
        cursors.current.set(key, next);
        if (added || next === null) return added > 0;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Unknown error'));
      return false;
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [key, loadOlderExecutions]);

  // Nothing to show yet, or a status was chosen and few of its runs are loaded: get the first page right away.
  useEffect(() => {
    if (hasOlder && (statuses.length ? loaded < 100 : loaded === 0) && !cursors.current.has(key)) void loadOlder();
  }, [key, hasOlder, loaded, loadOlder]);

  return { counts, total, loaded, hasOlder, loading, error, loadOlder, refresh };
}

export type RunHistory = ReturnType<typeof useRunHistory>;
