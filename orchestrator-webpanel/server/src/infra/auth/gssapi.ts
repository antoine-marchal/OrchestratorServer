import type { Request } from 'express';

/* ── GSSAPI / Kerberos proxy authentication ─────────────────────────────────
   The web panel sits behind an Apache httpd reverse proxy running
   mod_auth_gssapi (or mod_auth_kerb). The proxy performs the SPNEGO/Kerberos
   negotiation with the browser and forwards the authenticated identity in
   request headers, e.g.:

     RequestHeader set X-Remote-User expr=%{REMOTE_USER}
     RequestHeader set X-Auth-Type   expr=%{AUTH_TYPE}

   Those headers can be forged by anyone who reaches the server directly, so
   they are only honoured when the TCP peer is a trusted proxy address
   (ORCHESTRATOR_GSSAPI_TRUSTED_PROXIES). */

export type ProxyAuthMode = 'cas' | 'gssapi';

export interface GssapiConfig {
  userHeader: string;
  authTypeHeader: string;
  /** Accepted X-Auth-Type values (lower-case). Empty = any non-empty value. */
  allowedAuthTypes: string[];
  /** Trusted peer addresses / IPv4 CIDRs. Contains '*' to trust any peer. */
  trustedProxies: string[];
  stripRealm: boolean;
}

/** ORCHESTRATOR_PROXYAUTH_MODE: 'cas' (ticket, default) or 'gssapi' (trusted headers). */
export function proxyAuthMode(): ProxyAuthMode {
  const mode = (process.env.ORCHESTRATOR_PROXYAUTH_MODE || 'cas').trim().toLowerCase();
  return mode === 'gssapi' || mode === 'kerberos' ? 'gssapi' : 'cas';
}

function list(value: string | undefined, fallback: string): string[] {
  return (value ?? fallback).split(',').map(s => s.trim()).filter(Boolean);
}

/** Returns the GSSAPI config when ORCHESTRATOR_PROXYAUTH_MODE=gssapi, else null. */
export function gssapiConfig(): GssapiConfig | null {
  if (proxyAuthMode() !== 'gssapi') return null;
  return {
    userHeader: (process.env.ORCHESTRATOR_GSSAPI_USER_HEADER || 'X-Remote-User').toLowerCase(),
    authTypeHeader: (process.env.ORCHESTRATOR_GSSAPI_AUTHTYPE_HEADER || 'X-Auth-Type').toLowerCase(),
    allowedAuthTypes: list(process.env.ORCHESTRATOR_GSSAPI_AUTH_TYPES, '').map(s => s.toLowerCase()),
    trustedProxies: list(process.env.ORCHESTRATOR_GSSAPI_TRUSTED_PROXIES, '127.0.0.1,::1'),
    stripRealm: process.env.ORCHESTRATOR_GSSAPI_STRIP_REALM !== 'false',
  };
}

function normalizeAddress(address: string): string {
  if (address === '::1') return '::1';
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const v = Number(p);
    if (!/^\d+$/.test(p) || v > 255) return null;
    n = (n << 8) + v;
  }
  return n >>> 0;
}

/** True when `address` matches one entry: '*', an exact IP, or an IPv4 CIDR. */
export function isTrustedProxy(address: string | undefined, trusted: string[]): boolean {
  if (!address) return false;
  const addr = normalizeAddress(address);
  for (const entry of trusted) {
    if (entry === '*') return true;
    if (!entry.includes('/')) {
      if (normalizeAddress(entry) === addr) return true;
      continue;
    }
    const [base, bitsRaw] = entry.split('/');
    const bits = Number(bitsRaw);
    const a = ipv4ToInt(addr);
    const b = ipv4ToInt(base);
    if (a === null || b === null || !Number.isInteger(bits) || bits < 0 || bits > 32) continue;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    if ((a & mask) === (b & mask)) return true;
  }
  return false;
}

/** 'jdoe@EXAMPLE.COM' / 'EXAMPLE\jdoe' → 'jdoe' (when stripRealm), lower-cased. */
export function normalizeRemoteUser(raw: string, stripRealm: boolean): string {
  let login = raw.trim();
  if (stripRealm) {
    const at = login.indexOf('@');
    if (at > 0) login = login.slice(0, at);
    const bs = login.lastIndexOf('\\');
    if (bs >= 0) login = login.slice(bs + 1);
  }
  return login.toLowerCase();
}

export type GssapiResult =
  | { ok: true; login: string; authType: string }
  | { ok: false; reason: 'not_configured' | 'untrusted_proxy' | 'missing_header' | 'bad_auth_type' };

function header(req: Request, name: string): string {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value || '').trim();
}

/** Extracts the authenticated login set by a trusted GSSAPI proxy. */
export function extractGssapiLogin(req: Request, config: GssapiConfig | null = gssapiConfig()): GssapiResult {
  if (!config) return { ok: false, reason: 'not_configured' };
  if (!isTrustedProxy(req.socket?.remoteAddress, config.trustedProxies)) return { ok: false, reason: 'untrusted_proxy' };

  const rawUser = header(req, config.userHeader);
  // httpd sends "(null)" when REMOTE_USER is unset; treat it as absent.
  if (!rawUser || rawUser === '(null)') return { ok: false, reason: 'missing_header' };

  const authType = header(req, config.authTypeHeader);
  if (!authType || authType === '(null)') return { ok: false, reason: 'missing_header' };
  if (config.allowedAuthTypes.length && !config.allowedAuthTypes.includes(authType.toLowerCase())) {
    return { ok: false, reason: 'bad_auth_type' };
  }

  const login = normalizeRemoteUser(rawUser, config.stripRealm);
  return login ? { ok: true, login, authType } : { ok: false, reason: 'missing_header' };
}
