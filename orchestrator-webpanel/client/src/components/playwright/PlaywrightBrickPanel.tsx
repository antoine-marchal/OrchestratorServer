import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, Fingerprint, Globe, ListOrdered, Loader, LogOut, MonitorSmartphone, Rocket, Stethoscope } from 'lucide-react';
import { secretsApi } from '../../api';
import { Check, Choice, Section, ValueInput } from '../brick/brickUi';
import { BrickPanel, type BrickSection, type BrickThen } from '../brick/BrickPanel';
import type { NodeView } from '../../utils/nodeViews';
import { syntaxError } from '../../utils/playwrightScripts';
import { PairsInput, StepEditor } from './StepEditor';
import {
  PW_BROWSERS, PW_DEVICES, PW_OUTPUTS, PW_TEMPLATES, defaultPlaywrightConfig, describeUrl, engineOf, generatePlaywrightCode,
  savedKeys, validatePlaywright, type PlaywrightBrickConfig, type PwProblem,
} from '../../utils/playwrightBrick';

export interface PlaywrightBrickResult {
  config: PlaywrightBrickConfig;
  code: string;
  label: string;
  then: BrickThen;
}

interface Props {
  /** Existing brick being reconfigured. */
  initial?: { nodeId: string; views: NodeView[]; config: PlaywrightBrickConfig; label: string; codeTweaked: boolean };
  onSubmit: (r: PlaywrightBrickResult) => void;
  /** Leave the settings for another view of the node, as it is. */
  onSwitch: (view: NodeView) => void;
  onClose: () => void;
}

const full: React.CSSProperties = { width: '100%' };
const RESOURCES: [string, string][] = [['image', 'images'], ['font', 'fonts'], ['media', 'audio & video'], ['stylesheet', 'stylesheets']];

