import { tr, trx, locale } from '../../i18n';
import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, File as FileIcon, Folder, FolderOpen, FolderUp, FilePlus2, Loader2, Search, Trash2, Upload, X } from 'lucide-react';
import type { FlowArtifact } from '../../types/flows';
import { useContextMenu } from '../ContextMenu';
import {
  entriesFromDrop, filesFromEntries, filesFromInput, formatBytes, removeArtifacts, uploadArtifacts,
  type PickedFile, type UploadProgress,
} from './artifactUpload';

// Flow artifacts: files and whole folders deployed into the execution dir before
// each run. Drop files/folders anywhere on the panel (or onto a folder row to
// add inside it); each file is hashed locally and only bodies the server lacks
// are sent. The tree shows one row per folder with its file count and size.

interface DirNode { name: string; path: string; dirs: Map<string, DirNode>; files: FlowArtifact[]; count: number; size: number }

function buildTree(artifacts: FlowArtifact[]): DirNode {
  const root: DirNode = { name: '', path: '', dirs: new Map(), files: [], count: 0, size: 0 };
  for (const a of artifacts) {
    const segs = a.name.split('/');
    let node = root;
    node.count++; node.size += a.size || 0;
    for (const seg of segs.slice(0, -1)) {
      let next = node.dirs.get(seg);
      if (!next) { next = { name: seg, path: node.path ? `${node.path}/${seg}` : seg, dirs: new Map(), files: [], count: 0, size: 0 }; node.dirs.set(seg, next); }
      node = next;
      node.count++; node.size += a.size || 0;
    }
    node.files.push(a);
  }
  return root;
}

const nf = new Intl.NumberFormat(locale);
const ROW_FILE_CAP = 300;
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const naturalCompare = (a: string, b: string): number => collator.compare(a, b);

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' };
const iconBtn: React.CSSProperties = { background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 2, display: 'inline-flex', borderRadius: 4 };

const PHASE_LABEL: Record<UploadProgress['phase'], string> = {
  collect: tr('Reading folders'), hash: tr('Hashing'), check: tr('Checking server'), upload: tr('Uploading'), commit: tr('Committing'), done: tr('Done'), error: tr('Failed'),
};

export interface ArtifactsPanelProps {
  flowId: string;
  artifacts: FlowArtifact[];
  onArtifacts: (next: FlowArtifact[]) => void;
  onDownload: (a: FlowArtifact) => void;
  /** 'panel' = standalone strip; 'tree' = an artifacts/ folder inside the editor's file tree. */
  variant?: 'panel' | 'tree';
}

