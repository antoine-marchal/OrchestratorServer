import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import https from 'https';
import http from 'http';
import { randomUUID as uuidv4 } from 'crypto';
import { userRepository } from '../../data/repositories';
import { hashApiKey, generateJWT, generateRefreshToken, verifyRefreshToken } from '../../infra/auth/tokens';
import { requireRole } from '../middleware/rbac';
import { authMiddleware } from '../middleware/auth';
import { validateBody } from '../validators/validate';
import { extractGssapiLogin, gssapiConfig, proxyAuthMode } from '../../infra/auth/gssapi';
import { loginSchema, refreshSchema, createUserSchema, changePasswordSchema, createApiKeySchema } from '../validators/schemas';

const router = Router();

// A configured public domain is already the complete browser-facing URL (for
// example, an HTTPS URL exposed by HAProxy) and must not inherit the internal
// service protocol or port. Without one, build the local service URL as before.
export function buildServiceUrl(): string {
  const configuredDomain = process.env.DOMAIN || process.env.ORCHESTRATOR_DOMAIN;
  if (configuredDomain) return configuredDomain;

  const protocol = (process.env.HTTPS === 'true' || process.env.ORCHESTRATOR_HTTPS === 'true') ? 'https' : 'http';
  const port = process.env.PORT ? parseInt(process.env.PORT) : 3939;
  return `${protocol}://localhost:${port}`;
}

export function proxyAuthTlsRejectUnauthorized(): boolean {
  return process.env.ORCHESTRATOR_PROXYAUTH_TLS_REJECT_UNAUTHORIZED !== 'false';
}

export function proxyAuthTimeoutMs(): number {
  const configured = Number(process.env.ORCHESTRATOR_PROXYAUTH_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 5_000;
}

// CAS ticket config. Null when the CAS variables are missing or when
// ORCHESTRATOR_PROXYAUTH_MODE=gssapi (the proxy authenticates, no ticket).
export function proxyAuthConfig(): { paramName: string; validateUrl: string; regex: string; loginUrl: string } | null {
  if (proxyAuthMode() !== 'cas') return null;
  const validateUrl = process.env.ORCHESTRATOR_PROXYAUTH_URL;
  const regex = process.env.ORCHESTRATOR_PROXYAUTH_REGEX;
  if (!validateUrl || !regex) return null;

  return {
    paramName: process.env.ORCHESTRATOR_PROXYAUTH_NAME || 'ticket',
    validateUrl,
    regex,
    loginUrl: process.env.ORCHESTRATOR_PROXYAUTH_LOGIN_URL
      || validateUrl.replace(/\/validate\/?$/i, '/login'),
  };
}

export function buildProxyAuthLoginRedirect(loginUrl: string, serviceUrl: string): string {
  const url = new URL(loginUrl);
  url.searchParams.set('service', serviceUrl);
  return url.toString();
}

export async function validateProxyAuthTicket(ticket: string, serviceUrl: string): Promise<string | null> {
  const config = proxyAuthConfig();
  if (!config) return null;

  const url = new URL(config.validateUrl);
  url.searchParams.set(config.paramName, ticket);
  url.searchParams.set('service', serviceUrl);

  const body = await new Promise<string>((resolve, reject) => {
    const handleResponse = (response: http.IncomingMessage) => {
      let data = '';
      response.on('data', (chunk: Buffer) => { data += chunk.toString(); });
      response.on('end', () => resolve(data));
    };
    const request = url.protocol === 'https:'
      ? https.get(url, { rejectUnauthorized: proxyAuthTlsRejectUnauthorized() }, handleResponse)
      : http.get(url, handleResponse);
    request.setTimeout(proxyAuthTimeoutMs(), () => request.destroy(new Error('ProxyAuth validation timed out')));
    request.on('error', reject);
  });

  const match = body.match(new RegExp(config.regex));
  return match?.[1] ? match[1].trim().toLowerCase() : null;
}

// Auth endpoints (no auth required)
router.post('/auth/login', validateBody(loginSchema), async (req: Request, res: Response) => {
  const { login, password } = req.body;
  try {
    const users = userRepository;
    const user = await users.findOne({ login: login.toLowerCase() });
    if (!user) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid credentials' } }) as any;

    if (!user.passwordHash) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Password login disabled for this account' } }) as any;

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid credentials' } }) as any;

    const payload = { _id: user._id, login: user.login, role: user.role };
    const accessToken = generateJWT(payload);
    const refreshToken = generateRefreshToken(payload);

    res.json({ accessToken, refreshToken, user: { _id: user._id, login: user.login, role: user.role } });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.post('/auth/refresh', validateBody(refreshSchema), async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  try {
    const payload: any = verifyRefreshToken(refreshToken);
    // Re-load the user so a deleted account can't keep refreshing, and so the
    // new access token carries the CURRENT role (a demoted user shouldn't keep
    // elevated access for the remaining 7-day refresh window).
    const users = userRepository;
    const user = await users.findOne({ _id: payload._id });
    if (!user) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'User no longer exists' } }) as any;
    const accessToken = generateJWT({ _id: user._id, login: user.login, role: user.role });
    res.json({ accessToken });
  } catch {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid or expired refresh token' } });
  }
});

