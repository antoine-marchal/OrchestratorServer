import { SkList } from '../Skeleton';
import { tr, trx } from '../../i18n';
import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, File, FileArchive, Folder, Loader2, Trash2 } from 'lucide-react';
import { apiClient, executionsApi } from '../../api';
import type { OutputFile } from '../../api/executionsApi';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import type { FlowExecution } from '../../types/flows';
import { buildFileTree, saveBlob, type FileFolder } from '../../utils/fileTree';
import { Dialog } from '../Dialog';
import { ask } from '../feedback';
import { formatBytes } from './artifactUpload';

/** The files saved with an execution: download or delete one, a folder, or all. */
export const ExecutionFilesDialog: React.FC<{ exec: FlowExecution; canDelete: boolean; onClose: () => void }> = ({ exec, canDelete, onClose }) => {
  const setExecutionFiles = useFlowLibraryStore(s => s.setExecutionFiles);
  const [files, setFiles] = useState<OutputFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  /** What is being downloaded or deleted. */
  const [busy, setBusy] = useState<string | null>(null);
  const tree = useMemo(() => buildFileTree(files || []), [files]);
  const base = `/api/v1/executions/${encodeURIComponent(exec.id)}/outputs`;

  useEffect(() => {
    executionsApi.outputs(exec.id).then(r => setFiles(r.files)).catch(e => setError(e.message));
  }, [exec.id]);

  const attempt = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const download = (f: OutputFile) => attempt(`get:${f.name}`, async () =>
    saveBlob(await apiClient.downloadBinary(`${base}/raw?path=${encodeURIComponent(f.name)}`), f.name.split('/').pop()!));
  const archive = (folder: FileFolder<OutputFile>) => attempt(`get:${folder.path}/`, async () =>
    saveBlob(await apiClient.downloadBinary(`${base}/archive${folder.path ? `?folder=${encodeURIComponent(folder.path)}` : ''}`), `${folder.label || `outputs-${exec.id}`}.zip`));
  const remove = async (what: { names?: string[]; folders?: string[]; all?: true }, question: string) => {
    if (!await ask({ title: question, action: tr('Delete'), danger: true })) return;
    void attempt('delete', async () => {
      const left = (await executionsApi.deleteOutputs(exec.id, what)).files;
      setFiles(left);
      setExecutionFiles(exec.id, left.length ? { count: left.length, size: left.reduce((n, f) => n + f.size, 0) } : null);
    });
  };
  const toggle = (path: string) => setFolded(s => { const n = new Set(s); if (!n.delete(path)) n.add(path); return n; });
  const icon = (key: string, idle: React.ReactNode) => busy === key ? <Loader2 size={14} className="animate-spin" /> : idle;

  const rows = (folder: FileFolder<OutputFile>, depth: number): React.ReactNode => <>
    {folder.folders.map(d => (
      <React.Fragment key={d.path}>
        <li className="tc-file-row" style={{ paddingLeft: 8 + depth * 18 }}>
          <button type="button" className="main" aria-expanded={!folded.has(d.path)} onClick={() => toggle(d.path)}>
            {folded.has(d.path) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}<Folder size={14} /><span className="truncate">{d.label}</span>
          </button>
          <span className="meta">{d.count} · {formatBytes(d.size)}</span>
          <button type="button" className="tc-icon-btn" disabled={!!busy} title={tr('Download this folder (.zip)')} aria-label={tr('Download folder {0}', d.path)} onClick={() => void archive(d)}>{icon(`get:${d.path}/`, <FileArchive size={14} />)}</button>
          {canDelete && <button type="button" className="tc-icon-btn danger" disabled={!!busy} title={tr('Delete this folder')} aria-label={tr('Delete folder {0}', d.path)}
            onClick={() => remove({ folders: [d.path] }, tr('Delete the {0} file(s) of {1}/ from this execution? This cannot be undone.', d.count, d.path))}><Trash2 size={14} /></button>}
        </li>
        {!folded.has(d.path) && rows(d, depth + 1)}
      </React.Fragment>
    ))}
    {folder.files.map(f => (
      <li key={f.name} className="tc-file-row" style={{ paddingLeft: 8 + depth * 18 }}>
        <button type="button" className="main" disabled={!!busy} title={tr('Download {0}', f.name)} onClick={() => void download(f)}><File size={14} /><span className="truncate">{f.name.split('/').pop()}</span></button>
        <span className="meta">{formatBytes(f.size)}</span>
        <button type="button" className="tc-icon-btn" disabled={!!busy} title={tr('Download')} aria-label={tr('Download {0}', f.name)} onClick={() => void download(f)}>{icon(`get:${f.name}`, <Download size={14} />)}</button>
        {canDelete && <button type="button" className="tc-icon-btn danger" disabled={!!busy} title={tr('Delete')} aria-label={tr('Delete {0}', f.name)}
          onClick={() => remove({ names: [f.name] }, tr('Delete {0} from this execution? This cannot be undone.', f.name))}><Trash2 size={14} /></button>}
      </li>
    ))}
  </>;

  return (
    <Dialog title={tr('Output files')} subtitle={exec.displayName || `${exec.flowName} · ${exec.id}`} onClose={onClose}
      footer={!!files?.length && <>
        <span className="meta">{trx('{0} file', tree.count)}{tree.count === 1 ? '' : 's'} · {formatBytes(tree.size)}</span>
        {canDelete && <button type="button" className="tc-btn danger" disabled={!!busy}
          onClick={() => remove({ all: true }, tr('Delete the {0} output file(s) of this execution? The execution and its logs stay. This cannot be undone.', tree.count))}><Trash2 size={13} />{' '}{tr('Delete all')}</button>}
        <button type="button" className="tc-btn primary" disabled={!!busy} onClick={() => void archive(tree)}>{trx('{0} Download all (.zip)', icon('get:/', <FileArchive size={13} />))}</button>
      </>}>
      {error && <p role="alert" className="err">{error}</p>}
      {!files ? !error && <SkList />
        : files.length ? <ul className="tc-file-tree">{rows(tree, 0)}</ul>
          : <p>{tr('No output file is left on this execution.')}</p>}
    </Dialog>
  );
};
