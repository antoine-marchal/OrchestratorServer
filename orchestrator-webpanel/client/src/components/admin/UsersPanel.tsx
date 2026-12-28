import { SkList } from '../Skeleton';
import { tr, trx, locale } from '../../i18n';
import React, { useEffect, useState } from 'react';
import {
  Users,
  Plus,
  Trash2,
  Key,
  Copy,
  Check,
  AlertCircle,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { usersApi } from '../../api';

interface ApiKey {
  id: string;
  label: string;
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
}

interface User {
  _id: string;
  login: string;
  role: string;
  createdAt: string;
  apiKeys: ApiKey[];
}

function RawKeyModal({ rawKey, onClose }: { rawKey: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(rawKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.6)' }}>
      <div className="rounded-lg p-6 w-full max-w-lg" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
        <h2 className="text-base font-semibold mb-1" style={{ color: 'var(--text)', fontFamily: 'var(--font-mono)' }}>{tr('API Key Created')}</h2>
        <p className="text-xs mb-4" style={{ color: 'var(--err)' }}>
          {tr('This key will not be shown again. Copy and store it securely.')}
        </p>
        <div className="flex items-center gap-2 p-2 rounded-sm" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
          <code className="text-xs flex-1 truncate" style={{ color: 'var(--accent-text)', fontFamily: 'var(--font-mono)' }}>{rawKey}</code>
          <button onClick={copy} className="tc-btn ghost" style={{ height: 24, padding: '0 8px', flexShrink: 0, gap: 4, fontSize: 11 }}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? tr('Copied') : tr('Copy')}
          </button>
        </div>
        <div className="flex justify-end mt-4">
          <button onClick={onClose} className="tc-btn" style={{ height: 28, padding: '0 14px', fontSize: 12 }}>{tr('Done')}</button>
        </div>
      </div>
    </div>
  );
}

