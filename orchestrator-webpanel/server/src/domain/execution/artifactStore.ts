import crypto from 'crypto';
import { Readable } from 'stream';
import type { BodySource } from './artifactDeploy';
import { getCollection, isMongoMode } from '../../data/db/index';
import { flowRepository, workerJobRepository } from '../../data/repositories';

// Content-addressed artifact store. A flow's file attachments used to be inlined
// (base64) into every worker_job — one full copy per dispatched node, never
// reclaimed. Here each distinct artifact body is stored ONCE under its sha256;
// worker_jobs carry only refs. Dedups across nodes in a run, across runs and
// across flows with identical content. Bytes are kept as a Buffer on Mongo
// (BinData — no base64 inflation) and as base64 on NeDB (which can't round-trip
// a Buffer cleanly). GC reclaims blobs no live flow/job/commit references.
//
// An artifact `name` is a relative path ("lib/util.js", "node_modules/x/i.js"):
// a folder is just the set of entries sharing a prefix. Every file keeps its own
// sha256, so an unchanged file inside a re-uploaded folder costs nothing, and a
// node_modules tree shared by several flows is stored once.

export interface ArtifactRef { name: string; sha: string; size?: number; }
export interface ArtifactInput { name: string; data: string; } // data = base64
// Either a content-addressed ref or a legacy inline body.
export interface ArtifactEntry { name: string; sha?: string; data?: string; size?: number; }

// MongoDB caps a single BSON document at 16 MB, so a large artifact can't live in
// one blob doc (insert throws "offset is out of bounds"). Split bodies over this
// threshold into chunk docs in artifact_chunks and keep a manifest in
// artifact_blobs. 8 MB raw → ~8 MB BinData, comfortably under the 16 MB cap.
const CHUNK_BYTES = 8 * 1024 * 1024;

// $in queries are batched so a 20k-file folder never builds one giant query.
const IN_BATCH = 1000;

export const SHA256_RE = /^[a-f0-9]{64}$/;

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// The sha git gives this body as a blob object. Stored next to the sha256 so a
// commit can reference the artifact in its tree without reloading the bytes.
export function gitBlobSha(buf: Buffer): string {
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

// Normalise a stored data field (native Buffer, Mongo Binary {buffer}, or NeDB
// base64 string) to a Buffer.
function toBuffer(data: any): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data && typeof data === 'object' && typeof data.buffer !== 'undefined') return Buffer.from(data.buffer);
  return Buffer.from(String(data), 'base64');
}

