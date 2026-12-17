import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import flows from '../src/http/routes/flows';
import ai from '../src/http/routes/ai';
import { authMiddleware } from '../src/http/middleware/auth';
import { errorHandler } from '../src/http/middleware/errorHandler';
import { generateJWT } from '../src/infra/auth/tokens';
import { connectDB } from '../src/data/db';

const app = express();
app.use(express.json(), authMiddleware);
app.use('/flows', flows);
app.use(ai, errorHandler);
const api = createServer(app);
let lastAuth: string | undefined;
const provider = createServer((req, res) => {
  lastAuth = req.headers.authorization;
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/v1/models') res.end(JSON.stringify({ data: [{ id: 'local' }] }));
  else if (req.url === '/v1/chat/completions') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      if (JSON.parse(body).stream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.write('data: {"choices":[{"delta":{"reasoning_content":"checking"}}]}\n\n');
        res.end('data: {"choices":[{"delta":{"content":"done"}}]}\n\ndata: [DONE]\n\n');
      } else res.end(JSON.stringify({ choices: [{ message: { content: 'output = input;' } }] }));
    });
  }
  else res.writeHead(404).end();
});
const url = (s: Server) => 'http://127.0.0.1:' + (s.address() as AddressInfo).port;
const config = { baseUrl: '', model: 'local', profile: 'auto', kerberos: false, browser: false, spn: '' };

beforeAll(async () => {
  delete process.env.MONGO_URI;
  process.env.ORCHESTRATOR_WORK_DIR = mkdtempSync(join(tmpdir(), 'ai-test-'));
  await connectDB();
  for (const server of [api, provider]) await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  config.baseUrl = url(provider) + '/v1';
});
afterAll(() => { api.close(); provider.close(); });

function request(user: string, path: string, body?: object) {
  const role = user === 'admin' ? 'admin' : 'operator';
  return fetch(url(api) + path, {
    method: !body ? 'GET' : path.startsWith('/settings/') || path.startsWith('/flows/') ? 'PUT' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: user ? 'Bearer ' + generateJWT({ _id: user, login: user, role }) : '',
    },
    body: JSON.stringify(body),
  });
}

