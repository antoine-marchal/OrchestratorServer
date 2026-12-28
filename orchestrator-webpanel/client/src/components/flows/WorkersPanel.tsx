import { SkTable } from '../Skeleton';
import { TagTitle } from '../Shell';
import { tr, trx, locale } from '../../i18n';
import React, { useEffect, useState, useCallback } from 'react';
import { Server, RefreshCw, Trash2, Wifi, WifiOff, AlertTriangle, ChevronDown, ChevronRight, Edit2, Check, X, Lock, Shield, Copy } from 'lucide-react';
import { workersApi, usersApi } from '../../api';
import { useAuth } from '../../hooks/useAuth';
import { useContextMenu, type ContextMenuItem } from '../ContextMenu';
import { ask, copyText } from '../feedback';

type WorkerPlatform = 'win32' | 'linux' | 'darwin' | 'unknown';

interface WorkerAccess {
  mode: 'allow' | 'deny';
  roles: string[];
  users: string[];
}

// Human summary of a worker's access policy for the card meta line. Admins
// always have access and viewers never run flows, so only operator logins are
// meaningful — roles are not surfaced.
function accessSummary(access?: WorkerAccess | null): string {
  if (!access || (access.mode !== 'allow' && access.mode !== 'deny')) return tr('everyone');
  const parts = [...(access.roles || []).map(r => tr('every {0}', tr(r))), ...(access.users || [])];
  const who = parts.length ? parts.join(', ') : tr('(nobody listed)');
  return access.mode === 'allow' ? tr('only {0}', who) : tr('all except {0}', who);
}

/** Two policies that let the same people in are the same policy. */
const accessKey = (a?: WorkerAccess | null): string =>
  !a || (a.mode !== 'allow' && a.mode !== 'deny') ? 'open' : `${a.mode}:${[...(a.roles || [])].sort().join(',')}:${[...(a.users || [])].map(u => u.toLowerCase()).sort().join(',')}`;

type Operators = string[] | 'loading' | 'failed';

// Inline allow/forbid policy editor. mode 'open' clears the policy (access=null).
// Only operator users are selectable: admins can always run, viewers never can,
// and operator is the only role for which access is a real decision.
// `differing`: the workers it applies to do not share one policy, so nothing is
// chosen beforehand and what is about to be replaced is spelled out.
const AccessEditor: React.FC<{
  access?: WorkerAccess | null;
  operators: Operators;
  onRetryOperators: () => void;
  onSave: (access: WorkerAccess | null) => void;
  onCancel: () => void;
  title: string;
  saveLabel?: string;
  differing?: Array<{ name: string; access?: WorkerAccess | null }>;
}> = ({ access, operators, onRetryOperators, onSave, onCancel, title, saveLabel = tr('Save'), differing }) => {
  const [mode, setMode] = useState<'open' | 'allow' | 'deny' | null>(differing ? null : access?.mode ?? 'open');
  const [users, setUsers] = useState<Set<string>>(new Set(differing ? [] : access?.users ?? []));
  // The server stores and compares logins in lower case.
  const known = Array.isArray(operators) ? operators.map(u => u.toLowerCase()) : [];
  // Roles are not edited here, but a policy set through the API can name some: they stay with its mode.
  const roles = !differing && mode && mode === access?.mode ? access.roles ?? [] : [];
  // A login the policy names stays visible even if the account is gone or the list did not load.
  const logins = [...new Set([...known, ...users])];

  const toggle = (u: string) => setUsers(prev => { const next = new Set(prev); if (!next.delete(u)) next.add(u); return next; });
  const save = () => { if (mode) onSave(mode === 'open' ? null : { mode, roles, users: [...users] }); };
  const allForbidden = mode === 'deny' && known.length > 0 && known.every(u => users.has(u));

  return (
    <div className="tc-card tc-access">
      <div className="head"><Shield size={12} />{title}</div>
      {differing && (
        <div className="differing" role="status">
          <b>{tr('These workers do not have the same permissions today:')}</b>
          <ul>{differing.map(w => <li key={w.name}><span>{w.name}</span> {accessSummary(w.access)}</li>)}</ul>
          {tr('Your choice replaces all of them.')}
        </div>
      )}
      <div className="tc-chips" role="group" aria-label={title}>
        {(['open', 'allow', 'deny'] as const).map(m => (
          <button key={m} type="button" className={`tc-chip${mode === m ? ' active' : ''}`} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m === 'open' ? tr('Open to all') : m === 'allow' ? tr('Allow only') : tr('Forbid')}
          </button>
        ))}
        <button type="button" className={`tc-chip${allForbidden ? ' active' : ''}`} aria-pressed={allForbidden} disabled={!known.length}
          title={tr('Forbid every operator')} onClick={() => { setMode('deny'); setUsers(new Set(known)); }}>{tr('Forbid all operators')}</button>
      </div>
      {operators === 'failed' && (
        <p role="alert" style={{ color: 'var(--err)' }}>{tr('The list of operators could not be loaded.')}{' '}<button type="button" className="tc-filter-link" onClick={onRetryOperators}>{tr('Retry')}</button></p>
      )}
      {mode && mode !== 'open' && (
        <div className="operators">
          <span className="kv-label">{mode === 'allow' ? tr('// only these operators') : tr('// everyone except these operators')}</span>
          <div className="tc-chips">
            {!logins.length && Array.isArray(operators) && <span style={{ fontSize: 11, color: 'var(--text-3)' }}>{tr('no operators')}</span>}
            {logins.map(u => (
              <button key={u} type="button" className={`tc-chip${users.has(u) ? ' active' : ''}`} aria-pressed={users.has(u)} onClick={() => toggle(u)}>
                {users.has(u) && <Check size={10} />}{u}
              </button>
            ))}
          </div>
          {roles.length > 0 && <p>{tr('This policy also applies to: {0}.', roles.map(r => tr('every {0}', tr(r))).join(', '))}</p>}
          {mode === 'allow' && users.size === 0 && !roles.length && <p style={{ color: 'var(--warn)' }}>{tr('Nobody is chosen: only administrators will be able to run here.')}</p>}
        </div>
      )}
      <div className="foot">
        <button type="button" className="tc-btn ghost" onClick={onCancel}>{tr('Cancel')}</button>
        <button type="button" className="tc-btn primary" disabled={!mode} title={mode ? undefined : tr('Choose the permissions first')} onClick={save}>{saveLabel}</button>
      </div>
    </div>
  );
};

