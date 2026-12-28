import { SkCode } from './Skeleton';
import { tr, trx } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { KeyRound, RefreshCw, X } from 'lucide-react';
import { getSettings, listModels, saveSettings, type AiConfig, type AiSettings } from '../api/ai';
import { useAuth } from '../hooks/useAuth';
import { detectProfile } from './editor/assistant/edit';
import './ai.css';

const blank: AiConfig = { baseUrl: '', model: '', profile: 'auto', kerberos: false, browser: false, spn: '' };
type Mode = 'none' | 'browser' | 'server';
// Model servers list embedding, rerank and speech models next to chat models.
const NOT_CHAT = /embed|rerank|whisper|\btts\b|clip|bge-|e5-/i;

const MODE_LABEL: Record<Mode, string> = { none: tr('None'), browser: tr('Kerberos · user identity'), server: tr('Kerberos · server account') };
const modeOf = (c: AiConfig): Mode => !c.kerberos ? 'none' : c.browser ? 'browser' : 'server';

/** Workspace default, shown in the Admin "AI" tab with the page's stats strip and card. */
export function AiWorkspaceSettings() {
  const [settings, setSettings] = useState<AiSettings>();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(0);
  useEffect(() => { getSettings().then(setSettings).catch(e => setError(e.message)); }, [saved]);
  const current = settings?.shared;
  const host = current ? URL.parse(current.baseUrl)?.host ?? current.baseUrl : '—';
  return <>
    <div className="tc-stats" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
      {[['endpoint', host], ['model', current ? current.model + ' · ' + (current.profile && current.profile !== 'auto' ? current.profile : detectProfile(current.model)) : '—'],
        ['authentication', current ? MODE_LABEL[modeOf(current)] : '—'],
        [tr('api token'), !current || current.kerberos ? '—' : current.hasToken ? 'saved' : tr('none')]].map(([label, value]) =>
        <div key={label} className="tc-stat">
          <span className="tc-stat-label">{label}</span>
          <span className="ai-stat-value truncate" title={value}>{value}</span>
        </div>)}
    </div>
    <section className="tc-card ai-dialog ai-inline" aria-label={tr('AI assistant workspace default')}>
      <div className="ai-card-head">
        <span>{tr('Workspace default')}</span>
        <p>{tr('Used by everyone without personal settings. Each user can override it from the assistant.')}</p>
      </div>
      {error && <p role="alert">{error}</p>}
      {!settings && !error && <SkCode lines={5} />}
      {settings && <ConfigForm key={saved} settings={settings} scope="shared" inline
        close={done => { if (done) setSaved(n => n + 1); }}/>}
    </section>
  </>;
}

/** Personal connection, opened from the assistant. The workspace default lives in Settings › AI. */
export function AiSettingsDialog({ close }: { close: (saved?: boolean) => void }) {
  const { isAdmin } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState<AiSettings>();
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    getSettings().then(setSettings).catch(e => setError(e.message));
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="ai-dialog" aria-label={tr('AI settings')} onCancel={() => close()}>
    <header className="flex items-center justify-between mb-4">
      <h2 className="font-semibold text-base">{tr('My AI connection')}</h2>
      <button className="tc-icon-btn" aria-label={tr('Close settings')} onClick={() => close()}><X size={16}/></button>
    </header>
    {error && <p role="alert">{error}</p>}
    {!settings && !error && <SkCode lines={5} />}
    {settings && <ConfigForm settings={settings} scope="personal" close={close}/>}
    {isAdmin && <p className="mt-3"><a href="#/settings?tab=ai" onClick={() => close()} style={{ color: 'var(--accent-text)' }}>
      {tr('Edit the workspace default in Settings › AI')}</a></p>}
  </dialog>;
}

