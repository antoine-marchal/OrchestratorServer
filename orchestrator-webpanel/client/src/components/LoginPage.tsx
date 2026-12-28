import { Logo } from './Logo';
import { SignInCard } from './Shell';
import { tr, trMsg } from '../i18n';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { setJwt } from '../utils/apiClient';

const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [gssapi, setGssapi] = useState(false);

  // GSSAPI mode: the httpd proxy has negotiated Kerberos and forwards the
  // user in headers; GET /authProxy turns that identity into tokens.
  const gssapiSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/v1/authProxy', { credentials: 'include' });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(trMsg(err.error?.message || '') || tr('Kerberos sign-in failed')); }
      const data = await res.json();
      setJwt(data.accessToken);
      localStorage.setItem('orchestrator_refresh', data.refreshToken || '');
      localStorage.setItem('orchestrator_user', JSON.stringify(data.user || {}));
      navigate('/home', { replace: true });
    } catch (e: any) {
      setError(e?.message ?? tr('Kerberos sign-in failed'));
      setLoading(false);
    }
  };

  // Proxy auth: on mount, check if proxy auth is enabled and URL has a ticket
  useEffect(() => {
    // Reaching the login page ends any SSO bounce cycle (see SsoGate loop guard).
    sessionStorage.removeItem('sso_bounced');
    (async () => {
      try {
        const cfgRes = await fetch('/api/v1/authProxy/config');
        if (!cfgRes.ok) return;
        const cfg = await cfgRes.json();
        if (!cfg.enabled) return;
        // GSSAPI: no auto-exchange here — #/login stays the password escape
        // hatch; the user can retry Kerberos with the dedicated button.
        if (cfg.mode === 'gssapi') { setGssapi(true); return; }
        const params = new URLSearchParams(window.location.search || window.location.hash.split('?')[1] || '');
        const ticket = params.get(cfg.paramName);
        if (!ticket) return;
        setLoading(true);
        const res = await fetch(`/api/v1/authProxy?${cfg.paramName}=${encodeURIComponent(ticket)}`);
        if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(trMsg(err.error?.message || '') || tr('Proxy auth failed')); }
        const data = await res.json();
        setJwt(data.accessToken);
        localStorage.setItem('orchestrator_refresh', data.refreshToken || '');
        localStorage.setItem('orchestrator_user', JSON.stringify(data.user || {}));
        navigate('/home', { replace: true });
      } catch (e: any) {
        setError(e?.message ?? tr('Proxy authentication failed'));
        setLoading(false);
      }
    })();
  }, []);

  const signIn = async (login: string, password: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login, password }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(trMsg(err.error?.message || err.message || '') || tr('Invalid credentials'));
      }
      const data = await res.json();
      setJwt(data.accessToken);
      localStorage.setItem('orchestrator_refresh', data.refreshToken || '');
      localStorage.setItem('orchestrator_user', JSON.stringify(data.user || {}));
      navigate('/home', { replace: true });
    } catch (e: any) {
      setError(e?.message ?? tr('Login failed'));
    } finally {
      setLoading(false);
    }
  };

  return <SignInCard brand={<Logo />} busy={loading} error={error} onSubmit={signIn} onKerberos={gssapi ? gssapiSignIn : undefined} />;
};

export default LoginPage;
