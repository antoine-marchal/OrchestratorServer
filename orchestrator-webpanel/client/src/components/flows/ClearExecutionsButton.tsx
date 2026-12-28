import { tr } from '../../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';

interface ExecRow { id: string; status: any; triggeredUser?: string | null }

/**
 * One "clear" control for execution lists.
 *
 * - Filters active → deletes only the rows shown under them ("Clear 12 filtered"),
 *   minus the ones the user may not delete (running, or not theirs for operators).
 * - No filter → admins keep "Clear history" (every execution on the server, older
 *   pages included); other roles see nothing, as before.
 *
 * Two-step: first click arms, second click (within 3 s) deletes.
 */
export function ClearExecutionsButton<T extends ExecRow>({ shown, filtered, isAdmin, canDelete, onClearAll, onDeleted, style }: {
  shown: T[];
  filtered: boolean;
  isAdmin: boolean;
  canDelete: (exec: T) => boolean;
  onClearAll: () => void | Promise<void>;
  onDeleted?: (ids: string[]) => void;
  style?: React.CSSProperties;
}) {
  const deleteExecutions = useFlowLibraryStore(s => s.deleteExecutions);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { clearTimeout(armTimer.current); clearTimeout(noteTimer.current); }, []);

  // Disarm when the target set changes under the user (filter edited while armed).
  const targets = filtered ? shown.filter(canDelete) : [];
  const targetKey = filtered ? targets.length : -1;
  useEffect(() => { setArmed(false); }, [targetKey, filtered]);

  if (!filtered && !isAdmin) return null;
  if (filtered && !targets.length && !shown.length && !note && !busy) return null;

  const blocked = filtered ? shown.length - targets.length : 0;
  const flash = (msg: string) => {
    setNote(msg);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 4000);
  };

  const run = async () => {
    setBusy(true);
    try {
      if (filtered) {
        const r = await deleteExecutions(targets.map(t => t.id));
        onDeleted?.(r.deletedIds);
        const skipped = r.skipped.running + r.skipped.forbidden;
        flash(tr('{0} deleted{1}', r.deleted, skipped ? tr(' · {0} skipped', skipped) : ''));
      } else {
        await onClearAll();
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : tr('Delete failed'));
    } finally {
      setBusy(false);
      setArmed(false);
    }
  };

  const onClick = () => {
    if (busy) return;
    if (!armed) {
      setArmed(true);
      clearTimeout(armTimer.current);
      armTimer.current = setTimeout(() => setArmed(false), 3000);
      return;
    }
    clearTimeout(armTimer.current);
    void run();
  };

  const n = targets.length;
  const label = note
    ? note
    : armed
      ? (filtered ? tr('Delete {0} execution{1}?', n, n > 1 ? 's' : '') : tr('Delete all history?'))
      : (filtered ? tr('Clear {0} filtered', n) : tr('Clear history'));
  const title = filtered
    ? tr('Delete the {0} execution{1} matching the current filters{2}. Click twice to confirm.', n, n > 1 ? 's' : '', blocked ? tr(' ({0} running or not yours are kept)', blocked) : '')
    : tr('Delete every execution of this list, older pages included. Click twice to confirm.');

  return (
    <button
      type="button"
      className={`tc-btn${armed ? ' danger' : ''}`}
      onClick={onClick}
      disabled={busy || (filtered ? n === 0 : shown.length === 0)}
      title={title}
      aria-live="polite"
      style={{ whiteSpace: 'nowrap', ...style }}
    >
      <Trash2 size={13} />
      {busy ? tr('Deleting…') : label}
    </button>
  );
}