export default function ArtifactsPanel({ flowId, artifacts, onArtifacts, onDownload, variant = 'panel' }: ArtifactsPanelProps) {
  const inTree = variant === 'tree';
  const menu = useContextMenu();
  const pickInto = (prefix: string, folder: boolean) => {
    dragTargetPrefix.current = prefix;
    (folder ? folderInput : filesInput).current?.click();
  };
  const [rootOpen, setRootOpen] = useState(false);
  const tree = useMemo(() => buildTree(artifacts), [artifacts]);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [dragTarget, setDragTarget] = useState<string | null>(null); // '' = root
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null); // 'f:<name>' | 'd:<path>'
  const [filter, setFilter] = useState('');
  const [showAll, setShowAll] = useState<Set<string>>(() => new Set());
  const abortRef = useRef<AbortController | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  // Folder prefix applied to files picked through the Add files/folder inputs.
  const dragTargetPrefix = useRef('');
  const busy = !!progress && progress.phase !== 'done' && progress.phase !== 'error';

  const run = async (collect: () => Promise<{ files: PickedFile[]; skipped: number }>) => {
    if (busy) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const base: UploadProgress = { phase: 'collect', files: 0, bytes: 0, hashed: 0, toSend: 0, toSendBytes: 0, sentBytes: 0, skipped: 0 };
    setProgress(base);
    try {
      const { files, skipped } = await collect();
      if (!files.length) { setProgress({ ...base, phase: 'error', skipped, error: skipped ? tr('Nothing to add — {0} ignored entr{1} (.git, OS files)', skipped, skipped > 1 ? tr('ies') : 'y') : tr('No files found in the selection') }); return; }
      const res = await uploadArtifacts(flowId, files, skipped, setProgress, ctrl.signal);
      if (Array.isArray(res?.artifacts)) onArtifacts(res.artifacts);
      // Reveal where the new files landed.
      const tops = new Set<string>();
      for (const f of files) { const i = f.path.indexOf('/'); if (i > 0) tops.add(f.path.slice(0, i)); if (tops.size >= 20) break; }
      setOpen((prev) => new Set([...prev, ...tops]));
      setTimeout(() => setProgress((p) => (p?.phase === 'done' ? null : p)), 4000);
    } catch (err: any) {
      setProgress((p) => ({ ...(p || base), phase: 'error', error: err?.message || tr('Upload failed') }));
    } finally {
      abortRef.current = null;
    }
  };

  const onPickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const r = filesFromInput(e.target.files, dragTargetPrefix.current);
    e.target.value = '';
    void run(async () => r);
  };

  const dropOn = (prefix: string) => (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setDragTarget(null);
    const entries = entriesFromDrop(e.dataTransfer);
    if (!entries.length) return;
    void run(() => filesFromEntries(entries, prefix, (n) => setProgress((p) => p && { ...p, files: n })));
  };
  const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');

  const remove = async (names: string[], prefixes: string[]) => {
    setConfirm(null);
    try {
      const res = await removeArtifacts(flowId, names, prefixes);
      if (Array.isArray(res?.artifacts)) onArtifacts(res.artifacts);
    } catch (err: any) {
      setProgress({ phase: 'error', files: 0, bytes: 0, hashed: 0, toSend: 0, toSendBytes: 0, sentBytes: 0, skipped: 0, error: tr('Remove failed: {0}', err?.message || err) });
    }
  };

  const toggle = (path: string) => setOpen((prev) => { const n = new Set(prev); if (n.has(path)) n.delete(path); else n.add(path); return n; });

  /* ─── rows ─── */

  const ConfirmInline = ({ label, onYes }: { label: string; onYes: () => void }) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: inTree ? 4 : 6, marginLeft: 'auto', fontSize: 11, flexShrink: 0 }}>
      <span style={{ color: 'var(--err)' }}>{inTree ? tr('Remove?') : label}</span>
      <button className="tc-btn danger" style={{ height: 20, padding: '0 8px', fontSize: 11 }} onClick={onYes} autoFocus>{tr('Remove')}</button>
      {inTree
        ? <button style={iconBtn} onClick={() => setConfirm(null)} title={tr('Cancel')} aria-label={tr('Cancel')}><X size={12} /></button>
        : <button className="tc-btn ghost" style={{ height: 20, padding: '0 6px', fontSize: 11 }} onClick={() => setConfirm(null)}>{tr('Cancel')}</button>}
    </span>
  );

  const fileRow = (a: FlowArtifact, depth: number, label: string) => {
    const key = `f:${a.name}`;
    return (
      <div
        key={key}
        className="art-row"
        style={{ paddingLeft: 8 + depth * 14 + 16 }}
        title={inTree && a.size != null ? `${a.name} · ${formatBytes(a.size)}` : undefined}
        onContextMenu={(e) => menu.open(e, [
          { caption: a.size != null ? formatBytes(a.size) : a.name },
          { label: tr('Download'), icon: Download, onSelect: () => onDownload(a) },
          'separator',
          { label: tr('Remove'), icon: Trash2, danger: true, disabled: busy, onSelect: () => setConfirm(key) },
        ], a.name)}
      >
        <FileIcon size={12} style={{ color: 'var(--text-3)', flexShrink: 0 }} />
        <span className="art-name" title={inTree ? undefined : a.name}>{label}</span>
        {confirm === key ? (
          <ConfirmInline label={tr('Remove this file?')} onYes={() => remove([a.name], [])} />
        ) : (
          <>
            {!inTree && <span className="art-meta">{a.size != null ? formatBytes(a.size) : ''}</span>}
            <span className="art-actions">
              <button style={iconBtn} onClick={() => onDownload(a)} title={tr('Download {0}', a.name)} aria-label={tr('Download {0}', a.name)}><Download size={12} /></button>
              <button style={iconBtn} onClick={() => setConfirm(key)} title={tr('Remove file')} aria-label={tr('Remove {0}', a.name)} disabled={busy}><Trash2 size={12} /></button>
            </span>
          </>
        )}
      </div>
    );
  };

  const renderDir = (dir: DirNode, depth: number): React.ReactNode[] => {
    const rows: React.ReactNode[] = [];
    const dirs = [...dir.dirs.values()].sort((a, b) => naturalCompare(a.name, b.name));
    for (const d of dirs) {
      const isOpen = open.has(d.path);
      const key = `d:${d.path}`;
      const target = dragTarget === d.path;
      rows.push(
        <div
          key={key}
          className={`art-row art-dir${target ? ' art-drop' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onDragEnter={(e) => { if (isFileDrag(e)) { e.preventDefault(); e.stopPropagation(); setDragTarget(d.path); } }}
          onDragOver={(e) => { if (isFileDrag(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } }}
          onDrop={dropOn(d.path)}
          onContextMenu={(e) => menu.open(e, [
            { caption: tr('{0} file{1} · {2}', nf.format(d.count), d.count > 1 ? 's' : '', formatBytes(d.size)) },
            { label: isOpen ? tr('Collapse') : tr('Expand'), icon: isOpen ? FolderOpen : Folder, onSelect: () => toggle(d.path) },
            { label: tr('Add files here'), icon: FilePlus2, disabled: busy, onSelect: () => pickInto(d.path, false) },
            { label: tr('Add folder here'), icon: FolderUp, disabled: busy, onSelect: () => pickInto(d.path, true) },
            'separator',
            { label: tr('Remove folder'), icon: Trash2, danger: true, disabled: busy, onSelect: () => setConfirm(key) },
          ], d.path)}
        >
          <button style={{ ...iconBtn, padding: 0 }} onClick={() => toggle(d.path)} aria-expanded={isOpen} aria-label={`${isOpen ? tr('Collapse') : tr('Expand')} ${d.path}`}>
            <ChevronRight size={12} style={{ transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform 120ms cubic-bezier(.2,.8,.2,1)' }} />
          </button>
          {isOpen ? <FolderOpen size={12} style={{ color: inTree ? 'var(--text-3)' : 'var(--accent)', flexShrink: 0 }} /> : <Folder size={12} style={{ color: inTree ? 'var(--text-3)' : 'var(--accent)', flexShrink: 0 }} />}
          <span className="art-name" onClick={() => toggle(d.path)} style={{ cursor: 'pointer' }} title={d.path}>{d.name}/</span>
          {confirm === key ? (
            <ConfirmInline label={tr('Remove {0} file{1}?', nf.format(d.count), d.count > 1 ? 's' : '')} onYes={() => remove([], [d.path])} />
          ) : (
            <>
              <span className="art-meta" title={tr('{0} file{1} · {2}', nf.format(d.count), d.count > 1 ? 's' : '', formatBytes(d.size))}>{target ? (inTree ? tr('drop here') : tr('drop to add here')) : inTree ? nf.format(d.count) : tr('{0} file{1} · {2}', nf.format(d.count), d.count > 1 ? 's' : '', formatBytes(d.size))}</span>
              <span className="art-actions">
                <button style={iconBtn} onClick={() => setConfirm(key)} title={tr('Remove folder')} aria-label={tr('Remove folder {0}', d.path)} disabled={busy}><Trash2 size={12} /></button>
              </span>
            </>
          )}
        </div>,
      );
      if (isOpen) rows.push(...renderDir(d, depth + 1));
    }
    const files = [...dir.files].sort((a, b) => naturalCompare(a.name, b.name));
    const capped = files.length > ROW_FILE_CAP && !showAll.has(dir.path);
    for (const a of capped ? files.slice(0, ROW_FILE_CAP) : files) rows.push(fileRow(a, depth, a.name.split('/').pop() || a.name));
    if (capped) {
      rows.push(
        <div key={`more:${dir.path}`} className="art-row" style={{ paddingLeft: 8 + depth * 14 + 16 }}>
          <button className="tc-btn ghost" style={{ height: 20, padding: '0 6px', fontSize: 11 }} onClick={() => setShowAll((s) => new Set([...s, dir.path]))}>
            {trx('Show {0} more files', nf.format(files.length - ROW_FILE_CAP))}
          </button>
        </div>,
      );
    }
    return rows;
  };

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return null;
    return artifacts.filter((a) => a.name.toLowerCase().includes(q));
  }, [artifacts, filter]);

  /* ─── progress ─── */

  const progressView = progress && (() => {
    const p = progress;
    const pct =
      p.phase === 'hash' ? (p.files ? p.hashed / p.files : 0) :
      p.phase === 'upload' ? (p.toSendBytes ? p.sentBytes / p.toSendBytes : 1) :
      p.phase === 'done' || p.phase === 'commit' || p.phase === 'check' ? 1 : 0;
    const detail =
      p.phase === 'collect' ? (p.files ? tr('{0} files found…', nf.format(p.files)) : tr('Scanning…')) :
      p.phase === 'hash' ? tr('{0} / {1} files · {2}', nf.format(p.hashed), nf.format(p.files), formatBytes(p.bytes)) :
      p.phase === 'check' ? tr('{0} files', nf.format(p.files)) :
      p.phase === 'upload' ? (p.toSend ? tr('{0} new · {1} / {2} · {3} already stored', nf.format(p.toSend), formatBytes(p.sentBytes), formatBytes(p.toSendBytes), nf.format(p.files - p.toSend)) : tr('nothing new to send')) :
      p.phase === 'commit' ? tr('{0} sent · {1} already stored', nf.format(p.toSend), nf.format(p.files - p.toSend)) :
      p.phase === 'done' && p.result ? tr('+{0} added · {1} changed · {2} sent of {3}{4}', nf.format(p.result.added), nf.format(p.result.changed), formatBytes(p.toSendBytes), formatBytes(p.bytes), p.skipped ? tr(' · {0} ignored', nf.format(p.skipped)) : '') :
      p.error || '';
    const tone = p.phase === 'error' ? 'var(--err)' : p.phase === 'done' ? 'var(--ok)' : 'var(--accent)';
    return (
      <div role="status" aria-live="polite" style={{ marginBottom: 8, ...mono }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
          {busy ? <Loader2 size={12} className="animate-spin" style={{ color: tone }} /> : <Upload size={12} style={{ color: tone }} />}
          <span style={{ color: 'var(--text)', fontWeight: 600 }}>{PHASE_LABEL[p.phase]}</span>
          <span style={{ color: p.phase === 'error' ? 'var(--err)' : 'var(--text-3)', fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{detail}</span>
          {busy ? (
            <button className="tc-btn ghost" style={{ height: 20, padding: '0 6px', fontSize: 11, marginLeft: 'auto' }} onClick={() => abortRef.current?.abort()}>{tr('Cancel')}</button>
          ) : (
            <button style={{ ...iconBtn, marginLeft: 'auto' }} onClick={() => setProgress(null)} aria-label={tr('Dismiss')}><X size={12} /></button>
          )}
        </div>
        <div style={{ height: 3, background: 'var(--surface-hi)', borderRadius: 2, marginTop: 6, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${Math.round(Math.min(1, pct) * 100)}%`, background: tone, transition: 'width 160ms cubic-bezier(.2,.8,.2,1)' }} />
        </div>
      </div>
    );
  })();

  const rootDrop = dragTarget === '';
  const empty = artifacts.length === 0;

  const dropZone = {
    onDragEnter: (e: React.DragEvent) => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth.current++; if (dragTarget === null) setDragTarget(''); if (inTree) setRootOpen(true); },
    onDragOver: (e: React.DragEvent) => { if (!isFileDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (dragTarget !== '' && (e.target as HTMLElement).closest?.('.art-dir') == null) setDragTarget(''); },
    onDragLeave: () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragTarget(null); },
    onDrop: dropOn(''),
  };
  const pickers = (
    <>
      <input ref={filesInput} type="file" multiple hidden onChange={onPickFiles} />
      <input ref={folderInput} type="file" hidden onChange={onPickFiles} {...({ webkitdirectory: '', directory: '' } as any)} />
    </>
  );

  if (inTree) {
    return (
      <div className={`art-in-tree${rootDrop ? ' art-panel-drop' : ''}`} {...dropZone}>
        <style>{ARTIFACT_CSS}</style>
        {pickers}
      {menu.element}
        {menu.element}
        <div
          className="tc-tree-row art-root flex items-center gap-1 px-2 cursor-pointer select-none"
          style={{ paddingLeft: 8, color: 'var(--text-2)' }}
          onClick={() => setRootOpen((o) => !o)}
          onContextMenu={(e) => menu.open(e, [
            { caption: empty ? tr('no artifacts yet') : tr('{0} file{1} · {2}', nf.format(tree.count), tree.count > 1 ? 's' : '', formatBytes(tree.size)) },
            { label: tr('Add files'), icon: FilePlus2, disabled: busy, onSelect: () => { setRootOpen(true); pickInto('', false); } },
            { label: tr('Add folder'), icon: FolderUp, disabled: busy, onSelect: () => { setRootOpen(true); pickInto('', true); } },
          ], tr('Artifacts'))}
          role="treeitem"
          aria-expanded={rootOpen}
          title={tr('Flow artifacts: deployed to ORCHESTRATOR_EXECUTION_DIR before each run. Drop files or folders here.')}
        >
          {rootOpen ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
          {rootOpen ? <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-3)' }} /> : <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-3)' }} />}
          <span className="truncate ml-1" style={mono}>artifacts/</span>
          <span className="art-meta">{rootDrop ? tr('drop here') : empty ? '' : nf.format(tree.count)}</span>
          <span className="art-actions" onClick={(e) => e.stopPropagation()}>
            <button style={iconBtn} disabled={busy} onClick={() => { dragTargetPrefix.current = ''; filesInput.current?.click(); }} title={tr('Add files')} aria-label={tr('Add artifact files')}><FilePlus2 size={12} /></button>
            <button style={iconBtn} disabled={busy} onClick={() => { dragTargetPrefix.current = ''; folderInput.current?.click(); }} title={tr('Add folder')} aria-label={tr('Add artifact folder')}><FolderUp size={12} /></button>
          </span>
        </div>
        {progress && <div style={{ padding: '4px 10px 0 22px' }}>{progressView}</div>}
        {rootOpen && (
          <>
            {artifacts.length > 30 && (
              <label className="art-search" style={{ margin: '2px 8px 4px 22px' }}>
                <Search size={11} />
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={tr('Filter paths')} aria-label={tr('Filter artifact paths')} />
              </label>
            )}
            {empty ? (
              <div className={`art-tree-empty${rootDrop ? ' is-drop' : ''}`}>
                {rootDrop ? tr('Drop to add') : tr('Drop files or folders here, or use + above.')}
              </div>
            ) : (
              <div role="group" aria-label={tr('Flow artifacts')}>
                {filtered
                  ? (filtered.length
                      ? filtered.slice(0, 500).map((a) => fileRow(a, 0, a.name))
                      : <div style={{ fontSize: 11, color: 'var(--text-3)', padding: '4px 22px' }}>{trx('No path matches “{0}”.', filter)}</div>)
                  : renderDir(tree, 1)}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div
      className={`shrink-0 border-b art-panel${rootDrop ? ' art-panel-drop' : ''}`}
      style={{ background: 'var(--bg-2)', borderColor: 'var(--border)', padding: '8px 12px' }}
      {...dropZone}
    >
      <style>{ARTIFACT_CSS}</style>
      {pickers}

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, ...mono }}>
        <span style={{ fontSize: 11, color: 'var(--text-3)' }}>{tr('// artifacts')}</span>
        {!empty && (
          <span style={{ fontSize: 11, color: 'var(--text-2)', fontVariantNumeric: 'tabular-nums' }}>
            {trx('{0} file', nf.format(tree.count))}{tree.count > 1 ? 's' : ''} · {formatBytes(tree.size)}
          </span>
        )}
        <span style={{ fontSize: 11, color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {tr('deployed to ORCHESTRATOR_EXECUTION_DIR before each run · unchanged files are skipped')}
        </span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 4, flexShrink: 0 }}>
          {artifacts.length > 30 && (
            <label className="art-search">
              <Search size={11} />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={tr('Filter paths')} aria-label={tr('Filter artifact paths')} />
            </label>
          )}
          <button className="tc-btn ghost" style={{ height: 22, padding: '0 8px', fontSize: 11, gap: 4 }} disabled={busy} onClick={() => { dragTargetPrefix.current = ''; filesInput.current?.click(); }}>
            <FilePlus2 size={11} />{' '}{tr('Add files')}
          </button>
          <button className="tc-btn ghost" style={{ height: 22, padding: '0 8px', fontSize: 11, gap: 4 }} disabled={busy} onClick={() => { dragTargetPrefix.current = ''; folderInput.current?.click(); }}>
            <FolderUp size={11} />{' '}{tr('Add folder')}
          </button>
        </span>
      </div>

      {progressView}

      {empty ? (
        <div className={`art-empty${rootDrop ? ' is-drop' : ''}`}>
          <Upload size={16} style={{ color: rootDrop ? 'var(--accent)' : 'var(--text-3)' }} />
          <div style={{ fontSize: 12, color: 'var(--text)' }}>{rootDrop ? tr('Drop to add') : tr('Drop files or folders here')}</div>
          <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{trx('A folder keeps its structure — e.g. drop a whole {0}.', <span style={mono}>node_modules</span>)}</div>
        </div>
      ) : (
        <div className="art-tree" role="tree" aria-label={tr('Flow artifacts')}>
          {filtered
            ? (filtered.length
                ? filtered.slice(0, 500).map((a) => fileRow(a, 0, a.name))
                : <div style={{ fontSize: 11, color: 'var(--text-3)', padding: '6px 8px' }}>{trx('No path matches “{0}”.', filter)}</div>)
            : renderDir(tree, 0)}
          {rootDrop && <div className="art-drop-hint">{tr('Drop to add at the root')}</div>}
        </div>
      )}
    </div>
  );
}

