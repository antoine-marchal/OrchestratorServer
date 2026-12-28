/*
 * The frame Orchestrator and the MDM share: title bar, menu, page titles, errors,
 * sign-in card. This file, shell.css, Dialog.tsx, feedback.tsx, Skeleton.tsx,
 * Guide.tsx and Preferences.tsx are the same, to the letter, in both apps: change
 * one, copy it to the other. What differs (pages, brand, status) comes as props.
 */
import { Fragment, useState, type ComponentType, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CircleHelp, ExternalLink, Eye, EyeOff, KeyRound, LogOut, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from 'lucide-react';
import { tr, trMsg } from '../i18n';
import { useContextMenu } from './ContextMenu';
import { LangSwitch } from './Preferences';

export type Icon = ComponentType<{ size?: number }>;
/** A flow, everywhere it is named: lucide has none that reads as one. */
export const FlowIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="12" cy="18" r="2.5" /><path d="M6 8.5v3a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-3" />
  </svg>
);
export interface NavEntry {
  to: string;
  label: string;
  icon: Icon;
  /** Caption above this entry: it starts a group. */
  group?: string;
  /** Something to look at there; `to` leads straight to it. */
  badge?: { text: string; title: string; to: string } | null;
}

/* ── title bar ────────────────────────────────────────────────── */
export function TitleBar({ brand, onSearch, tools, help, setHelp, theme, setTheme, user, onSignOut }: {
  brand: ReactNode; onSearch: () => void;
  /** Buttons of this app only, before the common ones. */
  tools?: ReactNode;
  help: boolean; setHelp: (open: boolean) => void;
  theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light') => void;
  user?: { login: string; role: string } | null; onSignOut: () => void;
}) {
  const other = theme === 'dark' ? tr('Light mode') : tr('Dark mode');
  return (
    <header className="tc-titlebar">
      {brand}
      <button type="button" className="tc-search-button" onClick={onSearch} title={tr('Search or act')}><Search size={13} /><span>{tr('Search or act')}</span><kbd>Ctrl K</kbd></button>
      <div className="tc-title-actions">
        {tools}
        <button type="button" className="tc-btn ghost sm" onClick={() => setHelp(!help)} aria-expanded={help} title={tr('Help on this page (?)')}><CircleHelp size={14} />{tr('Help')}</button>
        <button type="button" className="tc-icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={other} title={other}>{theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}</button>
        {user?.login && <span className="tc-user">{user.login} <span>· {user.role}</span></span>}
        <button type="button" className="tc-icon-btn" onClick={onSignOut} aria-label={tr('Sign out')} title={tr('Sign out')}><LogOut size={14} /></button>
      </div>
    </header>
  );
}

/* ── menu ─────────────────────────────────────────────────────── */
/** Its labels show unless it was folded, or the window has no room for them. The pointer passing over it changes nothing. */
export function SideNav({ entries, storageKey, status, warm }: {
  entries: NavEntry[]; storageKey: string;
  status: { dot: '' | 'checking' | 'off' | 'unknown'; label: string; title?: string };
  /** Called when the pointer comes to an entry: load its page ahead of the click. */
  warm?: (to: string) => void;
}) {
  const navigate = useNavigate();
  const menu = useContextMenu();
  const [open, setOpen] = useState(() => {
    try { const v = localStorage.getItem(storageKey); if (v !== null) return v === '1'; } catch { /* storage unavailable */ }
    return window.innerWidth >= 1280;
  });
  const fold = () => { try { localStorage.setItem(storageKey, open ? '0' : '1'); } catch { /* storage unavailable */ } setOpen(!open); };
  const Fold = open ? PanelLeftClose : PanelLeftOpen, foldLabel = open ? tr('Fold the menu') : tr('Unfold the menu');
  return (
    <aside className={`tc-sidebar${open ? ' expanded' : ''}`}>
      <nav aria-label={tr('Main')}>
        {entries.map(({ to, label, icon: I, group, badge }) => (
          <Fragment key={to}>
            {group && <div className="tc-nav-group"><span>{group}</span></div>}
            <div className="tc-nav-row" onPointerEnter={warm && (() => warm(to))}>
              <NavLink to={to} className={({ isActive }) => `tc-nav-item${isActive ? ' active' : ''}`} title={label} onContextMenu={e => menu.open(e, [
                { label: tr('Open'), icon: I, onSelect: () => { navigate(to); } },
                { label: tr('Open in a new tab'), icon: ExternalLink, onSelect: () => { window.open(`${location.pathname}#${to}`, '_blank', 'noopener'); } },
                'separator',
                { label: foldLabel, icon: Fold, onSelect: fold },
              ], label)}>
                <span className="ico"><I size={16} /></span><span className="tc-nav-label">{label}</span>
              </NavLink>
              {badge && <Link to={badge.to} className="tc-nav-badge" title={badge.title} aria-label={badge.title}>{badge.text}</Link>}
            </div>
          </Fragment>
        ))}
      </nav>
      <button type="button" className="tc-nav-item tc-nav-fold" onClick={fold} aria-expanded={open} title={foldLabel}>
        <span className="ico"><Fold size={16} /></span><span className="tc-nav-label">{foldLabel}</span>
      </button>
      <div className="tc-sidebar-footer" title={status.title ?? status.label}>
        <span className="ico"><span className={`tc-worker-dot ${status.dot}`} /></span><span className="tc-nav-label">{status.label}</span>
      </div>
      {menu.element}
    </aside>
  );
}

