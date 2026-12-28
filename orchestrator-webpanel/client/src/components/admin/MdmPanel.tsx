import { SkRows } from '../Skeleton';
import { tr, trx } from '../../i18n';
import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Copy, Database, Pencil, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { mdmApi, type MdmConnection, type MdmConnectionInput } from '../../api/mdmApi';
import { secretsApi } from '../../api';
import { useContextMenu } from '../ContextMenu';
import { useAuth } from '../../hooks/useAuth';

const field: React.CSSProperties = { background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' };
const EMPTY: MdmConnectionInput = { name: '', url: '', secretName: '', description: '' };

type TestState = { ok: boolean; message: string } | 'running';

/**
 * Admin → MDM: the MDM instances this Orchestrator is subscribed to. The MDM
 * brick of the flow editor offers them; its code reads the API key from the
 * secret named here, so the key never lands in a flow.
 */
export const MdmPanel: React.FC = () => {
  const { isAdmin, canEdit } = useAuth();
  const [items, setItems] = useState<MdmConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<MdmConnectionInput>(EMPTY);
  const [tests, setTests] = useState<Record<string, TestState>>({});

  const [secrets, setSecrets] = useState<string[]>([]);
  const menu = useContextMenu();

  // Names only, to complete the field; without the right to list them the name is typed.
  useEffect(() => { secretsApi.list<{ name: string }[]>().then(l => setSecrets([...new Set(l.map(s => s.name))].sort())).catch(() => {}); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try { setItems(await mdmApi.list()); setError(null); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const startEdit = (c?: MdmConnection) => {
    setEditing(c ? c._id : 'new');
    setForm(c ? { name: c.name, url: c.url, secretName: c.secretName, description: c.description } : EMPTY);
  };

  const save = async () => {
    try {
      if (editing === 'new') await mdmApi.create(form);
      else if (editing) await mdmApi.update(editing, form);
      setEditing(null);
      setError(null);
      await load();
    } catch (e) { setError((e as Error).message); }
  };

  const remove = async (c: MdmConnection) => {
    if (!confirm(tr('Remove the MDM connection "{0}"? MDM bricks that use it keep their code but can no longer be reconfigured.', c.name))) return;
    try { await mdmApi.remove(c._id); await load(); } catch (e) { setError((e as Error).message); }
  };

  const test = async (c: MdmConnection) => {
    setTests(t => ({ ...t, [c._id]: 'running' }));
    try {
      const m = await mdmApi.model(c._id);
      setTests(t => ({ ...t, [c._id]: { ok: true, message: tr('{0} entities · {1} systems', m.entities.length, m.systems.length) } }));
    } catch (e) {
      setTests(t => ({ ...t, [c._id]: { ok: false, message: (e as Error).message } }));
    }
  };

  return (
    <>
      <div className="flex items-center justify-between mb-3 gap-3">
        <div className="text-xs" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
          {trx("MDM instances offered by the {0} · the API key lives in an Orchestrator secret ({1}); without one, calls carry the user's own token", <span style={{ color: 'var(--accent-text)' }}>{tr('MDM brick')}</span>, <code>{'${{ secrets.NAME }}'}</code>)}
        </div>
        <div className="flex gap-2 shrink-0">
          <button className="tc-btn ghost" onClick={load} title={tr('Refresh')}><RefreshCw size={13} />{' '}{tr('Refresh')}</button>
          {canEdit && <button className="tc-btn primary" onClick={() => startEdit()}><Plus size={13} />{' '}{tr('Add MDM')}</button>}
        </div>
      </div>

      {editing && (
        <div className="tc-card" style={{ marginBottom: 12, padding: 16 }}>
          <div className="text-xs font-semibold mb-3 uppercase tracking-wider" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
            {editing === 'new' ? tr('New MDM connection') : tr('Edit MDM connection')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 1fr', gap: 8 }}>
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={tr('Name (e.g. MDM Production)')}
              aria-label={tr('Name')} className="px-3 py-1.5 rounded-sm text-xs" style={field} />
            <input value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} placeholder={tr('Base URL (e.g. http://mdm:3950)')}
              aria-label={tr('Base URL')} className="px-3 py-1.5 rounded-sm text-xs font-mono" style={field} />
            <input value={form.secretName} onChange={e => setForm({ ...form, secretName: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })}
              placeholder={tr('API key secret (e.g. MDM_API_KEY)')} aria-label={tr('API key secret name')} list="mdm-secret-names" className="px-3 py-1.5 rounded-sm text-xs font-mono" style={field} />
          </div>
          <datalist id="mdm-secret-names">{secrets.map(s => <option key={s} value={s} />)}</datalist>
          <input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder={tr('Description (optional)')}
            aria-label={tr('Description')} className="px-3 py-1.5 rounded-sm text-xs mt-2 w-full" style={field} />
          <div className="flex gap-2 justify-end mt-3">
            <button onClick={() => setEditing(null)} className="tc-btn ghost" style={{ height: 28, padding: '0 12px', fontSize: 12 }}>{tr('Cancel')}</button>
            <button onClick={save} disabled={!form.name.trim() || !form.url.trim()} className="tc-btn primary" style={{ height: 28, padding: '0 14px', fontSize: 12 }}>{tr('Save')}</button>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-sm text-xs mb-3"
          style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--err)' }}>
          <AlertCircle size={13} /> {error}
        </div>
      )}

      <div className="tc-card">
        <table className="tc-table">
          <thead>
            <tr><th>{tr('name')}</th><th>{tr('url')}</th><th>{tr('api key')}</th><th>{tr('status')}</th><th style={{ width: 120 }} /></tr>
          </thead>
          <tbody>
            {loading && items.length === 0 && <SkRows cols={5} rows={4} />}
            {!loading && items.length === 0 && (
              <tr><td colSpan={5} style={{ padding: 24, textAlign: 'center', color: 'var(--text-3)' }}>
                <Database size={16} style={{ display: 'inline', marginRight: 6 }} />
                {tr('No MDM yet — add one to use the MDM brick in flows.')}
              </td></tr>
            )}
            {items.map(c => {
              const t = tests[c._id];
              return (
                <tr key={c._id} onContextMenu={e => menu.open(e, [
                  { label: tr('Test the connection'), icon: Plug, onSelect: () => void test(c) },
                  { label: tr('Copy URL'), icon: Copy, onSelect: () => void navigator.clipboard?.writeText(c.url) },
                  ...(canEdit ? [{ label: tr('Edit'), icon: Pencil, onSelect: () => startEdit(c) }] : []),
                  ...(isAdmin ? ['separator' as const, { label: tr('Remove'), icon: Trash2, danger: true, onSelect: () => void remove(c) }] : []),
                ], c.name)}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{c.name}</div>
                    {c.description && <div className="text-xs" style={{ color: 'var(--text-3)' }}>{c.description}</div>}
                  </td>
                  <td className="font-mono text-xs">{c.url}</td>
                  <td className="font-mono text-xs">{c.secretName ? <code>{c.secretName}</code> : <span style={{ color: 'var(--text-3)' }}>{tr('user token')}</span>}</td>
                  <td className="text-xs">
                    {t === 'running' ? <span style={{ color: 'var(--text-3)' }}>{tr('testing…')}</span>
                      : t ? <span className="flex items-center gap-1" style={{ color: t.ok ? 'var(--ok)' : 'var(--err)' }}>
                        {t.ok ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />} {t.message}</span>
                      : <span style={{ color: 'var(--text-3)' }}>—</span>}
                  </td>
                  <td>
                    <div className="tc-row-actions">
                      <button className="tc-icon-btn" onClick={() => test(c)} title={tr('Test the connection')} aria-label={tr('Test {0}', c.name)}><Plug size={13} /></button>
                      {canEdit && <button className="tc-icon-btn" onClick={() => startEdit(c)} title={tr('Edit')} aria-label={tr('Edit {0}', c.name)}><Pencil size={13} /></button>}
                      {isAdmin && <button className="tc-icon-btn danger" onClick={() => remove(c)} title={tr('Remove')} aria-label={tr('Remove {0}', c.name)}><Trash2 size={13} /></button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {menu.element}
    </>
  );
};

export default MdmPanel;