export const PlaywrightBrickPanel: React.FC<Props> = ({ initial, onSubmit, onSwitch, onClose }) => {
  const [section, setSection] = useState('page');
  const [start] = useState<PlaywrightBrickConfig>(() => initial?.config
    ? defaultPlaywrightConfig(structuredClone(initial.config)) : defaultPlaywrightConfig(PW_TEMPLATES[0].build()));
  const [cfg, setCfg] = useState(start);
  /** Steps as the template gave them: replacing those needs no confirmation. */
  const pristineSteps = useRef(start.steps);
  const [template, setTemplate] = useState(PW_TEMPLATES[0].id);
  const [label, setLabel] = useState(initial?.label || '');
  const [saved, setSaved] = useState({ cfg: start, label });
  const [secrets, setSecrets] = useState<string[]>([]);
  const set = (patch: Partial<PlaywrightBrickConfig>) => setCfg(c => ({ ...c, ...patch }));

  // Without the list (no right to read it, server away) the secret name is typed by hand.
  useEffect(() => {
    secretsApi.list<{ name: string }[]>().then(l => setSecrets([...new Set(l.map(s => s.name))].sort())).catch(() => {});
  }, []);

  const problems = useMemo(() => validatePlaywright(cfg), [cfg]);
  const code = useMemo(() => generatePlaywrightCode(cfg), [cfg]);
  const syntax = useMemo(() => problems.length ? null : syntaxError(code), [problems, code]);
  const keys = savedKeys(cfg.steps);
  const at = (step: number, part?: PwProblem['part']): PwProblem[] => problems.filter(p => p.step === step && p.part === part);
  const hasUrl = !!cfg.url.value.trim();
  const fallback = `Playwright${describeUrl(cfg) ? ` · ${cfg.url.kind === 'const' ? describeUrl(cfg) : 'page'}` : ''}`;

  const chooseTemplate = (id: string) => {
    const t = PW_TEMPLATES.find(x => x.id === id)!;
    if (cfg.steps !== pristineSteps.current && cfg.steps.length && !confirm(`Replace the steps with the template “${t.label}”?`)) return;
    setTemplate(id);
    const built = t.build();
    pristineSteps.current = built.steps!;
    set({ outputKey: '', ...built });
  };

  const dirty = label !== saved.label || JSON.stringify(cfg) !== JSON.stringify(saved.cfg);
  const apply = (then: BrickThen) => {
    // Another view asked for: with nothing (valid) to apply, just go there.
    if (then !== 'close' && then !== 'stay' && initial && (!dirty || problems.length || syntax)) { onSwitch(then); return; }
    const name = label.trim() || fallback;
    onSubmit({ config: cfg, code, label: name, then });
    setLabel(name);
    setSaved({ cfg, label: name });
  };

  const attached = cfg.browser === 'cdp';
  const list = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(', ') || 'default';
  const messages = (step: number, part?: PwProblem['part']) => at(step, part).map(p => p.message);
  const active = cfg.steps.filter(s => !s.disabled).length;
  const essential: BrickSection[] = [
    { id: 'page', label: 'Page & browser', icon: Globe, summary: describeUrl(cfg) || 'no URL', problems: messages(0) },
    { id: 'steps', label: 'Steps', icon: ListOrdered, summary: `${active} step${active === 1 ? '' : 's'}`, problems: messages(2) },
    { id: 'output', label: 'Output', icon: LogOut, summary: cfg.output === 'key' && cfg.outputKey ? `data.${cfg.outputKey}` : PW_OUTPUTS.find(o => o.id === cfg.output)?.label, problems: messages(3) },
  ];
  const optional: BrickSection[] = [
    { id: 'loading', label: 'Loading', icon: Loader, summary: list(cfg.waitUntil !== 'load' && cfg.waitUntil, !['', '30000'].includes(cfg.timeout.trim()) && `${cfg.timeout} ms`, cfg.block.length > 0 && `${cfg.block.length} blocked`), problems: [] },
    { id: 'identity', label: 'Identity', icon: Fingerprint, summary: list(cfg.profileDir, !cfg.profileDir.trim() && cfg.stateFile, cfg.httpUser, cfg.integratedAuth && 'Kerberos', cfg.headers.length > 0 && `${cfg.headers.length} headers`), problems: messages(1, 'identity') },
    { id: 'device', label: 'Device', icon: MonitorSmartphone, summary: list(cfg.device, cfg.viewport, cfg.locale, cfg.timezone), problems: messages(1, 'device') },
    ...(attached ? [] : [{ id: 'launch', label: 'Launch', icon: Rocket, summary: list(cfg.proxy, cfg.args, cfg.slowMo.trim() && `${cfg.slowMo} ms`), problems: [] }]),
    { id: 'diagnostics', label: 'Diagnostics', icon: Stethoscope, summary: list(cfg.errorScreenshot, cfg.traceFile, !attached && cfg.harFile, !attached && cfg.videoDir).replace('default', 'off'), problems: [] },
  ];

  const text = (key: keyof PlaywrightBrickConfig, name: string, placeholder = '', hint?: string) => <>
    <label className="lbl" htmlFor={`pw-${key}`}>{name}</label>
    <div>
      <input id={`pw-${key}`} value={String(cfg[key] ?? '')} onChange={e => set({ [key]: e.target.value })} placeholder={placeholder} spellCheck={false} style={full} />
      {hint && <div className="tc-brick-help">{hint}</div>}
    </div>
  </>;
  const check = (key: keyof PlaywrightBrickConfig, name: string) => <Check checked={!!cfg[key]} onChange={v => set({ [key]: v })}>{name}</Check>;
  const name = (s: string) => <span className="lbl">{s}</span>;

  return (
    <BrickPanel
      name="Playwright brick" icon={<AppWindow size={15} style={{ color: 'var(--accent-text)' }} />}
      nodeId={initial?.nodeId} views={initial?.views ?? []} label={label} onLabel={setLabel} fallback={fallback}
      groups={[{ caption: 'playwright brick', sections: essential }, { caption: 'optional', sections: optional }]} current={section} onCurrent={setSection}
      code={code} codeTitle="Backend JS" syntax={syntax} dirty={dirty} codeTweaked={!!initial?.codeTweaked} onApply={apply} onClose={onClose}>

      {/* ── 1. Browser & URL ── */}
      {section === 'page' && <>
        <Section title="Page to open">
          <ValueInput label="URL" value={cfg.url} onChange={v => set({ url: v })} example="https://example.com/orders" placeholder="`https://example.com/orders/${item.id}`" secrets={secrets} />
          <div className="tc-brick-help">A fixed address, or a JavaScript expression over <code>item</code>, the node input.</div>
          <div style={{ marginTop: 10 }}>
            <Check checked={cfg.each} onChange={each => set({ each })}
              hint={<>Off: <code>item</code> is the whole input. On: <code>item</code> is each element, in the same browser session, and the output is a list.</>}>
              Run once per element when the input is a list
            </Check>
          </div>
        </Section>
        {!initial && (
          <Section title="Start from">
            <div className="tc-brick-cards">
              {PW_TEMPLATES.map(t => <Choice key={t.id} active={template === t.id} onClick={() => chooseTemplate(t.id)} title={t.label} text={t.help} />)}
            </div>
          </Section>
        )}
        <Section title="Browser" hint="It runs on the machine that executes the node: the server, or the worker assigned to the flow.">
          <div className="tc-brick-grid">
            <label className="lbl" htmlFor="pw-browser">Use</label>
            <div>
              <select id="pw-browser" value={cfg.browser} onChange={e => set({ browser: e.target.value as PlaywrightBrickConfig['browser'], browserTarget: '' })} style={full}>
                {PW_BROWSERS.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
              <div className="tc-brick-help">{PW_BROWSERS.find(b => b.id === cfg.browser)?.help}</div>
            </div>
            {(cfg.browser === 'path' || attached) && <>
              <label className="lbl" htmlFor="pw-target">{attached ? 'DevTools endpoint' : 'Browser path'}</label>
              <input id="pw-target" value={cfg.browserTarget} onChange={e => set({ browserTarget: e.target.value })} spellCheck={false}
                placeholder={attached ? 'http://localhost:9222' : '/usr/bin/chromium'} style={{ ...full, fontFamily: 'var(--font-mono)' }} />
            </>}
            {!attached && <>{name('Window')}{check('headless', 'Headless (no window), required on a server or in a service')}</>}
          </div>
        </Section>
      </>}

      {/* ── Optional: loading, identity, device, launch, diagnostics ── */}
        {section === 'loading' && <Section title="Loading">
          <div className="tc-brick-grid">
            <label className="lbl" htmlFor="pw-waitUntil">Page is open when</label>
            <select id="pw-waitUntil" value={cfg.waitUntil} onChange={e => set({ waitUntil: e.target.value })} style={full}>
              <option value="load">the page and its resources are loaded</option>
              <option value="domcontentloaded">the HTML is parsed (faster)</option>
              <option value="networkidle">the network has been idle for 500 ms</option>
              <option value="commit">the response is received</option>
            </select>
            {text('timeout', 'Default timeout (ms)', '30000')}
            {name('Do not download')}
            <div className="flex items-center" style={{ gap: 14, minHeight: 30, flexWrap: 'wrap' }}>
              {RESOURCES.map(([id, l]) => (
                <label key={id} className="flex items-center gap-2">
                  <input type="checkbox" checked={cfg.block.includes(id)} onChange={e => set({ block: e.target.checked ? [...cfg.block, id] : cfg.block.filter(x => x !== id) })} /> {l}
                </label>
              ))}
            </div>
          </div>
        </Section>}
        {section === 'identity' && <Section title="Identity">
          <div className="tc-brick-grid">
            {cfg.browser !== 'cdp' && text('profileDir', 'Profile folder', 'profiles/erp', 'Keeps cookies and sign-ins between runs. One run at a time per folder.')}
            {!cfg.profileDir.trim() && text('stateFile', 'Session file', 'session.json', 'Cookies and localStorage are loaded from it if it exists, and saved to it at the end. Holds live sessions: keep it private.')}
            {text('httpUser', 'HTTP login', 'user', 'For sites asking through the browser\'s own login box (Basic, Digest, NTLM).')}
            {cfg.httpUser.trim() && <>
              {name('HTTP password')}
              {secrets.length ? (
                <select aria-label="HTTP password secret" value={cfg.httpSecret} onChange={e => set({ httpSecret: e.target.value })} style={full}>
                  <option value="">— choose a secret —</option>
                  {secrets.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              ) : <input aria-label="HTTP password secret" value={cfg.httpSecret} onChange={e => set({ httpSecret: e.target.value })} placeholder="SECRET_NAME" style={full} />}
            </>}
            {engineOf(cfg.browser) === 'chromium' && cfg.browser !== 'cdp' && text('integratedAuth', 'Kerberos / NTLM hosts', '*.corp.example', 'Hosts that receive the Windows or Kerberos identity of the account running the node. Set a profile folder too: private sessions do not send it.')}
            {name('HTTP headers')}
            <PairsInput label="Header" value={cfg.headers} onChange={headers => set({ headers })} secrets={secrets} />
          </div>
        </Section>}
        {section === 'device' && <Section title="Device">
          <div className="tc-brick-grid">
            <label className="lbl" htmlFor="pw-device">Emulate</label>
            <select id="pw-device" value={cfg.device} onChange={e => set({ device: e.target.value })} style={full}>
              <option value="">none</option>
              {PW_DEVICES.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            {text('viewport', 'Window size', '1280x720')}
            {text('locale', 'Language', 'fr-FR')}
            {text('timezone', 'Time zone', 'Europe/Paris')}
            <label className="lbl" htmlFor="pw-colorScheme">Colour scheme</label>
            <select id="pw-colorScheme" value={cfg.colorScheme} onChange={e => set({ colorScheme: e.target.value })} style={full}>
              <option value="">default</option><option value="light">light</option><option value="dark">dark</option>
            </select>
            {text('geolocation', 'Geolocation', '48.8566, 2.3522')}
            {text('userAgent', 'User agent', 'the browser\'s own')}
          </div>
          <div style={{ display: 'flex', gap: 16, marginTop: 10, flexWrap: 'wrap' }}>
            {check('ignoreHTTPSErrors', 'Accept invalid certificates')}
            {check('javaScriptDisabled', 'Disable the page\'s JavaScript')}
          </div>
        </Section>}
        {section === 'launch' && !attached && (
          <Section title="Launch">
            <div className="tc-brick-grid">
              {text('proxy', 'Proxy', 'http://proxy:3128')}
              {cfg.proxy.trim() && text('proxyBypass', 'Except for', '.corp.example, localhost')}
              {text('args', 'Browser arguments', '--no-sandbox --disable-gpu')}
              {text('slowMo', 'Slow down (ms)', '0', 'Delay added to every action, to watch a run in a visible window.')}
            </div>
          </Section>
        )}
        {section === 'diagnostics' && <Section title="Diagnostics">
          <div className="tc-brick-grid">
            {text('errorScreenshot', 'Screenshot on failure', 'failure.png')}
            {text('traceFile', 'Playwright trace', 'trace.zip', 'Every action with its page, to replay on trace.playwright.dev or with “playwright show-trace”.')}
            {cfg.browser !== 'cdp' && <>
              {text('harFile', 'Network log (HAR)', 'network.har')}
              {text('videoDir', 'Video folder', 'videos', 'Needs Playwright\'s ffmpeg on the machine (playwright install ffmpeg).')}
            </>}
          </div>
          <div className="tc-brick-help">Paths are relative to the execution folder of the server or worker.</div>
        </Section>}

      {/* ── 3. Steps ── */}
      {section === 'steps' && <Section title="Steps" hint={<>
          Run in order. Each input is a fixed <b>value</b>, a JavaScript <b>expression</b> or a <b>secret</b>. Expressions see <code>item</code> ({cfg.each ? 'the current element' : 'the node input'}), <code>data</code> (what earlier steps saved), <code>page</code> and the flow variables.
        </>}>
        <StepEditor steps={cfg.steps} onChange={steps => set({ steps })} problems={at(2)} secrets={secrets} hasUrl={hasUrl} />
      </Section>}

      {/* ── 4. Output & code ── */}
      {section === 'output' && (
        <Section title="Node output">
          <div className="tc-brick-cards">
            {PW_OUTPUTS.map(o => <Choice key={o.id} active={cfg.output === o.id} title={o.label} text={o.help}
              onClick={() => set({ output: o.id, ...(o.id === 'key' && !keys.includes(cfg.outputKey) ? { outputKey: keys[keys.length - 1] || '' } : {}) })} />)}
          </div>
          {cfg.output === 'key' && (
            <select aria-label="Saved value to output" value={keys.includes(cfg.outputKey) ? cfg.outputKey : ''} onChange={e => set({ outputKey: e.target.value })} style={{ ...full, marginTop: 8 }}>
              <option value="">{keys.length ? '— choose —' : 'no step saves a value'}</option>
              {keys.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
          )}
          {cfg.output === 'custom' && (
            <input aria-label="Output expression" value={cfg.outputExpr} onChange={e => set({ outputExpr: e.target.value })} spellCheck={false}
              placeholder="({ id: item.id, rows: data.rows.length })" style={{ ...full, marginTop: 8, fontFamily: 'var(--font-mono)' }} />
          )}
          <div className="tc-brick-help">
            {keys.length ? <>Saved by the steps: {keys.map((k, i) => <React.Fragment key={k}>{i > 0 && ', '}<code>{k}</code></React.Fragment>)}. </> : 'No step saves a value. '}
            {cfg.each && 'The node outputs the list of results.'}
          </div>
          {cfg.each && <div style={{ marginTop: 6 }}>{check('keepGoing', 'Keep going when an element fails (its result is { _error, item })')}</div>}
        </Section>
      )}
    </BrickPanel>
  );
};

export default PlaywrightBrickPanel;
