// Playwright brick — a guided node that drives a real browser.
//
// Same principle as the MDM brick (utils/mdmBrick.ts): the brick is an ordinary
// `jsbackend` node whose `data.playwright` holds the guided configuration, and
// whose code is GENERATED from it. The server, the workers and the execution
// views run it like any code node; `codeHash` tells generated code from code
// the user edited afterwards.
//
// The steps are table-driven: PW_STEPS declares what each one asks for (the
// assistant renders it) and the Playwright code it produces.

/** A fixed text, a JS expression (over item, data, page…), or the name of an Orchestrator secret. */
export interface PwValue { kind: 'const' | 'expr' | 'secret'; value: string }

export type PwBy = 'css' | 'role' | 'text' | 'label' | 'placeholder' | 'testid' | 'title' | 'alt' | 'xpath';

/** How to find an element on the page. */
export interface PwTarget {
  by: PwBy;
  value: PwValue;
  /** by === 'role': accessible name. */
  name?: string;
  exact?: boolean;
  /** '' = must be unique, 'first', 'last', or a 1-based position. */
  nth?: string;
  /** CSS selector of the iframe holding the element. */
  frame?: string;
}

/** One property of the objects extracted by the "list" step. */
export interface PwField { name: string; selector: string; attr: string }
export interface PwPair { name: string; value: PwValue }

export interface PwStep {
  id: string;
  type: string;
  params: Record<string, any>;
  /** Key of `data` the result is stored under. */
  saveAs?: string;
  /** Run only when this expression is true. */
  when?: string;
  /** Log and carry on when the step fails. */
  optional?: boolean;
  disabled?: boolean;
  /** Milliseconds; empty = the brick's default. */
  timeout?: string;
}

export type PwBrowser = 'auto' | 'msedge' | 'chrome' | 'chromium' | 'firefox' | 'webkit' | 'path' | 'cdp';
export type PwOutput = 'data' | 'key' | 'merge' | 'text' | 'html' | 'custom';

export interface PlaywrightBrickConfig {
  url: PwValue;
  waitUntil: string;
  browser: PwBrowser;
  /** browser === 'path': executable; 'cdp': DevTools endpoint. */
  browserTarget: string;
  headless: boolean;
  slowMo: string;
  args: string;
  /** Default timeout of every step, in ms. */
  timeout: string;
  /** Persistent profile folder: keeps cookies, certificates and SSO between runs. */
  profileDir: string;
  /** JSON file cookies/localStorage are loaded from and saved to. */
  stateFile: string;
  device: string;
  viewport: string;
  locale: string;
  timezone: string;
  colorScheme: string;
  userAgent: string;
  geolocation: string;
  proxy: string;
  proxyBypass: string;
  httpUser: string;
  httpSecret: string;
  /** Hosts allowed to receive the Kerberos/NTLM identity of the account running the node. */
  integratedAuth: string;
  headers: PwPair[];
  ignoreHTTPSErrors: boolean;
  javaScriptDisabled: boolean;
  /** Resource types never downloaded (image, font, media, stylesheet). */
  block: string[];
  errorScreenshot: string;
  traceFile: string;
  videoDir: string;
  harFile: string;
  steps: PwStep[];
  /** Run once per element of `input` instead of once. */
  each: boolean;
  /** each: a failing element yields { _error } instead of failing the node. */
  keepGoing: boolean;
  output: PwOutput;
  outputKey: string;
  outputExpr: string;
  /** Hash of the code generated last; differs from the node's code once it is edited by hand. */
  codeHash?: string;
}

export const constant = (value = ''): PwValue => ({ kind: 'const', value });
export const expression = (value = ''): PwValue => ({ kind: 'expr', value });
export const css = (value = '', extra: Partial<PwTarget> = {}): PwTarget => ({ by: 'css', value: constant(value), ...extra });

export function defaultPlaywrightConfig(partial: Partial<PlaywrightBrickConfig> = {}): PlaywrightBrickConfig {
  return {
    url: constant(), waitUntil: 'load', browser: 'auto', browserTarget: '', headless: true, slowMo: '', args: '', timeout: '30000',
    profileDir: '', stateFile: '', device: '', viewport: '', locale: '', timezone: '', colorScheme: '', userAgent: '', geolocation: '',
    proxy: '', proxyBypass: '', httpUser: '', httpSecret: '', integratedAuth: '', headers: [], ignoreHTTPSErrors: false, javaScriptDisabled: false, block: [],
    errorScreenshot: '', traceFile: '', videoDir: '', harFile: '',
    steps: [], each: false, keepGoing: false, output: 'data', outputKey: '', outputExpr: 'data', ...partial,
  };
}

export const PW_BROWSERS: { id: PwBrowser; label: string; help: string }[] = [
  { id: 'auto', label: 'Automatic', help: 'Edge, else Chrome, else Playwright\'s Chromium — whichever the machine has.' },
  { id: 'msedge', label: 'Edge', help: 'The installed Microsoft Edge.' },
  { id: 'chrome', label: 'Chrome', help: 'The installed Google Chrome.' },
  { id: 'chromium', label: 'Chromium', help: 'Playwright\'s build (playwright install chromium).' },
  { id: 'firefox', label: 'Firefox', help: 'Playwright\'s build (playwright install firefox).' },
  { id: 'webkit', label: 'WebKit', help: 'Safari\'s engine (playwright install webkit).' },
  { id: 'path', label: 'Executable', help: 'A Chromium-based browser at a given path.' },
  { id: 'cdp', label: 'Running browser', help: 'Attach to a browser started with --remote-debugging-port.' },
];

export const PW_DEVICES = ['Desktop Chrome HiDPI', 'Desktop Edge', 'Desktop Firefox', 'Desktop Safari', 'iPhone 17', 'iPhone 15', 'iPhone SE (3rd gen)', 'iPad (gen 11)', 'iPad Pro 11', 'Pixel 10', 'Pixel 7', 'Galaxy S24', 'Galaxy Tab S9'];

export const PW_BY_LABELS: Record<PwBy, string> = {
  css: 'CSS', role: 'role', text: 'text', label: 'label', placeholder: 'placeholder', testid: 'test id', title: 'title', alt: 'alt text', xpath: 'XPath',
};

export const PW_OUTPUTS: { id: PwOutput; label: string; help: string }[] = [
  { id: 'data', label: 'Everything saved', help: 'The `data` object, one key per saved step.' },
  { id: 'key', label: 'One saved value', help: 'A single key of `data`.' },
  { id: 'merge', label: 'The input, enriched', help: '`item` with the saved values added.' },
  { id: 'text', label: 'Page text', help: 'URL, title, HTTP status and visible text.' },
  { id: 'html', label: 'Page HTML', help: 'The HTML as rendered, scripts included.' },
  { id: 'custom', label: 'Custom expression', help: 'Over data, item, page and response.' },
];

/* ─── code helpers ────────────────────────────────────────────────────────── */

const js = (v: unknown) => JSON.stringify(v);
const indent = (s: string, n = 2) => s.replace(/^(?=.)/gm, ' '.repeat(n));
const trimExpr = (s: string | undefined) => (s || '').trim().replace(/;+$/, '').trim();
const hasValue = (v: PwValue | undefined) => !!v && !!String(v.value ?? '').trim();
const number = (s: unknown): number | undefined => {
  const n = Number(s);
  return s === undefined || s === null || String(s).trim() === '' || !Number.isFinite(n) ? undefined : n;
};

/** Raw text around the placeholder: the secret is pasted verbatim, and may hold quotes or backslashes. */
const secretCode = (name: string) => 'String.raw`${{ secrets.' + name.trim() + ' }}`';

export function pwValueCode(v: PwValue | undefined): string {
  if (!v || !hasValue(v)) return "''";
  if (v.kind === 'secret') return secretCode(v.value);
  if (v.kind === 'expr') {
    const e = trimExpr(v.value);
    return /^[\w$]+(\??\.[\w$]+|\[\d+\])*$/.test(e) ? e : `(${e})`;
  }
  return js(v.value);
}

/** Text argument: an expression may well give a number, which Playwright refuses. */
const textCode = (v: PwValue | undefined) => v?.kind === 'expr' && hasValue(v) ? `String(${trimExpr(v.value)})` : pwValueCode(v);

/** { a: 1, b: 'x' } from code fragments, skipping undefined; '' when empty. */
function objectCode(entries: Record<string, string | undefined | false>): string {
  const parts = Object.entries(entries).filter(([, v]) => v !== undefined && v !== false && v !== '').map(([k, v]) => `${k}: ${v}`);
  return parts.length ? `{ ${parts.join(', ')} }` : '';
}
const call = (...args: string[]) => `(${args.filter(Boolean).join(', ')})`;