const PLATFORM_LABEL: Record<WorkerPlatform, string> = {
  win32: 'Windows',
  linux: 'Linux',
  darwin: 'macOS',
  unknown: tr('Unknown'),
};

const PLATFORM_COLOR: Record<WorkerPlatform, string> = {
  win32: 'var(--accent)',
  linux: 'var(--ok)',
  darwin: 'var(--text-2)',
  unknown: 'var(--text-3)',
};

interface RemoteWorker {
  _id: string;
  name: string;
  platform: WorkerPlatform;
  status: 'online' | 'offline';
  lastSeenAt: string;
  registeredAt: string;
  assignedUserId?: string;
  group?: string;
  access?: WorkerAccess | null;
}

const WorkerCard: React.FC<{
  worker: RemoteWorker;
  removing: string | null;
  canDelete: boolean;
  isAdmin: boolean;
  operators: Operators;
  onRetryOperators: () => void;
  onRemove: (w: RemoteWorker) => void;
  onGroupChange: (id: string, group: string) => void;
  onAccessChange: (id: string, access: WorkerAccess | null) => void;
}> = ({ worker: w, removing, canDelete, isAdmin, operators, onRetryOperators, onRemove, onGroupChange, onAccessChange }) => {
  const [editingGroup, setEditingGroup] = useState(false);
  const [groupVal, setGroupVal] = useState(w.group || '');
  const [editingAccess, setEditingAccess] = useState(false);

  const menu = useContextMenu();
  const items: ContextMenuItem[] = [
    { label: tr('Copy name'), icon: Copy, onSelect: () => void copyText(w.name) },
    { label: tr('Copy worker id'), icon: Copy, onSelect: () => void copyText(w._id) },
    ...(canDelete ? [{ label: tr('Change group'), icon: Edit2, onSelect: () => { setGroupVal(w.group || ''); setEditingGroup(true); } }] : []),
    ...(isAdmin ? [{ label: tr('Who can run here…'), icon: Lock, onSelect: () => setEditingAccess(true) }] : []),
    ...(canDelete ? ['separator' as const, { label: tr('Remove worker record'), icon: Trash2, danger: true, onSelect: () => onRemove(w) }] : []),
  ];

  const saveGroup = () => {
    onGroupChange(w._id, groupVal.trim());
    setEditingGroup(false);
  };

  return (
    <div className="tc-worker-card" onContextMenu={e => menu.open(e, items, w.name)}>
      {menu.element}
      <div className="icon-block">
        {w.status === 'online'
          ? <Wifi size={20} style={{ color: 'var(--ok)' }} />
          : <WifiOff size={20} style={{ color: 'var(--text-3)' }} />}
      </div>

      <div className="info">
        <div className="name-row">
          <span className="name">{w.name}</span>
          <span className={`tc-status ${w.status === 'online' ? 'ok' : 'err'}`}>
            <span className="dot" />
            {w.status === 'online' ? tr('Online') : tr('Offline')}
          </span>
        </div>

        <div className="url-row">
          <span style={{ color: 'var(--text-3)', fontSize: 11 }}>
            {trx('Last seen: {0}', w.lastSeenAt ? new Date(w.lastSeenAt).toLocaleString(locale) : '—')}
          </span>
        </div>

        <div className="meta">
          <div>
            <span className="kv-label">{tr('// registered')}</span>
            <span className="kv-val">{new Date(w.registeredAt).toLocaleDateString(locale)}</span>
          </div>
          <div>
            <span className="kv-label">{tr('// platform')}</span>
            <span className="kv-val" style={{ color: PLATFORM_COLOR[w.platform ?? 'unknown'], fontFamily: 'var(--font-mono)' }}>
              {PLATFORM_LABEL[w.platform ?? 'unknown']}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span className="kv-label">{tr('// group')}</span>
            {editingGroup ? (
              <>
                <input
                  autoFocus
                  value={groupVal}
                  onChange={e => setGroupVal(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') saveGroup(); if (e.key === 'Escape') setEditingGroup(false); }}
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--accent)', borderRadius: 3, color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 11, padding: '1px 4px', width: 100 }}
                />
                <button onClick={saveGroup} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ok)', padding: 0 }}><Check size={11} /></button>
                <button onClick={() => setEditingGroup(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 0 }}><X size={11} /></button>
              </>
            ) : (
              <>
                <span className="kv-val" style={{ fontFamily: 'var(--font-mono)' }}>{w.group || '—'}</span>
                {canDelete && (
                  <button onClick={() => { setGroupVal(w.group || ''); setEditingGroup(true); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 0 }}>
                    <Edit2 size={10} />
                  </button>
                )}
              </>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span className="kv-label">{tr('// access')}</span>
            <span className="kv-val" style={{ fontFamily: 'var(--font-mono)', color: w.access ? 'var(--accent)' : 'var(--text-3)' }}>
              {accessSummary(w.access)}
            </span>
            {isAdmin && (
              <button onClick={() => setEditingAccess(v => !v)} title={tr('Who can run here…')} aria-label={tr('Who can run here…')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 0 }}>
                <Lock size={10} />
              </button>
            )}
          </div>
        </div>
        {editingAccess && (
          <AccessEditor
            access={w.access}
            operators={operators}
            onRetryOperators={onRetryOperators}
            title={tr('Who can run on {0}', w.name)}
            onCancel={() => setEditingAccess(false)}
            onSave={(access) => { onAccessChange(w._id, access); setEditingAccess(false); }}
          />
        )}
      </div>

      {canDelete && (
        <div style={{ display: 'flex', gap: 4, alignSelf: 'flex-start' }}>
          <button
            className="tc-icon-btn"
            title={tr('Remove worker record')}
            disabled={removing === w._id}
            onClick={() => onRemove(w)}
          >
            <Trash2 size={13} style={{ color: 'var(--err)' }} />
          </button>
        </div>
      )}
    </div>
  );
};

const WorkersPanel: React.FC = () => {
  const [workers, setWorkers] = useState<RemoteWorker[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [operators, setOperators] = useState<Operators>('loading');
  const [groupAccessKey, setGroupAccessKey] = useState<string | null>(null);
  const { canDeleteWorker, isAdmin } = useAuth();

  const load = useCallback(async () => {
    try {
      const data: any = await workersApi.list();
      setWorkers(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to load workers'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const interval = setInterval(load, 10_000);
    return () => clearInterval(interval);
  }, [load]);

  // Operator logins for the access-policy picker (admin only). Admins always
  // have access and viewers never run flows, so only operators are listed.
  const loadOperators = useCallback(() => {
    if (!isAdmin) return;
    setOperators('loading');
    usersApi.list().then((data: any) => {
      const list = Array.isArray(data) ? data : [];
      setOperators(list.filter((u: any) => u.role === 'operator').map((u: any) => u.login).filter(Boolean));
    }).catch(() => setOperators('failed'));
  }, [isAdmin]);
  useEffect(loadOperators, [loadOperators]);

  const handleAccessChange = async (id: string, access: WorkerAccess | null) => {
    try {
      await workersApi.update(id, { access });
      setWorkers(prev => prev.map(w => w._id === id ? { ...w, access } : w));
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to update access'));
    }
  };

  const handleGroupAccess = async (groupKey: string, access: WorkerAccess | null) => {
    const seg = groupKey === '' ? '__ungrouped__' : encodeURIComponent(groupKey);
    try {
      await workersApi.setGroupAccess(seg, { access });
      setGroupAccessKey(null);
      await load();
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to update group access'));
    }
  };

  const handleRemove = async ({ _id: id, name }: RemoteWorker) => {
    if (!await ask({ title: tr('Remove the worker "{0}"?', name), body: tr('Flows assigned to it cannot run until another one is chosen. A worker still running registers itself again.'), action: tr('Remove'), danger: true })) return;
    setRemoving(id);
    try {
      await workersApi.deleteRecord(id);
      await load();
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to remove worker'));
    } finally {
      setRemoving(null);
    }
  };

  const handleGroupChange = async (id: string, group: string) => {
    try {
      await workersApi.update(id, { group: group || null });
      setWorkers(prev => prev.map(w => w._id === id ? { ...w, group: group || undefined } : w));
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to update group'));
    }
  };

  const toggleGroup = (group: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  };

  // Group workers: ungrouped workers go under '' key
  const grouped: Record<string, RemoteWorker[]> = {};
  for (const w of workers) {
    const key = w.group || '';
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(w);
  }
  const groupKeys = Object.keys(grouped).sort((a, b) => {
    if (a === '') return 1;
    if (b === '') return -1;
    return a.localeCompare(b);
  });

  const onlineCount = workers.filter(w => w.status === 'online').length;

  return (
    <div className="tc-page">
      <div className="tc-page-header">
        <div className="tc-page-title">
          <TagTitle>{tr('Workers')}</TagTitle>
          <span className="subtitle">
            {trx('{0} registered · {1} online', <span className="num">{workers.length}</span>, <span className="num">{onlineCount}</span>)}
          </span>
        </div>
        <div className="tc-toolbar">
          <button className="tc-btn ghost" onClick={load} title={tr('Refresh')}>
            <RefreshCw size={13} />{' '}{tr('Refresh')}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-sm text-xs mb-4"
          style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--err)' }}>
          <AlertTriangle size={13} /> {error}
        </div>
      )}

      {loading && workers.length === 0 ? (
        <SkTable cols={5} rows={5} />
      ) : workers.length === 0 ? (
        <div className="tc-card">
          <div className="tc-empty" style={{ padding: '80px 20px' }}>
            <span className="tc-flow-icon" style={{ width: 48, height: 48, borderRadius: 12, display: 'inline-flex', margin: '0 auto 12px' }}>
              <Server size={22} />
            </span>
            <div style={{ color: 'var(--text-2)', fontSize: 14, fontFamily: 'var(--font-sans)', fontWeight: 600, marginBottom: 6 }}>
              {tr('No workers connected')}
            </div>
            <div style={{ color: 'var(--text-3)', fontFamily: 'var(--font-sans)' }}>
              {tr('The orchestrator runs flows locally by default. Connect remote workers to delegate execution.')}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {groupKeys.map(groupKey => {
            const groupWorkers = grouped[groupKey];
            const isCollapsed = collapsedGroups.has(groupKey);
            const hasGroup = groupKey !== '';
            return (
              <div key={groupKey || '__ungrouped__'}>
                {hasGroup && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <button
                      onClick={() => toggleGroup(groupKey)}
                      style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-2)', fontFamily: 'var(--font-mono)', fontSize: 12, padding: 0 }}
                    >
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                      <span style={{ color: 'var(--accent-text)' }}>[{groupKey}]</span>
                      <span style={{ color: 'var(--text-3)' }}>{trx('{0} worker', groupWorkers.length)}{groupWorkers.length !== 1 ? 's' : ''}</span>
                    </button>
                    {isAdmin && (
                      <button
                        onClick={() => setGroupAccessKey(groupAccessKey === groupKey ? null : groupKey)}
                        className="tc-btn ghost"
                        style={{ height: 22, padding: '0 8px', fontSize: 11, gap: 4 }}
                        title={tr('Same permissions for every worker of this group')}
                      >
                        <Shield size={11} />{' '}{tr('Who can run on this group')}
                      </button>
                    )}
                  </div>
                )}
                {hasGroup && isAdmin && groupAccessKey === groupKey && (
                  <div style={{ marginBottom: 8, maxWidth: 420 }}>
                    <AccessEditor
                      access={groupWorkers[0]?.access}
                      differing={new Set(groupWorkers.map(w => accessKey(w.access))).size > 1 ? groupWorkers : undefined}
                      operators={operators}
                      onRetryOperators={loadOperators}
                      title={tr('Who can run on [{0}]', groupKey)}
                      saveLabel={groupWorkers.length > 1 ? tr('Apply to {0} workers', groupWorkers.length) : tr('Save')}
                      onCancel={() => setGroupAccessKey(null)}
                      onSave={(access) => handleGroupAccess(groupKey, access)}
                    />
                  </div>
                )}
                {!isCollapsed && (
                  <div className="flex flex-col gap-3">
                    {groupWorkers.map(w => (
                      <WorkerCard
                        key={w._id}
                        worker={w}
                        removing={removing}
                        canDelete={canDeleteWorker}
                        isAdmin={isAdmin}
                        operators={operators}
                        onRetryOperators={loadOperators}
                        onRemove={handleRemove}
                        onGroupChange={handleGroupChange}
                        onAccessChange={handleAccessChange}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default WorkersPanel;
