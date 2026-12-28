import { pageHelp, useGuideSteps } from '../guideSteps';
import { GuideHost, useGuide } from '../Guide';
import { tr } from '../../i18n';
import React, { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Activity, KeyRound, LayoutDashboard, Server, Settings, UserCog } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useServerWorkers } from '../../hooks/useServerWorkers';
import { clearJwt } from '../../utils/apiClient';
import { useAuth } from '../../hooks/useAuth';
import { SaveErrorBar } from './SaveErrorBar';
import { CommandPalette } from '../CommandPalette';
import { FeedbackHost } from '../feedback';
import { FlowIcon, SideNav, TitleBar, type NavEntry } from '../Shell';
import { Logo } from '../Logo';
import { useUIStore } from '../../store/uiStore';

const NAV: Array<NavEntry & { who?: 'editors' | 'users' }> = [
  { to: '/home', icon: LayoutDashboard, label: tr('Home') },
  { to: '/flows', icon: FlowIcon, label: tr('Flows'), group: tr('automation') },
  { to: '/executions', icon: Activity, label: tr('Executions') },
  { to: '/workers', icon: Server, label: tr('Workers') },
  { to: '/secrets', icon: KeyRound, label: tr('Secrets'), who: 'editors' },
  { to: '/access', icon: UserCog, label: tr('Access'), group: tr('administration'), who: 'users' },
  { to: '/settings', icon: Settings, label: tr('Settings') },
];

const AppLayout: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const { workers } = useServerWorkers(15_000);
  const navigate = useNavigate();
  const { canAccessAdmin, canManageUsers, login, role } = useAuth();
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
  return (
    <div className="tc-app">
      <TitleBar brand={<Logo />} onSearch={() => useUIStore.getState().setPaletteOpen(true)} help={help} setHelp={setHelp}
        theme={theme} setTheme={t => { if (t !== theme) toggleTheme(); }} user={{ login, role }} onSignOut={handleLogout} />
      <SideNav storageKey="orchestrator_nav_pinned" status={{
        dot: totalCount === 0 ? 'unknown' : onlineCount > 0 ? '' : 'off',
        label: totalCount === 0 ? tr('no workers') : tr('{0}/{1} workers online', onlineCount, totalCount),
      }} entries={NAV.filter(n => !n.who || (n.who === 'users' ? canManageUsers : canAccessAdmin)).map(n => (n.to === '/workers' && onlineCount < totalCount
        ? { ...n, badge: { text: `${onlineCount}/${totalCount}`, title: tr('{0}/{1} workers online', onlineCount, totalCount), to: '/workers' } } : n))} />

      {/* Main content */}
      <main className="tc-main">
        <Outlet />
      </main>
      <SaveErrorBar />
      <CommandPalette workers={workers} />
      <FeedbackHost />
      <GuideHost steps={steps} help={pageHelp(pathname)} />
    </div>
  );
};

export default AppLayout;