export function targetCode(t: PwTarget | undefined): string {
  if (!t) return "page.locator('body')";
  const root = t.frame?.trim() ? `page.frameLocator(${js(t.frame.trim())})` : 'page';
  const v = textCode(t.value);
  const exact = t.exact ? 'true' : undefined;
  let code: string;
  switch (t.by) {
    case 'role': code = `${root}.getByRole${call(v, objectCode({ name: t.name?.trim() ? js(t.name.trim()) : undefined, exact }))}`; break;
    case 'text': code = `${root}.getByText${call(v, objectCode({ exact }))}`; break;
    case 'label': code = `${root}.getByLabel${call(v, objectCode({ exact }))}`; break;
    case 'placeholder': code = `${root}.getByPlaceholder${call(v, objectCode({ exact }))}`; break;
    case 'title': code = `${root}.getByTitle${call(v, objectCode({ exact }))}`; break;
    case 'alt': code = `${root}.getByAltText${call(v, objectCode({ exact }))}`; break;
    case 'testid': code = `${root}.getByTestId(${v})`; break;
    case 'xpath': code = `${root}.locator(${t.value.kind === 'const' ? js('xpath=' + t.value.value) : `'xpath=' + ${v}`})`; break;
    default: code = `${root}.locator(${v})`;
  }
  const position = number(t.nth);
  if (t.nth === 'first' || t.nth === 'last') code += `.${t.nth}()`;
  else if (position !== undefined) code += `.nth(${Math.max(0, position - 1)})`;
  return code;
}

/** A /regex/ typed by the user as a regex literal, or null. */
function regexLiteral(v: PwValue | undefined): string | null {
  if (v?.kind !== 'const' || !/^\/.+\/[a-z]*$/.test(v.value.trim())) return null;
  const text = v.value.trim();
  const end = text.lastIndexOf('/');
  // "/api/" and "/api/s" are paths, not regexes: require a regex-only character, or the i flag.
  if (!/[\\^$*+?()[\]{}|]/.test(text.slice(1, end)) && text.slice(end + 1) !== 'i') return null;
  try { return String(new RegExp(text.slice(1, end), text.slice(end + 1))); } catch { return null; }
}
/** URL matcher for page.route / waitForURL: glob or /regex/. */
const urlGlob = (v: PwValue | undefined) => regexLiteral(v) ?? textCode(v);
/** Boolean code telling whether `url` contains the text or matches the /regex/. */
const urlTest = (v: PwValue | undefined, url: string) => {
  const re = regexLiteral(v);
  return re ? `${re}.test(${url})` : `${url}.includes(${textCode(v)})`;
};

/** A browser-side function from what the user typed: a whole function, statements with return, or an expression. */
export function browserFunction(source: string | undefined, params = ''): string {
  const code = (source || '').trim();
  const expr = trimExpr(code);
  if (!expr) return `(${params}) => undefined`;
  if (/^(async\s*)?(\([^()]*\)|[\w$]+)\s*=>/.test(expr) || /^(async\s+)?function\b/.test(expr)) return expr;
  const statements = /\breturn\b|;/.test(expr) || /^(const|let|var|if|for|while|try|switch|throw)\b/.test(expr) || /^\s*\/\//m.test(expr);
  return statements ? `async (${params}) => {\n${indent(code)}\n}` : `(${params}) => (${expr})`;
}

export const dataKey = (key: string) => /^[A-Za-z_$][\w$]*$/.test(key) ? `data.${key}` : `data[${js(key)}]`;

const pairsCode = (pairs: PwPair[] | undefined) => {
  const rows = (pairs || []).filter(p => p.name.trim());
  return rows.length ? `{ ${rows.map(p => `${js(p.name.trim())}: ${textCode(p.value)}`).join(', ')} }` : '{}';
};

const splitList = (s: string) => s.split(/[\n,;]/).map(x => x.trim()).filter(Boolean);

/* ─── steps ───────────────────────────────────────────────────────────────── */

export type PwParamKind = 'target' | 'value' | 'text' | 'number' | 'select' | 'bool' | 'js' | 'fields' | 'pairs';

export interface PwParamDef {
  key: string;
  label: string;
  kind: PwParamKind;
  required?: boolean;
  options?: { value: string; label: string }[];
  placeholder?: string;
  help?: string;
  /** target: the step works on every match, so none has to be unique. */
  many?: boolean;
  initial?: unknown;
}

export type PwGroup = 'before opening' | 'navigate' | 'interact' | 'wait' | 'extract' | 'files' | 'network' | 'logic';

export interface PwStepDef {
  type: string;
  group: PwGroup;
  label: string;
  help: string;
  params: PwParamDef[];
  /** The step yields a value: it must ('required') or may ('optional') be saved in `data`. */
  saves?: 'required' | 'optional';
  saveHint?: string;
  /** Honours the per-step timeout. */
  timed?: boolean;
  /** Has to be in place before the page loads. */
  setup?: boolean;
  /**
   * Code of the step. `value` is an expression, stored under the save key;
   * `code` is made of statements, with `save(expr)` writing the store itself.
   */
  gen: (p: Record<string, any>, x: { timeout?: string; save: (expr: string) => string; key: string }) => { code?: string; value?: string };
}

const target = (label = 'Element', extra: Partial<PwParamDef> = {}): PwParamDef => ({ key: 'target', label, kind: 'target', required: true, ...extra });
const choices = (...values: (string | [string, string])[]) => values.map(v => Array.isArray(v) ? { value: v[0], label: v[1] } : { value: v, label: v });
const WAIT_UNTIL = choices(['load', 'load — page and resources'], ['domcontentloaded', 'domcontentloaded — HTML parsed'], ['networkidle', 'networkidle — no request for 500 ms'], ['commit', 'commit — response received']);
const READ_AS = choices(['json', 'JSON (text when it is not)'], ['text', 'text'], ['base64', 'base64'], ['status', 'status and headers only']);

/** Expression reading a browser `Response` or an API response held in variable `r`. */
const readResponse = (r: string, as: string) =>
  as === 'text' ? `await ${r}.text()`
    : as === 'base64' ? `(await ${r}.body()).toString('base64')`
      : as === 'status' ? `{ url: ${r}.url(), status: ${r}.status(), headers: ${r}.headers() }`
        : `await ${r}.json().catch(() => ${r}.text())`;

/** Runs in the page: turns each row element into an object. */
const ROWS_TO_OBJECTS = `(rows, fields) => rows.map(row => Object.fromEntries(fields.map(f => {
  const el = f.selector ? row.querySelector(f.selector) : row;
  if (!el) return [f.name, null];
  if (!f.attr) return [f.name, (el.innerText ?? el.textContent ?? '').trim()];
  return [f.name, typeof el[f.attr] === 'string' ? el[f.attr] : el.getAttribute(f.attr)];
})))`;

const TABLE_TO_OBJECTS = `table => {
  const [head = [], ...body] = [...table.rows].map(row => [...row.cells].map(cell => cell.innerText.trim()));
  return body.map(cells => Object.fromEntries(cells.map((text, i) => [head[i] || 'column' + (i + 1), text])));
}`;

