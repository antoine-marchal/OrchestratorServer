// Finds the files a run produced in the execution folder, from the paths chosen
// on the flow.
//
// KEEP IN SYNC between orchestrator-webpanel/server/src/domain/execution/outputScan.ts and
// orchestrator-worker/src/jobs/outputScan.ts (same file; separate packages).
//
// The execution folder is shared by every run, so a file is an output only when
// it was written since the run started. Input artifacts deployed there and left
// untouched are not outputs either.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface OutputFile { name: string; sha: string; size: number }
export interface FoundOutput extends OutputFile { abs: string }

export interface ScanResult {
  files: FoundOutput[];
  /** Paths that matched nothing at all. */
  unmatched: string[];
  /** Matching files left out because the run did not write them. */
  unchanged: number;
  /** Matching files left out by the limits. */
  over: string[];
  /** Files that could not be read. */
  failed: { name: string; error: string }[];
  /** The folder holds too many entries: the search stopped early. */
  truncated: boolean;
}

export interface ScanOptions {
  root: string;
  patterns: string[];
  /** Files changed at or after this time (this machine's clock). */
  since: number;
  maxFiles: number;
  maxBytes: number;
  /** Absolute paths never collected (the orchestrator's own data). */
  protect?: string[];
}

const ARTIFACT_CACHE = '.orchestrator-artifacts.json';
const MAX_ENTRIES = 200_000;
const onWindows = process.platform === 'win32';

/** "out\\report/" → "out/report"; null when it is empty or leaves the folder. */
export function normalizeOutputPattern(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/\\/g, '/');
  if (!text || text.length > 300 || text.includes('\0') || text.startsWith('/') || /^[a-zA-Z]:/.test(text)) return null;
  const segments = text.split('/').filter(s => s && s !== '.');
  if (!segments.length || segments.includes('..')) return null;
  return segments.join('/');
}

/** `*` and `?` stay within a name, `**` crosses folders; a matched folder takes all it holds. */
export function outputPatternRegex(pattern: string): RegExp {
  const segments = pattern.split('/');
  const body = segments.map((s, i) => {
    const last = i === segments.length - 1;
    if (s === '**') return last ? '.+' : '(?:[^/]+/)*';
    const text = s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '[^/]*').replace(/\?/g, '[^/]');
    return last ? text : `${text}/`;
  }).join('');
  return new RegExp(`^${body}(?:/.*)?$`, onWindows ? 'i' : '');
}

/**
 * When the file was last written, at the latest. Some file systems (FAT, a few
 * network shares) round times down to 2 s: a time on a whole second gets that much
 * more. Elsewhere the time is exact, so a run right after another one does not
 * claim its files.
 */
const writtenAt = (st: fs.Stats) => {
  const t = Math.max(st.mtimeMs, st.ctimeMs, st.birthtimeMs);
  return t % 1000 === 0 ? t + 2000 : t;
};

const inside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return !rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};
/** Never offered nor collected: our bookkeeping, half-written files, environment files. */
const isInternal = (name: string) => name === ARTIFACT_CACHE || /\.orch-[\w-]+\.tmp$/.test(name) || /^\.env(\.|$)/i.test(name);

/** The real path of `rel` in `root`, or null when it is missing or links outside of it. */
async function resolveInside(root: string, rel: string): Promise<string | null> {
  const abs = path.resolve(root, rel);
  if (!inside(abs, path.resolve(root))) return null;
  try {
    return inside(await fs.promises.realpath(abs), await fs.promises.realpath(root)) ? abs : null;
  } catch { return null; }
}

async function hashFile(abs: string): Promise<{ sha: string; size: number }> {
  const h = crypto.createHash('sha256');
  let size = 0;
  for await (const chunk of fs.createReadStream(abs)) { h.update(chunk as Buffer); size += (chunk as Buffer).length; }
  return { sha: h.digest('hex'), size };
}