const ARTIFACT_CSS = `
.art-panel { position: relative; transition: box-shadow 140ms cubic-bezier(.2,.8,.2,1); }
.art-panel-drop { box-shadow: inset 0 0 0 1px var(--accent-line); background: color-mix(in srgb, var(--accent) 4%, var(--bg-2)) !important; }
.art-tree { max-height: 280px; overflow: auto; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg); padding: 2px 0; scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent; }
.art-row { display: flex; align-items: center; gap: 6px; min-height: 24px; padding-right: 8px; font-family: var(--font-mono); font-size: 11px; color: var(--text); border-radius: 4px; }
.art-row:hover { background: var(--surface-hi); }
.art-row .art-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.art-row .art-meta { margin-left: auto; color: var(--text-3); font-variant-numeric: tabular-nums; white-space: nowrap; padding-left: 12px; }
.art-row .art-actions { display: inline-flex; gap: 2px; opacity: 0; transition: opacity 100ms; }
.art-row:hover .art-actions, .art-row:focus-within .art-actions { opacity: 1; }
.art-row button:hover { color: var(--text); background: var(--surface-2); }
.art-row button:focus-visible { outline: 1px solid var(--accent); outline-offset: 1px; }
.art-dir.art-drop { background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent-line); }
.art-dir.art-drop .art-meta { color: var(--accent-text); }
.art-empty { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 18px 12px; border: 1px dashed var(--border-strong); border-radius: var(--r-sm); text-align: center; transition: border-color 140ms, background 140ms; }
.art-empty.is-drop { border-color: var(--accent); background: var(--accent-soft); }
.art-drop-hint { position: sticky; bottom: 0; margin: 4px 6px 2px; padding: 4px 8px; font-family: var(--font-mono); font-size: 11px; color: var(--accent-text); background: var(--accent-soft); border-radius: 4px; text-align: center; }
.art-search { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 6px; border: 1px solid var(--border); border-radius: 6px; color: var(--text-3); }
.art-search input { background: transparent; border: none; outline: none; color: var(--text); font-family: var(--font-mono); font-size: 11px; width: 130px; }
.art-search:focus-within { border-color: var(--accent-line); }
/* Inside the editor's file tree: rows match .tc-tree-row. */
.art-in-tree { position: relative; transition: box-shadow 140ms cubic-bezier(.2,.8,.2,1); }
.art-in-tree.art-panel-drop { box-shadow: inset 0 0 0 1px var(--accent-line); background: var(--accent-soft) !important; }
.art-in-tree .art-row { min-height: 26px; font-size: 11.5px; color: var(--text-2); border-radius: 0; }
.art-in-tree .art-row:hover { color: var(--text); }
.art-in-tree .art-root .art-meta { margin-left: auto; padding-left: 8px; font: 10.5px var(--font-mono); color: var(--text-3); font-variant-numeric: tabular-nums; }
.art-in-tree .art-root .art-actions { display: inline-flex; gap: 2px; opacity: 0; transition: opacity 100ms; }
.art-in-tree .art-root:hover .art-actions, .art-in-tree .art-root:focus-within .art-actions { opacity: 1; }
.art-in-tree .art-root:hover .art-meta { display: none; }
.art-in-tree button:hover:not(:disabled) { color: var(--text); background: var(--surface-2); }
.art-in-tree .art-search input { width: 100%; }
.art-tree-empty { margin: 2px 8px 6px 22px; padding: 8px; border: 1px dashed var(--border-strong); border-radius: var(--r-sm); font-size: 11px; color: var(--text-3); text-align: center; transition: border-color 140ms, background 140ms; }
.art-tree-empty.is-drop { border-color: var(--accent); color: var(--accent-text); background: var(--accent-soft); }
`;
