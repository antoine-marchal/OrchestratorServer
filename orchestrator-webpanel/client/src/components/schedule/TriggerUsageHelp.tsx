import { tr, trx } from '../../i18n';
import React, { useEffect, useState } from 'react';
import { ChevronRight, Copy, Check } from 'lucide-react';

interface Props {
  /** A real trigger URL when one was just created; a placeholder otherwise. */
  url?: string;
  defaultOpen?: boolean;
  /** Notified when the panel opens/closes, so a host modal can widen itself. */
  onOpenChange?: (open: boolean) => void;
}

// How to call an API trigger: fire-and-forget GET, POST with a body, the
// synchronous ?wait mode (flow as a REST endpoint) and optional caller
// identification. Mirrors documentation/API.md "Triggers (HTTP)".
const TriggerUsageHelp: React.FC<Props> = ({ url, defaultOpen = false, onOpenChange }) => {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => { onOpenChange?.(open); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const [copied, setCopied] = useState<number | null>(null);
  // GSSAPI mode: the panel sits behind a Kerberos proxy that owns the
  // Authorization header, so calls through it need extra guidance.
  const [kerberos, setKerberos] = useState(false);
  useEffect(() => {
    if (!open) return;
    fetch('/api/v1/authProxy/config')
      .then(r => (r.ok ? r.json() : null))
      .then(cfg => setKerberos(cfg?.mode === 'gssapi'))
      .catch(() => {});
  }, [open]);
  const base = url && url.startsWith('http') ? url : `${window.location.origin}/api/v1/trigger/<TOKEN>`;

  const examples: { title: string; cmd: string }[] = kerberos ? [
    { title: tr('GET — through the Kerberos proxy: your Kerberos ticket starts the run and credits it to you'), cmd: `curl --negotiate -u : "${base}/PARAM"` },
    {
      title: tr('POST — send a JSON body as input and wait for the result'),
      cmd: `curl --negotiate -u : -X POST "${base}?wait=60" \\\n  -H "Content-Type: application/json" \\\n  -d '{"orderId": 42}'`,
    },
    {
      title: tr('Credit the run to another user (API key from Admin → Users)'),
      cmd: `curl --negotiate -u : -X POST "${base}?wait=60" \\\n  -H "X-Orchestrator-Authorization: ApiKey <YOUR_API_KEY>" \\\n  -H "Content-Type: application/json" -d '{"orderId": 42}'`,
    },
    {
      title: tr('PowerShell (Windows session ticket)'),
      cmd: `Invoke-RestMethod -UseDefaultCredentials -Method Post -Uri "${base}?wait=60" \`\n  -ContentType "application/json" -Body '{"orderId": 42}'`,
    },
  ] : [
    { title: tr('GET — start the flow with PARAM as input (returns the execution id at once)'), cmd: `curl "${base}/PARAM"` },
    { title: tr('GET — same, and wait for the result'), cmd: `curl "${base}/42?wait=60"` },
    {
      title: tr('POST — send a JSON body as input and wait for the result'),
      cmd: `curl -X POST "${base}?wait=60" \\\n  -H "Content-Type: application/json" \\\n  -d '{"orderId": 42}'`,
    },
    {
      title: tr('Optionally credit the run to a user (API key from Admin → Users)'),
      cmd: `curl -X POST "${base}?wait=60" \\\n  -H "Authorization: ApiKey <YOUR_API_KEY>" \\\n  -H "Content-Type: application/json" -d '{"orderId": 42}'`,
    },
  ];

  const copy = async (text: string, i: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(i);
      setTimeout(() => setCopied(null), 1500);
    } catch { /* clipboard denied */ }
  };

  const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 11 };
  const code: React.CSSProperties = { ...mono, background: 'var(--surface-hi)', padding: '0 4px', borderRadius: 3, color: 'var(--text)' };

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, background: 'var(--surface-2)' }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px',
          background: 'none', border: 0, cursor: 'pointer', color: 'var(--text)', fontSize: 12, fontWeight: 600, textAlign: 'left',
        }}
      >
        <ChevronRight size={13} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 150ms', color: 'var(--text-2)' }} />
        {tr('How to call this trigger')}
      </button>

      {open && (
        <div style={{ padding: '0 12px 12px', fontSize: 12, lineHeight: 1.55, color: 'var(--text-2)' }}>
          <ul style={{ margin: '0 0 10px', paddingLeft: 16, listStyle: 'disc' }}>
            <li>{trx('{0} A last path segment {1} is passed to the first node. If it is valid JSON it arrives parsed ({2} is a number); URL-encode anything else.', <b style={{ color: 'var(--text)' }}>{tr('Input, GET.')}</b>, <span style={code}>/PARAM</span>, <span style={code}>/42</span>)}</li>
            <li>{trx('{0} The request body is passed instead: JSON arrives as an object, plain text with {1}. With an empty body, {2} is used as on GET.', <b style={{ color: 'var(--text)' }}>{tr('Input, POST.')}</b>, <span style={code}>Content-Type: text/plain</span>, <span style={code}>/PARAM</span>)}</li>
            <li>{trx('{0} Add {1} (seconds, max 300 by default) and the call returns when the flow ends: {2} with {3} on success, {4} with {5} if it fails, {6} with a {7} if it is still running.', <b style={{ color: 'var(--text)' }}>{tr('Get the result.')}</b>, <span style={code}>?wait=60</span>, <span style={code}>200</span>, <span style={code}>output</span>, <span style={code}>500</span>, <span style={code}>error</span>, <span style={code}>202</span>, <span style={code}>statusUrl</span>)}</li>
            {kerberos ? (
              <li>{trx('{0} The run is credited to the Kerberos login forwarded by the proxy. To credit another user, add {1} (or {2}). Wrong credentials are refused (401).', <b style={{ color: 'var(--text)' }}>{tr('Who runs it.')}</b>, <span style={code}>X-Orchestrator-Authorization: ApiKey &lt;key&gt;</span>, <span style={code}>Bearer &lt;token&gt;</span>)}</li>
            ) : (
            <li>{trx('{0} The URL alone is enough; the run is then credited to the API trigger (caller IP). To credit a user, add {1} (or {2}), or an SSO ticket {3} issued for this exact URL. Wrong credentials are refused (401).', <b style={{ color: 'var(--text)' }}>{tr('Who runs it.')}</b>, <span style={code}>Authorization: ApiKey &lt;key&gt;</span>, <span style={code}>Bearer &lt;token&gt;</span>, <span style={code}>?ticket=ST-…</span>)}</li>
            )}
            {kerberos ? (
              <li>{trx('{0} This server sits behind a Kerberos (GSSAPI) proxy: every call must negotiate Kerberos ({1}, {2} in PowerShell, automatic in a browser). The proxy owns {3} and refuses an {4} or {5} there (401): send those in {6} instead.', <b style={{ color: 'var(--text)' }}>{tr('Kerberos proxy.')}</b>, <span style={code}>curl --negotiate -u :</span>, <span style={code}>-UseDefaultCredentials</span>, <span style={code}>Authorization</span>, <span style={code}>ApiKey</span>, <span style={code}>Bearer</span>, <span style={code}>X-Orchestrator-Authorization</span>)}</li>
            ) : (
              <li>{trx('{0} Only a plain browser GET goes through the SSO login page. POST calls, {1} calls and calls with credentials never redirect, so scripts work.', <b style={{ color: 'var(--text)' }}>{tr('SSO.')}</b>, <span style={code}>?wait</span>)}</li>
            )}
          </ul>

          {examples.map((ex, i) => (
            <div key={i} style={{ marginTop: 8 }}>
              <div style={{ fontSize: 11, marginBottom: 3 }}>{ex.title}</div>
              <div style={{ position: 'relative' }}>
                <pre style={{
                  ...mono, margin: 0, padding: '8px 34px 8px 10px', borderRadius: 6, whiteSpace: 'pre', overflowX: 'auto',
                  background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)',
                }}>{ex.cmd}</pre>
                <button
                  type="button"
                  onClick={() => copy(ex.cmd, i)}
                  title={tr('Copy command')}
                  aria-label={tr('Copy command')}
                  className="tc-icon-btn"
                  style={{ position: 'absolute', top: 4, right: 4, width: 24, height: 24 }}
                >
                  {copied === i ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
            </div>
          ))}

          <p style={{ margin: '10px 0 0', fontSize: 11 }}>
            {tr('Keep the URL secret: anyone who has it can run the flow. Revoke the trigger to cut access.')}
          </p>
        </div>
      )}
    </div>
  );
};

export default TriggerUsageHelp;
