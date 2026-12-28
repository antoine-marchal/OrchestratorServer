import { tr } from '../../i18n';
import React from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';

// Colours a program prints for a terminal.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;

// Last run of this node, docked under the code so a test run never needs a
// trip back to the graph.
export const NodeRunOutput: React.FC<{ running: boolean; status?: string; error?: string; output?: any; executionTime?: number }> = ({ running, status, error, output, executionTime }) => {
  if (!running && status === undefined && output === undefined) return null;
  const failed = status === 'failed';
  const text = failed
    ? (error || tr('The node failed. Open the console for details.'))
    : output === undefined ? ''
    : typeof output === 'object' && output !== null && 'output' in output
      ? (typeof output.output === 'string' ? output.output : JSON.stringify(output.output, null, 2))
      : (typeof output === 'string' ? output : JSON.stringify(output, null, 2));
  const caption = running ? 'running…' : failed ? 'failed' : 'output';
  return (
    <div className="shrink-0 flex flex-col" style={{ maxHeight: '32%', minHeight: 72, borderTop: '1px solid var(--border)', background: 'var(--bg-2)' }}>
      <div className="flex items-center gap-1.5 px-3 py-1.5 shrink-0" style={{ fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: '0.04em', color: failed ? 'var(--err)' : 'var(--text-3)' }}>
        {running ? <Loader2 size={11} className="animate-spin" /> : failed ? <AlertCircle size={11} /> : null}
        <span><span style={{ color: 'var(--text-mute)' }}>// </span>{caption}{!running && executionTime !== undefined ? ` · ${(executionTime / 1000).toFixed(1)} s` : ''}</span>
      </div>
      {!running && (
        <pre
          role={failed ? 'alert' : undefined}
          className="flex-1 overflow-auto px-3 pb-2 m-0 whitespace-pre-wrap"
          style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, lineHeight: 1.5, color: failed ? 'var(--err)' : 'var(--text-2)' }}
        >{String(text).replace(ANSI, '')}</pre>
      )}
    </div>
  );
};
