// Folder-aware artifact upload pipeline.
//
//   collect  → walk dropped folders / picked files into relative paths
//   hash     → sha256 every file locally (bounded concurrency)
//   check    → ask the server which bodies it lacks (dedup: unchanged files and
//              files already used by any other flow are never re-sent)
//   upload   → send only the missing bodies, many per request ("pack" format)
//   commit   → apply the whole change set to the flow in one git commit
//
// Each file keeps its own sha256, so a node_modules folder re-uploaded after a
// single package bump only transfers the files that actually changed.
import { tr } from '../../i18n';
import { apiClient } from '../../api';
import { sha256Hex } from '../../utils/sha256';

export interface PickedFile { path: string; file: File }

export type UploadPhase = 'collect' | 'hash' | 'check' | 'upload' | 'commit' | 'done' | 'error';

export interface UploadProgress {
  phase: UploadPhase;
  files: number;            // files considered
  bytes: number;            // their total size
  hashed: number;           // files hashed so far
  toSend: number;           // bodies the server lacked
  toSendBytes: number;
  sentBytes: number;
  skipped: number;          // ignored entries (.git, OS junk)
  error?: string;
  result?: { added: number; changed: number; removed: number };
}

// Never worth deploying: VCS internals and OS litter.
const IGNORED_SEGMENTS = new Set(['.git', '.svn', '.hg', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
const isIgnored = (p: string) => p.split('/').some((s) => IGNORED_SEGMENTS.has(s));

const PACK_BATCH_FILES = 400;
const PACK_BATCH_BYTES = 32 * 1024 * 1024;
const HASH_CONCURRENCY = 6;

function joinPath(prefix: string, rel: string): string {
  const p = prefix.replace(/^\/+|\/+$/g, '');
  const r = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  return p ? `${p}/${r}` : r;
}

/* ─── Collect ─────────────────────────────────────────────────────────────── */

// Files from <input type=file> (multiple or webkitdirectory). A folder pick
// carries webkitRelativePath ("myFolder/sub/a.js"), which keeps the folder name.
export function filesFromInput(list: FileList | null, prefix = ''): { files: PickedFile[]; skipped: number } {
  const files: PickedFile[] = [];
  let skipped = 0;
  for (const file of Array.from(list || [])) {
    const rel = (file as any).webkitRelativePath || file.name;
    const path = joinPath(prefix, rel);
    if (isIgnored(path)) { skipped++; continue; }
    files.push({ path, file });
  }
  return { files, skipped };
}

function readAllEntries(reader: any): Promise<any[]> {
  // readEntries returns at most ~100 entries per call: keep reading until empty.
  return new Promise((resolve, reject) => {
    const all: any[] = [];
    const next = () => reader.readEntries((batch: any[]) => {
      if (!batch.length) resolve(all);
      else { all.push(...batch); next(); }
    }, reject);
    next();
  });
}

// Files from a drop. Entries must be captured synchronously in the drop event
// (the DataTransfer is emptied once the handler yields), then walked async.
export function entriesFromDrop(dt: DataTransfer): any[] {
  const entries: any[] = [];
  for (const item of Array.from(dt.items || [])) {
    if (item.kind !== 'file') continue;
    const entry = (item as any).webkitGetAsEntry?.();
    if (entry) entries.push(entry);
    else { const f = item.getAsFile(); if (f) entries.push({ isFile: true, name: f.name, file: (cb: any) => cb(f) }); }
  }
  return entries;
}

export async function filesFromEntries(entries: any[], prefix = '', onCount?: (n: number) => void): Promise<{ files: PickedFile[]; skipped: number }> {
  const files: PickedFile[] = [];
  let skipped = 0;
  const walk = async (entry: any, rel: string): Promise<void> => {
    const path = joinPath(prefix, rel);
    if (isIgnored(path)) { skipped++; return; }
    if (entry.isFile) {
      const file: File = await new Promise((res, rej) => entry.file(res, rej));
      files.push({ path, file });
      if (onCount && files.length % 200 === 0) onCount(files.length);
    } else if (entry.isDirectory) {
      for (const child of await readAllEntries(entry.createReader())) await walk(child, `${rel}/${child.name}`);
    }
  };
  for (const e of entries) await walk(e, e.name);
  return { files, skipped };
}

/* ─── Upload ──────────────────────────────────────────────────────────────── */

function packHeader(sha: string, size: number): Uint8Array<ArrayBuffer> {
  const h = new Uint8Array(72);
  for (let i = 0; i < 64; i++) h[i] = sha.charCodeAt(i);
  const view = new DataView(h.buffer);
  view.setUint32(64, Math.floor(size / 0x100000000));
  view.setUint32(68, size >>> 0);
  return h;
}

export async function uploadArtifacts(
  flowId: string,
  picked: PickedFile[],
  skipped: number,
  onProgress: (p: UploadProgress) => void,
  signal: AbortSignal,
): Promise<{ artifacts: any[]; added: number; changed: number; removed: number }> {
  // Last pick wins when two entries map to the same path.
  const byPath = new Map<string, PickedFile>();
  for (const p of picked) byPath.set(p.path, p);
  const files = [...byPath.values()];
  const p: UploadProgress = {
    phase: 'hash', files: files.length, bytes: files.reduce((s, f) => s + f.file.size, 0),
    hashed: 0, toSend: 0, toSendBytes: 0, sentBytes: 0, skipped,
  };
  const emit = () => onProgress({ ...p });
  const abortIfNeeded = () => { if (signal.aborted) throw new Error(tr('Upload cancelled')); };
  emit();

  // hash
  const shas = new Array<string>(files.length);
  let cursor = 0;
  let lastEmit = 0;
  const worker = async () => {
    while (cursor < files.length) {
      abortIfNeeded();
      const i = cursor++;
      shas[i] = await sha256Hex(await files[i].file.arrayBuffer());
      p.hashed++;
      if (Date.now() - lastEmit > 100) { lastEmit = Date.now(); emit(); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(HASH_CONCURRENCY, files.length) }, worker));
  emit();

  // check
  p.phase = 'check'; emit();
  const unique = [...new Set(shas)];
  const missing = new Set<string>();
  for (let i = 0; i < unique.length; i += 5000) {
    abortIfNeeded();
    const r: any = await apiClient.post(`/api/v1/flows/${flowId}/artifacts/missing`, { shas: unique.slice(i, i + 5000) });
    for (const s of r?.missing || []) missing.add(s);
  }
  // One body per missing sha, even if several paths share it.
  const sendIdx: number[] = [];
  const seen = new Set<string>();
  files.forEach((_, i) => { if (missing.has(shas[i]) && !seen.has(shas[i])) { seen.add(shas[i]); sendIdx.push(i); } });
  p.toSend = sendIdx.length;
  p.toSendBytes = sendIdx.reduce((s, i) => s + files[i].file.size, 0);

  // upload (packs: Blob parts reference the File objects — nothing is copied)
  p.phase = 'upload'; emit();
  let batch: number[] = [];
  let batchBytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    abortIfNeeded();
    const parts: BlobPart[] = [];
    for (const i of batch) parts.push(packHeader(shas[i], files[i].file.size), files[i].file);
    const blob = new Blob(parts);
    const base = p.sentBytes;
    await apiClient.uploadBinary(`/api/v1/flows/${flowId}/artifacts/blobs`, blob, (pct) => {
      p.sentBytes = base + Math.round((batchBytes * pct) / 100);
      emit();
    });
    p.sentBytes = base + batchBytes;
    emit();
    batch = []; batchBytes = 0;
  };
  for (const i of sendIdx) {
    const size = files[i].file.size;
    if (batch.length && (batch.length >= PACK_BATCH_FILES || batchBytes + size > PACK_BATCH_BYTES)) await flush();
    batch.push(i); batchBytes += size;
  }
  await flush();

  // commit
  abortIfNeeded();
  p.phase = 'commit'; emit();
  const upsert = files.map((f, i) => ({ name: f.path, sha: shas[i], size: f.file.size }));
  const res: any = await apiClient.post(`/api/v1/flows/${flowId}/artifacts/manifest`, { upsert });
  p.phase = 'done';
  p.result = { added: res.added ?? 0, changed: res.changed ?? 0, removed: res.removed ?? 0 };
  emit();
  return res;
}

export async function removeArtifacts(flowId: string, names: string[], prefixes: string[]): Promise<any> {
  return apiClient.post(`/api/v1/flows/${flowId}/artifacts/manifest`, { remove: names, removePrefixes: prefixes });
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const e = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  const v = n / 1024 ** e;
  return `${v >= 100 || e === 0 ? Math.round(v) : v.toFixed(1)} ${u[e]}`;
}
