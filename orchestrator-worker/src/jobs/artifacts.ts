// Per-flow-execution artifact lifecycle on the worker. A flow's many per-node
// jobs share one artifact set; we deploy it once per execution (file by file,
// skipping every file already in place — see artifactDeploy.ts), reuse it across
// the execution's nodes, then release it a grace window after the last node
// finishes. Files shared with another running execution, or kept by
// ORCHESTRATOR_KEEP_ARTIFACTS=true, stay on disk.
import { http } from '../transport/httpClient';
import { EXECUTION_DIR, ARTIFACT_CLEANUP_DELAY_MS } from '../config';
import { getDeployer, formatDeployStats, type BodySource, type DeployRef } from './artifactDeploy';

type OnLog = (type: 'log' | 'error', message: string) => void;

// Bodies up to this size travel in packs (many per request); larger ones are
// streamed one by one straight to disk.
const PACK_BODY_MAX = 4 * 1024 * 1024;
const PACK_BATCH_FILES = 400;
const PACK_BATCH_BYTES = 16 * 1024 * 1024;
const PACK_HEADER_BYTES = 72;

// Artifact manifests are immutable (content-addressed): cache them by id so a
// flow's nodes fetch the (possibly huge) list once.
const manifestCache = new Map<string, DeployRef[]>();

async function jobArtifactRefs(workerId: string, job: any): Promise<{ refs: DeployRef[]; sig: string }> {
  if (typeof job?.artifactManifest === 'string') {
    const id: string = job.artifactManifest;
    let refs = manifestCache.get(id);
    if (!refs) {
      const res = await http.get(`/api/v1/workers/${workerId}/jobs/${job._id}/artifacts/manifest`, { timeout: 0 });
      refs = Array.isArray(res.data?.entries) ? res.data.entries : [];
      if (manifestCache.size > 20) manifestCache.delete(manifestCache.keys().next().value as string);
      manifestCache.set(id, refs!);
    }
    return { refs: refs!, sig: `manifest:${id}` };
  }
  const refs: DeployRef[] = Array.isArray(job?.artifacts) ? job.artifacts : [];
  // Stable signature of an inline set (by sha, or name + length for legacy bodies).
  const sig = refs.map(r => `${r.name}:${r.sha ?? `inline${r.data ? r.data.length : 0}`}`).sort().join('|');
  return { refs, sig };
}

export function jobHasArtifacts(job: any): boolean {
  return typeof job?.artifactManifest === 'string' || (Array.isArray(job?.artifacts) && job.artifacts.length > 0);
}

function parsePack(buf: Buffer): Array<{ sha: string; data: Buffer }> {
  const out: Array<{ sha: string; data: Buffer }> = [];
  let off = 0;
  while (off + PACK_HEADER_BYTES <= buf.length) {
    const sha = buf.toString('ascii', off, off + 64);
    const len = Number(buf.readBigUInt64BE(off + 64));
    off += PACK_HEADER_BYTES;
    if (off + len > buf.length) break; // truncated — the rest is reported missing
    out.push({ sha, data: buf.subarray(off, off + len) });
    off += len;
  }
  return out;
}

// Fetch bodies from the orchestrator: small ones in packs, large ones streamed.
function orchestratorSource(workerId: string, jobId: string, onLog: OnLog): BodySource {
  return async (needs, sink) => {
    const small = needs.filter(n => typeof n.size === 'number' && n.size <= PACK_BODY_MAX);
    const large = needs.filter(n => !(typeof n.size === 'number' && n.size <= PACK_BODY_MAX));
    if (needs.length > 50) onLog('log', `[worker] downloading ${needs.length} artifact file(s)…`);

    let batch: string[] = [];
    let batchBytes = 0;
    const flush = async () => {
      if (!batch.length) return;
      const res = await http.post(
        `/api/v1/workers/${workerId}/jobs/${jobId}/artifacts/pack`,
        { shas: batch },
        { responseType: 'arraybuffer', timeout: 0, maxContentLength: Infinity },
      );
      for (const { sha, data } of parsePack(Buffer.from(res.data))) await sink.buffer(sha, data);
      batch = []; batchBytes = 0;
    };
    for (const n of small) {
      if (batch.length >= PACK_BATCH_FILES || batchBytes + (n.size || 0) > PACK_BATCH_BYTES) await flush();
      batch.push(n.sha); batchBytes += n.size || 0;
    }
    await flush();

    for (const n of large) {
      // responseType:'stream' — axios never buffers the body; the deployer
      // hashes it while writing and verifies the sha before placing it.
      const res = await http.get(
        `/api/v1/workers/${workerId}/jobs/${jobId}/artifacts/${n.sha}/raw`,
        { responseType: 'stream', maxContentLength: Infinity, maxBodyLength: Infinity, timeout: 0 },
      );
      await sink.stream(n.sha, res.data as NodeJS.ReadableStream);
    }
  };
}

// Per-execution state: the deployed set's signature and how many of the
// execution's nodes are running here right now.
interface ExecArtifactState { sig: string; active: number; cleanupTimer: NodeJS.Timeout | null; }
const execArtifacts = new Map<string, ExecArtifactState>();

// Ensure this execution's artifacts are on disk. Only the first node of an
// execution (or a changed set) deploys; later nodes reuse it.
export async function ensureArtifactsExtracted(workerId: string, job: any, execKey: string, onLog: OnLog): Promise<void> {
  const { refs, sig } = await jobArtifactRefs(workerId, job);
  const existing = execArtifacts.get(execKey);
  if (existing && existing.sig === sig) {
    onLog('log', `[worker] reusing ${refs.length} artifact file(s) already deployed for this execution`);
    return;
  }
  const stats = await getDeployer(EXECUTION_DIR).deploy(refs, execKey, orchestratorSource(workerId, job._id, onLog), (m) => onLog('log', m));
  onLog(stats.failed ? 'error' : 'log', `${formatDeployStats(stats)} in ${EXECUTION_DIR}`);
  execArtifacts.set(execKey, { sig, active: 0, cleanupTimer: existing?.cleanupTimer ?? null });
}

// Mark a node of `execKey` as started — cancels any pending cleanup so a late
// node doesn't run against half-deleted artifacts.
export function markExecNodeStart(execKey: string): void {
  const st = execArtifacts.get(execKey);
  if (!st) return;
  if (st.cleanupTimer) { clearTimeout(st.cleanupTimer); st.cleanupTimer = null; }
  st.active++;
}

// Mark a node finished. When the execution has no more in-flight nodes, arm a
// delayed release of its artifacts (files other executions still use, or all of
// them with ORCHESTRATOR_KEEP_ARTIFACTS=true, stay on disk).
export function markExecNodeEnd(execKey: string): void {
  const st = execArtifacts.get(execKey);
  if (!st) return;
  st.active = Math.max(0, st.active - 1);
  if (st.active > 0) return;
  if (st.cleanupTimer) clearTimeout(st.cleanupTimer);
  st.cleanupTimer = setTimeout(() => {
    const cur = execArtifacts.get(execKey);
    if (!cur || cur.active > 0) return; // a new node arrived during the window
    getDeployer(EXECUTION_DIR).release(execKey);
    execArtifacts.delete(execKey);
  }, ARTIFACT_CLEANUP_DELAY_MS);
  // Don't keep the process alive just for the cleanup timer.
  if (typeof st.cleanupTimer.unref === 'function') st.cleanupTimer.unref();
}