function chunked<T>(items: T[], size = IN_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// Bodies being written, by sha: a second writer of the same body waits for the
// first, and GC leaves their chunks alone.
const writing = new Map<string, Promise<unknown>>();
async function exclusive<T>(sha: string, fn: () => Promise<T>): Promise<T> {
  while (writing.has(sha)) await writing.get(sha)!.catch(() => {});
  const run = fn();
  writing.set(sha, run);
  try { return await run; } finally { writing.delete(sha); }
}

// Store a body as it is read, holding one chunk in memory. `sha` and `size` are
// those announced by the sender: anything else is refused and leaves no trace.
export async function putArtifactStream(body: AsyncIterable<Buffer>, sha: string, size: number): Promise<void> {
  await exclusive(sha, async () => {
    const col = getCollection('artifact_blobs');
    if (await col.findOne({ _id: sha })) return;
    const chunkCol = getCollection('artifact_chunks');
    const enc = (b: Buffer) => (isMongoMode() ? b : b.toString('base64'));
    const createdAt = new Date().toISOString();
    const hash = crypto.createHash('sha256');
    const gitHash = crypto.createHash('sha1').update(`blob ${size}\0`);
    let parts: Buffer[] = [], held = 0, total = 0, chunks = 0;
    const flush = async (all: boolean) => {
      while (held >= CHUNK_BYTES || (all && held)) {
        const buf = Buffer.concat(parts);
        await chunkCol.insert({ _id: `${sha}:${chunks}`, sha, idx: chunks, data: enc(Buffer.from(buf.subarray(0, CHUNK_BYTES))), createdAt });
        chunks++;
        parts = buf.length > CHUNK_BYTES ? [buf.subarray(CHUNK_BYTES)] : [];
        held = Math.max(0, buf.length - CHUNK_BYTES);
      }
    };
    await chunkCol.remove({ sha }, { multi: true }); // left by an interrupted write
    try {
      for await (const part of body) {
        total += part.length;
        if (total > size) throw new Error('the file changed while it was read');
        hash.update(part); gitHash.update(part);
        parts.push(part); held += part.length;
        if (size > CHUNK_BYTES && held >= CHUNK_BYTES) await flush(false);
      }
      if (total !== size || hash.digest('hex') !== sha) throw new Error('the file changed while it was read');
      const gitSha = gitHash.digest('hex');
      if (size > CHUNK_BYTES) {
        await flush(true);
        await col.insert({ _id: sha, size, chunks, gitSha, createdAt });
      } else {
        await col.insert({ _id: sha, data: enc(Buffer.concat(parts)), size, chunks: 0, gitSha, createdAt });
      }
    } catch (e) {
      await chunkCol.remove({ sha }, { multi: true });
      throw e;
    }
  });
}

// Store one body (idempotent) and return its sha256 + size.
export async function putArtifactBuffer(buf: Buffer): Promise<{ sha: string; size: number }> {
  const sha = sha256(buf);
  return exclusive(sha, () => writeBody(buf, sha));
}

async function writeBody(buf: Buffer, sha: string): Promise<{ sha: string; size: number }> {
  const col = getCollection('artifact_blobs');
  // Immutable + content-addressed: skip if the blob already exists.
  if (await col.findOne({ _id: sha })) return { sha, size: buf.length };
  const enc = (b: Buffer) => (isMongoMode() ? b : b.toString('base64'));
  const createdAt = new Date().toISOString();
  const gitSha = gitBlobSha(buf);
  if (buf.length <= CHUNK_BYTES) {
    // Small: keep the body inline on the manifest (chunks:0).
    await col.insert({ _id: sha, data: enc(buf), size: buf.length, chunks: 0, gitSha, createdAt });
  } else {
    const chunkCol = getCollection('artifact_chunks');
    const n = Math.ceil(buf.length / CHUNK_BYTES);
    for (let i = 0; i < n; i++) {
      const part = Buffer.from(buf.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES));
      // createdAt lets GC skip chunks still mid-write (inserted before manifest).
      await chunkCol.insert({ _id: `${sha}:${i}`, sha, idx: i, data: enc(part), createdAt });
    }
    // Manifest carries no inline data; readers reassemble from chunks.
    await col.insert({ _id: sha, size: buf.length, chunks: n, gitSha, createdAt });
  }
  return { sha, size: buf.length };
}

// Persist each artifact body once and return name->sha refs (order preserved).
export async function putArtifacts(artifacts: ArtifactInput[] | undefined): Promise<ArtifactRef[]> {
  if (!artifacts || !artifacts.length) return [];
  const refs: ArtifactRef[] = [];
  for (const a of artifacts) {
    const { sha, size } = await putArtifactBuffer(Buffer.from(a.data ?? '', 'base64'));
    refs.push({ name: a.name, sha, size });
  }
  return refs;
}

// Normalise a mixed list (refs and/or legacy inline bodies) to refs. Refs pass
// through without touching their bytes; inline bodies are stored first.
export async function toArtifactRefs(entries: ArtifactEntry[] | undefined): Promise<ArtifactRef[]> {
  const out: ArtifactRef[] = [];
  for (const e of entries || []) {
    if (!e || typeof e.name !== 'string') continue;
    if (typeof e.sha === 'string' && SHA256_RE.test(e.sha)) {
      out.push(typeof e.size === 'number' ? { name: e.name, sha: e.sha, size: e.size } : { name: e.name, sha: e.sha });
      continue;
    }
    if (typeof e.data === 'string') {
      const { sha, size } = await putArtifactBuffer(Buffer.from(e.data, 'base64'));
      out.push({ name: e.name, sha, size });
    }
  }
  return out;
}

// Which of these shas are not stored yet. Lets a client skip uploading bodies
// the server already has (same file in another flow, unchanged file in a folder).
export async function findMissingShas(shas: string[]): Promise<string[]> {
  const wanted = [...new Set(shas.filter((s) => typeof s === 'string' && SHA256_RE.test(s)))];
  const have = new Set<string>();
  const col = getCollection('artifact_blobs');
  for (const batch of chunked(wanted)) {
    const rows: any[] = await col.find({ _id: { $in: batch } }, { projection: { _id: 1 } });
    for (const r of rows) have.add(r._id);
  }
  return wanted.filter((s) => !have.has(s));
}