/* ── page heads ───────────────────────────────────────────────── */
/** `<Flows/>` */
export const TagTitle = ({ children }: { children: ReactNode }) => <h1 className="tc-tag-title"><span className="br">&lt;</span><span className="name">{children}</span><span className="slash">/&gt;</span></h1>;

/** Said to the person on the home page. */
export function greeting(login?: string): string {
  const h = new Date().getHours();
  const hello = h < 5 ? tr('Working late') : h < 12 ? tr('Good morning') : h < 18 ? tr('Good afternoon') : tr('Good evening');
  return login ? `${hello}, ${login}` : hello;
}

/** Head of the page of one item: where it belongs, its name and state, what can be done with it. Stays in view. */
export function DetailBar({ back, backLabel, parent, title, status, children }: { back: string; backLabel: string; parent?: ReactNode; title: ReactNode; status?: ReactNode; children?: ReactNode }) {
  return (
    <div className="tc-detail-bar">
      <Link to={back} className="tc-btn ghost sm"><ArrowLeft size={14} />{backLabel}</Link>
      <span className="sep">/</span>
      {parent && <><span className="parent">{parent}</span><span className="sep">/</span></>}
      <h1>{title}</h1>
      {status}
      <div className="tc-toolbar">{children}</div>
    </div>
  );
}

/** What went wrong, in place of what could not be shown, with a way to try again. */
export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="tc-error" role="alert"><AlertCircle size={14} />
      <span>{trMsg(error instanceof Error ? error.message : String(error))}</span>
      {onRetry && <button type="button" className="tc-btn ghost sm" onClick={onRetry}>{tr('Retry')}</button>}
    </div>
  );
}

/* ── sign-in ──────────────────────────────────────────────────── */
export function SignInCard({ brand, note, busy, error, onSubmit, onKerberos }: {
  brand: ReactNode; note?: string; busy: boolean; error: string | null;
  onSubmit: (login: string, password: string) => void; onKerberos?: () => void;
}) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const submit = (e: FormEvent) => { e.preventDefault(); onSubmit(login, password); };
  return (
    <div className="tc-signin tc-grid-bg">
      <div className="head">{brand}<p>{tr('Sign in to continue')}</p></div>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="tc-field"><label htmlFor="login">{tr('Login')}</label>
          <input id="login" className="tc-input" autoFocus autoComplete="username" required value={login} onChange={e => setLogin(e.target.value)} /></div>
        <div className="tc-field"><label htmlFor="password">{tr('Password')}</label>
          <div className="secret"><input id="password" className="tc-input" type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
            <button type="button" className="tc-icon-btn" onClick={() => setShow(!show)} aria-label={show ? tr('Hide password') : tr('Show password')}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button></div></div>
        <button type="submit" className="tc-btn primary" disabled={busy}>{busy ? tr('Signing in…') : tr('Sign in')}</button>
        {onKerberos && <button type="button" className="tc-btn" disabled={busy} onClick={onKerberos}><KeyRound size={14} />{tr('Sign in with Kerberos')}</button>}
        {note && <p className="note">{note}</p>}
      </form>
      <LangSwitch />
    </div>
  );
}