export const PW_STEPS: PwStepDef[] = [
  /* before opening */
  {
    type: 'capture', group: 'before opening', label: 'Capture responses', setup: true, saves: 'required', saveHint: 'calls',
    help: 'Record the answers of the calls the page makes (its own API): often cleaner than reading the DOM.',
    params: [
      { key: 'url', label: 'URL contains', kind: 'value', required: true, placeholder: '/api/orders or /orders\\/\\d+/' },
      { key: 'read', label: 'Read as', kind: 'select', options: READ_AS, initial: 'json' },
    ],
    gen: (p, x) => ({
      code: `${x.save('[]')}\npage.on('response', r => {\n  if (!${urlTest(p.url, 'r.url()')}) return;\n  pending.push((async () => {\n    const body = ${readResponse('r', p.read)};\n    ${dataKey(x.key)}.push({ url: r.url(), status: r.status(), body });\n  })().catch(() => {}));\n});`,
    }),
  },
  {
    type: 'mock', group: 'before opening', label: 'Mock a response', setup: true, help: 'Answer matching requests yourself instead of letting them reach the network.',
    params: [
      { key: 'url', label: 'URL pattern', kind: 'value', required: true, placeholder: '**/api/config' },
      { key: 'status', label: 'Status', kind: 'number', initial: '200' },
      { key: 'type', label: 'Content type', kind: 'text', initial: 'application/json' },
      { key: 'body', label: 'Body', kind: 'value', placeholder: '{ enabled: true }' },
    ],
    gen: p => ({
      code: `await page.route(${urlGlob(p.url)}, route => {\n  const body = ${pwValueCode(p.body)};\n  return route.fulfill({ status: ${number(p.status) ?? 200}, contentType: ${js(p.type || 'application/json')}, body: typeof body === 'string' ? body : JSON.stringify(body) });\n});`,
    }),
  },
  {
    type: 'block', group: 'before opening', label: 'Block requests', setup: true, help: 'Abort the requests matching a pattern (ads, trackers, heavy assets).',
    params: [{ key: 'url', label: 'URL pattern', kind: 'value', required: true, placeholder: '**/analytics/**' }],
    gen: p => ({ code: `await page.route(${urlGlob(p.url)}, route => route.abort());` }),
  },
  {
    type: 'cookies', group: 'before opening', label: 'Add cookies', setup: true, help: 'Inject cookies, for instance a session obtained by a previous node.',
    params: [{ key: 'cookies', label: 'Cookies', kind: 'value', required: true, initial: expression("[{ name: 'session', value: item.token, url: 'https://example.com' }]"), help: 'A list of { name, value, url } or { name, value, domain, path }.' }],
    gen: p => ({ code: `await context.addCookies(${p.cookies?.kind === 'const' ? `JSON.parse(${pwValueCode(p.cookies)})` : pwValueCode(p.cookies)});` }),
  },
  {
    type: 'initScript', group: 'before opening', label: 'Inject script', setup: true, help: 'JavaScript run in every page before the site\'s own scripts.',
    params: [{ key: 'code', label: 'JavaScript', kind: 'js', required: true, placeholder: "localStorage.setItem('lang', 'fr');" }],
    gen: p => ({ code: `await page.addInitScript(${browserFunction(p.code)});` }),
  },
  {
    type: 'dialogs', group: 'before opening', label: 'Answer dialogs', setup: true, help: 'alert / confirm / prompt boxes are dismissed unless this step says otherwise.',
    params: [
      { key: 'action', label: 'Answer', kind: 'select', options: choices(['accept', 'accept (OK)'], ['dismiss', 'dismiss (Cancel)']), initial: 'accept' },
      { key: 'text', label: 'Prompt text', kind: 'value' },
    ],
    gen: p => ({ code: `page.on('dialog', dialog => dialog.${p.action === 'dismiss' ? 'dismiss()' : `accept(${hasValue(p.text) ? textCode(p.text) : ''})`}.catch(() => {}));` }),
  },
  {
    type: 'console', group: 'before opening', label: 'Log browser console', setup: true, help: 'Copy the page\'s console messages and uncaught errors to the node log.',
    params: [],
    gen: () => ({ code: `page.on('console', message => console.log('[page] ' + message.text()));\npage.on('pageerror', error => console.log('[page] ' + error.message));` }),
  },

  /* navigate */
  {
    type: 'goto', group: 'navigate', label: 'Go to URL', timed: true, help: 'Open another address in the current tab.',
    params: [
      { key: 'url', label: 'URL', kind: 'value', required: true, placeholder: "'https://example.com/' + item.id" },
      { key: 'waitUntil', label: 'Wait until', kind: 'select', options: WAIT_UNTIL, initial: 'load' },
    ],
    gen: (p, x) => ({ code: `response = await page.goto${call(textCode(p.url), objectCode({ waitUntil: js(p.waitUntil || 'load'), timeout: x.timeout }))};` }),
  },
  {
    type: 'history', group: 'navigate', label: 'Reload / back / forward', timed: true, help: 'Same as the browser buttons.',
    params: [{ key: 'action', label: 'Action', kind: 'select', options: choices(['reload', 'reload'], ['goBack', 'back'], ['goForward', 'forward']), initial: 'reload' }],
    gen: (p, x) => ({ code: `response = await page.${p.action || 'reload'}(${objectCode({ timeout: x.timeout })});` }),
  },
  {
    type: 'popup', group: 'navigate', label: 'Click opening a tab', timed: true, help: 'Click, then continue in the tab or popup it opens.',
    params: [target()],
    gen: (p, x) => ({
      code: `{\n  const popup = page.waitForEvent('popup'${x.timeout ? `, { timeout: ${x.timeout} }` : ''});\n  popup.catch(() => {});\n  await ${targetCode(p.target)}.click(${objectCode({ timeout: x.timeout })});\n  page = await popup;\n  await page.waitForLoadState();\n}`,
    }),
  },
  {
    type: 'newTab', group: 'navigate', label: 'Open a new tab', timed: true, help: 'Continue in a new tab of the same session.',
    params: [{ key: 'url', label: 'URL', kind: 'value', required: true }],
    gen: (p, x) => ({ code: `page = await context.newPage();\nresponse = await page.goto${call(textCode(p.url), objectCode({ timeout: x.timeout }))};` }),
  },
  {
    type: 'switchTab', group: 'navigate', label: 'Switch tab', help: 'Continue in another open tab, optionally closing the current one.',
    params: [
      { key: 'url', label: 'Tab whose URL contains', kind: 'value', help: 'Empty: the previous tab.' },
      { key: 'close', label: 'Close the current tab', kind: 'bool', initial: false },
    ],
    gen: p => ({
      code: `{\n  const current = page;\n  // Edge adds pages of its own (its downloads panel, for one).\n  const others = context.pages().filter(p => p !== current && !/^(edge|chrome|devtools):/.test(p.url()));\n  const next = ${hasValue(p.url) ? `others.find(p => ${urlTest(p.url, 'p.url()')})` : 'others.at(-1)'};\n  if (!next) throw new Error('Switch tab: no matching tab is open');\n  page = next;\n  await page.bringToFront();${p.close ? '\n  await current.close();' : ''}\n}`,
    }),
  },

  /* interact */
  {
    type: 'click', group: 'interact', label: 'Click', timed: true, help: 'Waits for the element to be visible, stable and enabled, then clicks.',
    params: [
      target(),
      { key: 'button', label: 'Button', kind: 'select', options: choices('left', 'right', 'middle'), initial: 'left' },
      { key: 'count', label: 'Clicks', kind: 'select', options: choices(['1', 'single'], ['2', 'double']), initial: '1' },
      { key: 'modifier', label: 'Holding', kind: 'select', options: choices(['', '—'], 'Control', 'Shift', 'Alt', 'Meta'), initial: '' },
      { key: 'force', label: 'Click even if covered or disabled', kind: 'bool', initial: false },
    ],
    gen: (p, x) => ({
      code: `await ${targetCode(p.target)}.click(${objectCode({
        button: p.button && p.button !== 'left' ? js(p.button) : undefined, clickCount: p.count === '2' ? '2' : undefined,
        modifiers: p.modifier ? `[${js(p.modifier)}]` : undefined, force: p.force ? 'true' : undefined, timeout: x.timeout,
      })});`,
    }),
  },
  {
    type: 'fill', group: 'interact', label: 'Fill a field', timed: true, help: 'Replace the content of an input, textarea or editable element.',
    params: [target('Field'), { key: 'value', label: 'Text', kind: 'value' }],
    gen: (p, x) => ({ code: `await ${targetCode(p.target)}.fill${call(textCode(p.value), objectCode({ timeout: x.timeout }))};` }),
  },
  {
    type: 'type', group: 'interact', label: 'Type key by key', timed: true, help: 'For fields that react to each keystroke (autocomplete, masks).',
    params: [target('Field'), { key: 'value', label: 'Text', kind: 'value', required: true }, { key: 'delay', label: 'Delay between keys (ms)', kind: 'number', initial: '50' }],
    gen: (p, x) => ({ code: `await ${targetCode(p.target)}.pressSequentially${call(textCode(p.value), objectCode({ delay: number(p.delay)?.toString(), timeout: x.timeout }))};` }),
  },
  {
    type: 'press', group: 'interact', label: 'Press a key', timed: true, help: 'Enter, Escape, Tab, ArrowDown, Control+A…',
    params: [{ key: 'key', label: 'Key', kind: 'text', required: true, initial: 'Enter' }, target('On element', { required: false, help: 'Empty: whatever has the focus.' })],
    gen: (p, x) => ({
      code: hasValue(p.target?.value)
        ? `await ${targetCode(p.target)}.press${call(js(p.key), objectCode({ timeout: x.timeout }))};`
        : `await page.keyboard.press(${js(p.key)});`,
    }),
  },
  {
    type: 'select', group: 'interact', label: 'Choose in a list', timed: true, help: 'Pick an option of a <select>. For custom dropdowns, use two clicks.',
    params: [
      target('List'),
      { key: 'value', label: 'Option', kind: 'value', required: true },
      { key: 'by', label: 'Option is given by', kind: 'select', options: choices(['any', 'value or label'], ['index', 'position (from 0)']), initial: 'any' },
    ],
    gen: (p, x) => ({ code: `await ${targetCode(p.target)}.selectOption${call(p.by === 'index' ? `{ index: Number(${pwValueCode(p.value)}) }` : textCode(p.value), objectCode({ timeout: x.timeout }))};` }),
  },
  {
    type: 'check', group: 'interact', label: 'Check / uncheck', timed: true, help: 'Set a checkbox, radio button or switch.',
    params: [target(), { key: 'state', label: 'State', kind: 'select', options: choices(['true', 'checked'], ['false', 'unchecked']), initial: 'true' }],
    gen: (p, x) => ({ code: `await ${targetCode(p.target)}.setChecked${call(p.state === 'false' ? 'false' : 'true', objectCode({ timeout: x.timeout }))};` }),
  },
  {
    type: 'hover', group: 'interact', label: 'Hover', timed: true, help: 'Move the pointer over an element (menus, tooltips).',
    params: [target()],
    gen: (p, x) => ({ code: `await ${targetCode(p.target)}.hover(${objectCode({ timeout: x.timeout })});` }),
  },
  {
    type: 'drag', group: 'interact', label: 'Drag and drop', timed: true, help: 'Drag an element onto another.',
    params: [target('Drag'), { key: 'to', label: 'Drop on', kind: 'target', required: true }],
    gen: (p, x) => ({ code: `await ${targetCode(p.target)}.dragTo${call(targetCode(p.to), objectCode({ timeout: x.timeout }))};` }),
  },
  {
    type: 'scroll', group: 'interact', label: 'Scroll', timed: true, help: 'To an element, by an amount, or down until the page stops growing (infinite lists).',
    params: [
      { key: 'mode', label: 'Scroll', kind: 'select', options: choices(['end', 'down until nothing more loads'], ['element', 'to the element'], ['by', 'by a number of pixels']), initial: 'end' },
      target('Element', { required: false, help: 'Only for “to the element”.' }),
      { key: 'pixels', label: 'Pixels', kind: 'number', initial: '800' },
      { key: 'max', label: 'Max scrolls', kind: 'number', initial: '20' },
    ],
    gen: (p, x) => p.mode === 'element'
      ? { code: `await ${targetCode(p.target)}.scrollIntoViewIfNeeded(${objectCode({ timeout: x.timeout })});` }
      : p.mode === 'by'
        ? { code: `await page.mouse.wheel(0, ${number(p.pixels) ?? 800});` }
        : { code: `for (let n = 0, height = 0; n < ${number(p.max) ?? 20}; n++) {\n  const now = await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return document.documentElement.scrollHeight; });\n  if (now === height) break;\n  height = now;\n  await page.waitForTimeout(1000);\n}` },
  },
  {
    type: 'upload', group: 'interact', label: 'Upload files', timed: true, help: 'Give files to an <input type="file">, or to the chooser a button opens.',
    params: [
      target('Input or button'),
      { key: 'files', label: 'File path(s)', kind: 'value', required: true, placeholder: "item.file  or  ['a.pdf', 'b.pdf']", help: 'Paths on the machine running the node.' },
      { key: 'chooser', label: 'The element is a button opening a file chooser', kind: 'bool', initial: false },
    ],
    gen: (p, x) => p.chooser
      ? { code: `{\n  const chooser = page.waitForEvent('filechooser'${x.timeout ? `, { timeout: ${x.timeout} }` : ''});\n  chooser.catch(() => {});\n  await ${targetCode(p.target)}.click(${objectCode({ timeout: x.timeout })});\n  await (await chooser).setFiles(${pwValueCode(p.files)});\n}` }
      : { code: `await ${targetCode(p.target)}.setInputFiles${call(pwValueCode(p.files), objectCode({ timeout: x.timeout }))};` },
  },

  /* wait */
  {
    type: 'waitFor', group: 'wait', label: 'Wait for an element', timed: true, help: 'Actions already wait for their own element: use this for spinners and late content.',
    params: [target(), { key: 'state', label: 'Until it is', kind: 'select', options: choices('visible', 'hidden', ['attached', 'in the page'], ['detached', 'gone from the page']), initial: 'visible' }],
    gen: (p, x) => ({ code: `await ${targetCode(p.target)}.waitFor(${objectCode({ state: js(p.state || 'visible'), timeout: x.timeout })});` }),
  },
  {
    type: 'waitUrl', group: 'wait', label: 'Wait for a URL', timed: true, help: 'After a login or redirect.',
    params: [{ key: 'url', label: 'URL pattern', kind: 'value', required: true, placeholder: '**/dashboard' }],
    gen: (p, x) => ({ code: `await page.waitForURL${call(urlGlob(p.url), objectCode({ timeout: x.timeout }))};` }),
  },
  {
    type: 'waitLoad', group: 'wait', label: 'Wait for loading', timed: true, help: 'Until the page reaches a loading state.',
    params: [{ key: 'state', label: 'State', kind: 'select', options: WAIT_UNTIL.filter(o => o.value !== 'commit'), initial: 'networkidle' }],
    gen: (p, x) => ({ code: `await page.waitForLoadState${call(js(p.state || 'networkidle'), objectCode({ timeout: x.timeout }))};` }),
  },
  {
    type: 'waitFunction', group: 'wait', label: 'Wait for a condition', timed: true, help: 'Until JavaScript run in the page returns something true.',
    params: [{ key: 'code', label: 'JavaScript (in the page)', kind: 'js', required: true, placeholder: "document.querySelectorAll('.row').length > 10" }],
    gen: (p, x) => ({ code: `await page.waitForFunction${call(browserFunction(p.code), x.timeout ? 'undefined' : '', objectCode({ timeout: x.timeout }))};` }),
  },
  {
    type: 'sleep', group: 'wait', label: 'Pause', help: 'A fixed delay. Prefer waiting for something.',
    params: [{ key: 'ms', label: 'Milliseconds', kind: 'number', required: true, initial: '1000' }],
    gen: p => ({ code: `await page.waitForTimeout(${number(p.ms) ?? 1000});` }),
  },

  /* extract */
  {
    type: 'evaluate', group: 'extract', label: 'Evaluate JavaScript', saves: 'optional', saveHint: 'result', help: 'Run JavaScript inside the page and get its result back.',
    params: [
      { key: 'code', label: 'JavaScript', kind: 'js', required: true, placeholder: 'document.title\n\n// or statements with a return:\nconst links = [...document.links];\nreturn links.map(a => a.href);', help: 'An expression, statements with a return, or a function. `arg` is the argument below, `el` the element when one is given.' },
      { key: 'arg', label: 'Argument (arg)', kind: 'value', initial: expression('item'), help: 'Node values are not visible from the page: pass them here.' },
      target('On element', { required: false, help: 'Empty: the whole page.' }),
    ],
    gen: p => hasValue(p.target?.value)
      ? { value: `await ${targetCode(p.target)}.evaluate(${browserFunction(p.code, 'el, arg')}, ${pwValueCode(p.arg)})` }
      : { value: `await page.evaluate(${browserFunction(p.code, 'arg')}, ${pwValueCode(p.arg)})` },
  },
  {
    type: 'text', group: 'extract', label: 'Read text', timed: true, saves: 'required', saveHint: 'text', help: 'The visible text of an element, or of every match.',
    params: [target(), { key: 'all', label: 'Every match, as a list', kind: 'bool', initial: false }],
    gen: (p, x) => ({ value: p.all ? `await ${targetCode(p.target)}.allInnerTexts()` : `(await ${targetCode(p.target)}.innerText(${objectCode({ timeout: x.timeout })})).trim()` }),
  },
  {
    type: 'attribute', group: 'extract', label: 'Read attribute / value', timed: true, saves: 'required', saveHint: 'value', help: 'An attribute (href, data-id…) or the current value of a field.',
    params: [target(), { key: 'name', label: 'Attribute', kind: 'text', required: true, initial: 'href', help: '`value` reads what the field currently contains.' }],
    gen: (p, x) => ({ value: p.name === 'value' ? `await ${targetCode(p.target)}.inputValue(${objectCode({ timeout: x.timeout })})` : `await ${targetCode(p.target)}.getAttribute${call(js(p.name || ''), objectCode({ timeout: x.timeout }))}` }),
  },
  {
    type: 'list', group: 'extract', label: 'Extract a list', timed: true, saves: 'required', saveHint: 'rows', help: 'One object per repeated element (cards, results, rows), following the pages if asked.',
    params: [
      target('Repeated element', { many: true }),
      { key: 'fields', label: 'Fields', kind: 'fields', required: true, initial: [{ name: 'title', selector: 'h2', attr: '' }], help: 'Selector is relative to the repeated element (empty: itself). Attribute empty: its text.' },
      { key: 'next', label: '“Next page” element', kind: 'target', help: 'Empty: the current page only.' },
      { key: 'max', label: 'Max pages', kind: 'number', initial: '10' },
      { key: 'allowEmpty', label: 'Accept an empty list (do not wait for a first element)', kind: 'bool', initial: false },
    ],
    gen: (p, x) => {
      const fields = js((p.fields || []).filter((f: PwField) => f.name.trim()).map((f: PwField) => ({ name: f.name.trim(), selector: f.selector.trim(), attr: f.attr.trim() })));
      const wait = p.allowEmpty ? '' : `await rows.first().waitFor(${objectCode({ state: js('attached'), timeout: x.timeout })});\n`;
      const read = `await rows.evaluateAll(${ROWS_TO_OBJECTS}, ${fields})`;
      if (!hasValue(p.next?.value)) return { code: `{\n${indent(`const rows = ${targetCode(p.target)};\n${wait}${x.save(read)}`)}\n}` };
      const list = dataKey(x.key);
      return {
        code: `${x.save('[]')}\nfor (let n = 1; n <= ${number(p.max) ?? 10}; n++) {\n${indent(`const rows = ${targetCode(p.target)};
${wait}${list}.push(...${read});
const next = ${targetCode({ ...p.next, nth: p.next.nth || 'first' })};
if (n === ${number(p.max) ?? 10} || !(await next.isVisible()) || !(await next.isEnabled())) break;
// The next page is there once the rows are no longer the ones just read.
const content = async () => (await rows.allInnerTexts().catch(() => [])).join('\\n');
const before = await content();
await next.click();
let changed = false;
for (let i = 0; i < 100 && !changed; i++) {
  await page.waitForTimeout(100);
  const now = await content();
  changed = now !== '' && now !== before;
}
if (!changed) break;`)}\n}`,
      };
    },
  },
  {
    type: 'table', group: 'extract', label: 'Extract a table', timed: true, saves: 'required', saveHint: 'rows', help: 'An HTML <table> as a list of objects, keyed by the header row.',
    params: [target('Table', { initial: css('table', { nth: 'first' }) })],
    gen: (p, x) => ({ value: `await ${targetCode(p.target)}.evaluate(${TABLE_TO_OBJECTS}${x.timeout ? `, undefined, { timeout: ${x.timeout} }` : ''})` }),
  },
  {
    type: 'html', group: 'extract', label: 'Read HTML', timed: true, saves: 'required', saveHint: 'html', help: 'The HTML of an element, or of the whole page.',
    params: [target('Element', { required: false, help: 'Empty: the whole page.' })],
    gen: (p, x) => ({ value: hasValue(p.target?.value) ? `await ${targetCode(p.target)}.evaluate(el => el.outerHTML${x.timeout ? `, undefined, { timeout: ${x.timeout} }` : ''})` : 'await page.content()' }),
  },
  {
    type: 'count', group: 'extract', label: 'Count / test presence', saves: 'required', saveHint: 'count', help: 'How many elements match right now, or whether one is visible. Does not wait.',
    params: [target('Element', { many: true }), { key: 'what', label: 'Result', kind: 'select', options: choices(['count', 'number of matches'], ['visible', 'visible: true / false']), initial: 'count' }],
    gen: p => ({ value: p.what === 'visible' ? `await ${targetCode({ ...p.target, nth: p.target?.nth || 'first' })}.isVisible()` : `await ${targetCode(p.target)}.count()` }),
  },
  {
    type: 'aria', group: 'extract', label: 'Accessibility snapshot', timed: true, saves: 'required', saveHint: 'snapshot', help: 'A compact text outline of the page — a good input for an LLM.',
    params: [target('Element', { required: false, help: 'Empty: the whole page.' })],
    gen: (p, x) => ({ value: `await ${hasValue(p.target?.value) ? targetCode(p.target) : "page.locator('body')"}.ariaSnapshot(${objectCode({ timeout: x.timeout })})` }),
  },
  {
    type: 'session', group: 'extract', label: 'Read cookies / storage', saves: 'required', saveHint: 'session', help: 'Cookies, localStorage or sessionStorage, to reuse the session in another node.',
    params: [{ key: 'what', label: 'Read', kind: 'select', options: choices(['cookies', 'cookies'], ['localStorage', 'localStorage'], ['sessionStorage', 'sessionStorage'], ['state', 'the whole session state']), initial: 'cookies' }],
    gen: p => ({ value: p.what === 'state' ? 'await context.storageState()' : p.what === 'localStorage' || p.what === 'sessionStorage' ? `await page.evaluate(() => ({ ...${p.what} }))` : 'await context.cookies()' }),
  },

  /* files */
  {
    type: 'screenshot', group: 'files', label: 'Screenshot', timed: true, saves: 'optional', saveHint: 'screenshot', help: 'To a file (the path is saved), or as base64 when no path is given.',
    params: [
      { key: 'path', label: 'File', kind: 'value', placeholder: "`shot-${item.id}.png`", help: '.png or .jpg, relative to the execution folder.' },
      target('Element', { required: false, help: 'Empty: the page.' }),
      { key: 'fullPage', label: 'Whole page, beyond the window', kind: 'bool', initial: true },
    ],
    gen: (p, x) => {
      const element = hasValue(p.target?.value);
      const shot = (path?: string) => `await ${element ? targetCode(p.target) : 'page'}.screenshot(${objectCode({ path, fullPage: !element && p.fullPage ? 'true' : undefined, timeout: x.timeout })})`;
      return hasValue(p.path)
        ? { code: `{\n  const path = ${textCode(p.path)};\n  ${shot('path')};\n${x.key ? `  ${x.save('path')}\n` : ''}}` }
        : { value: `(${shot()}).toString('base64')` };
    },
  },
  {
    type: 'pdf', group: 'files', label: 'Save as PDF', saves: 'optional', saveHint: 'pdf', help: 'Print the page to PDF (Chromium-based browsers, headless).',
    params: [
      { key: 'path', label: 'File', kind: 'value', help: 'Empty: returned as base64.' },
      { key: 'format', label: 'Format', kind: 'select', options: choices('A4', 'A3', 'A5', 'Letter', 'Legal'), initial: 'A4' },
      { key: 'landscape', label: 'Landscape', kind: 'bool', initial: false },
      { key: 'background', label: 'Print backgrounds', kind: 'bool', initial: true },
    ],
    gen: (p, x) => {
      const pdf = (path?: string) => `await page.pdf(${objectCode({ path, format: js(p.format || 'A4'), landscape: p.landscape ? 'true' : undefined, printBackground: p.background ? 'true' : undefined })})`;
      return hasValue(p.path)
        ? { code: `{\n  const path = ${textCode(p.path)};\n  ${pdf('path')};\n${x.key ? `  ${x.save('path')}\n` : ''}}` }
        : { value: `(${pdf()}).toString('base64')` };
    },
  },
  {
    type: 'download', group: 'files', label: 'Download a file', timed: true, saves: 'optional', saveHint: 'file', help: 'Click, then collect the file the browser downloads.',
    params: [
      target('Element to click'),
      { key: 'path', label: 'Save to', kind: 'value', placeholder: "'downloads/' + item.id + '.xlsx'", help: 'Empty: the name proposed by the site, in the execution folder.' },
      { key: 'read', label: 'Also return the content', kind: 'select', options: choices(['', 'no, only name and path'], ['text', 'as text'], ['base64', 'as base64']), initial: '' },
    ],
    gen: (p, x) => ({
      code: `{\n${indent(`const started = page.waitForEvent('download'${x.timeout ? `, { timeout: ${x.timeout} }` : ''});
started.catch(() => {});
await ${targetCode(p.target)}.click(${objectCode({ timeout: x.timeout })});
const download = await started;
const name = download.suggestedFilename();
const path = ${hasValue(p.path) ? textCode(p.path) : 'name'};
await download.saveAs(path);
console.log('  downloaded ' + name + ' → ' + path);${x.key ? `\n${x.save(`{ name, path${p.read ? `, content: fs.readFileSync(path, ${js(p.read === 'text' ? 'utf8' : 'base64')})` : ''} }`)}` : ''}`)}\n}`,
    }),
  },

  /* network */
  {
    type: 'waitResponse', group: 'network', label: 'Click and read the response', timed: true, saves: 'optional', saveHint: 'response', help: 'Click, then read the answer of the call it triggers.',
    params: [
      target('Element to click', { required: false, help: 'Empty: only wait for the response.' }),
      { key: 'url', label: 'URL contains', kind: 'value', required: true, placeholder: '/api/search' },
      { key: 'read', label: 'Read as', kind: 'select', options: READ_AS, initial: 'json' },
    ],
    gen: (p, x) => ({
      code: `{\n${indent(`const answer = page.waitForResponse${call(`r => ${urlTest(p.url, 'r.url()')}`, objectCode({ timeout: x.timeout }))};
answer.catch(() => {});
${hasValue(p.target?.value) ? `await ${targetCode(p.target)}.click(${objectCode({ timeout: x.timeout })});\n` : ''}const r = await answer;${x.key ? `\n${x.save(readResponse('r', p.read))}` : ''}`)}\n}`,
    }),
  },
  {
    type: 'request', group: 'network', label: 'HTTP request', timed: true, saves: 'optional', saveHint: 'answer', help: 'Call an API with the cookies of the browser session.',
    params: [
      { key: 'method', label: 'Method', kind: 'select', options: choices('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'), initial: 'GET' },
      { key: 'url', label: 'URL', kind: 'value', required: true, help: 'Absolute, or relative to the current page.' },
      { key: 'headers', label: 'Headers', kind: 'pairs', initial: [] },
      { key: 'body', label: 'Body', kind: 'value', placeholder: '{ id: item.id }', help: 'An object is sent as JSON.' },
      { key: 'read', label: 'Read as', kind: 'select', options: READ_AS, initial: 'json' },
      { key: 'anyStatus', label: 'Accept error statuses (4xx, 5xx)', kind: 'bool', initial: false },
    ],
    gen: (p, x) => ({
      code: `{\n${indent(`const url = new URL(${textCode(p.url)}, /^http/.test(page.url()) ? page.url() : undefined).href;
const r = await context.request.fetch(url, ${objectCode({
        method: js(p.method || 'GET'), headers: (p.headers || []).some((h: PwPair) => h.name.trim()) ? pairsCode(p.headers) : undefined,
        data: hasValue(p.body) ? pwValueCode(p.body) : undefined, timeout: x.timeout,
      })});
${p.anyStatus ? '' : `if (!r.ok()) throw new Error(${js(p.method || 'GET')} + ' ' + url + ' → HTTP ' + r.status());\n`}${x.key ? x.save(readResponse('r', p.read)) : ''}`.trimEnd())}\n}`,
    }),
  },
  {
    type: 'headers', group: 'network', label: 'Set headers', help: 'Extra HTTP headers on every following request of this tab.', setup: true,
    params: [{ key: 'headers', label: 'Headers', kind: 'pairs', required: true, initial: [{ name: 'X-Request-Id', value: expression('item.id') }] }],
    gen: p => ({ code: `await page.setExtraHTTPHeaders(${pairsCode(p.headers)});` }),
  },

  /* logic */
  {
    type: 'code', group: 'logic', label: 'Playwright code', saves: 'optional', saveHint: 'result', help: 'Anything else Playwright can do: loops, mouse, clock, workers, CDP…',
    params: [{ key: 'code', label: 'Code (Node side)', kind: 'js', required: true, placeholder: "for (const row of await page.locator('tr').all()) {\n  await row.click();\n}", help: 'Has page, context, browser, item, data, response, input and the flow variables. To save a value, return it.' }],
    gen: (p, x) => x.key
      ? { value: `await (async () => {\n${indent(String(p.code || '').trim())}\n})()` }
      : { code: `{\n${indent(String(p.code || '').trim())}\n}` },
  },
  {
    type: 'set', group: 'logic', label: 'Compute a value', saves: 'required', saveHint: 'total', help: 'Store the result of an expression over data, item, page…',
    params: [{ key: 'value', label: 'Value', kind: 'value', required: true, initial: expression('page.url()') }],
    gen: p => ({ value: p.value?.kind === 'expr' ? trimExpr(p.value.value) : pwValueCode(p.value) }),
  },
  {
    type: 'expectText', group: 'logic', label: 'Expect text', timed: true, help: 'Fail the node unless the text shows up in time.',
    params: [{ key: 'text', label: 'Text', kind: 'value', required: true }, target('Inside', { required: false, help: 'Empty: anywhere in the page.' })],
    gen: (p, x) => ({ code: `await ${hasValue(p.target?.value) ? `${targetCode(p.target)}.filter({ hasText: ${textCode(p.text)} })` : `page.getByText(${textCode(p.text)})`}.first().waitFor(${objectCode({ timeout: x.timeout })});` }),
  },
  {
    type: 'assert', group: 'logic', label: 'Check a condition', help: 'Fail the node when an expression is false.',
    params: [
      { key: 'expr', label: 'Condition', kind: 'js', required: true, placeholder: 'data.rows.length > 0 && response?.status() === 200' },
      { key: 'message', label: 'Message', kind: 'text', placeholder: 'No row found' },
    ],
    gen: p => ({ code: `if (!(${trimExpr(p.expr)})) throw new Error(${js(p.message?.trim() || `Condition not met: ${trimExpr(p.expr)}`)});` }),
  },
  {
    type: 'log', group: 'logic', label: 'Log', help: 'Write to the node log.',
    params: [{ key: 'value', label: 'Message', kind: 'value', required: true, initial: expression('data') }],
    gen: p => ({ code: `console.log(${pwValueCode(p.value)});` }),
  },
];