export async function scanOutputs(o: ScanOptions): Promise<ScanResult> {
  const root = path.resolve(o.root);
  const result: ScanResult = { files: [], unmatched: [], unchanged: 0, over: [], failed: [], truncated: false };
  const seen = new Set<string>();
  let bytes = 0, entries = 0;
  let deployed: Record<string, { size: number; mtimeMs: number }> = {};
  try { deployed = JSON.parse(fs.readFileSync(path.join(root, ARTIFACT_CACHE), 'utf8')).files || {}; } catch { /* no input artifact here */ }
  const isProtected = (abs: string) => (o.protect || []).some(p => inside(abs, path.resolve(p)));

  const take = async (abs: string, name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    try {
      const st = await fs.promises.stat(abs);
      const input = deployed[name];
      if (writtenAt(st) < o.since || (input && input.size === st.size && input.mtimeMs === st.mtimeMs)) { result.unchanged++; return; }
      if (result.files.length >= o.maxFiles || bytes + st.size > o.maxBytes) { result.over.push(name); return; }
      const { sha, size } = await hashFile(abs);
      bytes += size;
      result.files.push({ name, abs, sha, size });
    } catch (e: any) {
      result.failed.push({ name, error: e.code || e.message });
    }
  };

  for (const raw of o.patterns) {
    const pattern = normalizeOutputPattern(raw);
    if (!pattern) { result.unmatched.push(String(raw)); continue; }
    const segments = pattern.split('/');
    const firstGlob = segments.findIndex(s => /[*?]/.test(s));
    const regex = outputPatternRegex(pattern);
    // Hidden files and dependencies are taken only when the path names them.
    const hidden = segments.some(s => s.startsWith('.'));
    const modules = segments.includes('node_modules');
    let matched = false;

    const walk = async (dir: string, rel: string): Promise<void> => {
      let list: fs.Dirent[];
      try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        if (++entries > MAX_ENTRIES) { result.truncated = true; return; }
        const name = rel ? `${rel}/${e.name}` : e.name;
        const abs = path.join(dir, e.name);
        if (isInternal(e.name) || (!hidden && e.name.startsWith('.')) || (!modules && e.name === 'node_modules') || isProtected(abs)) continue;
        if (e.isDirectory()) await walk(abs, name); // links are neither files nor folders here: not followed
        else if (e.isFile() && regex.test(name)) { matched = true; await take(abs, name); }
      }
    };

    const baseRel = (firstGlob === -1 ? segments : segments.slice(0, firstGlob)).join('/');
    const base = await resolveInside(root, baseRel);
    if (base && !isProtected(base) && !isInternal(path.basename(base))) {
      const st = await fs.promises.stat(base).catch(() => null);
      if (st?.isDirectory()) await walk(base, baseRel);
      else if (st?.isFile() && firstGlob === -1) { matched = true; await take(base, baseRel); }
    }
    if (!matched) result.unmatched.push(pattern);
  }
  result.files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return result;
}

/** What a collection did, as lines for the execution log. */
export function describeScan(r: ScanResult): { type: 'log' | 'error'; message: string }[] {
  const some = (names: string[]) => names.slice(0, 5).join(', ') + (names.length > 5 ? `… (+${names.length - 5})` : '');
  const lines: { type: 'log' | 'error'; message: string }[] = [];
  if (r.unmatched.length) lines.push({ type: 'log', message: `[outputs] nothing found for: ${some(r.unmatched)}` });
  if (r.unchanged) lines.push({ type: 'log', message: `[outputs] ${r.unchanged} matching file(s) not written by this run, left out` });
  if (r.over.length) lines.push({ type: 'error', message: `[outputs] over the size or count limit, left out: ${some(r.over)}` });
  if (r.failed.length) lines.push({ type: 'error', message: `[outputs] could not read: ${some(r.failed.map(f => `${f.name} (${f.error})`))}` });
  if (r.truncated) lines.push({ type: 'error', message: '[outputs] too many files in the execution folder: the search stopped early, choose narrower paths' });
  return lines;
}

export interface FolderEntry { name: string; dir: boolean; size?: number; modified?: number }

/** One level of the execution folder, for the picker. Null when `rel` is not a folder in it. */
export async function listFolder(root: string, rel: string, protect: string[] = []): Promise<{ entries: FolderEntry[]; more: boolean } | null> {
  const clean = rel ? normalizeOutputPattern(rel) : '';
  if (clean === null) return null;
  const dir = await resolveInside(root, clean);
  if (!dir || protect.some(p => inside(dir, path.resolve(p)))) return null;
  let list: fs.Dirent[];
  try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return null; }
  const kept = list
    .filter(e => (e.isDirectory() || e.isFile()) && !e.name.startsWith('.') && !isInternal(e.name) && !protect.some(p => inside(path.join(dir, e.name), path.resolve(p))))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  const entries = await Promise.all(kept.slice(0, 1000).map(async (e): Promise<FolderEntry> => {
    if (e.isDirectory()) return { name: e.name, dir: true };
    const st = await fs.promises.stat(path.join(dir, e.name)).catch(() => null);
    return { name: e.name, dir: false, size: st?.size, modified: st?.mtimeMs };
  }));
  return { entries, more: kept.length > entries.length };
}
