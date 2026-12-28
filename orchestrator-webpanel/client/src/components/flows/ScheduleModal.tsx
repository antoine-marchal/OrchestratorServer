import { tr, trx } from '../../i18n';
import React, { useEffect, useState } from 'react';
import { X, Clock, AlertCircle, Globe, Copy, Check, Trash2, Zap, FileInput } from 'lucide-react';
import { schedulesApi } from '../../api';
import type { OrchestratorFlow } from '../../types/flows';
import TriggerUsageHelp from '../schedule/TriggerUsageHelp';
import { EventTriggers } from '../schedule/EventTriggers';
import { workerName } from './WorkerSelect';
import { useServerWorkers } from '../../hooks/useServerWorkers';
import { describeCron } from '../../utils/cronText';
import { ask } from '../feedback';

interface Props {
  flow: OrchestratorFlow;
  // When set, the modal manages the cron schedule for a specific subrow variant
  // (worker/branch override) instead of the flow itself. API triggers are
  // flow-level only, so that tab is hidden in variant mode.
  variant?: { id: string; workerId: string; branch: string };
  onClose: () => void;
  /** The cron schedule was saved or removed. */
  onSaved: () => void;
}

const PRESETS = [
  { label: tr('Every minute'), cron: '* * * * *' },
  { label: tr('Every 5 minutes'), cron: '*/5 * * * *' },
  { label: tr('Every 15 minutes'), cron: '*/15 * * * *' },
  { label: tr('Every hour'), cron: '0 * * * *' },
  { label: tr('Every day at midnight'), cron: '0 0 * * *' },
  { label: tr('Every day at 9am'), cron: '0 9 * * *' },
  { label: tr('Every Monday at 9am'), cron: '0 9 * * 1' },
  { label: tr('Every weekday at 9am'), cron: '0 9 * * 1-5' },
];

type Tab = 'cron' | 'event' | 'api';

interface ApiTrigger {
  scheduleId: string;
  tokenId: string;
  url: string;
  label: string;
  createdAt: string;
}

