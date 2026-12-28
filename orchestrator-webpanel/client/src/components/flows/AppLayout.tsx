import { pageHelp, useGuideSteps } from '../guideSteps';
import { GuideHost, useGuide } from '../Guide';
import { tr } from '../../i18n';
import React, { useEffect } from 'react';
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Activity, Server, Sun, Moon, ShieldCheck, LogOut, LayoutDashboard, CircleHelp, Settings } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useServerWorkers } from '../../hooks/useServerWorkers';
import { clearJwt } from '../../utils/apiClient';
import { useAuth } from '../../hooks/useAuth';

declare const __APP_VERSION__: string;

/* Inline SVG icons used in sidebar/logo that aren't in lucide */
const FlowIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="18" cy="6" r="2.5" />
    <circle cx="12" cy="18" r="2.5" />
    <path d="M6 8.5v3a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-3" />
  </svg>
);

const BoltMark = ({ size = 14 }: { size?: number }) => (
  <svg
    width={size * 0.55}
    height={size * 0.55}
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
    style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }}
  >
    <path d="M13 6.5 8.5 13H12l-1 4.5L15.5 11H12l1-4.5Z" />
  </svg>
);

const Logo = () => (
  <span className="tc-brand">
    <span className="word-group">
      <span className="bracket">&lt;</span>
      <span
        style={{
          display: 'inline-block',
          color: 'var(--accent-text)',
          position: 'relative',
          fontFamily: 'var(--font-mono)',
          fontWeight: 600,
          fontSize: 13,
          lineHeight: 1,
        }}
      >
        O
        <BoltMark size={13} />
      </span>
      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 500, color: 'var(--text)', fontSize: 13, lineHeight: 1 }}>
        rchestrator
      </span>
      <span className="bracket">/&gt;</span>
    </span>
    <span className="ver">v{__APP_VERSION__}</span>
    <span className="pulse" title={tr('scheduler active')} />
  </span>
);

const ALL_NAV_ITEMS = [
  { to: '/home', icon: LayoutDashboard, label: tr('Home'), adminOnly: false },
  { to: '/flows', icon: FlowIcon, label: tr('Flows'), adminOnly: false },
  { to: '/executions', icon: Activity, label: tr('Executions'), adminOnly: false },
  { to: '/workers', icon: Server, label: tr('Workers'), adminOnly: false },
  { to: '/admin', icon: ShieldCheck, label: tr('Admin'), adminOnly: true },
  { to: '/settings', icon: Settings, label: tr('Settings'), adminOnly: false },
];

const AppLayout: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const { workers } = useServerWorkers(15_000);
  const navigate = useNavigate();
  const { canAccessAdmin, login } = useAuth();
  const { pathname } = useLocation();
  const steps = useGuideSteps();
  const { help, setHelp } = useGuide();

  useEffect(() => { useGuide.getState().load(login || 'local'); }, [login]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable], .monaco-editor')) return;
      e.preventDefault(); useGuide.getState().setHelp(!useGuide.getState().help);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleLogout = () => {
    clearJwt();
    localStorage.removeItem('orchestrator_refresh');
    localStorage.removeItem('orchestrator_user');
    navigate('/login', { replace: true });
  };

  const onlineCount = workers.filter(w => w.status === 'online').length;
  const totalCount = workers.length;
  const footerDotClass = totalCount === 0 ? 'unknown' : (onlineCount > 0 ? '' : 'disconnected');
  const footerShort = totalCount === 0 ? '—' : `${onlineCount}/${totalCount}`;
  const footerLabel =
    totalCount === 0 ? tr('no workers') :
    onlineCount === 0 ? tr('{0} worker{1} · all offline', totalCount, totalCount > 1 ? 's' : '') :
    tr('{0}/{1} online', onlineCount, totalCount);

  return (
    <div className="tc-app">
      {/* Titlebar */}
      <div className="tc-titlebar">
        <Logo />
        <div style={{ flex: 1 }} />
        <div className="tc-title-actions">
          <button className="tc-btn ghost" style={{ height: 28 }} onClick={() => setHelp(!help)} aria-expanded={help} title={tr('Help on this page (?)')}>
            <CircleHelp size={14} />{tr('Help')}
          </button>
          <button
            className="tc-icon-btn"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? tr('Light mode') : tr('Dark mode')}
            title={theme === 'dark' ? tr('Light mode') : tr('Dark mode')}
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            className="tc-icon-btn"
            onClick={handleLogout}
            title={tr('Logout')}
            aria-label={tr('Logout')}
          >
            <LogOut size={14} />
          </button>
        </div>
      </div>

      {/* Sidebar */}
      <aside className="tc-sidebar">
        <nav aria-label={tr('Main')}>
          {ALL_NAV_ITEMS.filter(item => !item.adminOnly || canAccessAdmin).map(({ to, icon: Icon, label }) => {
            const badgeCount =
              to === '/workers' && totalCount > 0 && onlineCount < totalCount
                ? `${onlineCount}/${totalCount}`
                : null;
            return (
              <NavLink
                key={to}
                to={to}
                className={({ isActive: a }) => 'tc-nav-item' + (a ? ' active' : '')}
                title={label}
              >
                <span style={{ display: 'inline-flex', flexShrink: 0, width: 16, justifyContent: 'center' }}>
                  <Icon size={16} />
                </span>
                <span className="tc-nav-label">{label}</span>
                {badgeCount && <span className="tc-nav-badge">{badgeCount}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="tc-sidebar-footer">
          <span className={`tc-worker-dot ${footerDotClass}`} />
          <span className="worker-name-short">{footerShort}</span>
          <span className="worker-name">{footerLabel}</span>
        </div>
      </aside>

      {/* Main content */}
      <main className="tc-main">
        <Outlet />
      </main>
      <GuideHost steps={steps} help={pageHelp(pathname)} />
    </div>
  );
};

export default AppLayout;