function ConfigForm({ settings, scope, close, inline }: {
  settings: AiSettings; scope: keyof AiSettings; close: (saved?: boolean) => void; inline?: boolean;
}) {
  const shared = scope === 'shared';
  const { isAdmin } = useAuth();
  const [draft, setDraft] = useState<AiConfig>(settings[scope] ?? settings.shared ?? blank);
  const [models, setModels] = useState<string[]>([]);
  // undefined: keep the saved token; '': remove it; text: replace it.
  const [token, setToken] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const mode = modeOf(draft);
  const { hasToken: _saved, ...fields } = draft;
  const savedToken = !!settings[scope]?.hasToken && settings[scope]?.baseUrl === draft.baseUrl.trim().replace(/\/+$/, '');
  const config: AiConfig = { ...fields, baseUrl: draft.baseUrl.trim().replace(/\/+$/, ''), model: draft.model.trim(),
    browser: mode === 'browser', spn: mode === 'server' ? draft.spn.trim() : '',
    ...(mode === 'none' && token !== undefined ? { apiToken: token.trim() } : {}) };
  const modes: { id: Mode; label: string; hint: string }[] = [
    { id: 'none', label: tr('None'), hint: tr('Requests go through the Orchestrator server. Certificates are not verified.') },
    { id: 'browser', label: shared ? tr('Kerberos · user identity') : tr('Kerberos · my identity'), hint: tr('Your browser calls the model with your own Windows ticket. ') +
      tr('The model server must allow credentialed CORS from ') + location.origin + tr(' and trust is checked by this computer.') },
    ...(shared || isAdmin ? [{ id: 'server' as Mode, label: tr('Kerberos · server account'),
      hint: tr('Requests go through the Orchestrator server with the ticket of the account running it (keytab on Linux). Certificates are not verified.') }] : []),
  ];
  function edit(patch: Partial<AiConfig>) {
    setDraft({ ...draft, ...patch });
    setError('');
    if (!('model' in patch)) {
      setModels([]);
      setStatus('');
    }
  }
  async function run(action: 'load' | 'save' | 'reset') {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      if (action === 'load') {
        const all = await listModels(controller.signal, { baseUrl: config.baseUrl, kerberos: config.kerberos, browser: config.browser, spn: config.spn, apiToken: config.apiToken });
        const ids = all.filter(id => !NOT_CHAT.test(id));
        const hidden = all.length - ids.length;
        setModels(ids);
        setStatus(ids.length ? ids.length + tr(' chat models') + (hidden ? tr(' ({0} embedding/other hidden)', hidden) : '')
          : tr('No chat models found. Enter an ID manually.'));
        if (ids.length && !ids.includes(config.model)) setDraft(d => ({ ...d, model: ids[0] }));
      } else {
        await saveSettings(scope, action === 'reset' ? null : config);
        window.dispatchEvent(new Event('ai-settings-changed'));
        setToken(undefined);
        close(true);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <form onSubmit={e => { e.preventDefault(); void run('save'); }}>
    <p>{shared ? ''
      : settings.personal ? tr('Your settings override the workspace default for your account only.')
      : settings.shared ? tr('Using the workspace default. Save changes to override it for your account only.')
      : tr('No workspace default yet. Set up a connection for your account.')}</p>
    <fieldset disabled={busy} className="ai-grid">
      <div>
        <h3 className="ai-section">{tr('Connection')}</h3>
        <label>{tr('OpenAI-compatible base URL')}
          <input required type="url" placeholder="http://localhost:1234/v1" value={draft.baseUrl}
            onChange={e => edit({ baseUrl: e.target.value, spn: '' })}/>
        </label>
        <label htmlFor={'ai-model-' + scope}>{tr('Model ID')}</label>
        <div className="flex gap-2">
          {models.length ? <select id={'ai-model-' + scope} aria-label={tr('Available models')} value={draft.model} onChange={e => {
            if (!e.target.value) { setModels([]); setStatus(''); }
            else edit({ model: e.target.value });
          }}>
            {draft.model && !models.includes(draft.model) && <option>{draft.model}</option>}
            {models.map(id => <option key={id}>{id}</option>)}
            <option value="">{tr('Enter ID manually…')}</option>
          </select> : <input id={'ai-model-' + scope} required value={draft.model} placeholder={tr('Enter or load a model')}
            onChange={e => edit({ model: e.target.value })}/>}
          <button type="button" className="tc-btn shrink-0" disabled={!config.baseUrl} onClick={() => run('load')}>
            <RefreshCw size={13}/>{' '}{tr('Load models')}
          </button>
        </div>
        <label htmlFor={'ai-profile-' + scope}>{tr('Assistant harness')}</label>
        <select id={'ai-profile-' + scope} value={draft.profile ?? 'auto'}
          onChange={e => edit({ profile: e.target.value as AiConfig['profile'] })}>
          <option value="auto">{trx('Auto · {0}', draft.model.trim() ? detectProfile(draft.model) : tr('from the model size'))}</option>
          <option value="compact">{tr('Compact · small models (≤ 14B)')}</option>
          <option value="full">{tr('Full · large models')}</option>
        </select>
        <p>{(draft.profile && draft.profile !== 'auto' ? draft.profile : detectProfile(draft.model)) === 'compact'
          ? tr('Short rules with an example, scripts in separate blocks, two automatic corrections.')
          : tr('Complete rule set: nested flows, loops, retries and every runtime.')}</p>
      </div>
      <div>
        <h3 className="ai-section">{tr('Authentication')}</h3>
        <div role="radiogroup" aria-label={tr('Authentication')} className="ai-modes">
          {modes.map(m => <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className="tc-btn"
            onClick={() => edit({ kerberos: m.id !== 'none', browser: m.id === 'browser' })}>{m.label}</button>)}
        </div>
        <p>{modes.find(m => m.id === mode)?.hint}</p>
        {mode === 'server' && <label>{tr('Service principal (optional)')}
          <input placeholder={tr('HTTP/hostname')} value={draft.spn} onChange={e => edit({ spn: e.target.value })}/>
        </label>}
        {mode === 'none' && <>
          <label htmlFor={'ai-token-' + scope}>{trx('API token {0}', <span className="ai-optional">{tr('optional · sent as Bearer')}</span>)}</label>
          {savedToken && token === undefined ? <div className="ai-token">
            <KeyRound size={14}/><span className="flex-1">{tr('Saved on the server')}</span>
            <button type="button" className="tc-btn ghost" onClick={() => setToken('')}>{tr('Replace')}</button>
            <button type="button" className="tc-btn ghost" onClick={() => { setToken(''); setStatus(tr('Token will be removed on save.')); }}>{tr('Remove')}</button>
          </div> : <input id={'ai-token-' + scope} type="password" autoComplete="off" spellCheck={false}
            placeholder={savedToken ? tr('Leave empty to remove the saved token') : 'sk-…'}
            value={token ?? ''} onChange={e => { setToken(e.target.value); setModels([]); }}/>}
          <p>{tr('Stored encrypted on the server and never shown again.')}</p>
        </>}
      </div>
    </fieldset>
    <div>
      <p role="status">{busy ? tr('Connecting…') : status}</p>
      {error && <p role="alert">{error}</p>}
      <footer className="flex flex-wrap gap-2 justify-end mt-5">
        {settings[scope] && <button type="button" className="tc-btn ghost mr-auto" onClick={() => run('reset')}>
          {shared ? tr('Clear default') : tr('Use workspace default')}
        </button>}
        {!inline && <button type="button" className="tc-btn" onClick={() => close()}>{tr('Cancel')}</button>}
        <button className="tc-btn primary" disabled={busy || !config.model || !config.baseUrl}>{shared ? tr('Save default') : tr('Save for me')}</button>
      </footer>
    </div>
  </form>;
}
