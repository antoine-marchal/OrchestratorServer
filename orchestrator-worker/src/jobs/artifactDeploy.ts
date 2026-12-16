// Artifact deployment into an execution directory, file by file.
//
// KEEP IN SYNC with orchestrator-webpanel/server/src/domain/execution/artifactDeploy.ts (same file;
// server and worker are separate packages).
//
// An artifact set is a list of {name: relative path, sha: sha256}. A folder
// upload (even a whole node_modules) is just many entries. Deploying it:
//   - skips every file already in place: a stat cache (.orchestrator-artifacts.json
//     at the root of the target dir) remembers sha/size/mtime of what we wrote,
//     so an unchanged file costs one stat() — no hashing, no download. A file we
//     don't know (or that changed) is hashed once and adopted if it matches;
//   - fetches only the missing bodies, each once even when several paths share it;
//   - tracks which executions ("holders") use each file, so the post-run cleanup
//     (ORCHESTRATOR_KEEP_ARTIFACTS != true) only deletes files no running
//     execution still needs, then prunes the folders it emptied.
// Legacy archives (.zip/.tar…) are still unpacked for older flows, but the
// recommended path is to upload the folder itself.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface DeployRef { name: string; sha?: string; size?: number; data?: string }

export interface BodySink {
  // Deliver a body held in memory (small files, pack downloads).
  buffer(sha: string, data: Buffer): Promise<void>;
  // Deliver a body as a stream (large files) — written to disk without buffering.
  stream(sha: string, body: NodeJS.ReadableStream): Promise<void>;
}
// Fetches the requested bodies and hands each to the sink exactly once.
export type BodySource = (needs: Array<{ sha: string; size?: number }>, sink: BodySink) => Promise<void>;

export interface DeployStats { total: number; written: number; reused: number; failed: number; ms: number }

const CACHE_FILE = '.orchestrator-artifacts.json';
const ARCHIVE_EXTS = ['.zip', '.tar', '.tar.gz', '.tgz', '.gz', '.7z'];

interface CacheEntry { sha: string; size: number; mtimeMs: number }

function isArchiveName(name: string): boolean {
  const lower = name.toLowerCase();
  return ARCHIVE_EXTS.some(ext => lower.endsWith(ext));
}

// Unpack via the platform `tar` (libarchive on Win10+ / GNU tar on Linux), with
// a 7z fallback for .7z archives.
function unpackArchive(archivePath: string, targetDir: string): boolean {
  const { execFileSync } = require('child_process');
  try {
    execFileSync('tar', ['-xf', archivePath, '-C', targetDir], { stdio: 'pipe' });
    return true;
  } catch (e: any) {
    if (archivePath.toLowerCase().endsWith('.7z')) {
      for (const bin of ['7z', '7za']) {
        try { execFileSync(bin, ['x', '-y', `-o${targetDir}`, archivePath], { stdio: 'pipe' }); return true; } catch { /* next */ }
      }
    }
    console.warn(`[artifacts] failed to unpack ${path.basename(archivePath)}: ${e.message}`);
    return false;
  }
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

// Resolve an artifact name strictly inside `targetDir`. Rejects absolute paths,
// drive letters, UNC and any `..` that climbs out. Null = unsafe, skip it.
export function safeArtifactPath(name: string, targetDir: string): string | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/\\/g, '/');
  if (path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized) || normalized.startsWith('//')) return null;
  const resolvedTarget = path.resolve(targetDir);
  const resolved = path.resolve(resolvedTarget, normalized);
  const rel = path.relative(resolvedTarget, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  if (path.basename(resolved) === CACHE_FILE && path.dirname(resolved) === resolvedTarget) return null;
  return resolved;
}

export class ArtifactDeployer {
  private readonly root: string;
  private cache: Record<string, CacheEntry> = {};
  private loaded = false;
  private dirty = false;
  // abs path -> holders (execution keys) currently relying on it.
  private holders = new Map<string, Set<string>>();

  constructor(targetDir: string, private readonly keep: boolean) {
    this.root = path.resolve(targetDir);
  }

