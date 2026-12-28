import React, { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { tr, trx } from '../../i18n';
import { ask } from '../feedback';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';

/** Shown on every page while a flow has changes the server refused or never received. */
export const SaveErrorBar: React.FC = () => {
  const { saveErrors, flows, updateFlow, discardUnsaved } = useFlowLibraryStore();
  const [retrying, setRetrying] = useState(false);
  const ids = Object.keys(saveErrors);
  if (!ids.length) return null;

  const id = ids[0];
  const name = flows.find(f => f.id === id)?.name ?? id;
  const retry = async () => {
    setRetrying(true);
    try { for (const i of ids) await updateFlow(i, {}); } finally { setRetrying(false); }
  };
  const discard = async () => {
    if (await ask({ title: tr('Discard the unsaved changes of "{0}"?', name), body: tr('The version on the server comes back.'), action: tr('Discard'), danger: true })) discardUnsaved(id);
  };

  return (
    <div className="tc-save-error" role="alert">
      <AlertCircle size={15} />
      <span className="what">
        <b>{trx('"{0}" is not saved', name)}</b>
        {ids.length > 1 && ` ${tr('and {0} more', ids.length - 1)}`}
        <span className="why">{saveErrors[id]}</span>
      </span>
      <button type="button" className="tc-btn" onClick={retry} disabled={retrying}>{retrying ? tr('Saving…') : tr('Retry')}</button>
      <button type="button" className="tc-btn ghost" onClick={discard} disabled={retrying}>{tr('Discard')}</button>
    </div>
  );
};
