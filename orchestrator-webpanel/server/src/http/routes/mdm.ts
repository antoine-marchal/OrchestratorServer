// MDM connections — the MDM instances this Orchestrator is subscribed to, used
// by the editor's MDM brick.
//
//   GET    /mdm/connections               list (any signed-in user)
//   POST   /mdm/connections               add          (admin, operator)
//   PUT    /mdm/connections/:id           edit         (admin, operator)
//   DELETE /mdm/connections/:id           remove       (admin)
//   GET    /mdm/connections/:id/model     the MDM model (systems, entities, lifecycles…) for the brick's pickers
//   ALL    /mdm/connections/:id/proxy/*   MDM API relay for bricks run in the browser (admin, operator)
//   POST   /mdm/brick                     the data of an MDM brick node, for scripts that create flows (admin, operator)
//
// Outbound calls authenticate with `ApiKey <secret>` when the connection names
// an Orchestrator secret, otherwise they forward the caller's own Bearer token
// (works when MDM runs with MDM_AUTH_PROVIDER=orchestrator and the same JWT_SECRET).
import { Router, Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { Agent, fetch } from 'undici';
import { z } from 'zod';
import { mdmConnectionRepository } from '../../data/repositories';
import { brickNodeData, defaultConfig, outputsOf, actionDef, validateConfig, type MdmBrickConfig } from '../../domain/mdm/brick';
import { MDM_RELAY_ROOTS } from '../../domain/mdm/catalog';
import { resolveSecretValues } from '../../domain/secrets/secretService';
import { requireRole } from '../middleware/rbac';
import { validateBody } from '../validators/validate';
import { ApiError, asyncHandler as h } from '../middleware/errorHandler';

const router = Router();

/** MDM servers often sit behind internal CAs: certificates are not verified unless ORCHESTRATOR_MDM_TLS_VERIFY=true. */
const dispatcher = new Agent({ connect: { rejectUnauthorized: process.env.ORCHESTRATOR_MDM_TLS_VERIFY === 'true' } });

const connectionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  url: z.string().trim().max(2048).url().refine(v => /^https?:\/\//i.test(v) && !/[?#]/.test(v), 'Enter an HTTP(S) base URL without query or fragment.')
    .transform(s => s.replace(/\/+$/, '').replace(/\/api\/v1$/i, '')),
  secretName: z.string().trim().max(120).regex(/^[A-Za-z0-9_]*$/, 'Secret names use letters, digits and _').default(''),
  description: z.string().trim().max(1000).default(''),
});

const view = (c: any) => ({
  _id: c._id, name: c.name, url: c.url, secretName: c.secretName || '', description: c.description || '',
  createdBy: c.createdBy, createdAt: c.createdAt, updatedAt: c.updatedAt,
});

async function connection(id: string) {
  const c = await mdmConnectionRepository.findById(id);
  if (!c) throw ApiError.notFound('MDM connection not found');
  return c;
}

/** Authorization header for a call to the MDM on behalf of `req`. */
async function authFor(c: any, req: Request): Promise<string | null> {
  if (c.secretName) {
    const { values } = await resolveSecretValues([c.secretName]);
    if (values[c.secretName]) return `ApiKey ${values[c.secretName]}`;
    throw ApiError.badRequest(`Secret "${c.secretName}" does not exist: create it in Admin → Secrets.`);
  }
  const header = req.headers.authorization;
  return header && header.startsWith('Bearer ') ? header : null;
}

