import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { getSettings, listModels, saveSettings, usesServer, type AiConfig, type AiSettings } from '../api/ai';
import { useAuth } from '../hooks/useAuth';
import './ai.css';

const blank = { baseUrl: '', model: '', kerberos: false, spn: '' };

export function AiSettingsDialog({ workspace = false, close }: { workspace?: boolean; close: (saved?: boolean) => void }) {
  const { isAdmin } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState<AiSettings>();
  const [scope, setScope] = useState<keyof AiSettings>('personal');
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    getSettings().then(data => {
      setSettings(data);
      if (isAdmin && workspace) setScope('shared');
    }).catch(e => setError(e.message));
    return () => element.close();
  }, [isAdmin, workspace]);

  return <dialog ref={dialog} className="ai-dialog" aria-label="AI settings" onCancel={() => close()}>
    <header className="flex items-center justify-between mb-4">
      <h2 className="font-semibold text-base">Settings · AI assistant</h2>
      <button className="tc-icon-btn" aria-label="Close settings" onClick={() => close()}><X size={16}/></button>
    </header>
    {error && <p role="alert">{error}</p>}
    {!settings && !error && <p>Loading settings…</p>}
    {settings && <>
      {isAdmin && <div className="flex gap-2 mb-4">
        {(['personal', 'shared'] as const).map(key =>
          <button key={key} className="tc-btn" aria-pressed={scope === key} onClick={() => setScope(key)}>
            {key === 'personal' ? 'My settings' : 'Workspace default'}
          </button>)}
      </div>}
      <ConfigForm key={scope} settings={settings} scope={scope} close={close}/>
    </>}
  </dialog>;
}

function ConfigForm({ settings, scope, close }: {
  settings: AiSettings; scope: keyof AiSettings; close: (saved?: boolean) => void;
}) {
  const shared = scope === 'shared';
  const [draft, setDraft] = useState<AiConfig>(settings[scope] ?? settings.shared ?? blank);
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const config = { ...draft, baseUrl: draft.baseUrl.trim().replace(/\/+$/, ''), model: draft.model.trim(),
    spn: draft.kerberos ? draft.spn.trim() : '' };
  const server = shared || usesServer(config, settings.shared);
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
        const ids = await listModels(config, server, controller.signal);
        setModels(ids);
        setStatus(ids.length ? ids.length + ' models available' : 'No models found. Enter an ID manually.');
        if (ids.length && !config.model) edit({ model: ids[0] });
      } else {
        await saveSettings(scope, action === 'reset' ? null : config);
        window.dispatchEvent(new Event('ai-settings-changed'));
        close(true);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <form onSubmit={e => { e.preventDefault(); void run('save'); }}>
    <p>{shared ? 'Applies to everyone without personal settings.'
      : settings.personal ? 'Your settings override the workspace default for your account only.'
      : settings.shared ? 'Using the workspace default. Save changes to override it for your account only.'
      : 'No workspace default yet. Set up a connection for your account.'}</p>
    <fieldset disabled={busy}>
      <label>OpenAI-compatible base URL
        <input required type="url" placeholder="http://localhost:1234/v1" value={draft.baseUrl}
          onChange={e => edit({ baseUrl: e.target.value, spn: '' })}/>
      </label>
      <label className="flex gap-2 items-center">
        <input type="checkbox" checked={draft.kerberos} onChange={e => edit({ kerberos: e.target.checked })}/>
        Kerberos (Negotiate)
      </label>
      {shared && draft.kerberos && <label>Service principal (optional)
        <input placeholder="HTTP/hostname" value={draft.spn} onChange={e => edit({ spn: e.target.value })}/>
      </label>}
      <p>{server ? draft.kerberos ? 'Uses the Orchestrator server account.' : 'Connects through the Orchestrator server.'
        : 'Connects from your browser. The provider must allow CORS.' + (draft.kerberos ? ' Uses your browser session and requires credentialed CORS.' : '')}</p>
      <label htmlFor="ai-model">Model ID</label>
      <div className="flex gap-2">
        {models.length ? <select id="ai-model" aria-label="Available models" value={draft.model} onChange={e => {
          if (!e.target.value) { setModels([]); setStatus(''); }
          else edit({ model: e.target.value });
        }}>
          {draft.model && !models.includes(draft.model) && <option>{draft.model}</option>}
          {models.map(id => <option key={id}>{id}</option>)}
          <option value="">Enter ID manually…</option>
        </select> : <input id="ai-model" required value={draft.model} placeholder="Enter or load a model"
          onChange={e => edit({ model: e.target.value })}/>}
        <button type="button" className="tc-btn shrink-0" disabled={!config.baseUrl} onClick={() => run('load')}>
          <RefreshCw size={13}/> Load models
        </button>
      </div>
      <p role="status">{busy ? 'Connecting…' : status}</p>
      {error && <p role="alert">{error}</p>}
      <footer className="flex flex-wrap gap-2 justify-end mt-5">
        {settings[scope] && <button type="button" className="tc-btn ghost mr-auto" onClick={() => run('reset')}>
          {shared ? 'Clear default' : 'Use workspace default'}
        </button>}
        <button type="button" className="tc-btn" onClick={() => close()}>Cancel</button>
        <button className="tc-btn primary" disabled={!config.model || !config.baseUrl}>{shared ? 'Save default' : 'Save for me'}</button>
      </footer>
    </fieldset>
  </form>;
}
