import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Database, Pencil, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { mdmApi, type MdmConnection, type MdmConnectionInput } from '../../api/mdmApi';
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
    if (!confirm(`Remove the MDM connection "${c.name}"? MDM bricks that use it keep their code but can no longer be reconfigured.`)) return;
    try { await mdmApi.remove(c._id); await load(); } catch (e) { setError((e as Error).message); }
  };

  const test = async (c: MdmConnection) => {
    setTests(t => ({ ...t, [c._id]: 'running' }));
    try {
      const m = await mdmApi.model(c._id);
      setTests(t => ({ ...t, [c._id]: { ok: true, message: `${m.entities.length} entities · ${m.systems.length} systems` } }));
    } catch (e) {
      setTests(t => ({ ...t, [c._id]: { ok: false, message: (e as Error).message } }));
    }
  };

  return (
    <>
      <div className="flex items-center justify-between mb-3 gap-3">
        <div className="text-xs" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
          MDM instances offered by the <span style={{ color: 'var(--accent-text)' }}>MDM brick</span> · the API key lives in an
          Orchestrator secret (<code>{'${{ secrets.NAME }}'}</code>); without one, calls carry the user's own token
        </div>
        <div className="flex gap-2 shrink-0">
          <button className="tc-btn ghost" onClick={load} title="Refresh"><RefreshCw size={13} /> Refresh</button>
          {canEdit && <button className="tc-btn primary" onClick={() => startEdit()}><Plus size={13} /> Add MDM</button>}
        </div>
      </div>

      {editing && (
        <div className="tc-card" style={{ marginBottom: 12, padding: 16 }}>
          <div className="text-xs font-semibold mb-3 uppercase tracking-wider" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
            {editing === 'new' ? 'New MDM connection' : 'Edit MDM connection'}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 1fr', gap: 8 }}>
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Name (e.g. MDM Production)"
              aria-label="Name" className="px-3 py-1.5 rounded-sm text-xs" style={field} />
            <input value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} placeholder="Base URL (e.g. http://mdm:3950)"
              aria-label="Base URL" className="px-3 py-1.5 rounded-sm text-xs font-mono" style={field} />
            <input value={form.secretName} onChange={e => setForm({ ...form, secretName: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })}
              placeholder="API key secret (e.g. MDM_API_KEY)" aria-label="API key secret name" className="px-3 py-1.5 rounded-sm text-xs font-mono" style={field} />
          </div>
          <input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="Description (optional)"
            aria-label="Description" className="px-3 py-1.5 rounded-sm text-xs mt-2 w-full" style={field} />
          <div className="flex gap-2 justify-end mt-3">
            <button onClick={() => setEditing(null)} className="tc-btn ghost" style={{ height: 28, padding: '0 12px', fontSize: 12 }}>Cancel</button>
            <button onClick={save} disabled={!form.name.trim() || !form.url.trim()} className="tc-btn primary" style={{ height: 28, padding: '0 14px', fontSize: 12 }}>Save</button>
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
            <tr><th>name</th><th>url</th><th>api key</th><th>status</th><th style={{ width: 120 }} /></tr>
          </thead>
          <tbody>
            {!loading && items.length === 0 && (
              <tr><td colSpan={5} style={{ padding: 24, textAlign: 'center', color: 'var(--text-3)' }}>
                <Database size={16} style={{ display: 'inline', marginRight: 6 }} />
                No MDM yet — add one to use the MDM brick in flows.
              </td></tr>
            )}
            {items.map(c => {
              const t = tests[c._id];
              return (
                <tr key={c._id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{c.name}</div>
                    {c.description && <div className="text-xs" style={{ color: 'var(--text-3)' }}>{c.description}</div>}
                  </td>
                  <td className="font-mono text-xs">{c.url}</td>
                  <td className="font-mono text-xs">{c.secretName ? <code>{c.secretName}</code> : <span style={{ color: 'var(--text-3)' }}>user token</span>}</td>
                  <td className="text-xs">
                    {t === 'running' ? <span style={{ color: 'var(--text-3)' }}>testing…</span>
                      : t ? <span className="flex items-center gap-1" style={{ color: t.ok ? 'var(--ok)' : 'var(--err)' }}>
                        {t.ok ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />} {t.message}</span>
                      : <span style={{ color: 'var(--text-3)' }}>—</span>}
                  </td>
                  <td>
                    <div className="tc-row-actions">
                      <button className="tc-icon-btn" onClick={() => test(c)} title="Test the connection" aria-label={`Test ${c.name}`}><Plug size={13} /></button>
                      {canEdit && <button className="tc-icon-btn" onClick={() => startEdit(c)} title="Edit" aria-label={`Edit ${c.name}`}><Pencil size={13} /></button>}
                      {isAdmin && <button className="tc-icon-btn danger" onClick={() => remove(c)} title="Remove" aria-label={`Remove ${c.name}`}><Trash2 size={13} /></button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
};

export default MdmPanel;
