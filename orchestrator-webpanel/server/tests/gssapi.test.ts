import { afterEach, describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { extractGssapiLogin, gssapiConfig, isTrustedProxy, normalizeRemoteUser, proxyAuthMode } from '../src/infra/auth/gssapi';
import { proxyAuthConfig } from '../src/http/routes/users';
import { identifyCaller } from '../src/http/routes/triggers';
import { appAuthorization, authMiddleware } from '../src/http/middleware/auth';
import { generateJWT } from '../src/infra/auth/tokens';

const ENV_KEYS = [
  'ORCHESTRATOR_PROXYAUTH_MODE', 'ORCHESTRATOR_GSSAPI_USER_HEADER', 'ORCHESTRATOR_GSSAPI_AUTHTYPE_HEADER',
  'ORCHESTRATOR_GSSAPI_AUTH_TYPES', 'ORCHESTRATOR_GSSAPI_TRUSTED_PROXIES', 'ORCHESTRATOR_GSSAPI_STRIP_REALM',
  'ORCHESTRATOR_PROXYAUTH_URL', 'ORCHESTRATOR_PROXYAUTH_REGEX',
];
const saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
});

const req = (headers: Record<string, string>, remoteAddress = '127.0.0.1') =>
  ({ headers, query: {}, originalUrl: '/api/v1/authProxy', socket: { remoteAddress } }) as unknown as Request;

describe('proxy auth mode', () => {
  it('defaults to cas and disables gssapi', () => {
    delete process.env.ORCHESTRATOR_PROXYAUTH_MODE;
    expect(proxyAuthMode()).toBe('cas');
    expect(gssapiConfig()).toBeNull();
  });

  it('gssapi mode disables the CAS ticket config', () => {
    process.env.ORCHESTRATOR_PROXYAUTH_URL = 'https://sso.example.test/validate';
    process.env.ORCHESTRATOR_PROXYAUTH_REGEX = '<u>(.+)</u>';
    process.env.ORCHESTRATOR_PROXYAUTH_MODE = 'gssapi';
    expect(proxyAuthConfig()).toBeNull();
    expect(gssapiConfig()).toMatchObject({ userHeader: 'x-remote-user', authTypeHeader: 'x-auth-type', trustedProxies: ['127.0.0.1', '::1'] });
  });
});

describe('isTrustedProxy', () => {
  it('matches exact IPs, IPv4-mapped IPv6, CIDR and wildcard', () => {
    expect(isTrustedProxy('::ffff:127.0.0.1', ['127.0.0.1'])).toBe(true);
    expect(isTrustedProxy('::1', ['127.0.0.1', '::1'])).toBe(true);
    expect(isTrustedProxy('10.1.2.3', ['10.0.0.0/8'])).toBe(true);
    expect(isTrustedProxy('11.1.2.3', ['10.0.0.0/8'])).toBe(false);
    expect(isTrustedProxy('203.0.113.9', ['*'])).toBe(true);
    expect(isTrustedProxy(undefined, ['*'])).toBe(false);
  });
});

describe('normalizeRemoteUser', () => {
  it('strips Kerberos realm and Windows domain by default', () => {
    expect(normalizeRemoteUser('JDoe@EXAMPLE.COM', true)).toBe('jdoe');
    expect(normalizeRemoteUser('CORP\\JDoe', true)).toBe('jdoe');
    expect(normalizeRemoteUser('jdoe@EXAMPLE.COM', false)).toBe('jdoe@example.com');
  });
});

