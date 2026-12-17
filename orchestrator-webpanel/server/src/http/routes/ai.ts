import { Router } from 'express';
import { pipeline } from 'node:stream/promises';
import os from 'node:os';
import { Agent, fetch } from 'undici';
import { z } from 'zod';
import { aiSettingsRepository as settings } from '../../data/repositories';
import { requireRole } from '../middleware/rbac';
import { validateBody } from '../validators/validate';
import { ApiError } from '../middleware/errorHandler';
import { decrypt, encrypt, getMasterKey } from '../../infra/crypto/aes';

const router = Router();
const endpoint = z.object({
  baseUrl: z.string().trim().max(2048).url().refine(value => {
    const url = URL.parse(value);
    return !!url && /^https?:\/\//i.test(value) && !url.username && !url.password && !/[?#\\]/.test(value);
  }, 'Enter an HTTP(S) base URL without credentials, query or fragment.').transform(s => s.replace(/\/+$/, '')),
  kerberos: z.boolean(),
  // Kerberos from the browser: the user's own ticket, the browser calls the model directly.
  browser: z.boolean().default(false),
  spn: z.string().trim().max(256).default(''),
  // Bearer token, write-only: omitted keeps the saved one, '' removes it.
  apiToken: z.string().trim().max(4096).optional(),
});
const config = endpoint.extend({
  model: z.string().trim().min(1).max(256),
  // Assistant harness: auto picks compact for models of 14B parameters or less.
  profile: z.enum(['auto', 'compact', 'full']).default('auto'),
});
type Endpoint = z.infer<typeof endpoint>;
type Config = z.infer<typeof config>;
type Sealed = { ciphertext: string; iv: string; tag: string };
type Entry = { config: Config; token: string | null };

/** Saved connection with its API token decrypted (AES-256-GCM, ORCHESTRATOR_MASTER_KEY). */
async function load(id: string): Promise<Entry | null> {
  const doc = await settings.findById(id) as { config?: Config; token?: Sealed } | null;
  if (!doc?.config) return null;
  let token: string | null = null;
  if (doc.token) {
    try { token = decrypt(doc.token.ciphertext, doc.token.iv, getMasterKey(), doc.token.tag); }
    catch { log(`Cannot decrypt the API token of ${id}: was ORCHESTRATOR_MASTER_KEY changed?`); }
  }
  return { config: doc.config, token };
}
async function read(id: string): Promise<Config | null> {
  return (await load(id))?.config ?? null;
}
/** A personal connection to the same host as the workspace default uses its token. */
function tokenFor(entry: Entry | null, shared: Entry | null): string | null {
  if (!entry || entry.config.kerberos) return null;
  if (entry.token) return entry.token;
  return shared && !shared.config.kerberos && shared.config.baseUrl === entry.config.baseUrl ? shared.token : null;
}
const visible = (entry: Entry | null) => entry && { ...entry.config, hasToken: !!entry.token };
const same = (a: Endpoint | null, b: Endpoint) =>
  !!a && a.baseUrl === b.baseUrl && a.kerberos === b.kerberos && (a.spn ?? '') === (b.spn ?? '');
/** Kerberos with the ticket of the account running the server. */
const serverKerberos = (e: Endpoint) => e.kerberos && !e.browser;

const spnFor = ({ baseUrl, spn }: Pick<Endpoint, 'baseUrl' | 'spn'>) =>
  spn || (process.platform === 'win32' ? 'HTTP/' : 'HTTP@') + new URL(baseUrl).hostname;
const account = () => {
  const domain = process.env.USERDOMAIN;
  const user = os.userInfo().username;
  return domain ? domain + '\\' + user : user;
};
const auth = (target: Endpoint, who?: string, token?: boolean) => !target.kerberos ? 'without Kerberos' + (token ? ', with API token' : '')
  : target.browser ? `with Kerberos from the browser (identity of ${who ?? 'each user'})`
  : `with Kerberos (SPN ${spnFor(target)}, server account ${account()})`;