export const PW_GROUPS: PwGroup[] = ['navigate', 'interact', 'wait', 'extract', 'files', 'network', 'logic', 'before opening'];

const STEP_BY_TYPE = new Map(PW_STEPS.map(s => [s.type, s]));
export const stepDef = (type: string): PwStepDef | undefined => STEP_BY_TYPE.get(type);

let stepSeq = 0;
export function newStep(type: string, params: Record<string, unknown> = {}, extra: Partial<PwStep> = {}): PwStep {
  const def = stepDef(type);
  const initial: Record<string, unknown> = {};
  for (const p of def?.params || []) {
    initial[p.key] = p.initial !== undefined ? structuredClone(p.initial)
      : p.kind === 'target' ? css() : p.kind === 'value' ? constant() : p.kind === 'bool' ? false : p.kind === 'fields' || p.kind === 'pairs' ? [] : '';
  }
  return {
    id: `s${Date.now().toString(36)}${(stepSeq++).toString(36)}`, type, params: { ...initial, ...params },
    saveAs: def?.saves === 'required' ? def.saveHint : '', ...extra,
  };
}

/** Steps at the head of the list that prepare the page run before it opens. */
export function setupCount(steps: PwStep[]): number {
  const i = steps.findIndex(s => !s.disabled && !stepDef(s.type)?.setup);
  return i === -1 ? steps.length : i;
}

