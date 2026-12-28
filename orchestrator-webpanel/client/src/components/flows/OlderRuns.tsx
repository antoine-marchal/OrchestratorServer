import React, { useEffect, useRef } from 'react';
import { tr, trx, locale } from '../../i18n';
import type { RunHistory } from '../../hooks/useRunHistory';

/**
 * End of a run list that is not entirely loaded. Older runs load when it scrolls
 * into view, except with `partial` filters: those only look at the loaded runs, so
 * the row says how many that is and searching further is the user's choice.
 */
export const OlderRuns: React.FC<{ history: RunHistory; partial: boolean }> = ({ history, partial }) => {
  const { hasOlder, loaded, total, loading, error, loadOlder } = history;
  const ref = useRef<HTMLDivElement>(null);
  const load = useRef(loadOlder);
  load.current = loadOlder;
  useEffect(() => {
    const el = ref.current;
    if (!el || !hasOlder || partial) return;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) void load.current(); }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasOlder, partial, loaded]);

  if (!hasOlder) return null;
  const n = loaded.toLocaleString(locale);
  const all = (total ?? 0).toLocaleString(locale);
  return (
    <div ref={ref} className="tc-older-runs" aria-live="polite">
      <span>{partial ? trx('These filters looked at {0} of {1} runs', n, all) : trx('{0} of {1} runs loaded', n, all)}</span>
      <button type="button" className={partial ? 'tc-btn' : 'tc-btn ghost'} disabled={loading} onClick={() => void loadOlder(partial ? 500 : 100)}>
        {loading ? tr('Loading…') : partial ? tr('Search older runs') : tr('Load older runs')}
      </button>
      {error && <span role="alert" style={{ color: 'var(--err)' }}>{error}</span>}
    </div>
  );
};
