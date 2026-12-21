// Output artifacts, worker side: list the execution folder for the picker, and
// send the files a run wrote to the orchestrator, which stores them with the
// execution. Only bodies it does not hold yet travel.
import fs from 'fs';
import { http } from '../transport/httpClient';
import { EXECUTION_DIR, WORK_DIR } from '../config';
import path from 'path';
import { describeScan, listFolder, scanOutputs, type FoundOutput } from './outputScan';

type OnLog = (type: 'log' | 'error', message: string) => Promise<void>;

export const COLLECT_JOB = 'collect-outputs';
export const BROWSE_JOB = 'browse-files';

const PACK_BODY_MAX = 1024 * 1024;
const PACK_BATCH_BYTES = 8 * 1024 * 1024;
const PACK_BATCH_FILES = 200;
const protect = [path.join(WORK_DIR, 'groovyExec.jar')];
const binary = { headers: { 'Content-Type': 'application/octet-stream' }, timeout: 0, maxBodyLength: Infinity };

export async function browseFiles(job: any): Promise<unknown> {
  return listFolder(EXECUTION_DIR, String(job.node?.data?.path || ''), protect);
}

function packHeader(sha: string, length: number): Buffer {
  const h = Buffer.alloc(72);
  h.write(sha, 0, 64, 'ascii');
  h.writeBigUInt64BE(BigInt(length), 64);
  return h;
}

export async function collectOutputs(workerId: string, job: any, onLog: OnLog): Promise<{ files: number }> {
  const base = `/api/v1/workers/${workerId}/jobs/${job._id}/outputs`;
  // The time spent since the run started comes from the orchestrator: the two
  // clocks may differ, and this job may have waited before starting.
  const asked = Date.now();
  const { data: spec } = await http.post(`${base}/start`);
  const scan = await scanOutputs({
    root: EXECUTION_DIR, patterns: spec.patterns, since: asked - spec.elapsedMs, maxFiles: spec.maxFiles, maxBytes: spec.maxBytes, protect,
  });
  for (const l of describeScan(scan)) await onLog(l.type, l.message);
  if (!scan.files.length) return { files: 0 };

  const { data } = await http.post(`${base}/manifest`, { files: scan.files.map(({ name, sha, size }) => ({ name, sha, size })) }, { timeout: 0 });
  const missing = new Set<string>(data.missing);
  const todo = scan.files.filter(f => missing.delete(f.sha)); // once per body

  let batch: { file: FoundOutput; body: Buffer }[] = [];
  let bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    await http.post(`${base}/pack`, Buffer.concat(batch.flatMap(b => [packHeader(b.file.sha, b.body.length), b.body])), binary);
    batch = []; bytes = 0;
  };
  for (const file of todo) {
    try {
      if (file.size > PACK_BODY_MAX) {
        await http.post(`${base}/blobs/${file.sha}`, fs.createReadStream(file.abs, { end: file.size - 1 }), {
          ...binary, maxRedirects: 0, headers: { ...binary.headers, 'Content-Length': file.size },
        });
        continue;
      }
      batch.push({ file, body: await fs.promises.readFile(file.abs) });
      bytes += file.size;
      if (batch.length >= PACK_BATCH_FILES || bytes >= PACK_BATCH_BYTES) await flush();
    } catch (e: any) {
      if (e.response?.status === 409) throw new Error('execution stopped');
      await onLog('error', `[outputs] ${file.name}: ${e.response?.data?.error || e.message}`);
    }
  }
  await flush();
  return { files: scan.files.length };
}
