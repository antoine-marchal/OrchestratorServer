import { tr } from './i18n';
import React, { useEffect } from 'react';
import { HashRouter, Routes, Route, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import AppLayout from './components/flows/AppLayout';
import FlowsList from './components/flows/FlowsList';
import FlowDetail from './components/flows/FlowDetail';
import ExecutionsList from './components/flows/ExecutionsList';
import WorkersPanel from './components/flows/WorkersPanel';
import AdminLayout from './components/admin/AdminLayout';
import Dashboard from './components/dashboard/Dashboard';
import SettingsPage from './components/SettingsPage';
import LoginPage from './components/LoginPage';
import { useAuth } from './hooks/useAuth';
import { getJwt, setJwt } from './utils/apiClient';
import { useSessionStore } from './store/sessionStore';
import { useFlowLibraryStore } from './store/flowLibraryStore';

// Reads a query param from both the real URL search (where an SSO server drops
// ?ticket=) and the HashRouter hash, so a CAS round-trip is detected either way.
function readParam(name: string): string | null {
  const fromSearch = new URLSearchParams(window.location.search).get(name);
  if (fromSearch) return fromSearch;
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  return qIdx >= 0 ? new URLSearchParams(hash.slice(qIdx + 1)).get(name) : null;
}

// Unauthenticated landing. In GSSAPI mode, exchanges the proxy-forwarded
// Kerberos identity for tokens directly. In CAS mode, bootstraps the SSO flow
// by redirecting the browser to the external CAS /login (which mints a ticket
// and redirects back). Otherwise falls back to the password form at /login.
// The explicit /login route bypasses this gate entirely (escape hatch).
const SsoGate: React.FC = () => {
  const navigate = useNavigate();
  useEffect(() => {
    (async () => {
      try {
        const cfgRes = await fetch('/api/v1/authProxy/config');
        const cfg = cfgRes.ok ? await cfgRes.json() : { enabled: false };
        // GSSAPI: the reverse proxy already negotiated Kerberos — exchange the
        // forwarded identity for tokens in place; on failure show the form.
        if (cfg.enabled && cfg.mode === 'gssapi') {
          const res = await fetch('/api/v1/authProxy', { credentials: 'include' });
          if (res.ok) {
            const data = await res.json();
            setJwt(data.accessToken);
            localStorage.setItem('orchestrator_refresh', data.refreshToken || '');
            localStorage.setItem('orchestrator_user', JSON.stringify(data.user || {}));
            window.location.reload();
            return;
          }
          navigate('/login', { replace: true });
          return;
        }
        if (!cfg.enabled || !cfg.loginUrl || !cfg.service) {
          navigate('/login', { replace: true });
          return;
        }
        // A ticket is already on the URL → hand off to the password page, which
        // exchanges it. (LoginPage reads the ticket from window.location.)
        if (readParam(cfg.paramName || 'ticket')) {
          navigate('/login', { replace: true });
          return;
        }
        // Loop guard: if we already bounced to the SSO and came back without a
        // ticket, don't redirect again — show the password form instead.
        if (sessionStorage.getItem('sso_bounced')) {
          sessionStorage.removeItem('sso_bounced');
          navigate('/login', { replace: true });
          return;
        }
        sessionStorage.setItem('sso_bounced', '1');
        window.location.href = `${cfg.loginUrl}?service=${encodeURIComponent(cfg.service)}`;
      } catch {
        navigate('/login', { replace: true });
      }
    })();
  }, []);
  return (
    <div className="min-h-screen flex items-center justify-center tc-grid-bg">
      <p className="text-xs" style={{ color: 'var(--text-3)' }}>{tr('Redirecting to sign-in…')}</p>
    </div>
  );
};

// Renders the target when authenticated, else bootstraps SSO / password login.
const PrivateRoute: React.FC<{ element: React.ReactElement }> = ({ element }) => {
  return getJwt() ? element : <SsoGate />;
};

/** Accounts are for administrators; the others find what concerns them in the settings. */
const Accounts: React.FC = () => (useAuth().canManageUsers ? <AdminLayout key="access" section="users" /> : <Navigate to="/settings" replace />);

/** Links made before the connections moved to the settings and the accounts to their own page. */
const OldAdmin: React.FC = () => {
  const tab = useSearchParams()[0].get('tab');
  return <Navigate to={tab === 'mdm' || tab === 'ai' ? `/settings?tab=${tab}` : '/access'} replace />;
};

function App() {
  const { loadSessions } = useSessionStore();
  const { loadAll, resumePolling, startScheduler } = useFlowLibraryStore();

  useEffect(() => {
    if (!getJwt()) return; // don't load if not authenticated
    loadSessions();
    loadAll();
    resumePolling();
    startScheduler();
  }, []);

  return (
    <HashRouter useTransitions={false}>{/* a click shows the next page at once, not when it is ready */}
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<PrivateRoute element={<Navigate to="/home" replace />} />} />
        <Route element={<PrivateRoute element={<AppLayout />} />}>
          <Route path="/home" element={<Dashboard />} />
          <Route path="/flows" element={<FlowsList />} />
          <Route path="/flows/:id" element={<FlowDetail />} />
          <Route path="/executions" element={<ExecutionsList />} />
          <Route path="/workers" element={<WorkersPanel />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/secrets" element={<AdminLayout key="secrets" section="secrets" />} />
          <Route path="/access" element={<Accounts />} />
          <Route path="/admin" element={<OldAdmin />} />
        </Route>
        <Route path="/editor" element={<Navigate to="/flows" replace />} />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
    </HashRouter>
  );
}

export default App;
