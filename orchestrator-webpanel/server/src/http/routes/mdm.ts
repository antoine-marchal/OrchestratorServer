// MDM connections — the MDM instances this Orchestrator is subscribed to, used
// by the editor's MDM brick.
//
//   GET    /mdm/connections               list (any signed-in user)
//   POST   /mdm/connections               add          (admin, operator)
//   PUT    /mdm/connections/:id           edit         (admin, operator)
//   DELETE /mdm/connections/:id           remove       (admin)
//   GET    /mdm/connections/:id/model     the MDM model (systems, entities, lifecycles…) for the brick's pickers
//   ALL    /mdm/connections/:id/proxy/*   integration API relay for bricks run in the browser (admin, operator)
//
// Outbound calls authenticate with `ApiKey <secret>` when the connection names
// an Orchestrator secret, otherwise they forward the caller's own Bearer token
// (works when MDM runs with MDM_AUTH_PROVIDER=orchestrator and the same JWT_SECRET).
import { Router, Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { Agent, fetch } from 'undici';
import { z } from 'zod';
import { mdmConnectionRepository } from '../../data/repositories';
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
  const r = await callMdm(c, req, 'GET', 'model');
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
    attributes: (e.attributes || []).map((a: any) => ({ name: a.name, label: a.label || '', type: a.type, required: !!a.required })),
    representations: (e.representations || []).map((p: any) => ({
      systemId: p.systemId, role: p.role, localType: p.localType || '',
      mapping: (p.mapping || []).map((m: any) => ({ attribute: m.attribute, localField: m.localField || '', authoritative: !!m.authoritative })),
    })),
  }));
  const relations = (data.relations || []).map((r: any) => ({ _id: r._id, name: r.name, sourceEntityId: r.sourceEntityId, targetEntityId: r.targetEntityId }));
  res.json({ connection: view(c), systems, entities, lifecycles, relations });
}));

/**
 * Relay to the MDM integration API, for bricks run in the browser where the
 * API key secret cannot be resolved. Limited to /records and /model.
 */
router.all('/connections/:id/proxy/{*path}', requireRole('admin', 'operator'), h(async (req: Request, res: Response) => {
  const c = await connection(String(req.params.id));
  const raw = (req.params as any).path;
  const path = (Array.isArray(raw) ? raw.join('/') : String(raw || '')).replace(/^\/+/, '');
  if (!/^(records|model)(\/|$)/.test(path) || path.split('/').includes('..')) throw ApiError.badRequest('Only the MDM records and model APIs can be relayed.');
  const qs = new URL(req.originalUrl, 'http://x').search;
  const method = req.method.toUpperCase();
  const r = await callMdm(c, req, method, path + qs, ['GET', 'HEAD', 'DELETE'].includes(method) ? undefined : req.body);
  res.status(r.status).json(await readJson(r));
}));

export default router;