export const UsersPanel: React.FC = () => {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [rawKey, setRawKey] = useState<string | null>(null);

  // Create user form
  const [showCreate, setShowCreate] = useState(false);
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('operator');
  const [showPwd, setShowPwd] = useState(false);

  // Create API key form
  const [keyUserId, setKeyUserId] = useState<string | null>(null);
  const [keyLabel, setKeyLabel] = useState('');

  // Change password form
  const [pwdUserId, setPwdUserId] = useState<string | null>(null);
  const [newPwd, setNewPwd] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await usersApi.list();
      setUsers(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to load users'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleCreate = async () => {
    try {
      await usersApi.create({ login, password: password || undefined, role });
      setShowCreate(false);
      setLogin(''); setPassword(''); setRole('operator');
      await load();
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to create user'));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await usersApi.remove(id);
      await load();
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to delete user'));
    }
  };

  const handleCreateKey = async (userId: string) => {
    if (!keyLabel.trim()) return;
    try {
      const result: any = await usersApi.createApiKey(userId, { label: keyLabel });
      setRawKey(result.rawKey);
      setKeyUserId(null);
      setKeyLabel('');
      await load();
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to create API key'));
    }
  };

  const handleRevokeKey = async (userId: string, keyId: string) => {
    try {
      await usersApi.deleteApiKey(userId, keyId);
      await load();
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to revoke API key'));
    }
  };

  const handleChangePassword = async (userId: string) => {
    if (!newPwd.trim()) return;
    try {
      await usersApi.setPassword(userId, newPwd);
      setPwdUserId(null);
      setNewPwd('');
    } catch (e: any) {
      setError(e?.message ?? tr('Failed to change password'));
    }
  };

  const roleColor = (r: string) => r === 'admin' ? 'var(--accent)' : r === 'operator' ? 'var(--ok)' : 'var(--text-3)';

  return (
    <div className="h-full overflow-auto p-6" style={{ background: 'var(--bg)' }}>
      <div className="max-w-3xl mx-auto flex flex-col gap-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users size={16} style={{ color: 'var(--accent-text)' }} />
            <span className="font-semibold text-sm" style={{ color: 'var(--text)', fontFamily: 'var(--font-mono)' }}>{tr('Users')}</span>
          </div>
          <button onClick={() => setShowCreate(!showCreate)} className="tc-btn ghost" style={{ height: 28, padding: '0 10px', gap: 5, fontSize: 12 }}>
            <Plus size={12} />{' '}{tr('Add User')}
          </button>
        </div>

        {error && (
          <div className="flex items-center gap-2 p-3 rounded-sm text-xs" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--err)' }}>
            <AlertCircle size={13} /> {error}
          </div>
        )}

        {showCreate && (
          <div className="p-4 rounded-lg" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
            <h3 className="text-xs font-semibold mb-3 uppercase tracking-wider" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>{tr('New User')}</h3>
            <div className="flex flex-col gap-3">
              <input value={login} onChange={e => setLogin(e.target.value)} placeholder={tr('Login')} className="px-3 py-1.5 rounded-sm text-xs" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <div className="relative">
                <input type={showPwd ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder={tr('Password (blank = SSO-only)')} className="w-full px-3 py-1.5 rounded-sm text-xs" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                <button onClick={() => setShowPwd(!showPwd)} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}>
                  {showPwd ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              </div>
              <select value={role} onChange={e => setRole(e.target.value)} className="px-3 py-1.5 rounded-sm text-xs" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                <option value="admin">{tr('Admin')}</option>
                <option value="operator">{tr('Operator')}</option>
                <option value="viewer">{tr('Viewer')}</option>
              </select>
              <div className="flex gap-2 justify-end">
                <button onClick={() => setShowCreate(false)} className="tc-btn ghost" style={{ height: 28, padding: '0 12px', fontSize: 12 }}>{tr('Cancel')}</button>
                <button onClick={handleCreate} className="tc-btn primary" style={{ height: 28, padding: '0 14px', fontSize: 12 }}>{tr('Create')}</button>
              </div>
            </div>
          </div>
        )}

        {loading && !users.length ? (
          <SkList />
        ) : (
          <div className="flex flex-col gap-2">
            {users.map(u => (
              <div key={u._id} className="rounded-lg overflow-hidden" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <button
                    onClick={() => setExpandedUser(expandedUser === u._id ? null : u._id)}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'var(--text-3)' }}
                  >
                    {expandedUser === u._id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  <span className="text-sm font-medium flex-1" style={{ color: 'var(--text)', fontFamily: 'var(--font-mono)' }}>{u.login}</span>
                  <span className="text-xs px-2 py-0.5 rounded-sm font-mono" style={{ background: 'var(--surface-2)', color: roleColor(u.role) }}>{u.role}</span>
                  <span className="text-xs" style={{ color: 'var(--text-3)' }}>{trx('{0} keys', u.apiKeys?.length ?? 0)}</span>
                  <button
                    onClick={() => { setKeyUserId(u._id); setKeyLabel(''); }}
                    className="tc-btn ghost"
                    style={{ height: 24, padding: '0 8px', gap: 4, fontSize: 11 }}
                    title={tr('Add API key')}
                  >
                    <Key size={11} />
                  </button>
                  <button
                    onClick={() => { setPwdUserId(pwdUserId === u._id ? null : u._id); setNewPwd(''); }}
                    className="tc-btn ghost"
                    style={{ height: 24, padding: '0 8px', gap: 4, fontSize: 11 }}
                    title={tr('Change password')}
                  >
                    <EyeOff size={11} />
                  </button>
                  <button onClick={() => handleDelete(u._id)} className="tc-btn ghost" style={{ height: 24, width: 24, padding: 0, justifyContent: 'center' }} title={tr('Delete user')}>
                    <Trash2 size={12} style={{ color: 'var(--err)' }} />
                  </button>
                </div>

                {keyUserId === u._id && (
                  <div className="px-4 pb-3 flex items-center gap-2" style={{ borderTop: '1px solid var(--border)' }}>
                    <span className="text-xs" style={{ color: 'var(--text-3)' }}>{tr('New key label:')}</span>
                    <input value={keyLabel} onChange={e => setKeyLabel(e.target.value)} placeholder={tr('e.g. worker-prod')} className="flex-1 px-2 py-1 rounded-sm text-xs" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }} onKeyDown={e => e.key === 'Enter' && handleCreateKey(u._id)} />
                    <button onClick={() => handleCreateKey(u._id)} className="tc-btn primary" style={{ height: 24, padding: '0 10px', fontSize: 11 }}>{tr('Create')}</button>
                    <button onClick={() => setKeyUserId(null)} className="tc-btn ghost" style={{ height: 24, padding: '0 8px', fontSize: 11 }}>{tr('Cancel')}</button>
                  </div>
                )}

                {pwdUserId === u._id && (
                  <div className="px-4 pb-3 flex items-center gap-2" style={{ borderTop: '1px solid var(--border)' }}>
                    <span className="text-xs" style={{ color: 'var(--text-3)' }}>{tr('New password:')}</span>
                    <div className="relative flex-1">
                      <input
                        type={showNewPwd ? 'text' : 'password'}
                        value={newPwd}
                        onChange={e => setNewPwd(e.target.value)}
                        placeholder={tr('Enter new password')}
                        className="w-full px-2 py-1 rounded-sm text-xs"
                        style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}
                        onKeyDown={e => e.key === 'Enter' && handleChangePassword(u._id)}
                      />
                      <button onClick={() => setShowNewPwd(!showNewPwd)} style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}>
                        {showNewPwd ? <EyeOff size={11} /> : <Eye size={11} />}
                      </button>
                    </div>
                    <button onClick={() => handleChangePassword(u._id)} className="tc-btn primary" style={{ height: 24, padding: '0 10px', fontSize: 11 }}>{tr('Save')}</button>
                    <button onClick={() => setPwdUserId(null)} className="tc-btn ghost" style={{ height: 24, padding: '0 8px', fontSize: 11 }}>{tr('Cancel')}</button>
                  </div>
                )}

                {expandedUser === u._id && (
                  <div style={{ borderTop: '1px solid var(--border)' }}>
                    {u.apiKeys?.length === 0 ? (
                      <div className="px-4 py-3 text-xs" style={{ color: 'var(--text-3)' }}>{tr('No API keys')}</div>
                    ) : (
                      u.apiKeys.map(k => (
                        <div key={k.id} className="flex items-center gap-3 px-10 py-2" style={{ borderTop: '1px solid var(--border)' }}>
                          <Key size={11} style={{ color: 'var(--text-3)' }} />
                          <span className="text-xs flex-1 font-mono" style={{ color: 'var(--text)' }}>{k.label}</span>
                          <span className="text-xs" style={{ color: 'var(--text-3)' }}>
                            {k.lastUsedAt ? tr('Used {0}', new Date(k.lastUsedAt).toLocaleDateString(locale)) : tr('Never used')}
                          </span>
                          <button onClick={() => handleRevokeKey(u._id, k.id)} className="tc-btn ghost" style={{ height: 22, padding: '0 7px', gap: 3, fontSize: 11, color: 'var(--err)' }} title={tr('Revoke key')}>
                            <Trash2 size={10} />{' '}{tr('Revoke')}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {rawKey && <RawKeyModal rawKey={rawKey} onClose={() => setRawKey(null)} />}
    </div>
  );
};

export default UsersPanel;
