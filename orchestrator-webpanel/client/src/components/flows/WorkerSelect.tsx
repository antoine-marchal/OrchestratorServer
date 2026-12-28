import React from 'react';
import { tr } from '../../i18n';
import { useAuth } from '../../hooks/useAuth';
import { canUseWorker, useServerWorkers } from '../../hooks/useServerWorkers';

type Workers = ReturnType<typeof useServerWorkers>['workers'];

/** Name of the worker a flow runs on. An id that no worker has any more is said, not shown as the server. */
export const workerName = (workers: Workers, id?: string): string =>
  !id ? tr('Server') : workers.find(w => w._id === id)?.name ?? tr('Unknown worker · {0}', id.slice(0, 8));

/** Where a flow runs: the server, or one of the workers this user may use. */
export const WorkerSelect: React.FC<{
  value?: string; onChange: (workerId: string) => void; workers: Workers; label: string; className?: string; style?: React.CSSProperties;
}> = ({ value = '', onChange, workers, label, className = 'tc-worker-select', style }) => {
  const { role, login } = useAuth();
  // The assigned worker stays listed even without access to it, so the field shows the truth.
  const usable = workers.filter(w => canUseWorker(w, role, login) || w._id === value);
  const groups = [...new Set(usable.map(w => w.group || ''))].sort();
  const option = (w: Workers[number]) => (
    <option key={w._id} value={w._id}>{w.name}{w.status !== 'online' ? tr(' · offline') : ''}</option>
  );
  return (
    <select className={className} style={style} value={value} aria-label={label} title={label}
      onClick={e => e.stopPropagation()} onChange={e => { e.stopPropagation(); onChange(e.target.value); }}>
      <option value="">{tr('Server')}</option>
      {value && !usable.some(w => w._id === value) && <option value={value}>{workerName(workers, value)}</option>}
      {groups.map(g => g
        ? <optgroup key={g} label={g}>{usable.filter(w => w.group === g).map(option)}</optgroup>
        : usable.filter(w => !w.group).map(option))}
    </select>
  );
};