  private rel(abs: string): string { return path.relative(this.root, abs).split(path.sep).join('/'); }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.root, CACHE_FILE), 'utf8'));
      if (raw && raw.version === 1 && raw.files && typeof raw.files === 'object') this.cache = raw.files;
    } catch { /* no cache yet */ }
  }

  private save(): void {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      fs.mkdirSync(this.root, { recursive: true });
      const file = path.join(this.root, CACHE_FILE);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, files: this.cache }));
      fs.renameSync(tmp, file);
    } catch (e: any) {
      console.warn(`[artifacts] could not save deploy cache: ${e.message}`);
    }
  }

  private record(abs: string, sha: string): void {
    try {
      const st = fs.statSync(abs);
      this.cache[this.rel(abs)] = { sha, size: st.size, mtimeMs: st.mtimeMs };
      this.dirty = true;
    } catch { /* gone already */ }
  }

  private forget(abs: string): void {
    if (this.cache[this.rel(abs)]) { delete this.cache[this.rel(abs)]; this.dirty = true; }
  }

  // Is `abs` already the body `sha`? Fast path: cache hit on sha+size+mtime.
  private async upToDate(abs: string, sha: string, size?: number): Promise<boolean> {
    let st: fs.Stats;
    try { st = fs.statSync(abs); } catch { return false; }
    if (!st.isFile()) return false;
    const c = this.cache[this.rel(abs)];
    if (c && c.sha === sha && c.size === st.size && c.mtimeMs === st.mtimeMs) return true;
    if (typeof size === 'number' && size !== st.size) return false;
    try {
      if ((await hashFile(abs)) !== sha) return false;
    } catch { return false; }
    this.record(abs, sha); // adopt the identical file
    return true;
  }

  private writeAtomic(abs: string, data: Buffer): void {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.orch-${process.pid}-${Math.random().toString(36).slice(2, 8)}.tmp`;
    fs.writeFileSync(tmp, data);
    try { fs.renameSync(tmp, abs); } catch (e) { try { fs.unlinkSync(tmp); } catch { } throw e; }
  }

  private afterWrite(abs: string, name: string, sha: string, log?: (m: string) => void): void {
    this.record(abs, sha);
    if (!isArchiveName(name)) return;
    // Legacy: archives are unpacked in place. Their content is not tracked, so
    // they are re-unpacked each run — upload the folder itself instead.
    log?.(`[artifacts] unpacking legacy archive ${name} (tip: upload the folder instead — files are then deployed and shared one by one)`);
    const ok = unpackArchive(abs, path.dirname(abs));
    if (ok && !this.keep) { try { fs.unlinkSync(abs); } catch { } this.forget(abs); }
  }

  async deploy(refs: DeployRef[], holder: string | null, source: BodySource, log?: (m: string) => void): Promise<DeployStats> {
    const t0 = Date.now();
    this.load();
    const stats: DeployStats = { total: 0, written: 0, reused: 0, failed: 0, ms: 0 };
    // sha -> destinations still to write
    const plan = new Map<string, Array<{ abs: string; name: string }>>();
    const sizes = new Map<string, number | undefined>();
    for (const ref of refs || []) {
      const abs = safeArtifactPath(ref?.name, this.root);
      if (!abs) { console.warn(`[artifacts] rejected unsafe name: ${ref?.name}`); continue; }
      stats.total++;
      if (holder) {
        let set = this.holders.get(abs);
        if (!set) { set = new Set(); this.holders.set(abs, set); }
        set.add(holder);
      }
      try {
        if (typeof ref.data === 'string' && !ref.sha) {
          // Legacy inline body.
          const buf = Buffer.from(ref.data, 'base64');
          const sha = sha256(buf);
          if (!isArchiveName(ref.name) && await this.upToDate(abs, sha, buf.length)) { stats.reused++; continue; }
          this.writeAtomic(abs, buf);
          this.afterWrite(abs, ref.name, sha, log);
          stats.written++;
          continue;
        }
        if (!ref.sha) continue;
        if (!isArchiveName(ref.name) && await this.upToDate(abs, ref.sha, ref.size)) { stats.reused++; continue; }
        const list = plan.get(ref.sha) || [];
        list.push({ abs, name: ref.name });
        plan.set(ref.sha, list);
        sizes.set(ref.sha, ref.size);
      } catch (e: any) {
        stats.failed++;
        console.warn(`[artifacts] ${ref.name}: ${e.message}`);
      }
    }

    if (plan.size) {
      const delivered = new Set<string>();
      const place = (sha: string, writeFirst: (abs: string) => void) => {
        const dests = plan.get(sha);
        if (!dests || delivered.has(sha)) return;
        delivered.add(sha);
        let first: string | null = null;
        for (const d of dests) {
          try {
            if (!first) { writeFirst(d.abs); first = d.abs; }
            else { fs.mkdirSync(path.dirname(d.abs), { recursive: true }); fs.copyFileSync(first, d.abs); }
            this.afterWrite(d.abs, d.name, sha, log);
            stats.written++;
          } catch (e: any) {
            stats.failed++;
            log?.(`[artifacts] failed to write ${d.name}: ${e.message}`);
          }
        }
      };
      const sink: BodySink = {
        buffer: async (sha, data) => {
          if (sha256(data) !== sha) { log?.(`[artifacts] body ${sha} failed its checksum — skipped`); return; }
          place(sha, (abs) => this.writeAtomic(abs, data));
        },
        stream: async (sha, body) => {
          const dests = plan.get(sha);
          if (!dests || delivered.has(sha)) { (body as any).resume?.(); return; }
          const first = dests[0].abs;
          fs.mkdirSync(path.dirname(first), { recursive: true });
          const tmp = `${first}.orch-${process.pid}-${Math.random().toString(36).slice(2, 8)}.tmp`;
          const h = crypto.createHash('sha256');
          await new Promise<void>((resolve, reject) => {
            const out = fs.createWriteStream(tmp);
            body.on('data', (d: Buffer) => h.update(d));
            body.on('error', reject);
            out.on('error', reject);
            out.on('finish', () => resolve());
            body.pipe(out);
          });
          if (h.digest('hex') !== sha) { try { fs.unlinkSync(tmp); } catch { } log?.(`[artifacts] body ${sha} failed its checksum — skipped`); return; }
          place(sha, (abs) => fs.renameSync(tmp, abs));
        },
      };
      await source([...plan.keys()].map((sha) => ({ sha, size: sizes.get(sha) })), sink);
      for (const [sha, dests] of plan) {
        if (!delivered.has(sha)) { stats.failed += dests.length; log?.(`[artifacts] body ${sha} unavailable (${dests[0].name})`); }
      }
    }
    this.save();
    stats.ms = Date.now() - t0;
    return stats;
  }

  // Drop `holder`'s claim on its files. Unless keep mode is on, delete the files
  // no other holder still uses and prune the directories that became empty.
  release(holder: string): number {
    this.load();
    const emptied = new Set<string>();
    let removed = 0;
    for (const [abs, set] of this.holders) {
      if (!set.delete(holder) || set.size) continue;
      this.holders.delete(abs);
      if (this.keep) continue;
      try { if (fs.existsSync(abs)) { fs.unlinkSync(abs); removed++; } } catch { /* in use — leave it */ }
      this.forget(abs);
      emptied.add(path.dirname(abs));
    }
    // Prune emptied directories bottom-up, never the root itself.
    const dirs = [...emptied].sort((a, b) => b.length - a.length);
    const seen = new Set<string>();
    for (let dir of dirs) {
      while (dir.startsWith(this.root + path.sep) && !seen.has(dir)) {
        seen.add(dir);
        try { if (fs.readdirSync(dir).length) break; fs.rmdirSync(dir); } catch { break; }
        dir = path.dirname(dir);
      }
    }
    this.save();
    return removed;
  }
}

const deployers = new Map<string, ArtifactDeployer>();
export function getDeployer(targetDir: string): ArtifactDeployer {
  const key = path.resolve(targetDir);
  let d = deployers.get(key);
  if (!d) { d = new ArtifactDeployer(key, process.env.ORCHESTRATOR_KEEP_ARTIFACTS === 'true'); deployers.set(key, d); }
  return d;
}

export function formatDeployStats(s: DeployStats): string {
  return `[artifacts] ${s.total} file(s): ${s.written} written, ${s.reused} already in place${s.failed ? `, ${s.failed} failed` : ''} (${s.ms} ms)`;
}
