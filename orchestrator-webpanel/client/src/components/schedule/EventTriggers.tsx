import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileInput, GitBranch, Trash2 } from 'lucide-react';
import { tr, trx } from '../../i18n';
import { schedulesApi } from '../../api';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import type { OrchestratorFlow } from '../../types/flows';
import { Combobox } from '../brick/Combobox';
import { ask, toast } from '../feedback';
import { SkList } from '../Skeleton';

type EventName = 'file.arrived' | 'flow.completed' | 'flow.failed';
interface EventRow { _id: string; type: string; eventName: string; enabled: boolean; sourceFlowId?: string; filePattern?: string; variantId?: string }

const EVENTS: Array<{ id: EventName; label: string }> = [
  { id: 'file.arrived', label: tr('A file arrives') },
  { id: 'flow.completed', label: tr('A flow succeeds') },
  { id: 'flow.failed', label: tr('A flow fails') },
];

/** Start a flow when a file lands on the server, or when another flow ends. */
export const EventTriggers: React.FC<{ flow: OrchestratorFlow; variant?: { id: string; workerId: string; branch: string }; onSaved: () => void }> = ({ flow, variant, onSaved }) => {
  const flows = useFlowLibraryStore(s => s.flows);
  const [rows, setRows] = useState<EventRow[] | null>(null);
  const [inbox, setInbox] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [event, setEvent] = useState<EventName>('file.arrived');
  const [source, setSource] = useState('');
  const [pattern, setPattern] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data: any = await schedulesApi.listByFlow(flow.id);
      setRows((data.schedules || []).filter((s: EventRow) => s.type === 'event' && (variant ? s.variantId === variant.id : !s.variantId)));
      setInbox(data.inbox || '');
    } catch (err) { setError(err instanceof Error ? err.message : tr('Unknown error')); }
  }, [flow.id, variant?.id]);
  useEffect(() => { void load(); }, [load]);

  const others = useMemo(() => flows.filter(f => f.id !== flow.id).map(f => ({ value: f.id, text: f.name, label: `${f.name} · ${f.namespace}` })), [flows, flow.id]);
  const name = (id: string) => flows.find(f => f.id === id)?.name ?? id;
  const unknownFlow = event !== 'file.arrived' && !!source && !others.some(o => o.value === source);

  const describe = (s: EventRow) => {
    if (s.eventName === 'file.arrived') return s.filePattern ? tr('When a file named {0} arrives', s.filePattern) : tr('When any file arrives');
    if (s.eventName === 'flow.completed') return s.sourceFlowId ? tr('When "{0}" succeeds', name(s.sourceFlowId)) : tr('When any other flow succeeds');
    if (s.eventName === 'flow.failed') return s.sourceFlowId ? tr('When "{0}" fails', name(s.sourceFlowId)) : tr('When any other flow fails');
    return tr('On the event {0}', s.eventName);
  };

  const change = async (what: () => Promise<unknown>) => {
    setBusy(true);
    try { await what(); await load(); onSaved(); } catch (err) { toast.err(err); } finally { setBusy(false); }
  };
  const create = () => change(async () => {
    await schedulesApi.create('event', {
      flowId: flow.id, eventName: event,
      ...(event === 'file.arrived' ? { filePattern: pattern } : { sourceFlowId: source }),
      ...(variant ? { variantId: variant.id, workerId: variant.workerId, branch: variant.branch } : {}),
    });
    setSource(''); setPattern('');
  });
  const remove = async (s: EventRow) => {
    if (await ask({ title: tr('Remove this trigger?'), body: describe(s), action: tr('Remove'), danger: true })) await change(() => schedulesApi.remove(s._id));
  };

  return (
    <div className="tc-events p-5 overflow-y-auto min-h-0">
      <div className="tc-chips" role="group" aria-label={tr('Start this flow when')} style={{ marginBottom: 12 }}>
        {EVENTS.map(e => <button key={e.id} type="button" className={`tc-chip${event === e.id ? ' active' : ''}`} aria-pressed={event === e.id} onClick={() => setEvent(e.id)}>{e.label}</button>)}
      </div>
      <div className="new">
        {event === 'file.arrived' ? (
          <input value={pattern} onChange={e => setPattern(e.target.value)} placeholder={tr('Any file, or a name such as *.csv')} aria-label={tr('File name')} spellCheck={false}
            onKeyDown={e => { if (e.key === 'Enter' && !busy) void create(); }} />
        ) : (
          <Combobox value={source} onChange={setSource} options={others} label={tr('Which flow')} placeholder={tr('Any other flow, or choose one…')} style={{ flex: 1 }} />
        )}
        <button type="button" className="tc-btn primary" onClick={() => void create()} disabled={busy || unknownFlow}>{tr('Add')}</button>
      </div>
      <p className="hint">
        {unknownFlow ? <span style={{ color: 'var(--err)' }}>{tr('No flow has this name: choose one in the list.')}</span>
          : event === 'file.arrived'
            ? trx('Folder watched on the server: {0}. The first node receives {1}.', <code>{inbox || 'inbox'}</code>, <code>{'{ path, filename }'}</code>)
            : trx('The first node receives {0}. A flow never restarts itself, even through other flows.', <code>{'{ flowName, status, output }'}</code>)}
      </p>

      {error ? (
        <div className="hint" role="alert" style={{ color: 'var(--err)' }}>{error}{' '}<button type="button" className="tc-filter-link" onClick={() => void load()}>{tr('Retry')}</button></div>
      ) : !rows ? <SkList rows={2} /> : rows.length === 0 ? <p className="hint">{tr('No event starts this flow yet.')}</p> : (
        <ul>
          {rows.map(s => (
            <li key={s._id}>
              {s.eventName === 'file.arrived' ? <FileInput size={14} /> : <GitBranch size={14} />}
              <span className="text">{describe(s)}</span>
              <label><input type="checkbox" checked={s.enabled} disabled={busy} onChange={() => void change(() => schedulesApi.setEnabled(s._id, !s.enabled))} />{tr('Enabled')}</label>
              <button type="button" className="tc-icon-btn danger" disabled={busy} aria-label={tr('Remove')} title={tr('Remove')} onClick={() => void remove(s)}><Trash2 size={13} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