describe('Script assistant', () => {
  it('streams provider events across multiple turns', async () => {
    await request('admin', '/settings/shared', { config });
    const body = { stream: true, messages: ['system', 'user', 'assistant', 'user'].map(role => ({ role, content: 'test' })) };
    const response = await request('alice', '/chat/completions', { body });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const events = await response.text();
    expect(events).toContain('reasoning_content');
    expect(events).toContain('[DONE]');
  });
  it('rejects invalid endpoints and embedded credentials', async () => {
    for (const baseUrl of ['invalid', 'file:///tmp', 'http://user:pass@localhost/v1', 'https://host/v1?key=x']) {
      expect((await request('alice', '/settings/personal', { config: { ...config, baseUrl } })).status).toBe(400);
    }
  });

  it('keeps defaults admin-only and personal overrides per account', async () => {
    expect((await request('', '/settings')).status).toBe(401);
    expect((await request('alice', '/settings/shared', { config })).status).toBe(403);
    expect((await request('admin', '/settings/shared', { config })).status).toBe(200);
    const personal = { ...config, model: 'mine' };
    await request('alice', '/settings/personal', { config: personal });
    expect(await (await request('alice', '/settings')).json()).toEqual({ shared: { ...config, hasToken: false }, personal: { ...personal, hasToken: false } });
    expect(await (await request('bob', '/settings')).json()).toEqual({ shared: { ...config, hasToken: false }, personal: null });
    await request('alice', '/settings/personal', { config: null });
    expect(await (await request('alice', '/settings')).json()).toEqual({ shared: { ...config, hasToken: false }, personal: null });
  });

  it('proxies the saved connection and keeps Kerberos to the default or admins', async () => {
    await request('admin', '/settings/shared', { config });
    expect(await (await request('bob', '/models', {})).json()).toEqual({ data: [{ id: 'local' }] });
    expect(await (await request('bob', '/models', { endpoint: config })).json()).toEqual({ data: [{ id: 'local' }] });
    expect((await request('bob', '/models', { endpoint: { ...config, kerberos: true } })).status).toBe(403);
    expect((await request('bob', '/settings/personal', { config: { ...config, kerberos: true } })).status).toBe(403);
    expect((await request('bob', '/models', { endpoint: { ...config, baseUrl: 'http://127.0.0.1:1/v1' } })).status).toBe(502);
    const body = { messages: [{ role: 'system', content: 'script' }, { role: 'user', content: 'copy' }] };
    expect((await request('bob', '/chat/completions', { body })).status).toBe(200);
    expect((await request('bob', '/chat/completions', {})).status).toBe(400);
  });

  it('stores the API token encrypted, never returns it and never sends it to another host', async () => {
    await request('admin', '/settings/shared', { config: { ...config, apiToken: 'sk-shared' } });
    const read = await (await request('bob', '/settings')).json();
    expect(read.shared.hasToken).toBe(true);
    expect(JSON.stringify(read)).not.toContain('sk-shared');
    await request('bob', '/models', {});
    expect(lastAuth).toBe('Bearer sk-shared');
    const body = { messages: [{ role: 'system', content: 'script' }, { role: 'user', content: 'copy' }] };
    await request('bob', '/chat/completions', { body });
    expect(lastAuth).toBe('Bearer sk-shared');
    // Saving again without apiToken keeps it; a personal copy of the same host inherits it.
    await request('admin', '/settings/shared', { config });
    await request('bob', '/settings/personal', { config: { ...config, model: 'mine' } });
    await request('bob', '/chat/completions', { body });
    expect(lastAuth).toBe('Bearer sk-shared');
    // Another host never receives a saved token.
    const other = { ...config, baseUrl: config.baseUrl.replace('127.0.0.1', 'localhost') };
    await request('bob', '/models', { endpoint: other });
    expect(lastAuth).toBeUndefined();
    await request('admin', '/settings/shared', { config: other });
    expect((await (await request('bob', '/settings')).json()).shared.hasToken).toBe(false);
    await request('admin', '/settings/shared', { config: { ...config, apiToken: '' } });
    await request('bob', '/settings/personal', { config: null });
    await request('bob', '/models', {});
    expect(lastAuth).toBeUndefined();
  });

  it('lets every user use their own Kerberos identity from the browser and logs reported calls', async () => {
    const mine = { ...config, kerberos: true, browser: true };
    expect((await request('bob', '/settings/personal', { config: mine })).status).toBe(200);
    expect((await request('bob', '/models', {})).status).toBe(400);
    const body = { messages: [{ role: 'system', content: 'script' }, { role: 'user', content: 'copy' }] };
    expect((await request('bob', '/chat/completions', { body })).status).toBe(400);
    const event = { baseUrl: mine.baseUrl, path: 'models', ok: false, status: 401, error: 'line\nbreak' };
    expect((await request('bob', '/events', event)).status).toBe(204);
    await request('bob', '/settings/personal', { config: null });
  });
});

it('saves a referenced flow once and refuses stale, deleted or switched targets', async () => {
  const path = '/flows/nested';
  const create = await request('admin', path, { name: 'Nested', nodes: [], edges: [] });
  expect(create.status).toBe(200);
  const expectedUpdatedAt = (await create.json()).updatedAt;
  const patch = { expectedUpdatedAt, expectedBranch: 'main', nodes: [{ id: 'a', data: { label: 'New' } }], edges: [] };
  expect((await request('admin', path, { ...patch, expectedBranch: 'other' })).status).toBe(409);
  expect((await request('admin', '/flows/deleted', patch)).status).toBe(409);
  const save = await request('admin', path, patch);
  expect(save.status).toBe(200);
  expect((await save.json()).nodes).toEqual(patch.nodes);
  expect((await request('admin', path, patch)).status).toBe(409);
});
