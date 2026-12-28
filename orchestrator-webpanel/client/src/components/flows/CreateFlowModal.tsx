import { tr, trx } from '../../i18n';
import React, { useState } from 'react';
import { X, GitBranch, Server, Wifi, WifiOff } from 'lucide-react';
import { useServerWorkers, canUseWorker } from '../../hooks/useServerWorkers';
import { useAuth } from '../../hooks/useAuth';

interface Props {
  onClose: () => void;
  onCreate: (data: { name: string; namespace: string; description: string; workerId: string }) => Promise<void>;
}

const CreateFlowModal: React.FC<Props> = ({ onClose, onCreate }) => {
  const { workers: allWorkers } = useServerWorkers();
  const { role, login } = useAuth();
  // Only workers the user is allowed to run on are selectable (mirrors the gate
  // in /flows). Without this an operator could pick a forbidden worker here.
  const workers = allWorkers.filter(w => canUseWorker(w, role, login));

  const [name, setName] = useState('');
  const [namespace, setNamespace] = useState('default');
  const [description, setDescription] = useState('');
  const [workerId, setWorkerId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError(tr('Flow name is required')); return; }
    setLoading(true);
    setError('');
    try {
      await onCreate({ name: name.trim(), namespace: namespace.trim() || 'default', description: description.trim(), workerId });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Failed to create flow'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} />
      <div className="relative w-full max-w-md max-h-full overflow-y-auto rounded-xl shadow-2xl border bg-[var(--surface)] text-[var(--text)] border-[var(--border)]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
          <div className="flex items-center gap-2.5">
            <div className="tc-flow-icon" style={{ width: 32, height: 32, flexShrink: 0 }}>
              <GitBranch size={14} />
            </div>
            <h2 className="text-base font-semibold">{tr('Create Flow')}</h2>
          </div>
          <button onClick={onClose} aria-label={tr('Close')} className="tc-icon-btn">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="tc-field">
            <label htmlFor="flow-name">
              {trx('Flow Name {0}', <span className="text-red-400">*</span>)}
            </label>
            <input id="flow-name"
              data-guide="flow-name"
              aria-label={tr('Flow name')}
              autoFocus
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={tr('my-workflow')}
              className="tc-input"
            />
          </div>

          <div className="tc-field">
            <label htmlFor="flow-namespace">{tr('Namespace')}</label>
            <input id="flow-namespace"
              value={namespace}
              onChange={e => setNamespace(e.target.value)}
              placeholder={tr('default')}
              className="tc-input"
            />
          </div>

          <div className="tc-field">
            <label htmlFor="flow-description">{tr('Description')}</label>
            <textarea id="flow-description"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder={tr('What does this flow do?')}
              rows={2}
              className="tc-input resize-none" style={{ height: 58, paddingBlock: 8 }}
            />
          </div>

          <div className="tc-field">
            <div className="tc-caption">
              {trx('Worker {0}', <span className="font-normal text-[var(--text-2)]">{tr('(optional)')}</span>)}
            </div>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setWorkerId('')}
                className={`w-full flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors ${
                  workerId === '' ? 'border-[var(--accent-line)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border)] hover:border-[var(--accent-line)] bg-[var(--surface-2)]'
                }`}
              >
                <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[var(--surface-hi)]">
                  <Server className="w-3.5 h-3.5 text-[var(--text-2)]" />
                </div>
                <span className="text-sm text-[var(--text-2)]">{tr('Server')}</span>
              </button>
              {workers.map(worker => {
                const isSelected = workerId === worker._id;
                const online = worker.status === 'online';
                const Icon = online ? Wifi : WifiOff;
                return (
                  <button
                    key={worker._id}
                    type="button"
                    onClick={() => setWorkerId(worker._id)}
                    disabled={!online}
                    className={`w-full flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors ${
                      isSelected ? 'border-[var(--accent-line)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border)] hover:border-[var(--accent-line)] bg-[var(--surface-2)]'
                    } ${!online ? 'opacity-60 cursor-not-allowed' : ''}`}
                  >
                    <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[var(--surface-hi)]">
                      <Server className={`w-3.5 h-3.5 ${online ? 'text-emerald-400' : 'text-[var(--text-3)]'}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium">{worker.name}</p>
                      {worker.capabilities?.length > 0 && (
                        <p className="text-xs font-mono truncate text-[var(--text-2)]">
                          {worker.capabilities.join(', ')}
                        </p>
                      )}
                    </div>
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${online ? 'text-emerald-400' : 'text-red-400'}`} />
                  </button>
                );
              })}
            </div>
          </div>

          {error && <p className="text-sm text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">{error}</p>}

          <div className="flex gap-3 pt-1">
            <button type="button" onClick={onClose} className="tc-btn" style={{ flex: 1, height: 38, justifyContent: 'center' }}>
              {tr('Cancel')}
            </button>
            <button data-guide={name.trim() ? 'flow-create' : undefined} type="submit" disabled={loading} className="tc-btn primary" style={{ flex: 1, height: 38, justifyContent: 'center' }}>
              {loading ? tr('Creating…') : tr('Create Flow')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CreateFlowModal;
