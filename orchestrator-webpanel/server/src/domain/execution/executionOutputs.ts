// Output artifacts: files of the execution folder saved with an execution.
//
// The flow holds the paths to keep (`flow.outputs`). When a run ends, the files it
// wrote there are stored in the artifact store and listed in `execution_outputs`,
// one document per execution; the execution itself only carries a count and a size.
// The document is written before the bodies, so the artifact GC never sees a body
// nobody refers to.
import fs from 'fs';
import path from 'path';
import { getCollection, isMongoMode } from '../../data/db/index';
import { executionRepository } from '../../data/repositories';
import { emitJobLog, jobLogBuffers } from './nodeExecutor';
import { findMissingShas, putArtifactStream, SHA256_RE } from './artifactStore';
import { describeScan, listFolder, normalizeOutputPattern, scanOutputs, type FolderEntry, type OutputFile } from './outputScan';
import { dispatchToWorker, DISPATCH_TIMEOUT_MS } from '../workers/workerService';

export type { OutputFile } from './outputScan';

export const COLLECT_JOB = 'collect-outputs';
export const BROWSE_JOB = 'browse-files';

const WORK_DIR = process.env.ORCHESTRATOR_WORK_DIR || process.cwd();
const EXECUTION_DIR = process.env.ORCHESTRATOR_EXECUTION_DIR || WORK_DIR;
const positive = (raw: string | undefined, fallback: number) => { const n = Number(raw); return n > 0 ? n : fallback; };
export const OUTPUT_MAX_FILES = positive(process.env.ORCHESTRATOR_OUTPUT_MAX_FILES, 5000);
export const OUTPUT_MAX_BYTES = positive(process.env.ORCHESTRATOR_OUTPUT_MAX_MB, 1024) * 1024 * 1024;
const MAX_PATTERNS = 100;
/** File times follow the system tick, which may lag behind Date.now(). */
export const CLOCK_MARGIN_MS = 30;

/** Our own files, when the execution folder is also the work folder. */
const protectedPaths = () => [...(isMongoMode() ? [] : [path.join(WORK_DIR, 'data')]), path.join(WORK_DIR, 'certs'), path.join(WORK_DIR, 'groovyExec.jar')];

/** The paths of a flow, cleaned. Throws on one that is not usable. */
export function toOutputPatterns(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error('"outputs" must be a list of paths');
  const out = new Set<string>();
  for (const p of raw) {
    const clean = normalizeOutputPattern(p);
    if (!clean) throw new Error(`Invalid output path: ${String(p).slice(0, 100)} (it must be relative to the execution folder)`);
    out.add(clean);
  }
  if (out.size > MAX_PATTERNS) throw new Error(`At most ${MAX_PATTERNS} output paths`);
  return [...out];
}

/* ─── storage ────────────────────────────────────────────────────────────── */

export async function getOutputs(execId: string): Promise<OutputFile[]> {
  const doc = await getCollection('execution_outputs').findOne({ _id: execId });
  return Array.isArray(doc?.files) ? doc.files : [];
}

async function setOutputs(execId: string, files: OutputFile[]): Promise<void> {
  const col = getCollection('execution_outputs');
  if (!files.length) await col.remove({ _id: execId });
  else if (await col.findOne({ _id: execId })) await col.update({ _id: execId }, { $set: { files } });
  else await col.insert({ _id: execId, files, createdAt: new Date().toISOString() });
}

async function summarize(execId: string, files: OutputFile[]): Promise<void> {
  const outputFiles = files.length ? { count: files.length, size: files.reduce((n, f) => n + f.size, 0) } : null;
  await executionRepository.update({ _id: execId }, { $set: { outputFiles } });
}

export async function deleteOutputs(execIds: string[]): Promise<void> {
  if (execIds.length) await getCollection('execution_outputs').remove({ _id: { $in: execIds } }, { multi: true });
}

/** Drop some files (names, or folders with all they hold). The bodies go with the next GC. */
export async function removeOutputs(execId: string, names: string[], folders: string[]): Promise<OutputFile[]> {
  const drop = new Set(names);
  const left = (await getOutputs(execId)).filter(f => !drop.has(f.name) && !folders.some(d => f.name.startsWith(`${d}/`)));
  await setOutputs(execId, left);
  await summarize(execId, left);
  return left;
}