function log(message: string) { console.log('[AI] ' + message); }

router.get('/settings', async (req, res) => {
  const [shared, personal] = await Promise.all([load('shared'), load('user:' + req.user!._id)]);
  res.set('Cache-Control', 'no-store').json({ shared: visible(shared), personal: visible(personal) });
});

for (const scope of ['shared', 'personal']) {
  router.put('/settings/' + scope, ...(scope === 'shared' ? [requireRole('admin')] : []),
    validateBody(z.object({ config: config.nullable() })), async (req, res) => {
      const _id = scope === 'shared' ? 'shared' : 'user:' + req.user!._id;
      const value: Config | null = req.body.config;
      if (value && serverKerberos(value) && scope === 'personal' && req.user!.role !== 'admin' && !same(await read('shared'), value)) {
        throw ApiError.forbidden('Only the workspace default or an administrator can use Kerberos.');
      }
      const who = req.user!.login || req.user!._id;
      if (value && !value.kerberos) value.browser = false;
      const label = scope === 'shared' ? 'workspace default' : 'personal settings';
      if (!value) {
        log(`${who} cleared the ${label}`);
        await settings.removeById(_id);
        res.json({ config: null });
        return;
      }
      const entry = await load(_id);
      const previous = entry?.config;
      const { apiToken, ...stored } = value;
      // Tokens go with "no Kerberos" only, and are kept only for the same host:
      // a saved token is never sent to a new URL.
      let token: string | null = null;
      if (!value.kerberos) {
        if (apiToken === undefined) token = previous?.baseUrl === value.baseUrl ? entry!.token : null;
        else token = apiToken || null;
      }
      log(`${who} ${previous ? 'updated' : 'configured for the first time'} the ${label}: ${value.baseUrl} model=${value.model} profile=${value.profile} ` +
        auth(value, scope === 'personal' ? who : undefined, !!token) +
        (previous && (previous.kerberos !== value.kerberos || !!previous.browser !== value.browser)
          ? ` (was ${auth(previous, undefined, !!entry!.token)})` : '') +
        (apiToken !== undefined ? (token ? ' (API token set)' : ' (API token removed)') : ''));
      await settings.update({ _id }, token
        ? { $set: { config: stored, token: encrypt(token, getMasterKey()) } }
        : { $set: { config: stored }, $unset: { token: '' } }, { upsert: true });
      res.json({ config: { ...stored, hasToken: !!token } });
    });
}

/*
 * Model servers sit behind internal CAs, self-signed certificates or TLS-inspecting
 * proxies: their certificates are not verified (same policy as the Atlas agent).
 * ORCHESTRATOR_AI_TLS_VERIFY=true restores verification.
 */
const dispatcher = new Agent({
  connect: { rejectUnauthorized: process.env.ORCHESTRATOR_AI_TLS_VERIFY === 'true' },
});

/** One SPNEGO token per request, from the account running the Orchestrator server (SSPI on Windows). */
async function negotiate({ baseUrl, spn }: Endpoint) {
  let kerberos: any;
  try {
    kerberos = require('kerberos');
  } catch (error) {
    throw new ApiError(502, 'KERBEROS', 'Kerberos module unavailable on the server: ' + String((error as Error).message).split('\n')[0]);
  }
  const service = spnFor({ baseUrl, spn });
  try {
    const client = await kerberos.initializeClient(service, { mechOID: kerberos.GSS_MECH_OID_SPNEGO });
    const token = await client.step('');
    if (!token) throw new Error('empty token');
    return 'Negotiate ' + token;
  } catch (error) {
    throw new ApiError(502, 'KERBEROS', `No Kerberos ticket for ${service} (${(error as Error).message}). ` +
      'Check the service principal and that the server account has a ticket (klist).');
  }
}

function describe(error: unknown): string {
  const cause = (error as any)?.cause;
  const code = cause?.code ?? (error as any)?.code;
  return [cause?.message ?? (error as Error)?.message, code].filter(Boolean).join(' · ');
}

