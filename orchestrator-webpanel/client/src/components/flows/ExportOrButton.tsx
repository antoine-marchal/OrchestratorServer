import { tr } from '../../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import type { OrchestratorFlow } from '../../types/flows';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import { exportOrFile, artifactTotals, embeddedSize, IMPORT_BODY_LIMIT, type ExportProgress } from '../../utils/orFile';
import { formatBytes } from './artifactUpload';

// "Export .or" with a choice when the flow has artifacts: the flow alone, or
// the flow with its artifact files embedded so the file imports anywhere.
// Without artifacts it exports straight away.
export const ExportOrButton: React.FC<{ flow: OrchestratorFlow; className?: string; style?: React.CSSProperties }> = ({ flow, className = 'tc-icon-btn', style }) => {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const { count, bytes } = artifactTotals(flow);
  const tooBig = embeddedSize(bytes) > IMPORT_BODY_LIMIT;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  const run = async (includeArtifacts: boolean) => {
    setError(null);
    try {
      if (includeArtifacts) setProgress({ done: 0, total: count });
      await exportOrFile(flow, useFlowLibraryStore.getState().flows, { includeArtifacts, onProgress: setProgress });
      setOpen(false);
    } catch (e: any) {
      setError(tr('Export failed: {0}', e?.message || e));
    } finally {
      setProgress(null);
    }
  };

  const busy = !!progress;
  return (
    <div ref={wrap} className="relative" style={{ display: 'inline-flex' }} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={className}
        style={style}
        title={tr('Export .or file')}
        aria-label={tr('Export .or file')}
        aria-haspopup={count ? 'menu' : undefined}
        aria-expanded={count ? open : undefined}
        disabled={busy}
        onClick={() => (count ? setOpen((o) => !o) : void run(false))}
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
      </button>
      {open && (
        <div role="menu" aria-label={tr('Export .or')} className="tc-canvas-menu" style={{ position: 'absolute', top: '100%', right: 0, marginTop: 6, minWidth: 260 }}>
          <button type="button" role="menuitem" disabled={busy} onClick={() => run(false)}>
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', lineHeight: 1.3 }}>
              <span>{tr('Flow only')}</span>
              <span className="tc-menu-hint">{tr('artifacts as references — imports on this server')}</span>
            </span>
          </button>
          <button type="button" role="menuitem" disabled={busy} onClick={() => run(true)}>
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', lineHeight: 1.3 }}>
              <span>{tr('With artifacts embedded')}</span>
              <span className="tc-menu-hint">
                {busy
                  ? tr('reading {0} / {1}…', progress!.done, progress!.total)
                  : tr('{0} file{1} · {2} — imports anywhere', count, count > 1 ? 's' : '', formatBytes(bytes))}
              </span>
              {tooBig && !busy && <span className="tc-menu-hint" style={{ color: 'var(--warn)' }}>{tr('over the 100 MB import limit')}</span>}
            </span>
          </button>
          {error && <div role="alert" style={{ padding: '4px 10px 6px', fontSize: 11, color: 'var(--err)' }}>{error}</div>}
        </div>
      )}
    </div>
  );
};

export default ExportOrButton;