/** List the files about to be stored; answers with the bodies the store lacks. */
export async function declareOutputs(execId: string, raw: unknown): Promise<string[]> {
  if (!Array.isArray(raw)) throw new Error('files must be a list');
  const files: OutputFile[] = raw.map((f: any) => {
    const name = normalizeOutputPattern(f?.name);
    if (!name || !SHA256_RE.test(f?.sha) || !Number.isSafeInteger(f?.size) || f.size < 0) throw new Error(`invalid output file: ${String(f?.name).slice(0, 100)}`);
    return { name, sha: f.sha, size: f.size };
  });
  if (files.length > OUTPUT_MAX_FILES || files.reduce((n, f) => n + f.size, 0) > OUTPUT_MAX_BYTES) throw new Error('over the output size or count limit');
  await setOutputs(execId, files);
  return findMissingShas(files.map(f => f.sha));
}

/** Keep the files whose body did arrive, and publish the count on the execution. */
async function finishOutputs(execId: string): Promise<{ files: OutputFile[]; lost: string[] }> {
  const declared = await getOutputs(execId);
  const missing = new Set(await findMissingShas(declared.map(f => f.sha)));
  const files = declared.filter(f => !missing.has(f.sha));
  if (missing.size) await setOutputs(execId, files);
  await summarize(execId, files);
  return { files, lost: declared.filter(f => missing.has(f.sha)).map(f => f.name) };
}

/* ─── collection ─────────────────────────────────────────────────────────── */

const formatSize = (n: number) => n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;
const isOldWorker = (message: string) => /Unsupported node type/.test(message);

async function collectHere(execId: string, patterns: string[], startedAt: number, log: (type: 'log' | 'error', m: string) => void, stopped: () => boolean): Promise<void> {
  const scan = await scanOutputs({
    root: EXECUTION_DIR, patterns, since: startedAt - CLOCK_MARGIN_MS, maxFiles: OUTPUT_MAX_FILES, maxBytes: OUTPUT_MAX_BYTES, protect: protectedPaths(),
  });
  for (const l of describeScan(scan)) log(l.type, l.message);
  if (!scan.files.length) return;
  const missing = new Set(await declareOutputs(execId, scan.files));
  for (const f of scan.files) {
    if (stopped()) return;
    if (!missing.delete(f.sha)) continue;
    try { await putArtifactStream(fs.createReadStream(f.abs), f.sha, f.size); }
    catch (e: any) { log('error', `[outputs] ${f.name}: ${e.message}`); }
  }
}

/** Save the output files of a run that just ended, on whichever machine it ran. Never throws. */
export async function collectOutputs(o: {
  execId: string; patterns: string[]; startedAt: number; workerId: string | null;
  /** Job whose log receives the messages, and whose stop request ends the collection. */
  jobId: string; stopped: () => boolean;
}): Promise<void> {
  const log = (type: 'log' | 'error', message: string) => emitJobLog(o.jobId, type, message, null, null);
  try {
    if (o.workerId) {
      await dispatchToWorker(o.workerId, { type: COLLECT_JOB, data: { patterns: o.patterns, startedAt: o.startedAt, execId: o.execId } }, o.jobId, '', undefined,
        Math.max(DISPATCH_TIMEOUT_MS, 30 * 60 * 1000));
    } else {
      await collectHere(o.execId, o.patterns, o.startedAt, log, o.stopped);
    }
  } catch (e: any) {
    log('error', `[outputs] ${isOldWorker(e.message) ? 'this worker is too old to save output files: update it' : `collection failed: ${e.message}`}`);
  }
  try {
    const { files, lost } = await finishOutputs(o.execId);
    if (lost.length) log('error', `[outputs] not saved: ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? `… (+${lost.length - 5})` : ''}`);
    if (files.length) {
      log('log', `[outputs] ${files.length} file(s) saved with this execution (${formatSize(files.reduce((n, f) => n + f.size, 0))})`);
      for (const f of files.slice(0, 20)) log('log', `[outputs]   ${f.name} (${formatSize(f.size)})`);
      if (files.length > 20) log('log', `[outputs]   … and ${files.length - 20} more`);
    }
  } catch (e: any) {
    log('error', `[outputs] could not be recorded: ${e.message}`);
  }
}

/** One level of the execution folder of the server or of a worker, for the picker. */
export async function browseExecutionFolder(workerId: string | null, rel: string): Promise<{ entries: FolderEntry[]; more: boolean } | null> {
  if (!workerId) return listFolder(EXECUTION_DIR, rel, protectedPaths());
  const channel = `browse-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    return (await dispatchToWorker(workerId, { type: BROWSE_JOB, data: { path: rel } }, channel, '', undefined, 20_000)).output;
  } catch (e: any) {
    throw new Error(isOldWorker(e.message) ? 'This worker is too old to list its folder: update it, or type the path.'
      : /timed out/.test(e.message) ? 'The worker did not answer (it may be busy). Type the path instead.' : e.message);
  } finally {
    jobLogBuffers.delete(channel);
  }
}
