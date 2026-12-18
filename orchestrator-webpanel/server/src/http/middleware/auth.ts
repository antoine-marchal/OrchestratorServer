import { Request, Response, NextFunction } from 'express';
import { userRepository } from '../../data/repositories';
import { hashApiKey, verifyJWT } from '../../infra/auth/tokens';

export interface AuthUser {
  _id: string;
  login: string;
  role: string;
  authType: 'apikey' | 'jwt';
  apiKeyId?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** Header the web panel sends its JWT in. A Kerberos reverse proxy
 *  (mod_auth_gssapi) owns `Authorization`: it answers 401 to any request whose
 *  Authorization is not Negotiate, so the panel must not put Bearer there. */
export const APP_AUTH_HEADER = 'x-orchestrator-authorization';

/** The caller's Orchestrator credentials ("Bearer …" / "ApiKey …"), or undefined.
 *  An `Authorization: Negotiate|Kerberos …` forwarded by a GSSAPI proxy is the
 *  browser's Kerberos token for the proxy, not an Orchestrator credential. */
export function appAuthorization(req: Request): string | undefined {
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  const own = pick(req.headers[APP_AUTH_HEADER]);
  if (own) return own;
  const std = pick(req.headers['authorization']);
  if (std && /^(negotiate|kerberos)\s/i.test(std)) return undefined;
  return std;
}

export async function authMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  let authHeader = appAuthorization(req);

  // Fallback: accept JWT via ?token=... query param (for EventSource / file downloads
  // that can't set custom headers). Treated as a Bearer token.
  if (!authHeader && typeof req.query.token === 'string' && req.query.token) {
    authHeader = `Bearer ${req.query.token}`;
  }

  if (!authHeader) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing Authorization header' } });
    return;
  }

  if (authHeader.startsWith('ApiKey ')) {
    const rawKey = authHeader.slice(7).trim();
    const keyHash = hashApiKey(rawKey);

    try {
      const users = userRepository;
      // Direct lookup via nested field — Mongo uses the apiKeys.keyHash index;
      // NeDB still scans but the query semantics are identical, so we avoid
      // dragging every user document into Node memory on every request.
      const matched: any[] = await users.find({ 'apiKeys.keyHash': keyHash });
      let matchedUser: any = null;
      let matchedKeyId: string | null = null;
      for (const user of matched) {
        const apiKey = (user.apiKeys || []).find((k: any) => k.keyHash === keyHash);
        if (!apiKey) continue;
        if (apiKey.expiresAt && new Date(apiKey.expiresAt) < new Date()) continue;
        matchedUser = user;
        matchedKeyId = apiKey.id;
        const updatedKeys = user.apiKeys.map((k: any) =>
          k.id === apiKey.id ? { ...k, lastUsedAt: new Date().toISOString() } : k
        );
        await users.update({ _id: user._id }, { $set: { apiKeys: updatedKeys } });
        break;
      }

      if (!matchedUser) {
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid API key' } });
        return;
      }

      req.user = {
        _id: matchedUser._id,
        login: matchedUser.login,
        role: matchedUser.role,
        authType: 'apikey',
        apiKeyId: matchedKeyId || undefined,
      };
      next();
    } catch (err) {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Auth error' } });
    }
    return;
  }

  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    try {
      const payload: any = verifyJWT(token);
      req.user = {
        _id: payload._id,
        login: payload.login,
        role: payload.role,
        authType: 'jwt',
      };
      next();
    } catch {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' } });
    }
    return;
  }

  res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Unsupported authorization scheme' } });
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = appAuthorization(req);
  if (!authHeader) { next(); return; }
  // Try JWT only for optional
  if (authHeader.startsWith('Bearer ')) {
    try {
      const payload: any = verifyJWT(authHeader.slice(7).trim());
      req.user = { _id: payload._id, login: payload.login, role: payload.role, authType: 'jwt' };
    } catch { /* ignore */ }
  }
  next();
}