// Endpoints already called since the server started: the first call of each is logged in full.
const seen = new Set<string>();

async function call(who: string, target: Endpoint, token: string | null, path: string, timeout: number, signal: AbortSignal, body?: object) {
  const key = JSON.stringify([target.baseUrl, target.kerberos, target.spn, !!token]);
  const first = !seen.has(key);
  const started = Date.now();
  if (first) log(`First call to ${target.baseUrl}/${path} by ${who} ${auth(target, undefined, !!token)}`);
  try {
    const response = await send(target, token, path, timeout, signal, body);
    if (first) {
      seen.add(key);
      log(`${target.baseUrl}/${path} answered HTTP ${response.status} in ${Date.now() - started} ms`);
    }
    return response;
  } catch (error) {
    if (!signal.aborted) log(`${path} via ${target.baseUrl} failed for ${who} ${auth(target, undefined, !!token)}: ${(error as Error).message}`);
    throw error;
  }
}

async function send(target: Endpoint, token: string | null, path: string, timeout: number, signal: AbortSignal, body?: object) {
  const headers: Record<string, string> = { Accept: 'application/json, text/event-stream' };
  if (body) headers['Content-Type'] = 'application/json';
  if (target.kerberos) headers.Authorization = await negotiate(target);
  else if (token) headers.Authorization = 'Bearer ' + token;
  const all = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  let response;
  try {
    response = await fetch(target.baseUrl + '/' + path, {
      method: body ? 'POST' : 'GET', headers, redirect: 'error', signal: all, dispatcher,
      body: body && JSON.stringify(body),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ApiError(502, 'MODEL_ERROR', all.aborted ? 'Model server timed out.'
      : `Cannot reach ${target.baseUrl}: ${describe(error)}`);
  }
  if (!response.ok) {
    const offered = response.headers.get('www-authenticate') ?? '';
    const detail = (await response.text().catch(() => '')).slice(0, 300).trim();
    let hint = '';
    if (response.status === 401 || response.status === 403) {
      hint = target.kerberos
        ? /negotiate/i.test(offered) ? ' Kerberos token refused: check the service principal and access rights.'
          : ` The server does not offer Negotiate (${offered || 'no scheme announced'}).`
        : /negotiate|kerberos/i.test(offered) ? ' The server asks for Kerberos: enable it in AI settings.'
        : token ? ' The API token was refused.' : ' The server may need an API token.';
    }
    throw new ApiError(502, 'MODEL_ERROR', `Model server returned HTTP ${response.status}.${hint}${detail ? ' ' + detail : ''}`);
  }
  return response;
}

function abortOnClose(res: import('express').Response) {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });
  return controller.signal;
}

/* Without Kerberos, or with Kerberos on the server account, the assistant talks
 * to the model through this server: no CORS and no certificate checks.
 * With Kerberos from the browser, the browser calls the model itself with the
 * user's own ticket, and reports its calls to /events for the server log. */
const browserOnly = () => new ApiError(400, 'BROWSER_KERBEROS',
  'This connection uses your Kerberos identity: your browser calls the model directly.');