// User CRUD — mounted at /api/v1 so paths include /users prefix
router.get('/users', authMiddleware, requireRole('admin', 'operator'), async (_req: Request, res: Response) => {
  try {
    const users = userRepository;
    const all = await users.find({});
    res.json(all.map((u: any) => ({ _id: u._id, login: u.login, role: u.role, createdAt: u.createdAt, apiKeys: (u.apiKeys || []).map((k: any) => ({ id: k.id, label: k.label, createdAt: k.createdAt, expiresAt: k.expiresAt, lastUsedAt: k.lastUsedAt })) })));
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.post('/users', authMiddleware, requireRole('admin'), validateBody(createUserSchema), async (req: Request, res: Response) => {
  // Password is optional: a user without one is SSO-only (proxy-auth ticket
  // login). The /auth/login route already rejects them with "Password login
  // disabled for this account".
  const { login, password, role } = req.body;
  try {
    const users = userRepository;
    const existing = await users.findOne({ login: login.toLowerCase() });
    if (existing) return res.status(409).json({ error: { code: 'CONFLICT', message: 'User already exists' } }) as any;

    const passwordHash = password ? await bcrypt.hash(password, 12) : null;
    const now = new Date().toISOString();
    const user = { _id: uuidv4(), login: login.toLowerCase(), passwordHash, role, apiKeys: [], createdAt: now, updatedAt: now };
    await users.insert(user);
    res.status(201).json({ _id: user._id, login: user.login, role: user.role, createdAt: user.createdAt });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.patch('/users/:id/password', authMiddleware, validateBody(changePasswordSchema), async (req: Request, res: Response) => {
  const { password } = req.body;
  const caller = (req as any).user;
  // Admin can change any password; non-admin can only change their own
  if (caller.role !== 'admin' && caller._id !== req.params.id) {
    return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } }) as any;
  }

  try {
    const users = userRepository;
    const user = await users.findOne({ _id: req.params.id });
    if (!user) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found' } }) as any;
    const passwordHash = await bcrypt.hash(password, 12);
    await users.update({ _id: req.params.id }, { $set: { passwordHash, updatedAt: new Date().toISOString() } });
    res.json({ message: 'Password updated' });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.delete('/users/:id', authMiddleware, requireRole('admin'), async (req: Request, res: Response) => {
  try {
    const users = userRepository;
    const target = await users.findOne({ _id: req.params.id });
    if (!target) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found' } }) as any;
    // Never allow removing the last admin — that would permanently lock out
    // all admin access (covers an admin deleting themselves too).
    if (target.role === 'admin') {
      const adminCount = await users.count({ role: 'admin' });
      if (adminCount <= 1) {
        return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Cannot delete the last admin user' } }) as any;
      }
    }
    const removed = await users.remove({ _id: req.params.id });
    if (!removed) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found' } }) as any;
    res.json({ message: 'User deleted' });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// API Key management
router.post('/users/:id/apikeys', authMiddleware, requireRole('admin'), validateBody(createApiKeySchema), async (req: Request, res: Response) => {
  const { label, expiresAt } = req.body;
  try {
    const users = userRepository;
    const user = await users.findOne({ _id: req.params.id });
    if (!user) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found' } }) as any;

    const rawKey = crypto.randomBytes(32).toString('hex');
    const keyHash = hashApiKey(rawKey);
    const keyId = uuidv4();
    const newKey = { id: keyId, label, keyHash, createdAt: new Date().toISOString(), expiresAt: expiresAt || undefined, lastUsedAt: undefined };

    const updatedKeys = [...(user.apiKeys || []), newKey];
    await users.update({ _id: req.params.id }, { $set: { apiKeys: updatedKeys } });

    // Return raw key only once
    res.status(201).json({ id: keyId, label, rawKey, createdAt: newKey.createdAt, message: 'Save this key — it will not be shown again' });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.delete('/users/:id/apikeys/:keyId', authMiddleware, requireRole('admin'), async (req: Request, res: Response) => {
  try {
    const users = userRepository;
    const user = await users.findOne({ _id: req.params.id });
    if (!user) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found' } }) as any;

    const updatedKeys = (user.apiKeys || []).filter((k: any) => k.id !== req.params.keyId);
    await users.update({ _id: req.params.id }, { $set: { apiKeys: updatedKeys } });
    res.json({ message: 'API key revoked' });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// Returns proxy auth config for the frontend (no auth required)
router.get('/authProxy/config', (_req: Request, res: Response) => {
  // GSSAPI mode: the reverse proxy has already negotiated Kerberos, so the
  // front only needs to call GET /authProxy (no ticket, no redirect).
  if (gssapiConfig()) {
    return res.json({ enabled: true, mode: 'gssapi' }) as any;
  }
  const config = proxyAuthConfig();
  const paramName = config?.paramName || process.env.ORCHESTRATOR_PROXYAUTH_NAME || 'ticket';
  const enabled = !!config;
  // loginUrl: where the browser is bootstrapped to obtain a ticket. Explicit
  // env wins; otherwise derive it from the validate URL (CAS convention:
  // /validate and /login are siblings). service: the value the SSO must echo.
  let loginUrl: string | undefined;
  let service: string | undefined;
  if (config) {
    loginUrl = config.loginUrl;
    service = buildServiceUrl();
  }
  res.json({ enabled, mode: 'cas', paramName, loginUrl, service });
});

// Proxy authentication endpoint — bypasses password login via an external SSO ticket.
// Config env vars:
//   ORCHESTRATOR_PROXYAUTH_NAME  — query param name for the ticket (default: 'ticket')
//   ORCHESTRATOR_PROXYAUTH_URL   — base URL to validate ticket against
//   ORCHESTRATOR_PROXYAUTH_REGEX — regex to extract login from the validation response
//   ORCHESTRATOR_PROXYAUTH_TLS_REJECT_UNAUTHORIZED — set false to allow an untrusted SSO certificate
// With ORCHESTRATOR_PROXYAUTH_MODE=gssapi it reads the proxy headers instead (see infra/auth/gssapi.ts).
// GSSAPI mode (ORCHESTRATOR_PROXYAUTH_MODE=gssapi): the httpd proxy forwards
// X-Remote-User / X-Auth-Type; when the peer is a trusted proxy and the login
// matches an existing user, tokens are issued.
async function handleGssapiLogin(req: Request, res: Response) {
  const result = extractGssapiLogin(req);
  if (!result.ok) {
    const messages: Record<string, string> = {
      untrusted_proxy: 'Request did not come from a trusted authentication proxy',
      missing_header: 'No authenticated user forwarded by the proxy',
      bad_auth_type: 'Unsupported authentication type forwarded by the proxy',
      not_configured: 'GSSAPI proxy auth not configured',
    };
    // Log every rejection: the 401 body is often not visible to the user.
    const cfg = gssapiConfig();
    const seen = (name?: string) => {
      const v = name ? req.headers[name] : undefined;
      return v === undefined ? '<absent>' : JSON.stringify(Array.isArray(v) ? v[0] : v);
    };
    console.warn(`[auth] GSSAPI login rejected (${result.reason}): peer=${req.socket?.remoteAddress}` +
      ` trusted=${cfg?.trustedProxies.join(',') ?? '-'}` +
      ` ${cfg?.userHeader ?? 'user-header'}=${seen(cfg?.userHeader)}` +
      ` ${cfg?.authTypeHeader ?? 'authtype-header'}=${seen(cfg?.authTypeHeader)}` +
      ` allowedAuthTypes=${cfg?.allowedAuthTypes.join(',') || '*'}`);
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: messages[result.reason] } }) as any;
  }
  try {
    const user = await userRepository.findOne({ login: result.login });
    if (!user) {
      console.warn(`[auth] GSSAPI login rejected (user_not_found): login="${result.login}" peer=${req.socket?.remoteAddress}`);
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: `User not found: ${result.login}` } }) as any;
    }
    console.log(`[auth] GSSAPI login accepted: login="${user.login}" peer=${req.socket?.remoteAddress}`);
    const payload = { _id: user._id, login: user.login, role: user.role };
    res.json({
      accessToken: generateJWT(payload),
      refreshToken: generateRefreshToken(payload),
      user: { _id: user._id, login: user.login, role: user.role },
    });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
}

router.get('/authProxy', async (req: Request, res: Response) => {
  if (gssapiConfig()) return handleGssapiLogin(req, res);
  const config = proxyAuthConfig();
  const paramName = config?.paramName || process.env.ORCHESTRATOR_PROXYAUTH_NAME || 'ticket';

  if (!config) {
    return res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'ProxyAuth not configured' } }) as any;
  }

  const ticket = req.query[paramName] as string;
  if (!ticket) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: `Missing query param: ${paramName}` } }) as any;
  }

  try {
    // Some SSO/CAS servers require the `service` parameter on the validation
    // call to match the URL the ticket was originally issued for.
    const serviceUrl = buildServiceUrl();
    const login = await validateProxyAuthTicket(ticket, serviceUrl);
    if (!login) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Could not extract login from validation response' } }) as any;
    }

    const users = userRepository;
    const user = await users.findOne({ login });
    if (!user) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'User not found' } }) as any;
    }

    const payload = { _id: user._id, login: user.login, role: user.role };
    const accessToken = generateJWT(payload);
    const refreshToken = generateRefreshToken(payload);
    res.json({ accessToken, refreshToken, user: { _id: user._id, login: user.login, role: user.role } });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

export default router;