/** Keys of `data` the steps fill in, in order. */
export const savedKeys = (steps: PwStep[]): string[] =>
  [...new Set(steps.filter(s => !s.disabled && stepDef(s.type)?.saves && s.saveAs?.trim()).map(s => s.saveAs!.trim()))];

/** One-line description of a target, for the step list and the node log. */
export function describeTarget(t: PwTarget | undefined): string {
  if (!t || !hasValue(t.value)) return '';
  const value = t.value.kind === 'secret' ? `secret ${t.value.value}` : t.value.value;
  return t.by === 'role' ? `${value}${t.name ? ` “${t.name}”` : ''}` : t.by === 'css' || t.by === 'xpath' ? value : `${PW_BY_LABELS[t.by]} “${value}”`;
}

export function describeStep(s: PwStep): string {
  const def = stepDef(s.type);
  if (!def) return s.type;
  const shown = def.params.map(p => {
    const v = s.params[p.key];
    if (p.kind === 'target') return describeTarget(v);
    if (p.kind === 'value') return !hasValue(v) ? '' : v.kind === 'secret' ? `secret ${v.value}` : v.value;
    if (p.kind === 'js') return String(v || '');
    if (p.kind === 'fields') return (v || []).map((f: PwField) => f.name).join(', ');
    return p.kind === 'text' || (p.kind === 'number' && def.params.length === 1) ? String(v ?? '') : '';
  }).find(Boolean) || '';
  // This ends up in a comment of the generated code: no secret may be pasted there.
  const line = shown.replace(/\$\{\{/g, '{{').replace(/\s+/g, ' ').trim();
  return line.length > 80 ? line.slice(0, 79) + '…' : line;
}

/* ─── templates ───────────────────────────────────────────────────────────── */

export interface PwTemplate { id: string; label: string; help: string; build: () => Partial<PlaywrightBrickConfig> }

export const PW_TEMPLATES: PwTemplate[] = [
  { id: 'evaluate', label: 'Evaluate JavaScript', help: 'Open a page, run a script in it, return its result.', build: () => ({
    steps: [newStep('evaluate', { code: 'document.title' }, { saveAs: 'result' })], output: 'key', outputKey: 'result' }) },
  { id: 'list', label: 'Scrape a list', help: 'One object per card or row, page after page.', build: () => ({
    steps: [newStep('list')], output: 'key', outputKey: 'rows' }) },
  { id: 'login', label: 'Log in, then act', help: 'Fill a login form with a secret, then read the page.', build: () => ({
    steps: [
      newStep('fill', { target: { ...css('Username'), by: 'label' } }),
      newStep('fill', { target: { ...css('Password'), by: 'label' }, value: { kind: 'secret', value: '' } }),
      newStep('click', { target: { ...css('button'), by: 'role', name: 'Log in' } }),
      newStep('waitUrl', { url: constant('**/home') }),
      newStep('text', { target: css('main') }),
    ], output: 'data' }) },
  { id: 'capture', label: 'Capture API calls', help: 'Record the JSON the page receives from its own API.', build: () => ({
    steps: [newStep('capture', { url: constant('/api/') }), newStep('waitLoad')], output: 'key', outputKey: 'calls' }) },
  { id: 'print', label: 'Screenshot and PDF', help: 'Archive the page as an image and a document.', build: () => ({
    steps: [newStep('screenshot', { path: constant('page.png') }, { saveAs: 'screenshot' }), newStep('pdf', { path: constant('page.pdf') }, { saveAs: 'pdf' })], output: 'data' }) },
  { id: 'download', label: 'Download a file', help: 'Click an export button and keep the file.', build: () => ({
    steps: [newStep('download', { target: { ...css('button'), by: 'role', name: 'Export' } }, { saveAs: 'file' })], output: 'key', outputKey: 'file' }) },
  { id: 'page', label: 'Read a page', help: 'URL, title, status and visible text.', build: () => ({ steps: [], output: 'text' }) },
  { id: 'blank', label: 'Blank', help: 'Start with no step.', build: () => ({ steps: [], output: 'data' }) },
];

/* ─── code generation ─────────────────────────────────────────────────────── */

function stepCode(s: PwStep, position: number): string {
  const def = stepDef(s.type);
  if (!def) return `// Unknown step "${s.type}"`;
  const key = def.saves ? (s.saveAs || '').trim() : '';
  const save = (expr: string) => `${dataKey(key)} = ${expr};`;
  const { code, value } = def.gen(s.params, { timeout: def.timed ? number(s.timeout)?.toString() : undefined, save, key });
  let body = code ?? (key ? save(value!) : `${value};`);
  if (s.optional) body = `try {\n${indent(body)}\n} catch (e) {\n  console.log('  skipped: ' + e.message.split('\\n')[0]);\n}`;
  const what = describeStep(s);
  const title = `${position}. ${def.label}${what ? ` · ${what}` : ''}`;
  // Fixed wording in the log: a selector may hold a word the log scanner reacts to.
  body = `console.log(${js(`▸ ${position}. ${def.label}`)});\n${body}`;
  if (s.when?.trim()) body = `if (${trimExpr(s.when)}) {\n${indent(body)}\n}`;
  return `// ${title}\n${body}`;
}

function contextOptions(c: PlaywrightBrickConfig): string[] {
  const lines: string[] = [];
  const size = c.viewport.match(/^\s*(\d+)\s*[x×*, ]\s*(\d+)\s*$/i);
  const geo = c.geolocation.split(/[,;]/).map(Number);
  if (c.device) lines.push(`...devices[${js(c.device)}],`);
  if (size) lines.push(`viewport: { width: ${size[1]}, height: ${size[2]} },`);
  if (c.locale.trim()) lines.push(`locale: ${js(c.locale.trim())},`);
  if (c.timezone.trim()) lines.push(`timezoneId: ${js(c.timezone.trim())},`);
  if (c.colorScheme) lines.push(`colorScheme: ${js(c.colorScheme)},`);
  if (c.userAgent.trim()) lines.push(`userAgent: ${js(c.userAgent.trim())},`);
  if (geo.length === 2 && geo.every(Number.isFinite) && c.geolocation.trim()) lines.push(`geolocation: { latitude: ${geo[0]}, longitude: ${geo[1]} },`, `permissions: ['geolocation'],`);
  if (c.httpUser.trim()) lines.push(`httpCredentials: { username: ${js(c.httpUser.trim())}, password: ${c.httpSecret ? secretCode(c.httpSecret) : "''"} },`);
  if (c.headers.some(h => h.name.trim())) {
    lines.push(`extraHTTPHeaders: ${pairsCode(c.headers)},`);
  }
  if (c.ignoreHTTPSErrors) lines.push('ignoreHTTPSErrors: true,');
  if (c.javaScriptDisabled) lines.push('javaScriptEnabled: false,');
  if (c.videoDir.trim()) lines.push(`recordVideo: { dir: ${js(c.videoDir.trim())} },`);
  if (c.harFile.trim()) lines.push(`recordHar: { path: ${js(c.harFile.trim())} },`);
  if (c.stateFile.trim() && !c.profileDir.trim()) lines.push(`storageState: fs.existsSync(${js(c.stateFile.trim())}) ? ${js(c.stateFile.trim())} : undefined,`);
  return lines;
}

export const engineOf = (b: PwBrowser): 'chromium' | 'firefox' | 'webkit' => b === 'firefox' || b === 'webkit' ? b : 'chromium';

function outputCode(c: PlaywrightBrickConfig): string {
  switch (c.output) {
    case 'key': return c.outputKey.trim() ? dataKey(c.outputKey.trim()) : 'data';
    case 'merge': return "item && typeof item === 'object' && !Array.isArray(item) ? { ...item, ...data } : { value: item, ...data }";
    case 'text': return "{ url: page.url(), title: await page.title(), status: response?.status() ?? null, text: await page.locator('body').innerText(), ...data }";
    case 'html': return 'await page.content()';
    case 'custom': return trimExpr(c.outputExpr) || 'data';
    default: return 'data';
  }
}

export function describeUrl(c: PlaywrightBrickConfig): string {
  if (!hasValue(c.url)) return '';
  if (c.url.kind !== 'const') return c.url.kind === 'secret' ? `secret ${c.url.value}` : c.url.value;
  try { return new URL(c.url.value).host || c.url.value; } catch { return c.url.value; }
}

/** Generate the node code for a brick configuration. */
export function generatePlaywrightCode(c: PlaywrightBrickConfig): string {
  const engine = engineOf(c.browser);
  const profile = c.browser !== 'cdp' && !!c.profileDir.trim();
  const steps = c.steps.map((s, i) => ({ s, i })).filter(({ s }) => !s.disabled);
  const head = setupCount(c.steps);
  const before = steps.filter(({ i }) => i < head).map(({ s, i }) => stepCode(s, i + 1));
  const after = steps.filter(({ i }) => i >= head).map(({ s, i }) => stepCode(s, i + 1));
  const capturing = steps.some(({ s }) => s.type === 'capture');

  /* launch */
  const args = [...c.args.split(/\s+/).filter(Boolean)];
  const auth = splitList(c.integratedAuth).join(',');
  if (auth) args.push(`--auth-server-allowlist=${auth}`);
  const launch = [
    `headless: ${c.headless},`,
    number(c.slowMo) ? `slowMo: ${number(c.slowMo)},` : '',
    args.length ? `args: ${js(args)},` : '',
    c.proxy.trim() ? `proxy: ${objectCode({ server: js(c.proxy.trim()), bypass: c.proxyBypass.trim() ? js(c.proxyBypass.trim()) : undefined })},` : '',
    c.browser === 'msedge' || c.browser === 'chrome' ? `channel: ${js(c.browser)},` : '',
    c.browser === 'path' ? `executablePath: ${js(c.browserTarget.trim())},` : '',
  ].filter(Boolean);
  const context = contextOptions(c);
  const start = (options: string) => profile
    ? `${engine}.launchPersistentContext(${js(c.profileDir.trim())}, { ...CONTEXT, ${options} })`
    : `${engine}.launch({ ${options} })`;
  const auto = `// First browser found on this machine. ORCHESTRATOR_BROWSER_PATH imposes one.
async function startBrowser() {
  const candidates = process.env.ORCHESTRATOR_BROWSER_PATH
    ? [{ executablePath: process.env.ORCHESTRATOR_BROWSER_PATH }]
    : [{ channel: 'msedge' }, { channel: 'chrome' }, {}];
  for (const candidate of candidates) {
    try {
      return await ${start('...LAUNCH, ...candidate')};
    } catch (e) {
      if (!/is not found at|is not supported on|Executable doesn't exist/.test(e.message)) throw e;
    }
  }
  throw new Error('No browser on this machine: install Edge or Chrome, or set ORCHESTRATOR_BROWSER_PATH to a Chromium-based browser.');
}`;

  const open = c.browser === 'cdp'
    ? `browser = await chromium.connectOverCDP(${js(c.browserTarget.trim())});\n  context = browser.contexts()[0] ?? await browser.newContext(CONTEXT);`
    : profile
      ? `context = await ${c.browser === 'auto' ? 'startBrowser()' : start('...LAUNCH')};\n  browser = context.browser();`
      : `browser = await ${c.browser === 'auto' ? 'startBrowser()' : start('...LAUNCH')};\n  context = await browser.newContext(CONTEXT);`;

  /* run(item) */
  const goto = hasValue(c.url) ? `response = await page.goto(${textCode(c.url)}, { waitUntil: ${js(c.waitUntil)} });
console.log('Opened ' + page.url() + (response ? ' (HTTP ' + response.status() + ')' : ''));` : '';
  const body = [
    ...before, goto, ...after,
    capturing ? '// Responses still being read\nawait Promise.all(pending);' : '',
    `return ${outputCode(c)};`,
  ].filter(Boolean).join('\n\n');
  const onError = c.errorScreenshot.trim()
    ? ` catch (e) {\n    await page.screenshot({ path: ${js(c.errorScreenshot.trim())}, fullPage: true }).catch(() => {});\n    throw e;\n  }` : '';

  // A single run leaves its tabs to context.close(). Edge's own pages are left
  // out: closing them never returns.
  const cdp = c.browser === 'cdp';
  const closePages = cdp ? ` finally {\n    await page.close().catch(() => {});\n  }`
    : c.each ? ` finally {\n    const mine = context.pages().filter(p => !opened.has(p) && !/^(edge|chrome):/.test(p.url()));\n    await Promise.all(mine.map(p => p.close().catch(() => {})));\n  }` : '';

  const runCall = 'await run(browser, context, item)';
  const main = c.each
    ? `const results = [];\n  for (const item of Array.isArray(input) ? input : [input]) {\n${c.keepGoing
      ? `    try {\n      results.push(${runCall});\n    } catch (e) {\n      console.log('  element skipped: ' + e.message.split('\\n')[0]);\n      results.push({ _error: e.message, item });\n    }`
      : `    results.push(${runCall});`}\n  }\n  output = results;`
    : 'output = await run(browser, context, input);';

  const timeout = number(c.timeout);
  const prepare = [
    timeout !== undefined ? `context.setDefaultTimeout(${timeout});` : '',
    c.block.length ? `await context.route('**/*', route => ${js(c.block)}.includes(route.request().resourceType()) ? route.abort() : route.fallback());` : '',
    c.traceFile.trim() ? 'await context.tracing.start({ screenshots: true, snapshots: true });' : '',
  ].filter(Boolean).map(l => `  ${l}\n`).join('');
  const saveState = c.stateFile.trim() ? `\n  await context.storageState({ path: ${js(c.stateFile.trim())} });` : '';
  const cleanup = [
    c.traceFile.trim() ? `await context?.tracing.stop({ path: ${js(c.traceFile.trim())} }).catch(() => {});` : '',
    cdp ? 'await browser?.close();   // only detaches: the browser keeps running' : 'await context?.close().catch(() => {});',
    cdp ? '' : 'await browser?.close();',
  ].filter(Boolean).map(l => `  ${l}`).join('\n');

  return `// ── Playwright brick${describeUrl(c) ? ` · ${describeUrl(c).replace(/\$\{\{/g, '{{').replace(/\s+/g, ' ')}` : ''}
// Generated from the brick settings (⚙ on the node).
// You can edit this code; reconfiguring the brick asks before overwriting your edits.

import { ${engine}${c.device ? ', devices' : ''} } from 'playwright';

${cdp ? '' : `const LAUNCH = {\n${indent(launch.join('\n'))}\n};\n`}const CONTEXT = ${context.length ? `{\n${indent(context.join('\n'))}\n}` : '{}'};
${c.browser === 'auto' ? `\n${auto}\n` : ''}
// item: ${c.each ? 'one element of the input list' : 'the node input'} · data: what the steps save
async function run(browser, context, item) {
  const data = {};${capturing ? '\n  const pending = [];' : ''}
  let response = null;
${closePages && !cdp ? '  const opened = new Set(context.pages());\n' : ''}  let page = await context.newPage();
${onError || closePages ? `  try {
${indent(body, 4)}
  }${onError}${closePages}` : indent(body)}
}

let browser, context;
try {
  ${open}
${prepare}
  ${main}${saveState}
} finally {
${cleanup}
}
`;
}

/* ─── validation ──────────────────────────────────────────────────────────── */

export interface PwProblem { step: 0 | 1 | 2 | 3; message: string; stepId?: string; /** Part of the session settings (step 1). */ part?: 'device' | 'identity' }

/** What is missing before the brick can be generated, by assistant page. */
export function validatePlaywright(c: PlaywrightBrickConfig): PwProblem[] {
  const out: PwProblem[] = [];
  // Without a URL, something else has to bring a page: a step, or the browser attached to.
  const opens = c.browser === 'cdp' || c.steps.some(s => !s.disabled && ['goto', 'newTab', 'code'].includes(s.type));
  if (!hasValue(c.url) && !opens) out.push({ step: 0, message: 'Enter the URL to open.' });
  if (c.url.kind === 'const' && c.url.value.trim() && !/^[a-z][a-z\d+.-]*:/i.test(c.url.value.trim())) out.push({ step: 0, message: 'The URL needs its scheme (https://…).' });
  if (c.browser === 'path' && !c.browserTarget.trim()) out.push({ step: 0, message: 'Enter the path of the browser.' });
  if (c.browser === 'cdp' && !c.browserTarget.trim()) out.push({ step: 0, message: 'Enter the DevTools endpoint (http://localhost:9222).' });
  if (c.viewport.trim() && !/^\s*\d+\s*[x×*, ]\s*\d+\s*$/i.test(c.viewport)) out.push({ step: 1, part: 'device', message: 'Window size must look like 1280x800.' });
  if (c.geolocation.trim() && !/^\s*-?\d+(\.\d+)?\s*[,;]\s*-?\d+(\.\d+)?\s*$/.test(c.geolocation)) out.push({ step: 1, part: 'device', message: 'Geolocation must be “latitude, longitude”.' });
  if (c.httpUser.trim() && !c.httpSecret.trim()) out.push({ step: 1, part: 'identity', message: 'Choose the secret holding the HTTP password.' });

  c.steps.forEach((s, i) => {
    if (s.disabled) return;
    const def = stepDef(s.type);
    const problem = (message: string) => out.push({ step: 2, stepId: s.id, message: `Step ${i + 1} (${def?.label || s.type}): ${message}` });
    if (!def) { problem('unknown step.'); return; }
    for (const p of def.params) {
      const v = s.params[p.key];
      const required = p.required || (s.type === 'scroll' && s.params.mode === 'element' && p.key === 'target');
      if (!required) continue;
      const empty = p.kind === 'target' ? !hasValue(v?.value)
        : p.kind === 'value' ? !hasValue(v)
          : p.kind === 'fields' || p.kind === 'pairs' ? !(v || []).some((f: { name: string }) => f.name.trim())
            : !String(v ?? '').trim();
      if (empty) problem(`${p.label} is required.`);
    }
    // A secret kind with no secret chosen would silently send an empty text.
    if (Object.values(s.params).some(v => v && typeof v === 'object' && (v as PwValue).kind === 'secret' && !(v as PwValue).value)) problem('choose a secret.');
    if (def.saves === 'required' && !s.saveAs?.trim()) problem('name the result.');
    if (s.type === 'pdf' && engineOf(c.browser) !== 'chromium') problem('PDF needs a Chromium-based browser.');
  });

  if (c.output === 'key' && !savedKeys(c.steps).includes(c.outputKey.trim())) out.push({ step: 3, message: 'Choose which saved value to output.' });
  if (c.output === 'custom' && !c.outputExpr.trim()) out.push({ step: 3, message: 'Write the output expression.' });
  return out;
}

/** Secret placeholders are not JavaScript until resolved: turn them into identifiers of the same length before parsing. */
export const parseableCode = (code: string) => code.replace(/\$\{\{\s*secrets\.\w+\s*\}\}/g, m => m.replace(/\W/g, '_'));