router.post('/models', validateBody(z.object({ endpoint: endpoint.optional() })), async (req, res) => {
  const admin = req.user!.role === 'admin';
  const [sharedEntry, personalEntry] = await Promise.all([load('shared'), load('user:' + req.user!._id)]);
  const shared = sharedEntry?.config ?? null;
  const draft: Endpoint | undefined = req.body.endpoint;
  const target: Endpoint | null = draft ?? personalEntry?.config ?? shared;
  if (!target) throw new ApiError(400, 'NO_MODEL', 'Configure the AI assistant first.');
  // An unsaved endpoint uses the token typed with it, or a saved token of the same host only.
  let token: string | null = null;
  if (!target.kerberos) {
    if (draft?.apiToken) token = draft.apiToken;
    else if (draft?.apiToken === '') token = null;
    else {
      const saved = [personalEntry, sharedEntry].find(e => e && e.config.baseUrl === target.baseUrl) ?? null;
      token = tokenFor(saved, sharedEntry);
    }
  }
  if (target.kerberos && target.browser) throw browserOnly();
  if (target.kerberos && !admin && !same(shared, target)) {
    throw ApiError.forbidden('Only the workspace default or an administrator can use Kerberos.');
  }
  const response = await call(req.user!.login || req.user!._id, target, token, 'models', 15000, abortOnClose(res));
  const result = await response.json().catch(() => null) as any;
  if (!Array.isArray(result?.data)) throw new ApiError(502, 'MODEL_ERROR', 'Expected an OpenAI model list.');
  // Ids only: nothing else from an arbitrary endpoint reaches the browser.
  res.json({ data: result.data.map((m: any) => ({ id: String(m?.id ?? '') })).filter((m: any) => m.id) });
});

const completion = z.object({
  stream: z.boolean().optional(),
  messages: z.array(z.object({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string().min(1).max(160000),
  })).min(2).max(22).refine(messages =>
    messages.length % 2 === 0 && messages.every((m, i) => m.role === (i === 0 ? 'system' : i % 2 ? 'user' : 'assistant'))
    && messages.reduce((total, m) => total + m.content.length, 0) <= 200000, 'Invalid or oversized chat history'),
});

router.post('/chat/completions', validateBody(z.object({ body: completion })), async (req, res) => {
  const [sharedEntry, personalEntry] = await Promise.all([load('shared'), load('user:' + req.user!._id)]);
  const shared = sharedEntry?.config ?? null;
  const entry = personalEntry ?? sharedEntry;
  const target = entry?.config;
  if (!target) throw new ApiError(400, 'NO_MODEL', 'Configure the AI assistant first.');
  if (target.kerberos && target.browser) throw browserOnly();
  if (target.kerberos && req.user!.role !== 'admin' && !same(shared, target)) {
    throw ApiError.forbidden('Only the workspace default or an administrator can use Kerberos.');
  }
  const signal = abortOnClose(res);
  const response = await call(req.user!.login || req.user!._id, target, tokenFor(entry, sharedEntry), 'chat/completions', 180000, signal,
    { ...req.body.body, model: target.model });
  if (response.body && response.headers.get('content-type')?.includes('text/event-stream')) {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    try { await pipeline(response.body, res, { signal }); } catch { /* client left */ }
    return;
  }
  const result = await response.json().catch(() => null) as any;
  if (!result) throw new ApiError(502, 'MODEL_ERROR', 'The model server returned an invalid response.');
  res.json({ choices: result.choices, error: result.error });
});

// Calls made by the browser with the user's Kerberos identity never pass through
// this server: the browser reports the first one and every failure for the log.
const reported = new Set<string>();
const clean = (text: string, max: number) => text.replace(/[\r\n\t]+/g, ' ').slice(0, max);
router.post('/events', validateBody(z.object({
  baseUrl: z.string().max(2048),
  path: z.enum(['models', 'chat/completions']),
  ok: z.boolean(),
  status: z.number().int().optional(),
  ms: z.number().int().nonnegative().optional(),
  error: z.string().max(500).optional(),
})), (req, res) => {
  const who = req.user!.login || req.user!._id;
  const { baseUrl, path, ok, status, ms, error } = req.body;
  const target = clean(baseUrl, 300) + '/' + path;
  const key = who + ' ' + target;
  if (ok && reported.has(key)) { res.status(204).end(); return; }
  if (ok) reported.add(key);
  log(ok ? `First browser call by ${who} to ${target} with Kerberos from the browser: HTTP ${status ?? '?'}${ms !== undefined ? ' in ' + ms + ' ms' : ''}`
    : `Browser call by ${who} to ${target} with Kerberos from the browser failed: ${status ? 'HTTP ' + status + ' ' : ''}${clean(error ?? '', 300)}`);
  res.status(204).end();
});

export default router;
