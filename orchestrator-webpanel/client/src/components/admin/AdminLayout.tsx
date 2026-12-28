import { SkTable } from '../Skeleton';
import { tr, trx, locale } from '../../i18n';
import React, { useEffect, useState, useCallback } from 'react';
import {
  Bot, Users, Lock, Plus, Trash2, Key,
  Eye, EyeOff, ChevronDown, ChevronRight,
  AlertCircle, Search, ShieldCheck, RefreshCw, Database,
} from 'lucide-react';
import { MdmPanel } from './MdmPanel';
import { AiWorkspaceSettings } from '../AiSettingsDialog';
import { useSearchParams } from 'react-router-dom';
import { usersApi, secretsApi, workersApi } from '../../api';
import { useAuth } from '../../hooks/useAuth';

import type { User, Secret, WorkerOption, AdminTab } from './adminTypes';
import { RawKeyModal } from './RawKeyModal';
import { RoleBadge } from './RoleBadge';
import { LoadMoreRow, useLazyRows } from '../filters/lazyRows';

/* ─── Main component ─────────────────────────────────── */

export const AdminLayout: React.FC = () => {
  const { canManageUsers, canRevealSecret, canDeleteSecret, canCreateSecret } = useAuth();
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<AdminTab>(
    searchParams.get('tab') === 'mdm' ? 'mdm' : canManageUsers ? (searchParams.get('tab') === 'ai' ? 'ai' : 'users') : 'secrets');

  /* ── Users state ── */
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [rawKey, setRawKey] = useState<string | null>(null);
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newLogin, setNewLogin] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState('operator');
  const [showPwd, setShowPwd] = useState(false);
  const [keyUserId, setKeyUserId] = useState<string | null>(null);
  const [keyLabel, setKeyLabel] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [pwdUserId, setPwdUserId] = useState<string | null>(null);
  const [newPwd, setNewPwd] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);

  /* ── Secrets state ── */
  const [secrets, setSecrets] = useState<Secret[]>([]);
  const [secretsLoading, setSecretsLoading] = useState(true);
  const [secretsError, setSecretsError] = useState<string | null>(null);
  const [revealedValues, setRevealedValues] = useState<Record<string, string>>({});
  const [showCreateSecret, setShowCreateSecret] = useState(false);
  const [secName, setSecName] = useState('');
  const [secValue, setSecValue] = useState('');
  const [secScope, setSecScope] = useState<'global' | 'flow' | 'worker'>('global');
  const [secFlowId, setSecFlowId] = useState('');
  const [secWorkerId, setSecWorkerId] = useState('');
  const [secretSearch, setSecretSearch] = useState('');
  const [workerOptions, setWorkerOptions] = useState<WorkerOption[]>([]);

  /* ── Loaders ── */
  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const data = await usersApi.list();
      setUsers(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setUsersError(e?.message ?? tr('Failed to load users'));
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const loadSecrets = useCallback(async () => {
    setSecretsLoading(true);
    setSecretsError(null);
    try {
      const data = await secretsApi.list();
      setSecrets(Array.isArray(data) ? data : data.secrets ?? []);
    } catch (e: any) {
      setSecretsError(e?.message ?? tr('Failed to load secrets'));
    } finally {
      setSecretsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canManageUsers) loadUsers();
    loadSecrets();
    // Worker list is only needed for the "worker" secret-scope picker — best
    // effort, ignore failures so an unavailable workers endpoint doesn't
    // block the panel rendering.
    workersApi.list().then((data: any) => {
      const list = Array.isArray(data) ? data : [];
      setWorkerOptions(list.map((w: any) => ({ _id: w._id, name: w.name })));
    }).catch(() => { /* non-fatal */ });
  }, [loadUsers, loadSecrets, canManageUsers]);

  /* ── User actions ── */
  const handleCreateUser = async () => {
    try {
      await usersApi.create({ login: newLogin, password: newPassword, role: newRole });
      setShowCreateUser(false);
      setNewLogin(''); setNewPassword(''); setNewRole('operator');
      await loadUsers();
    } catch (e: any) { setUsersError(e?.message ?? tr('Failed to create user')); }
  };

  const handleDeleteUser = async (id: string) => {
    try {
      await usersApi.remove(id);
      await loadUsers();
    } catch (e: any) { setUsersError(e?.message ?? tr('Failed to delete user')); }
  };

  const handleCreateKey = async (userId: string) => {
    if (!keyLabel.trim()) return;
    try {
      const result: any = await usersApi.createApiKey(userId, { label: keyLabel });
      setRawKey(result.rawKey);
      setKeyUserId(null); setKeyLabel('');
      await loadUsers();
    } catch (e: any) { setUsersError(e?.message ?? tr('Failed to create API key')); }
  };

  const handleRevokeKey = async (userId: string, keyId: string) => {
    try {
      await usersApi.deleteApiKey(userId, keyId);
      await loadUsers();
    } catch (e: any) { setUsersError(e?.message ?? tr('Failed to revoke key')); }
  };

  const handleChangePassword = async (userId: string) => {
    if (!newPwd.trim()) return;
    try {
      await usersApi.setPassword(userId, newPwd);
      setPwdUserId(null); setNewPwd('');
    } catch (e: any) { setUsersError(e?.message ?? tr('Failed to change password')); }
  };

  /* ── Secret actions ── */
  const handleCreateSecret = async () => {
    if (!secName.trim() || !secValue.trim()) return;
    if (secScope === 'worker' && !secWorkerId) {
      setSecretsError(tr('Pick a worker for worker-scoped secret'));
      return;
    }
    try {
      const body: any = { name: secName.trim(), value: secValue.trim(), scope: secScope };
      if (secScope === 'flow' && secFlowId.trim()) body.flowId = secFlowId.trim();
      if (secScope === 'worker') body.workerId = secWorkerId;
      await secretsApi.create(body);
      setShowCreateSecret(false);
      setSecName(''); setSecValue(''); setSecScope('global'); setSecFlowId(''); setSecWorkerId('');
      await loadSecrets();
    } catch (e: any) { setSecretsError(e?.message ?? tr('Failed to create secret')); }
  };

  const handleDeleteSecret = async (id: string) => {
    try {
      await secretsApi.remove(id);
      await loadSecrets();
    } catch (e: any) { setSecretsError(e?.message ?? tr('Failed to delete secret')); }
  };

  const handleReveal = async (id: string) => {
    if (revealedValues[id] !== undefined) {
      setRevealedValues(prev => { const n = { ...prev }; delete n[id]; return n; });
      return;
    }
    try {
      const data: any = await secretsApi.reveal(id);
      setRevealedValues(prev => ({ ...prev, [id]: data.value }));
    } catch (e: any) { setSecretsError(e?.message ?? tr('Failed to reveal secret')); }
  };

  /* ── Filtered data ── */
  const filteredUsers = users.filter(u => {
    if (!userSearch) return true;
    const q = userSearch.toLowerCase();
    return u.login.toLowerCase().includes(q) || u.role.toLowerCase().includes(q);
  });

  const filteredSecrets = secrets.filter(s => {
    if (!secretSearch) return true;
    const q = secretSearch.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      s.scope.toLowerCase().includes(q) ||
      (s.flowId ?? '').toLowerCase().includes(q) ||
      (s.workerId ?? '').toLowerCase().includes(q)
    );
  });
  const lazyUsers = useLazyRows(filteredUsers, userSearch);
  const lazySecrets = useLazyRows(filteredSecrets, secretSearch);

  /* ── Stats ── */
  const userStats = {
    total: users.length,
    admin: users.filter(u => u.role === 'admin').length,
    operator: users.filter(u => u.role === 'operator').length,
    viewer: users.filter(u => u.role === 'viewer').length,
  };

  const secretStats = {
    total: secrets.length,
    global: secrets.filter(s => s.scope === 'global').length,
    workerScoped: secrets.filter(s => s.scope === 'worker').length,
  };

  /* ── Render ── */
  return (
    <div className="tc-page">
      {/* Header */}
      <div className="tc-page-header">
        <div className="tc-page-title">
          <h1>
            <span className="br">&lt;</span>
            <span className="name">{tr('Admin')}</span>
            <span className="slash"> /&gt;</span>
          </h1>
          <span className="subtitle">
            {activeTab === 'ai' ? <>{tr('assistant connection')}</>
              : activeTab === 'mdm' ? <>{tr('subscribed MDM instances')}</>
              : activeTab === 'users' && canManageUsers
              ? <>{trx('{0} user', <span className="num">{users.length}</span>)}{users.length !== 1 ? 's' : ''}</>
              : <>{trx('{0} secret', <span className="num">{secrets.length}</span>)}{secrets.length !== 1 ? 's' : ''}</>
            }
          </span>
        </div>

        <div className="tc-toolbar">
          {/* Tab switcher */}
          {(
            <div style={{ display: 'flex', gap: 2, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: 3 }}>
              {canManageUsers && <button
                className={activeTab === 'users' ? 'tc-btn primary' : 'tc-btn ghost'}
                style={{ height: 26, padding: '0 12px', fontSize: 12, borderRadius: 6 }}
                onClick={() => setActiveTab('users')}
              >
                <Users size={12} />{' '}{tr('Users')}
              </button>}
              <button
                className={activeTab === 'secrets' ? 'tc-btn primary' : 'tc-btn ghost'}
                style={{ height: 26, padding: '0 12px', fontSize: 12, borderRadius: 6 }}
                onClick={() => setActiveTab('secrets')}
              >
                <Lock size={12} />{' '}{tr('Secrets')}
              </button>
              <button
                className={activeTab === 'mdm' ? 'tc-btn primary' : 'tc-btn ghost'}
                style={{ height: 26, padding: '0 12px', fontSize: 12, borderRadius: 6 }}
                onClick={() => setActiveTab('mdm')}
              >
                <Database size={12} />{' '}{tr('MDM')}
              </button>
              {canManageUsers && <button
                className={activeTab === 'ai' ? 'tc-btn primary' : 'tc-btn ghost'}
                style={{ height: 26, padding: '0 12px', fontSize: 12, borderRadius: 6 }}
                onClick={() => setActiveTab('ai')}
              >
                <Bot size={12} />{' '}{tr('AI')}
              </button>}
            </div>
          )}

          {activeTab !== 'ai' && activeTab !== 'mdm' && <button
            className="tc-btn ghost"
            onClick={activeTab === 'users' ? loadUsers : loadSecrets}
            title={tr('Refresh')}
          >
            <RefreshCw size={13} />{' '}{tr('Refresh')}
          </button>}

          {activeTab === 'users' ? (
            canManageUsers && (
              <button className="tc-btn primary" onClick={() => setShowCreateUser(v => !v)}>
                <Plus size={13} />{' '}{tr('Add User')}
              </button>
            )
          ) : activeTab === 'secrets' && (
            canCreateSecret && (
              <button className="tc-btn primary" onClick={() => setShowCreateSecret(v => !v)}>
                <Plus size={13} />{' '}{tr('Add Secret')}
              </button>
            )
          )}
        </div>
      </div>

      {/* ── USERS TAB ─────────────────────────────────── */}
      {activeTab === 'users' && canManageUsers && (
        <>
          {/* Stats */}
          <div className="tc-stats" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
            <div className="tc-stat">
              <span className="tc-stat-label">{tr('total')}</span>
              <span className="tc-stat-value accent">{userStats.total}</span>
            </div>
            <div className="tc-stat">
              <span className="tc-stat-label">{tr('admin')}</span>
              <span className="tc-stat-value" style={{ color: 'var(--accent-text)' }}>{userStats.admin}</span>
            </div>
            <div className="tc-stat">
              <span className="tc-stat-label">{tr('operator')}</span>
              <span className="tc-stat-value ok">{userStats.operator}</span>
            </div>
            <div className="tc-stat">
              <span className="tc-stat-label">{tr('viewer')}</span>
              <span className="tc-stat-value">{userStats.viewer}</span>
            </div>
          </div>

          {/* Create user form */}
          {showCreateUser && (
            <div className="tc-card" style={{ marginBottom: 12, padding: 16 }}>
              <div className="text-xs font-semibold mb-3 uppercase tracking-wider" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>{tr('New User')}</div>
              <div className="flex flex-col gap-3">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8 }}>
                  <input
                    value={newLogin}
                    onChange={e => setNewLogin(e.target.value)}
                    placeholder={tr('Login')}
                    autoComplete="off"
                    className="px-3 py-1.5 rounded-sm text-xs"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  />
                  <div className="relative">
                    <input
                      type={showPwd ? 'text' : 'password'}
                      value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                      placeholder={tr('Password')}
                      autoComplete="new-password"
                      className="w-full px-3 py-1.5 rounded-sm text-xs"
                      style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}
                    />
                    <button onClick={() => setShowPwd(!showPwd)} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}>
                      {showPwd ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                  <select
                    value={newRole}
                    onChange={e => setNewRole(e.target.value)}
                    className="px-3 py-1.5 rounded-sm text-xs"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  >
                    <option value="admin">{tr('Admin')}</option>
                    <option value="operator">{tr('Operator')}</option>
                    <option value="viewer">{tr('Viewer')}</option>
                  </select>
                </div>
                <div className="flex gap-2 justify-end">
                  <button onClick={() => setShowCreateUser(false)} className="tc-btn ghost" style={{ height: 28, padding: '0 12px', fontSize: 12 }}>{tr('Cancel')}</button>
                  <button onClick={handleCreateUser} className="tc-btn primary" style={{ height: 28, padding: '0 14px', fontSize: 12 }}>{tr('Create')}</button>
                </div>
              </div>
            </div>
          )}

          {/* Error */}
          {usersError && (
            <div className="flex items-center gap-2 p-3 rounded-sm text-xs mb-3"
              style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--err)' }}>
              <AlertCircle size={13} /> {usersError}
            </div>
          )}

          {/* Search */}
          <div className="tc-search">
            <span className="icon"><Search size={14} /></span>
            <input
              value={userSearch}
              onChange={e => setUserSearch(e.target.value)}
              placeholder={tr('Search by login or role…')}
              autoComplete="off"
              name="user-search"
            />
          </div>

          {/* Table */}
          {usersLoading && !users.length ? (
            <SkTable cols={5} />
          ) : filteredUsers.length === 0 ? (
            <div className="tc-card">
              <div className="tc-empty">
                {userSearch ? tr('no users match "{0}"', userSearch) : tr('no users yet')}
              </div>
            </div>
          ) : (
            <div className="tc-card">
              <table className="tc-table">
                <thead>
                  <tr>
                    <th style={{ width: 24 }} />
                    <th>{tr('User')}</th>
                    <th>{tr('Role')}</th>
                    <th>{tr('API Keys')}</th>
                    <th>{tr('Created')}</th>
                    <th style={{ textAlign: 'right' }}>{tr('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {lazyUsers.shown.map(u => (
                    <React.Fragment key={u._id}>
                      <tr onClick={() => setExpandedUser(expandedUser === u._id ? null : u._id)}>
                        <td style={{ paddingRight: 0, width: 24, color: 'var(--text-3)' }}>
                          {expandedUser === u._id ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </td>
                        <td>
                          <div className="tc-flow-cell">
                            <span className="tc-flow-icon" style={{ width: 28, height: 28, borderRadius: 7 }}>
                              <ShieldCheck size={13} />
                            </span>
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--text)', fontWeight: 600 }}>
                              {u.login}
                            </span>
                          </div>
                        </td>
                        <td><RoleBadge role={u.role} /></td>
                        <td>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: u.apiKeys?.length ? 'var(--text)' : 'var(--text-mute)' }}>
                            {trx('{0} key', u.apiKeys?.length ?? 0)}{(u.apiKeys?.length ?? 0) !== 1 ? 's' : ''}
                          </span>
                        </td>
                        <td>
                          <span className="tc-reltime">{new Date(u.createdAt).toLocaleDateString(locale)}</span>
                        </td>
                        <td onClick={e => e.stopPropagation()}>
                          <div className="tc-row-actions">
                            <button
                              className="tc-icon-btn"
                              title={tr('Add API key')}
                              onClick={() => { setKeyUserId(keyUserId === u._id ? null : u._id); setKeyLabel(''); }}
                            >
                              <Key size={13} />
                            </button>
                            <button
                              className={`tc-icon-btn${pwdUserId === u._id ? ' active' : ''}`}
                              title={tr('Change password')}
                              onClick={() => { setPwdUserId(pwdUserId === u._id ? null : u._id); setNewPwd(''); }}
                            >
                              <Lock size={13} />
                            </button>
                            <button
                              className="tc-icon-btn danger"
                              title={tr('Delete user')}
                              onClick={() => handleDeleteUser(u._id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Change password inline row */}
                      {pwdUserId === u._id && (
                        <tr style={{ background: 'var(--surface-2)' }}>
                          <td colSpan={6} style={{ padding: '10px 16px' }} onClick={e => e.stopPropagation()}>
                            <div className="flex items-center gap-2">
                              <Lock size={11} style={{ color: 'var(--text-3)', flexShrink: 0 }} />
                              <span className="text-xs" style={{ color: 'var(--text-3)', whiteSpace: 'nowrap' }}>{tr('New password:')}</span>
                              <div className="relative flex-1" style={{ maxWidth: 280 }}>
                                <input
                                  type={showNewPwd ? 'text' : 'password'}
                                  value={newPwd}
                                  onChange={e => setNewPwd(e.target.value)}
                                  placeholder={tr('Enter new password')}
                                  autoComplete="new-password"
                                  className="w-full px-2 py-1 rounded-sm text-xs"
                                  style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', fontFamily: 'var(--font-mono)', paddingRight: 28 }}
                                  onKeyDown={e => e.key === 'Enter' && handleChangePassword(u._id)}
                                />
                                <button onClick={() => setShowNewPwd(!showNewPwd)} style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}>
                                  {showNewPwd ? <EyeOff size={11} /> : <Eye size={11} />}
                                </button>
                              </div>
                              <button onClick={() => handleChangePassword(u._id)} className="tc-btn primary" style={{ height: 26, padding: '0 10px', fontSize: 11 }}>{tr('Save')}</button>
                              <button onClick={() => setPwdUserId(null)} className="tc-btn ghost" style={{ height: 26, padding: '0 8px', fontSize: 11 }}>{tr('Cancel')}</button>
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* Add key inline row */}
                      {keyUserId === u._id && (
                        <tr style={{ background: 'var(--surface-2)' }}>
                          <td colSpan={6} style={{ padding: '10px 16px' }} onClick={e => e.stopPropagation()}>
                            <div className="flex items-center gap-2">
                              <Key size={11} style={{ color: 'var(--text-3)', flexShrink: 0 }} />
                              <span className="text-xs" style={{ color: 'var(--text-3)', whiteSpace: 'nowrap' }}>{tr('Key label:')}</span>
                              <input
                                value={keyLabel}
                                onChange={e => setKeyLabel(e.target.value)}
                                placeholder={tr('e.g. worker-prod')}
                                autoFocus
                                className="flex-1 px-2 py-1 rounded-sm text-xs"
                                style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', fontFamily: 'var(--font-mono)', maxWidth: 280 }}
                                onKeyDown={e => e.key === 'Enter' && handleCreateKey(u._id)}
                              />
                              <button onClick={() => handleCreateKey(u._id)} className="tc-btn primary" style={{ height: 26, padding: '0 10px', fontSize: 11 }}>{tr('Create')}</button>
                              <button onClick={() => setKeyUserId(null)} className="tc-btn ghost" style={{ height: 26, padding: '0 8px', fontSize: 11 }}>{tr('Cancel')}</button>
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* Expanded keys */}
                      {expandedUser === u._id && (u.apiKeys?.length ?? 0) > 0 && (
                        u.apiKeys.map(k => (
                          <tr key={k.id} style={{ background: 'var(--surface-2)' }}>
                            <td colSpan={2} style={{ paddingLeft: 52, paddingTop: 10, paddingBottom: 10 }}>
                              <div className="flex items-center gap-2">
                                <Key size={11} style={{ color: 'var(--text-3)' }} />
                                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text)' }}>{k.label}</span>
                              </div>
                            </td>
                            <td colSpan={2}>
                              <span className="tc-reltime">
                                {k.lastUsedAt ? tr('last used {0}', new Date(k.lastUsedAt).toLocaleDateString(locale)) : tr('never used')}
                              </span>
                            </td>
                            <td>
                              <span className="tc-reltime">{new Date(k.createdAt).toLocaleDateString(locale)}</span>
                            </td>
                            <td onClick={e => e.stopPropagation()}>
                              <div className="tc-row-actions">
                                <button
                                  className="tc-icon-btn danger"
                                  title={tr('Revoke key')}
                                  onClick={() => handleRevokeKey(u._id, k.id)}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}

                      {/* Expanded — no keys */}
                      {expandedUser === u._id && (u.apiKeys?.length ?? 0) === 0 && (
                        <tr style={{ background: 'var(--surface-2)' }}>
                          <td colSpan={6} style={{ paddingLeft: 52, paddingTop: 10, paddingBottom: 10 }}>
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-mute)' }}>{tr('no API keys')}</span>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                  <LoadMoreRow colSpan={7} {...lazyUsers} />
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ── AI TAB ────────────────────────────────────── */}
      {activeTab === 'ai' && canManageUsers && <AiWorkspaceSettings />}

      {/* ── MDM TAB ───────────────────────────────────── */}
      {activeTab === 'mdm' && <MdmPanel />}

      {/* ── SECRETS TAB ───────────────────────────────── */}
      {activeTab === 'secrets' && (
        <>
          {/* Stats */}
          <div className="tc-stats" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            <div className="tc-stat">
              <span className="tc-stat-label">{tr('total')}</span>
              <span className="tc-stat-value accent">{secretStats.total}</span>
            </div>
            <div className="tc-stat">
              <span className="tc-stat-label">{tr('global')}</span>
              <span className="tc-stat-value">{secretStats.global}</span>
            </div>
            <div className="tc-stat">
              <span className="tc-stat-label">{tr('worker-scoped')}</span>
              <span className="tc-stat-value warn">{secretStats.workerScoped}</span>
            </div>
          </div>

          {/* Hint */}
          <div className="text-xs mb-3" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
            {trx('AES-256-GCM encrypted at rest · reference with {0} in node code', <code style={{ color: 'var(--accent-text)' }}>{'${{ secrets.NAME }}'}</code>)}
          </div>

          {/* Create secret form */}
          {showCreateSecret && (
            <div className="tc-card" style={{ marginBottom: 12, padding: 16 }}>
              <div className="text-xs font-semibold mb-3 uppercase tracking-wider" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>{tr('New Secret')}</div>
              <div className="flex flex-col gap-3">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8 }}>
                  <input
                    value={secName}
                    onChange={e => setSecName(e.target.value)}
                    placeholder={tr('Secret name (e.g. DB_PASSWORD)')}
                    className="px-3 py-1.5 rounded-sm text-xs font-mono"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  />
                  <input
                    type="password"
                    value={secValue}
                    onChange={e => setSecValue(e.target.value)}
                    placeholder={tr('Secret value')}
                    className="px-3 py-1.5 rounded-sm text-xs"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  />
                  <select
                    value={secScope}
                    onChange={e => setSecScope(e.target.value as any)}
                    className="px-3 py-1.5 rounded-sm text-xs"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}
                  >
                    <option value="global">{tr('Global')}</option>
                    <option value="worker">{tr('Worker-scoped')}</option>
                  </select>
                </div>
                {secScope === 'worker' && (
                  <select
                    value={secWorkerId}
                    onChange={e => setSecWorkerId(e.target.value)}
                    className="px-3 py-1.5 rounded-sm text-xs font-mono"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', maxWidth: 320 }}
                  >
                    <option value="">{tr('— pick worker —')}</option>
                    {workerOptions.map(w => (
                      <option key={w._id} value={w._id}>{w.name}</option>
                    ))}
                  </select>
                )}
                <div className="flex gap-2 justify-end">
                  <button onClick={() => setShowCreateSecret(false)} className="tc-btn ghost" style={{ height: 28, padding: '0 12px', fontSize: 12 }}>{tr('Cancel')}</button>
                  <button onClick={handleCreateSecret} className="tc-btn primary" style={{ height: 28, padding: '0 14px', fontSize: 12 }}>{tr('Save')}</button>
                </div>
              </div>
            </div>
          )}

          {/* Error */}
          {secretsError && (
            <div className="flex items-center gap-2 p-3 rounded-sm text-xs mb-3"
              style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--err)' }}>
              <AlertCircle size={13} /> {secretsError}
            </div>
          )}

          {/* Search */}
          <div className="tc-search">
            <span className="icon"><Search size={14} /></span>
            <input
              value={secretSearch}
              onChange={e => setSecretSearch(e.target.value)}
              placeholder={tr('Search by name or scope…')}
            />
          </div>

          {/* Table */}
          {secretsLoading && !secrets.length ? (
            <SkTable cols={4} />
          ) : filteredSecrets.length === 0 ? (
            <div className="tc-card">
              <div className="tc-empty">
                {secretSearch ? tr('no secrets match "{0}"', secretSearch) : tr('no secrets yet')}
              </div>
            </div>
          ) : (
            <div className="tc-card">
              <table className="tc-table">
                <thead>
                  <tr>
                    <th>{tr('Name')}</th>
                    <th>{tr('Scope')}</th>
                    <th>{tr('Value')}</th>
                    <th>{tr('Updated')}</th>
                    <th style={{ textAlign: 'right' }}>{tr('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {lazySecrets.shown.map(s => (
                    <tr key={s._id} style={{ cursor: 'default' }}>
                      <td>
                        <div className="tc-flow-cell">
                          <span className="tc-flow-icon" style={{ width: 28, height: 28, borderRadius: 7 }}>
                            <Lock size={13} />
                          </span>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--text)', fontWeight: 600 }}>
                            {s.name}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          padding: '2px 8px', borderRadius: 4,
                          background: 'var(--surface-hi)', border: '1px solid var(--border)',
                          fontFamily: 'var(--font-mono)', fontSize: 11,
                          color: s.scope === 'global' ? 'var(--ok)' : s.scope === 'worker' ? 'var(--accent)' : 'var(--warn)',
                        }}>
                          {s.scope}
                          {s.scope === 'flow' && s.flowId ? ` · ${s.flowId.slice(0, 8)}` : ''}
                          {s.scope === 'worker' && s.workerId ? ` · ${workerOptions.find(w => w._id === s.workerId)?.name ?? tr('{0} (removed)', s.workerId.slice(0, 8))}` : ''}
                        </span>
                      </td>
                      <td>
                        {revealedValues[s._id] !== undefined ? (
                          <code style={{ fontSize: 11, color: 'var(--warn)', fontFamily: 'var(--font-mono)', background: 'var(--surface-hi)', padding: '2px 6px', borderRadius: 4 }}>
                            {revealedValues[s._id]}
                          </code>
                        ) : (
                          <span style={{ color: 'var(--text-mute)', fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: 2 }}>••••••••</span>
                        )}
                      </td>
                      <td>
                        <span className="tc-reltime">{new Date(s.updatedAt).toLocaleDateString(locale)}</span>
                      </td>
                      <td>
                        <div className="tc-row-actions">
                          {canRevealSecret && (
                            <button
                              className="tc-icon-btn"
                              title={revealedValues[s._id] !== undefined ? tr('Hide value') : tr('Reveal value (admin)')}
                              onClick={() => handleReveal(s._id)}
                            >
                              {revealedValues[s._id] !== undefined ? <EyeOff size={13} /> : <Eye size={13} />}
                            </button>
                          )}
                          {canDeleteSecret && (
                            <button
                              className="tc-icon-btn danger"
                              title={tr('Delete secret')}
                              onClick={() => handleDeleteSecret(s._id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  <LoadMoreRow colSpan={6} {...lazySecrets} />
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {rawKey && <RawKeyModal rawKey={rawKey} onClose={() => setRawKey(null)} />}
    </div>
  );
};

export default AdminLayout;