// Resolve name->sha refs back to the inline {name, data(base64)} shape. Only for
// small sets (single-file tools, tests): execution and git no longer need it.
export async function resolveRefs(
  refs: Array<{ name: string; sha?: string; data?: string }> | undefined,
): Promise<Array<{ name: string; data: string }>> {
  if (!refs || !refs.length) return [];
  const out: Array<{ name: string; data: string }> = [];
  for (const r of refs) {
    if (!r || typeof r.name !== 'string') continue;
    // Tolerate legacy inline artifacts (carry their own base64 data) so a
    // half-migrated flow still resolves.
    if (typeof r.data === 'string' && !r.sha) { out.push({ name: r.name, data: r.data }); continue; }
    if (!r.sha) continue;
    const data = await getArtifactBase64(r.sha);
    if (data == null) { console.warn(`[artifact] blob ${r.sha} (${r.name}) missing`); continue; }
    out.push({ name: r.name, data });
  }
  return out;
}

// One artifact body as a Buffer, or null when the sha is unknown.
export async function getArtifactBuffer(sha: string): Promise<Buffer | null> {
  const doc = await getCollection('artifact_blobs').findOne({ _id: sha });
  if (!doc) return null;
  // Inline (small / legacy single-doc) body.
  if (doc.data !== undefined && doc.data !== null) return toBuffer(doc.data);
  // Chunked: reassemble in order.
  const n = doc.chunks || 0;
  if (!n) return null;
  const chunkCol = getCollection('artifact_chunks');
  const parts: Buffer[] = [];
  for (let i = 0; i < n; i++) {
    const c = await chunkCol.findOne({ _id: `${sha}:${i}` });
    if (!c) { console.warn(`[artifact] blob ${sha} missing chunk ${i}/${n}`); return null; }
    parts.push(toBuffer(c.data));
  }
  return Buffer.concat(parts);
}

// Return one artifact body as base64 (the wire format the worker decodes), or
// null when the sha is unknown.
export async function getArtifactBase64(sha: string): Promise<string | null> {
  const buf = await getArtifactBuffer(sha);
  return buf ? buf.toString('base64') : null;
}

// Byte length of a stored artifact (manifest `size`), or null if unknown.
export async function getArtifactSize(sha: string): Promise<number | null> {
  const doc = await getCollection('artifact_blobs').findOne({ _id: sha });
  if (!doc) return null;
  if (typeof doc.size === 'number') return doc.size;
  return doc.data != null ? toBuffer(doc.data).length : 0;
}

// Stream an artifact body one chunk (Buffer) at a time — never materializes the
// whole file in memory. Backs the streamed download endpoint.
export async function* artifactChunks(sha: string): AsyncGenerator<Buffer, void, unknown> {
  const doc = await getCollection('artifact_blobs').findOne({ _id: sha });
  if (!doc) return;
  if (doc.data !== undefined && doc.data !== null) { yield toBuffer(doc.data); return; }
  const n = doc.chunks || 0;
  const chunkCol = getCollection('artifact_chunks');
  for (let i = 0; i < n; i++) {
    const c = await chunkCol.findOne({ _id: `${sha}:${i}` });
    if (!c) { console.warn(`[artifact] blob ${sha} missing chunk ${i}/${n}`); return; }
    yield toBuffer(c.data);
  }
}

// Feeds artifactDeploy from this store: small bodies as buffers, large (chunked)
// ones streamed so they are never held whole in memory.
export const serverBodySource: BodySource = async (needs, sink) => {
  for (const n of needs) {
    const size = typeof n.size === 'number' ? n.size : await getArtifactSize(n.sha);
    if (size == null) continue;
    if (size > CHUNK_BYTES) {
      await sink.stream(n.sha, Readable.from(artifactChunks(n.sha)));
    } else {
      const buf = await getArtifactBuffer(n.sha);
      if (buf) await sink.buffer(n.sha, buf);
    }
  }
};