describe('extractGssapiLogin', () => {
  it('returns the login forwarded by a trusted proxy', () => {
    process.env.ORCHESTRATOR_PROXYAUTH_MODE = 'gssapi';
    expect(extractGssapiLogin(req({ 'x-remote-user': 'alice@REALM', 'x-auth-type': 'Negotiate' })))
      .toEqual({ ok: true, login: 'alice', authType: 'Negotiate' });
  });

  it('ignores headers from an untrusted peer', () => {
    process.env.ORCHESTRATOR_PROXYAUTH_MODE = 'gssapi';
    expect(extractGssapiLogin(req({ 'x-remote-user': 'alice', 'x-auth-type': 'Negotiate' }, '198.51.100.7')))
      .toEqual({ ok: false, reason: 'untrusted_proxy' });
  });

  it('requires both headers and rejects httpd "(null)"', () => {
    process.env.ORCHESTRATOR_PROXYAUTH_MODE = 'gssapi';
    expect(extractGssapiLogin(req({ 'x-remote-user': 'alice' }))).toEqual({ ok: false, reason: 'missing_header' });
    expect(extractGssapiLogin(req({ 'x-remote-user': '(null)', 'x-auth-type': 'Negotiate' }))).toEqual({ ok: false, reason: 'missing_header' });
  });

  it('enforces the allowed auth types when configured', () => {
    process.env.ORCHESTRATOR_PROXYAUTH_MODE = 'gssapi';
    process.env.ORCHESTRATOR_GSSAPI_AUTH_TYPES = 'Negotiate,Kerberos';
    expect(extractGssapiLogin(req({ 'x-remote-user': 'alice', 'x-auth-type': 'Basic' }))).toEqual({ ok: false, reason: 'bad_auth_type' });
    expect(extractGssapiLogin(req({ 'x-remote-user': 'alice', 'x-auth-type': 'negotiate' })).ok).toBe(true);
  });

  it('is inert in cas mode', () => {
    delete process.env.ORCHESTRATOR_PROXYAUTH_MODE;
    expect(extractGssapiLogin(req({ 'x-remote-user': 'alice', 'x-auth-type': 'Negotiate' }))).toEqual({ ok: false, reason: 'not_configured' });
  });

  it('credits a trigger caller identified by the proxy', async () => {
    process.env.ORCHESTRATOR_PROXYAUTH_MODE = 'gssapi';
    const r = await identifyCaller(req({ 'x-remote-user': 'bob@REALM', 'x-auth-type': 'Negotiate' }), { ssoConfig: null });
    expect(r).toEqual({ kind: 'user', login: 'bob', via: 'gssapi' });
  });
});

describe('panel credentials behind a Kerberos proxy', () => {
  it('reads the panel JWT from X-Orchestrator-Authorization first', () => {
    expect(appAuthorization(req({ 'x-orchestrator-authorization': 'Bearer abc', authorization: 'Negotiate YII' }))).toBe('Bearer abc');
  });

  it('ignores a forwarded Negotiate/Kerberos Authorization', () => {
    expect(appAuthorization(req({ authorization: 'Negotiate YIIabc' }))).toBeUndefined();
    expect(appAuthorization(req({ authorization: 'Kerberos YIIabc' }))).toBeUndefined();
  });

  it('still accepts a standard Authorization for scripts', () => {
    expect(appAuthorization(req({ authorization: 'ApiKey k' }))).toBe('ApiKey k');
  });

  it('authMiddleware accepts a JWT in the panel header', async () => {
    const r = req({ 'x-orchestrator-authorization': 'Bearer ' + generateJWT({ _id: 'u1', login: 'lebras', role: 'user' }), authorization: 'Negotiate YII' });
    let passed = false;
    await authMiddleware(r, { status: () => ({ json: () => {} }) } as any, () => { passed = true; });
    expect(passed).toBe(true);
    expect((r as any).user.login).toBe('lebras');
  });

  it('identifyCaller uses the proxy identity when only Negotiate is forwarded', async () => {
    process.env.ORCHESTRATOR_PROXYAUTH_MODE = 'gssapi';
    const r = await identifyCaller(req({ authorization: 'Negotiate YII', 'x-remote-user': 'lebras@REALM', 'x-auth-type': 'Negotiate' }), { ssoConfig: null });
    expect(r).toEqual({ kind: 'user', login: 'lebras', via: 'gssapi' });
  });
});