async function callMdm(c: any, req: Request, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const auth = await authFor(c, req);
  if (auth) headers.Authorization = auth;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    return await fetch(`${c.url}/api/v1/${path}`, {
      method, headers, dispatcher, redirect: 'error', signal: AbortSignal.timeout(30_000),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e: any) {
    throw new ApiError(502, 'MDM_UNREACHABLE', `Cannot reach ${c.url}: ${e.cause?.message || e.message}`);
  }
}

/** A list the brick can do without: the key may lack the right, or the MDM be older. */
async function optional(c: any, req: Request, path: string): Promise<any> {
  try { const r = await callMdm(c, req, 'GET', path); return r.ok ? await readJson(r) : null; } catch { return null; }
}

async function readJson(r: Awaited<ReturnType<typeof fetch>>) {
  const text = await r.text();
  try { return text ? JSON.parse(text) : null; } catch { return { raw: text.slice(0, 2000) }; }
}

router.get('/connections', h(async (_req, res) => {
  const list = await mdmConnectionRepository.find({});
  res.json(list.map(view).sort((a, b) => a.name.localeCompare(b.name)));
}));

router.post('/connections', requireRole('admin', 'operator'), validateBody(connectionSchema), h(async (req, res) => {
  const now = new Date().toISOString();
  const doc = { _id: randomUUID(), ...req.body, createdBy: req.user?.login || req.user?._id || 'system', createdAt: now, updatedAt: now };
  await mdmConnectionRepository.insert(doc);
  res.status(201).json(view(doc));
}));

router.put('/connections/:id', requireRole('admin', 'operator'), validateBody(connectionSchema), h(async (req, res) => {
  const c = await connection(String(req.params.id));
  const next = { ...c, ...req.body, updatedAt: new Date().toISOString() };
  await mdmConnectionRepository.update({ _id: c._id }, { $set: { ...req.body, updatedAt: next.updatedAt } });
  res.json(view(next));
}));

router.delete('/connections/:id', requireRole('admin'), h(async (req, res) => {
  const removed = await mdmConnectionRepository.remove({ _id: String(req.params.id) });
  if (!removed) throw ApiError.notFound('MDM connection not found');
  res.json({ ok: true });
}));

/** The MDM model, reduced to what the brick needs. Also serves as the connection test. */
router.get('/connections/:id/model', h(async (req, res) => {
  const c = await connection(String(req.params.id));
  const [r, iam, subs] = await Promise.all([callMdm(c, req, 'GET', 'model'), optional(c, req, 'iam'), optional(c, req, 'governance/subscriptions')]);
  const data: any = await readJson(r);
  if (!r.ok) {
    const msg = data?.error?.message || `HTTP ${r.status}`;
    throw new ApiError(r.status === 401 || r.status === 403 ? 502 : r.status >= 500 ? 502 : r.status, 'MDM_ERROR',
      `${c.name}: ${msg}${r.status === 401 ? (c.secretName ? ' — the API key was refused.' : ' — set an API key secret on the connection.') : ''}`);
  }
  const systems = (data.systems || []).map((s: any) => ({ _id: s._id, code: s.code, name: s.name, parentId: s.parentId || null }));
  const lifecycles = (data.lifecycles || []).map((l: any) => ({
    _id: l._id, code: l.code, name: l.name,
    states: (l.states || []).map((s: any) => ({ key: s.key, label: s.label || s.key, kind: s.kind })),
    transitions: (l.transitions || []).map((t: any) => ({ key: t.key, from: t.from, to: t.to, label: t.label || t.key })),
  }));
  const entities = (data.entities || []).map((e: any) => ({
    _id: e._id, code: e.code, name: e.name, keyAttribute: e.keyAttribute || '', lifecycleId: e.lifecycleId || null,
    attributes: (e.attributes || []).map((a: any) => ({ name: a.name, label: a.label || '', type: a.type, required: !!a.required, enumValues: a.enumValues || [], refEntityId: a.refEntityId || null })),
    representations: (e.representations || []).map((p: any) => ({
      systemId: p.systemId, role: p.role, localType: p.localType || '',
      mapping: (p.mapping || []).map((m: any) => ({ attribute: m.attribute, localField: m.localField || '', authoritative: !!m.authoritative })),
    })),
  }));
  const relations = (data.relations || []).map((r: any) => ({ _id: r._id, name: r.name, sourceEntityId: r.sourceEntityId, targetEntityId: r.targetEntityId }));
  const contracts = (data.contracts || []).map((x: any) => ({ _id: x._id, code: x.code, name: x.name }));
  const named = (list: any) => (Array.isArray(list) ? list : []).map((x: any) => ({ name: x.name, title: x.title || '' }));
  const subscriptions = (Array.isArray(subs) ? subs : []).map((s: any) => ({ _id: s._id, name: s.name }));
  res.json({ connection: view(c), systems, entities, lifecycles, relations, contracts, subscriptions, orgs: named(iam?.orgs), spaces: named(iam?.spaces), roles: named(iam?.roles) });
}));

/** Path to relay, as the browser encoded it: decoding it would cut an identifier holding a "/" or a "?". */
export function relayPath(originalUrl: string, method: string): string {
  const [pathname, ...query] = originalUrl.split('?');
  const path = pathname.slice(pathname.indexOf('/proxy/') + '/proxy/'.length);
  let parts: string[];
  try { parts = path.split('/').map(decodeURIComponent); } catch { throw ApiError.badRequest('Malformed path.'); }
  const climbs = path.includes('\\') || parts.some(p => p === '.' || p === '..');
  const signInRead = method === 'GET' && ['auth/me', 'auth/config'].includes(path);
  if (climbs || !(MDM_RELAY_ROOTS.includes(parts[0]) || signInRead)) throw ApiError.badRequest('This MDM route cannot be relayed.');
  return path + (query.length ? `?${query.join('?')}` : '');
}

/**
 * Relay to the MDM API, for bricks run in the browser where the API key secret
 * cannot be resolved. Admins and operators only: they can already use that
 * secret in a Backend JS node. Signing in is not relayed.
 */
router.all('/connections/:id/proxy/{*path}', requireRole('admin', 'operator'), h(async (req: Request, res: Response) => {
  const c = await connection(String(req.params.id));
  const method = req.method.toUpperCase();
  const path = relayPath(req.originalUrl, method);
  const sent = !['GET', 'HEAD'].includes(method) && req.headers['content-type'] ? req.body : undefined;
  const r = await callMdm(c, req, method, path, sent);
  res.status(r.status).json(await readJson(r));
}));

const value = z.object({ kind: z.enum(['const', 'expr']), value: z.string() });
const brickSchema = z.object({
  /** Name or id of a subscribed MDM. */
  connection: z.string().min(1),
  mode: z.enum(['jsbackend', 'javascript']).default('jsbackend'),
  action: z.string().min(1),
  entity: z.string().regex(/^[\w.-]*$/).optional(),
  each: z.boolean().optional(),
  params: z.record(z.string(), value).optional(),
  attributes: z.array(z.object({ attribute: z.string(), value })).optional(),
  qualityMode: z.enum(['record', 'reject']).optional(),
  matchOnly: z.boolean().optional(),
  replace: z.boolean().optional(),
  output: z.enum(['result', 'record', 'goldenId', 'localId', 'list', 'merge', 'custom']).optional(),
  outputExpr: z.string().optional(),
  when: z.string().optional(),
  notFound: z.enum(['fail', 'null']).optional(),
  keepGoing: z.boolean().optional(),
  strict: z.boolean().optional(),
  allPages: z.boolean().optional(),
  timeout: z.string().optional(),
  insecureTls: z.boolean().optional(),
}).strict();

/** The `data` of an MDM brick node (type, code, settings), exactly as the editor would store it. */
router.post('/brick', requireRole('admin', 'operator'), validateBody(brickSchema), h(async (req, res) => {
  const { connection: ref, ...settings } = req.body as z.infer<typeof brickSchema>;
  const c = (await mdmConnectionRepository.find({})).find((x: any) => x._id === ref || x.name === ref);
  if (!c) throw ApiError.notFound(`No MDM connection "${ref}"`);
  const config: MdmBrickConfig = defaultConfig({ ...settings, connectionId: c._id, connectionName: c.name, url: c.url, secretName: c.secretName || '' });
  const problems = validateConfig(config).map(p => p.text);
  const def = actionDef(config.action);
  const unknown = Object.keys(config.params).filter(k => !def.params.some(p => p.key === k));
  if (unknown.length) problems.push(`Unknown input: ${unknown.join(', ')}.`);
  if (!settings.output) config.output = outputsOf(def)[0];
  else if (!outputsOf(def).includes(settings.output)) problems.push(`This action has no output "${settings.output}".`);
  if (problems.length) throw ApiError.badRequest(problems.join(' '));
  res.json(brickNodeData(config));
}));

export default router;
