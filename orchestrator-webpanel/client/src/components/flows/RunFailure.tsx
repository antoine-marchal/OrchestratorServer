import React from 'react';
import { AlertCircle, Copy, ListFilter, Pencil } from 'lucide-react';
import { tr, trx } from '../../i18n';
import type { FlowExecution } from '../../types/flows';
import { failureReason } from '../../utils/failureReason';
import { copyText } from '../feedback';

/** Why a run failed and what to do about it, before any log is read. */
export const RunFailure: React.FC<{
  exec: FlowExecution;
  nodeName?: string;
  onOpenNode?: () => void;
  onOnlyLogs?: () => void;
}> = ({ exec, nodeName, onOpenNode, onOnlyLogs }) => {
  // The last error of the log: those of nodes set to continue come before it.
  const last = [...(exec.logs || [])].reverse().find(l => l.type === 'error');
  const errors = last ? (exec.logs || []).filter(l => l.type === 'error' && l.nodeId === last.nodeId).map(l => l.message).join('\n') : '';
  const reason = failureReason(exec.error, errors) || tr('The run ended without saying why.');
  return (
    <section className="tc-run-failure" aria-label={tr('Why it failed')}>
      <AlertCircle size={15} />
      <div className="what">
        <b>{nodeName ? trx('Failed at "{0}"', nodeName) : tr('This run failed')}</b>
        <p title={reason}>{reason}</p>
      </div>
      <div className="do">
        {onOpenNode && <button type="button" className="tc-btn ghost" onClick={onOpenNode}><Pencil size={12} />{tr('Open this node')}</button>}
        {onOnlyLogs && <button type="button" className="tc-btn ghost" onClick={onOnlyLogs}><ListFilter size={12} />{tr('Only its logs')}</button>}
        <button type="button" className="tc-btn ghost" onClick={() => void copyText(reason)}><Copy size={12} />{tr('Copy')}</button>
      </div>
    </section>
  );
};
