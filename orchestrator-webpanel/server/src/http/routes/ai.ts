import { Router } from 'express';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { aiSettingsRepository as settings } from '../../data/repositories';
import { requireRole } from '../middleware/rbac';
import { validateBody } from '../validators/validate';
import { ApiError } from '../middleware/errorHandler';

const router = Router();
const endpoint = z.object({
  baseUrl: z.string().trim().max(2048).url().refine(value => {
    const url = URL.parse(value);
    return !!url && /^https?:\/\//i.test(value) && !url.username && !url.password && !/[?#\\]/.test(value);
  }, 'Enter an HTTP(S) base URL without credentials, query or fragment.').transform(s => s.replace(/\/+$/, '')),
  kerberos: z.boolean(),
  spn: z.string().trim().max(256).default(''),
});
const config = endpoint.extend({ model: z.string().trim().min(1).max(256) });
type Endpoint = z.infer<typeof endpoint>;

async function read(id: string) {
  return (await settings.findById(id))?.config ?? null;
}

router.get('/settings', async (req, res) => {
  const [shared, personal] = await Promise.all([read('shared'), read('user:' + req.user!._id)]);
  res.set('Cache-Control', 'no-store').json({ shared, personal });
});

for (const scope of ['shared', 'personal']) {
  router.put('/settings/' + scope, ...(scope === 'shared' ? [requireRole('admin')] : []),
    validateBody(z.object({ config: config.nullable() })), async (req, res) => {
      const _id = scope === 'shared' ? 'shared' : 'user:' + req.user!._id;
      if (req.body.config) {
        await settings.update({ _id }, { $set: { config: req.body.config } }, { upsert: true });
      } else {
        await settings.removeById(_id);
      }
      res.json({ config: req.body.config });
    });
}

async function negotiate({ baseUrl, spn }: Endpoint) {
  const host = new URL(baseUrl).hostname;
  try {
    const kerberos = require('kerberos');
    const service = spn || (process.platform === 'win32' ? 'HTTP/' : 'HTTP@') + host;
    const client = await kerberos.initializeClient(service, { mechOID: kerberos.GSS_MECH_OID_SPNEGO });
    const token = await client.step('');
    if (!token) throw new Error();
    return 'Negotiate ' + token;
  } catch {
    throw new ApiError(502, 'KERBEROS', 'Check the Kerberos module, server account ticket and service principal.');
  }
}

const completion = z.object({
  model: config.shape.model,
  stream: z.boolean().optional(),
  messages: z.array(z.object({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string().min(1).max(160000),
  })).min(2).max(22).refine(messages =>
    messages.length % 2 === 0 && messages.every((m, i) => m.role === (i === 0 ? 'system' : i % 2 ? 'user' : 'assistant'))
    && messages.reduce((total, m) => total + m.content.length, 0) <= 200000, 'Invalid or oversized chat history'),
});

// Never use the server's network or ticket for a user-supplied destination.
// Only admins may test an unsaved endpoint, and only for model discovery.
for (const action of ['models', 'chat/completions']) {
  const list = action === 'models';
  router.post('/' + action, validateBody(z.object({
    endpoint,
    body: list ? z.undefined().optional() : completion,
  })), async (req, res) => {
    const target: Endpoint = req.body.endpoint;
    if (!list || req.user!.role !== 'admin') {
      const shared = await read('shared');
      if (!shared || shared.baseUrl !== target.baseUrl || shared.kerberos !== target.kerberos || shared.spn !== target.spn) {
        throw ApiError.forbidden('The shared connection changed. Reopen AI settings.');
      }
    }
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(list ? 15000 : 180000)]);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (target.kerberos) headers.Authorization = await negotiate(target);
    try {
      const response = await fetch(target.baseUrl + '/' + action, {
        method: list ? 'GET' : 'POST', headers, redirect: 'error', signal,
        body: list ? undefined : JSON.stringify(req.body.body),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ApiError(502, 'MODEL_ERROR', 'Model server returned HTTP ' + response.status +
          ([401, 403].includes(response.status) ? '. Check Kerberos and access rights.' : ''));
      }
      if (!list && response.body && response.headers.get('content-type')?.includes('text/event-stream')) {
        res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
        await pipeline(response.body, res, { signal });
        return;
      }
      const result = await response.json() as any;
      if (list) res.json({ data: result.data });
      else res.json({ choices: result.choices });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(502, 'MODEL_ERROR', signal.aborted ? 'Model request timed out.' : 'Check the model server URL and connection.');
    }
  });
}

export default router;