// sha256 -> git blob sha for each artifact. Blobs stored before gitSha existed
// are backfilled once (bytes read a single time, then never again).
export async function getGitShas(shas: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const col = getCollection('artifact_blobs');
  const wanted = [...new Set(shas)];
  for (const batch of chunked(wanted)) {
    const rows: any[] = await col.find({ _id: { $in: batch } }, { projection: { _id: 1, gitSha: 1 } });
    for (const r of rows) if (typeof r.gitSha === 'string') out.set(r._id, r.gitSha);
  }
  for (const sha of wanted) {
    if (out.has(sha)) continue;
    const buf = await getArtifactBuffer(sha);
    if (!buf) continue;
    const gitSha = gitBlobSha(buf);
    await col.update({ _id: sha }, { $set: { gitSha } });
    out.set(sha, gitSha);
  }
  return out;
}

// git blob sha -> sha256 for artifacts already in the store (reverse of above).
export async function shasForGitShas(gitShas: string[]): Promise<Map<string, { sha: string; size?: number }>> {
  const out = new Map<string, { sha: string; size?: number }>();
  const col = getCollection('artifact_blobs');
  for (const batch of chunked([...new Set(gitShas)])) {
    const rows: any[] = await col.find({ gitSha: { $in: batch } }, { projection: { _id: 1, gitSha: 1, size: 1 } });
    for (const r of rows) out.set(r.gitSha, { sha: r._id, size: r.size });
  }
  return out;
}

/* ─── Artifact manifests ─────────────────────────────────────────────────────
 * A worker_job used to embed its full artifact ref list. With a node_modules
 * folder that is thousands of refs copied into every dispatched node. Instead
 * the list is stored once, content-addressed by the hash of its canonical form,
 * and jobs carry only that id. The worker fetches a manifest once and caches it.
 */

