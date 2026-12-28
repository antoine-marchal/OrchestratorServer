/* ──────────────────────────────────────────────────────────────────────────
   Lazy tables: render rows 100 at a time as the user scrolls.

   const lazy = useLazyRows(filtered, filters);   // back to 100 when filters change
   {lazy.shown.map(row => <tr …/>)}
   <LoadMoreRow colSpan={7} {...lazy} />           // last row: loads the next block
                                                      when it scrolls into view
   ────────────────────────────────────────────────────────────────────────── */
import { trx } from '../../i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';

export const LAZY_STEP = 100;

export function useLazyRows<T>(rows: T[], resetKey: unknown, step = LAZY_STEP) {
  const [n, setN] = useState(step);
  const key = JSON.stringify(resetKey ?? null);
  useEffect(() => setN(step), [key, step]);
  const more = useCallback(() => setN(x => x + step), [step]);
  return { shown: rows.length > n ? rows.slice(0, n) : rows, total: rows.length, hasMore: rows.length > n, more };
}

export function LoadMoreRow({ colSpan, shown, total, hasMore, more }: {
  colSpan: number; shown: unknown[]; total: number; hasMore: boolean; more: () => void;
}) {
  const ref = useRef<HTMLTableRowElement>(null);
  const moreRef = useRef(more);
  moreRef.current = more;
  useEffect(() => {
    const el = ref.current;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) moreRef.current(); }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, shown.length]);
  if (total <= LAZY_STEP) return null;
  return (
    <tr ref={ref} className="tc-more-row" aria-live="polite" onClick={e => e.stopPropagation()}>
      <td colSpan={colSpan}>
        {hasMore
          ? <button type="button" className="tc-btn ghost" onClick={more}>{trx('Showing {0} of {1} · load {2} more', shown.length, total, Math.min(LAZY_STEP, total - shown.length))}</button>
          : <span>{trx('All {0} rows', total)}</span>}
      </td>
    </tr>
  );
}

/** Already-built rows (e.g. grouped rows with headers) rendered 100 at a time. */
export function LazyRows({ rows, colSpan, resetKey }: { rows: React.ReactNode[]; colSpan: number; resetKey?: unknown }) {
  const lazy = useLazyRows(rows, resetKey);
  return <>{lazy.shown}<LoadMoreRow colSpan={colSpan} {...lazy} /></>;
}
