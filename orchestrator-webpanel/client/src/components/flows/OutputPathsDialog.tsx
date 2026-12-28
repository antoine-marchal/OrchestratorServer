import { tr, trx } from '../../i18n';
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, File, Folder, FolderOutput, Loader2, Plus, X } from 'lucide-react';
import { flowsApi } from '../../api';
import type { FolderListing } from '../../api/flowsApi';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import type { OrchestratorFlow } from '../../types/flows';
import { Dialog } from '../Dialog';
import { formatBytes } from './artifactUpload';

/** "out\\a/" → "out/a". Null when it is not a path inside the execution folder. */
function cleanPath(raw: string): string | null {
  const text = raw.trim().replace(/\\/g, '/');
  if (text.startsWith('/') || /^[a-z]:/i.test(text)) return null;
  const parts = text.split('/').filter(p => p && p !== '.');
  return !parts.length || parts.includes('..') ? null : parts.join('/');
}

/** Chooses which files of the execution folder are saved with each run of a flow. */
export const OutputPathsDialog: React.FC<{ flow: OrchestratorFlow; machine: string; onClose: () => void }> = ({ flow, machine, onClose }) => {
  const updateFlowLocal = useFlowLibraryStore(s => s.updateFlowLocal);
  const [paths, setPaths] = useState<string[]>(flow.outputs || []);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set(['']));
  const [folders, setFolders] = useState<Record<string, FolderListing | { error: string }>>({});

  const load = useCallback((path: string) => {
    flowsApi.browseOutputs(flow.id, path)
      .then(l => setFolders(f => ({ ...f, [path]: l })))
      .catch(e => setFolders(f => ({ ...f, [path]: { error: e.message } })));
  }, [flow.id]);
  useEffect(() => load(''), [load]);

  const withDraft = (): string[] | null => {
    if (!draft.trim()) return paths;
    const p = cleanPath(draft);
    if (!p) { setError(tr('Enter a path relative to the execution folder, without “..”.')); return null; }
    return paths.includes(p) ? paths : [...paths, p];
  };
  const add = () => {
    const next = withDraft();
    if (next) { setPaths(next); setDraft(''); setError(null); }
  };
  const toggle = (path: string) => setPaths(p => p.includes(path) ? p.filter(x => x !== path) : [...p, path]);
  const fold = (path: string) => {
    if (!open.has(path) && !folders[path]) load(path);
    setOpen(s => { const n = new Set(s); if (!n.delete(path)) n.add(path); return n; });
  };
  const save = async () => {
    const outputs = withDraft();
    if (!outputs) return;
    setSaving(true); setError(null);
    try {
      const saved = await flowsApi.update<{ updatedAt?: string }>(flow.id, { outputs });
      updateFlowLocal(flow.id, { outputs, ...(saved?.updatedAt ? { updatedAt: saved.updatedAt } : {}) });
      onClose();
    } catch (e) { setError((e as Error).message); setSaving(false); }
  };

  const level = (path: string, depth: number, taken: boolean): React.ReactNode => {
    const l = folders[path];
    const pad = { paddingLeft: 10 + depth * 18 };
    if (!l) return <li className="tc-file-row note" style={pad}><Loader2 size={13} className="animate-spin" />{' '}{tr('Loading…')}</li>;
    if ('error' in l) return <li className="tc-file-row note" style={pad}>{l.error} <button type="button" className="tc-filter-link" onClick={() => load(path)}>{tr('Retry')}</button></li>;
    if (!l.entries.length) return <li className="tc-file-row note" style={pad}>{tr('Empty')}</li>;
    return <>
      {l.entries.map(e => {
        const full = path ? `${path}/${e.name}` : e.name;
        const chosen = taken || paths.includes(full);
        return (
          <React.Fragment key={full}>
            <li className="tc-file-row" style={pad}>
              <input type="checkbox" checked={chosen} disabled={taken} onChange={() => toggle(full)} aria-label={tr('Save {0}', full)} title={taken ? tr('Already taken with its folder') : undefined} />
              {e.dir
                ? <button type="button" className="main" aria-expanded={open.has(full)} onClick={() => fold(full)}>{open.has(full) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<Folder size={14} /><span className="truncate">{e.name}</span></button>
                : <button type="button" className="main" disabled={taken} onClick={() => toggle(full)}><File size={14} /><span className="truncate">{e.name}</span></button>}
              {!e.dir && <span className="meta">{formatBytes(e.size || 0)}</span>}
            </li>
            {e.dir && open.has(full) && level(full, depth + 1, chosen)}
          </React.Fragment>
        );
      })}
      {l.more && <li className="tc-file-row note" style={pad}>{tr('Only the first 1000 entries are shown: type the path instead.')}</li>}
    </>;
  };

  return (
    <Dialog title={tr('Output files to keep')} subtitle={flow.name} onClose={onClose}
      footer={<>
        <span className="meta">{paths.length ? tr('{0} path{1}', paths.length, paths.length === 1 ? '' : 's') : tr('nothing kept')}</span>
        <button type="button" className="tc-btn ghost" onClick={onClose}>{tr('Cancel')}</button>
        <button type="button" className="tc-btn primary" disabled={saving} onClick={() => void save()}>{trx('{0} Save', saving && <Loader2 size={13} className="animate-spin" />)}</button>
      </>}>
      <p>
        {tr('When a run ends, whether it succeeded or failed, the files it wrote at these paths are saved with the execution, next to its logs. Files the run did not touch are left out.')}
      </p>
      {error && <p role="alert" className="err">{error}</p>}
      <form className="add" onSubmit={e => { e.preventDefault(); add(); }}>
        <input value={draft} onChange={e => { setDraft(e.target.value); setError(null); }} aria-label={tr('Path to keep')} placeholder={tr('report.pdf, out/ or out/**/*.csv')} spellCheck={false} autoFocus />
        <button type="submit" className="tc-btn" disabled={!draft.trim()}><Plus size={13} />{' '}{tr('Add')}</button>
      </form>
      {paths.length > 0 && (
        <ul className="tc-path-list">
          {paths.map(p => (
            <li key={p}><FolderOutput size={13} /><span className="truncate" title={p}>{p}</span>
              <button type="button" className="tc-icon-btn" aria-label={tr('Remove {0}', p)} title={tr('Remove')} onClick={() => toggle(p)}><X size={13} /></button></li>
          ))}
        </ul>
      )}
      <h3>{trx('Execution folder of {0}', machine)}</h3>
      <ul className="tc-file-tree boxed">{level('', 0, false)}</ul>
    </Dialog>
  );
};