function canonicalManifest(entries: ArtifactRef[]): ArtifactRef[] {
  const byName = new Map<string, ArtifactRef>();
  for (const e of entries) byName.set(e.name, { name: e.name, sha: e.sha, ...(typeof e.size === 'number' ? { size: e.size } : {}) });
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export async function putArtifactManifest(entries: ArtifactRef[]): Promise<string> {
  const canon = canonicalManifest(entries);
  const json = JSON.stringify(canon);
  const id = sha256(Buffer.from(json, 'utf8'));
  const col = getCollection('artifact_manifests');
  if (!(await col.findOne({ _id: id }))) {
    // Stored as a JSON string: NeDB rejects '.' in keys and a list of objects
    // is fine either way, but a single string field keeps the doc compact.
    await col.insert({ _id: id, entries: json, count: canon.length, createdAt: new Date().toISOString() });
  }
  return id;
}

export async function getArtifactManifest(id: string): Promise<ArtifactRef[] | null> {
  const doc = await getCollection('artifact_manifests').findOne({ _id: id });
  if (!doc) return null;
  try { return JSON.parse(doc.entries); } catch { return null; }
}

/* ─── Pack wire format ───────────────────────────────────────────────────────
 * Many small files (node_modules) in one HTTP body instead of one request each:
 *   repeat { 64 ascii hex sha256 | 8-byte big-endian length | <length> bytes }
 */
export const PACK_HEADER_BYTES = 72;

export function packHeader(sha: string, length: number): Buffer {
  const h = Buffer.alloc(PACK_HEADER_BYTES);
  h.write(sha, 0, 64, 'ascii');
  h.writeBigUInt64BE(BigInt(length), 64);
  return h;
}

export function* parsePack(buf: Buffer): Generator<{ sha: string; data: Buffer }> {
  let off = 0;
  while (off < buf.length) {
    if (off + PACK_HEADER_BYTES > buf.length) throw new Error('truncated pack header');
    const sha = buf.toString('ascii', off, off + 64);
    const len = Number(buf.readBigUInt64BE(off + 64));
    off += PACK_HEADER_BYTES;
    if (!SHA256_RE.test(sha)) throw new Error('invalid sha in pack');
    if (off + len > buf.length) throw new Error(`truncated pack body for ${sha}`);
    yield { sha, data: buf.subarray(off, off + len) };
    off += len;
  }
}

// Store every body of a pack, verifying each against its declared sha256.
export async function putArtifactPack(buf: Buffer): Promise<number> {
  let n = 0;
  for (const { sha, data } of parsePack(buf)) {
    const stored = await putArtifactBuffer(Buffer.from(data));
    if (stored.sha !== sha) throw new Error(`sha mismatch: declared ${sha}, got ${stored.sha}`);
    n++;
  }
  return n;
}

// Freshness window (ms): blobs/chunks younger than this are never reclaimed, so
// GC can't race an in-flight upload (chunks written before their manifest, or a
// blob written before its referencing worker_job). Override via env.
export const ARTIFACT_GC_MIN_AGE_MS = parseInt(process.env.ARTIFACT_GC_MIN_AGE_MS || '600000', 10);

// Delete blobs not referenced by any worker_job, flow, or git pointer. Cheap-ish:
// build the referenced set, then remove the complement. Called by the periodic
// sweep after stale worker_jobs are pruned. `minAgeMs` skips freshly-written
// blobs so we never reclaim one mid-write.
export async function gcArtifacts(minAgeMs = ARTIFACT_GC_MIN_AGE_MS): Promise<number> {
  const blobsCol = getCollection('artifact_blobs');
  const manifestCol = getCollection('artifact_manifests');
  const jobsCol = workerJobRepository;
  const cutoff = Date.now() - minAgeMs;
  const blobs: any[] = await blobsCol.find({}, { projection: { _id: 1, createdAt: 1 } });
  const jobs: any[] = await jobsCol.find({}, { projection: { artifacts: 1, artifactManifest: 1 } });
  const referenced = new Set<string>();
  const liveManifests = new Set<string>();
  for (const j of jobs) {
    for (const ref of j.artifacts || []) {
      if (ref && typeof ref.sha === 'string') referenced.add(ref.sha);
    }
    if (typeof j.artifactManifest === 'string') liveManifests.add(j.artifactManifest);
  }
  // Manifests: keep those a live job points at (and their blobs); drop the rest
  // once they are past the freshness window.
  const manifests: any[] = await manifestCol.find({}, { projection: { _id: 1, createdAt: 1 } });
  for (const m of manifests) {
    const fresh = m.createdAt && new Date(m.createdAt).getTime() > cutoff;
    if (liveManifests.has(m._id) || fresh) {
      for (const e of (await getArtifactManifest(m._id)) || []) referenced.add(e.sha);
    } else {
      await manifestCol.remove({ _id: m._id });
    }
  }
  // Flows now reference artifact blobs by sha too (flow.artifacts = [{name,sha}]).
  // Without this scan the janitor would reclaim every flow's artifacts.
  const flows: any[] = await flowRepository.find({}, { projection: { artifacts: 1 } });
  for (const f of flows) {
    for (const ref of f.artifacts || []) {
      if (ref && typeof ref.sha === 'string') referenced.add(ref.sha);
    }
  }
  // Files saved with an execution (see executionOutputs.ts).
  for (const o of await getCollection('execution_outputs').find({})) {
    for (const f of o.files || []) referenced.add(f.sha);
  }
  // Git stores artifacts as pointers (sha256) rather than duplicating the bytes,
  // so any commit's pointer — including historical commits whose flow doc no
  // longer lists the artifact — keeps its blob alive.
  const { collectArtifactPointerShas } = await import('../../infra/git/gitStore');
  for (const sha of await collectArtifactPointerShas()) referenced.add(sha);
  const chunkCol = getCollection('artifact_chunks');
  let removed = 0;
  for (const b of blobs) {
    if (referenced.has(b._id)) continue;
    if (b.createdAt && new Date(b.createdAt).getTime() > cutoff) continue; // too fresh
    await blobsCol.remove({ _id: b._id });
    await chunkCol.remove({ sha: b._id }, { multi: true }); // reclaim any chunks
    removed++;
  }

  // Dangling-chunk sweep: chunks whose manifest no longer exists (crashed/partial
  // write, or a manifest deleted without its chunks). Skip chunks younger than the
  // cutoff so an in-flight upload (chunks inserted before its manifest) is safe.
  const liveShas = new Set<string>((await blobsCol.find({}, { projection: { _id: 1 } })).map((b: any) => b._id));
  const chunks: any[] = await chunkCol.find({}, { projection: { _id: 1, sha: 1, createdAt: 1 } });
  for (const c of chunks) {
    if (liveShas.has(c.sha) || writing.has(c.sha)) continue;
    if (c.createdAt && new Date(c.createdAt).getTime() > cutoff) continue; // mid-upload
    await chunkCol.remove({ _id: c._id });
  }
  return removed;
}