const ScheduleModal: React.FC<Props> = ({ flow, variant, onClose, onSaved }) => {
  const { workers } = useServerWorkers();
  const [tab, setTab] = useState<Tab>('cron');
  // The "How to call" help widens the modal so the curl examples fit.
  const [helpOpen, setHelpOpen] = useState(false);
  const wide = tab === 'api' && helpOpen;

  // Cron tab state
  const [cron, setCron] = useState('0 * * * *');
  const [enabled, setEnabled] = useState(true);
  // Saving before the existing schedule is known would create a second one.
  const [cronLoad, setCronLoad] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [timezone, setTimezone] = useState<{ name: string; server: boolean } | null>(null);
  const [cronScheduleId, setCronScheduleId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // API trigger tab state
  const [apiLabel, setApiLabel] = useState(tr('API Trigger'));
  const [apiTriggers, setApiTriggers] = useState<ApiTrigger[]>([]);
  const [creating, setCreating] = useState(false);
  const [copiedFor, setCopiedFor] = useState<string | null>(null);

  const cronParts = cron.trim().split(/\s+/);
  const isValid = cronParts.length === 5 && cronParts.every(p => /^[\d*,\/\-]+$/.test(p));

  // Load the existing cron schedule (if any) when the Cron tab opens.
  const loadCron = async () => {
    setCronLoad('loading');
    setError('');
    try {
      const data: any = await schedulesApi.listByFlow(flow.id);
      const cronRows = (data.schedules || []).filter((s: any) =>
        s.type === 'cron' && (variant ? s.variantId === variant.id : !s.variantId));
      // A schedule without a zone follows the server's clock (see cronScheduler.ts).
      const zone = cronRows[0]?.timezone;
      setTimezone(zone || data.serverTimezone ? { name: zone || data.serverTimezone, server: !zone } : null);
      if (cronRows.length > 0) {
        // First row wins — keeps the modal single-cron for now.
        const row = cronRows[0];
        setCronScheduleId(row._id);
        setCron(row.cronExpr || '0 * * * *');
        setEnabled(row.enabled !== false);
      } else {
        setCronScheduleId(null);
      }
      setCronLoad('ready');
    } catch (err) {
      console.error('Failed to load cron schedule', err);
      setCronLoad('failed');
      setError(tr('Failed to load cron schedule'));
    }
  };
  useEffect(() => { if (tab === 'cron') void loadCron(); }, [tab, flow.id, variant?.id]);

  // Load existing api-trigger schedules for this flow when the API tab opens.
  useEffect(() => {
    if (tab !== 'api') return;
    (async () => {
      try {
        const data: any = await schedulesApi.listByFlow(flow.id);
        const apiSchedules = (data.schedules || []).filter((s: any) =>
          s.type === 'api' && (variant ? s.variantId === variant.id : !s.variantId));
        // Surface schedule placeholders even when we don't have the raw token URL anymore.
        const triggers: ApiTrigger[] = apiSchedules.map((s: any) => ({
          scheduleId: s._id,
          tokenId: '',
          url: s.lastUrl || tr('(token shown only at creation)'),
          label: s.label || tr('API Trigger'),
          createdAt: s.createdAt,
        }));
        setApiTriggers(triggers);
      } catch (err) {
        console.error('Failed to load api triggers', err);
        setError(tr('Failed to load api triggers'));
      }
    })();
  }, [tab, flow.id, variant?.id]);

  const handleSaveCron = async () => {
    if (!isValid) { setError(tr('Enter a valid 5-field cron expression')); return; }
    setLoading(true);
    setError('');
    try {
      const payload = { cronExpr: cron.trim(), enabled, label: cron.trim() };
      if (cronScheduleId) {
        // Update existing row — the server's PATCH handler re-registers the
        // node-cron task with the new expression / enabled flag.
        await schedulesApi.update(cronScheduleId, payload);
      } else {
        const created: any = await schedulesApi.create('cron', {
          flowId: flow.id, ...payload,
          // Variant schedules carry the subrow's worker/branch override.
          ...(variant ? { variantId: variant.id, workerId: variant.workerId, branch: variant.branch } : {}),
        });
        setCronScheduleId(created?._id || null);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Failed to save schedule'));
    } finally {
      setLoading(false);
    }
  };

  const handleRemove = async () => {
    if (!await ask({ title: tr('Remove this schedule?'), body: tr('To pause it instead, turn off "Enabled" and save.'), action: tr('Remove'), danger: true })) return;
    setLoading(true);
    try {
      if (cronScheduleId) {
        await schedulesApi.remove(cronScheduleId);
        setCronScheduleId(null);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Failed to remove schedule'));
    } finally {
      setLoading(false);
    }
  };

  const handleCreateApiTrigger = async () => {
    setCreating(true);
    setError('');
    try {
      const res: any = await schedulesApi.create('api-trigger', {
        flowId: flow.id, label: apiLabel || tr('API Trigger'),
        ...(variant ? { variantId: variant.id, workerId: variant.workerId, branch: variant.branch } : {}),
      });
      // Stash the full URL once — the raw token isn't shown again afterwards.
      setApiTriggers(prev => [
        { scheduleId: res.scheduleId, tokenId: res.tokenId, url: res.url, label: apiLabel, createdAt: new Date().toISOString() },
        ...prev,
      ]);
      onSaved();
    } catch (err: any) {
      setError(err?.message || tr('Failed to create API trigger'));
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteTrigger = async (scheduleId: string) => {
    if (!await ask({ title: tr('Revoke this address?'), body: tr('The applications that call it get an error from now on. This cannot be undone.'), action: tr('Revoke'), danger: true })) return;
    try {
      await schedulesApi.remove(scheduleId);
      onSaved();
      setApiTriggers(prev => prev.filter(t => t.scheduleId !== scheduleId));
    } catch (err: any) {
      setError(err?.message || tr('Failed to delete trigger'));
    }
  };

  const copyUrl = async (url: string, scheduleId: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedFor(scheduleId);
      setTimeout(() => setCopiedFor(null), 1500);
    } catch { /* clipboard might be denied */ }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} />
      <div className={`relative w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} max-h-[calc(100vh-2rem)] flex flex-col transition-[max-width] duration-300 ease-out rounded-xl shadow-2xl border bg-[var(--surface)] text-[var(--text)] border-[var(--border)]`}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 flex items-center justify-center">
              <Zap className="w-4 h-4 text-blue-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold">{tr('Triggers')}</h2>
              <p className="text-xs text-[var(--text-2)]">
                {flow.name}
                {variant && ` · ${workerName(workers, variant.workerId)} · ${variant.branch}`}
              </p>
            </div>
          </div>
          <button aria-label={tr('Close')} onClick={onClose} className="tc-icon-btn">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 px-5 pt-3 border-b border-[var(--border)]">
          <button
            onClick={() => setTab('cron')}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors ${
              tab === 'cron' ? 'border-[var(--accent)] text-[var(--accent-text)]' : 'border-transparent text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {tr('Schedule')}
          </button>
          <button
            onClick={() => setTab('event')}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors ${
              tab === 'event' ? 'border-[var(--accent)] text-[var(--accent-text)]' : 'border-transparent text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            <FileInput className="w-3.5 h-3.5" />
            {tr('Event')}
          </button>
          <button
            onClick={() => setTab('api')}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors ${
              tab === 'api' ? 'border-[var(--accent)] text-[var(--accent-text)]' : 'border-transparent text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            {tr('Web address (API)')}
          </button>
        </div>

        {tab === 'cron' && (
          <div className="p-5 space-y-4 overflow-y-auto min-h-0">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{tr('Enabled')}</span>
              <button
                type="button"
                onClick={() => setEnabled(!enabled)}
                className="relative inline-flex h-5 w-9 items-center rounded-full transition-colors"
                style={{ background: enabled ? 'var(--accent)' : 'var(--surface-hi)' }}
              >
                <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${enabled ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
              </button>
            </div>

            <div className="tc-field">
              <div className="tc-caption">{tr('Presets')}</div>
              <div className="grid grid-cols-2 gap-1.5">
                {PRESETS.map(preset => (
                  <button
                    key={preset.cron}
                    type="button"
                    onClick={() => setCron(preset.cron)}
                    className={`text-left px-2.5 py-1.5 rounded-md text-xs border transition-colors ${
                      cron === preset.cron
                        ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : 'border-[var(--border)] hover:border-[var(--accent-line)] text-[var(--text-2)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="tc-field">
              <label htmlFor="trigger-cron">
                {trx('Cron Expression {0}', <span className="font-normal text-[var(--text-2)]">{tr('(minute hour dayMonth month dayWeek)')}</span>)}
              </label>
              <input id="trigger-cron"
                value={cron}
                onChange={e => setCron(e.target.value)}
                placeholder="0 * * * *"
                className="tc-input mono" aria-invalid={!isValid && !!cron} style={!isValid && cron ? { borderColor: 'var(--err)' } : undefined}
              />
              {cron && (
                <p className={isValid ? 'hint' : 'text-xs text-[var(--err)]'}>
                  {isValid ? describeCron(cron) : tr('Invalid cron expression')}
                </p>
              )}
            </div>

            <p className="text-xs text-[var(--text-2)]">{timezone && (timezone.server ? trx('Times are in {0}, the server\'s time zone.', timezone.name) : trx('Times are in {0}.', timezone.name))}</p>

            {error && (
              <div className="flex items-center gap-2 text-sm text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {error}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              {cronScheduleId && (
                <button
                  type="button"
                  onClick={handleRemove}
                  disabled={loading}
                  className="tc-btn danger" style={{ height: 38 }}
                >
                  {tr('Remove')}
                </button>
              )}
              <button type="button" onClick={onClose} className="tc-btn" style={{ flex: 1, height: 38, justifyContent: 'center' }}>
                {tr('Cancel')}
              </button>
              {cronLoad === 'failed' ? (
                <button type="button" onClick={loadCron} className="tc-btn primary" style={{ flex: 1, height: 38, justifyContent: 'center' }}>{tr('Retry')}</button>
              ) : (
                <button
                  type="button"
                  onClick={handleSaveCron}
                  disabled={loading || !isValid || cronLoad !== 'ready'}
                  className="tc-btn primary" style={{ flex: 1, height: 38, justifyContent: 'center' }}
                >
                  {loading ? tr('Saving…') : tr('Save')}
                </button>
              )}
            </div>
          </div>
        )}

        {tab === 'event' && <EventTriggers flow={flow} variant={variant} onSaved={onSaved} />}

        {tab === 'api' && (
          <div className="p-5 space-y-4 overflow-y-auto min-h-0">
            <p className="text-xs text-[var(--text-2)]">
              {trx("Generate a unique URL that runs this flow over HTTP (GET, or POST with a body). Add {0} to get the flow's result back in the response. The token is shown only once — copy it now or you'll have to recreate the trigger.", <code>?wait=60</code>)}
            </p>

            <TriggerUsageHelp url={apiTriggers.find(t => t.url.startsWith('http'))?.url} onOpenChange={setHelpOpen} />

            <div className="flex gap-2">
              <input
                value={apiLabel}
                onChange={e => setApiLabel(e.target.value)}
                placeholder={tr('Trigger label')}
                className="tc-input flex-1" aria-label={tr('Trigger label')}
              />
              <button
                type="button"
                onClick={handleCreateApiTrigger}
                disabled={creating}
                className="tc-btn primary"
                style={{ height: 32, padding: '0 14px' }}
              >
                {creating ? tr('Creating…') : tr('Create')}
              </button>
            </div>

            {error && (
              <div className="flex items-center gap-2 text-sm text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {error}
              </div>
            )}

            {apiTriggers.length > 0 ? (
              <div className="flex flex-col gap-2">
                {apiTriggers.map(t => (
                  <div key={t.scheduleId} className="p-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-medium" style={{ color: 'var(--text-2)' }}>{t.label}</span>
                      <button
                        onClick={() => handleDeleteTrigger(t.scheduleId)}
                        className="p-1 rounded-sm hover:bg-red-900/30"
                        title={tr('Revoke')}
                      >
                        <Trash2 className="w-3 h-3 text-red-400" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <code
                        className="flex-1 truncate px-2 py-1 rounded-sm text-xs"
                        style={{ background: 'var(--surface-2)', color: 'var(--accent-text)', fontFamily: 'var(--font-mono)' }}
                        title={t.url}
                      >
                        {t.url}
                      </code>
                      {t.url.startsWith('http') && (
                        <button
                          onClick={() => copyUrl(t.url, t.scheduleId)}
                          className="tc-btn ghost"
                          style={{ height: 26, padding: '0 8px', fontSize: 11, gap: 4 }}
                        >
                          {copiedFor === t.scheduleId ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedFor === t.scheduleId ? tr('Copied') : tr('Copy')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs italic text-[var(--text-2)]">
                {tr('No API triggers yet — create one to get a fetch URL.')}
              </p>
            )}

            <div className="flex justify-end pt-1">
              <button type="button" onClick={onClose} className="tc-btn">
                {tr('Close')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ScheduleModal;
