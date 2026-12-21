// Runs one worker job end-to-end: report running → ensure artifacts → resolve
// secrets → execute the node via its runtime → report completion/failure, with
// logs streamed back to the orchestrator throughout.
import { http } from '../transport/httpClient';
import { WORKER_NAME, EXECUTION_DIR } from '../config';
import { executeNode } from '../runtimes';
import { resolveSecrets } from './secrets';
import { BROWSE_JOB, COLLECT_JOB, browseFiles, collectOutputs } from './outputs';
import { ensureArtifactsExtracted, markExecNodeStart, markExecNodeEnd, jobHasArtifacts } from './artifacts';

// Work on the execution folder rather than a node of a flow.
async function runFolderJob(workerId: string, job: any, onLog: (type: 'log' | 'error', message: string) => Promise<void>): Promise<void> {
  const url = `/api/v1/workers/${workerId}/jobs/${job._id}`;
  // Input artifacts the run changed may be among the files: hold their clean-up.
  markExecNodeStart(job.executionId);
  try {
    await http.post(`${url}/status`, { status: 'running' });
    const output = job.node.type === BROWSE_JOB ? await browseFiles(job) : await collectOutputs(workerId, job, onLog);
    await http.post(`${url}/complete`, { output, variables: {}, status: 'success' });
  } catch (err: any) {
    const error = err.response?.data?.error || err.message;
    await http.post(`${url}/complete`, { status: 'failed', error }).catch(() => {});
    console.error(`[worker] ${job.node.type} failed:`, error);
  } finally {
    markExecNodeEnd(job.executionId);
  }
}

export async function executeJob(workerId: string, job: any): Promise<void> {
  const jobId = job._id;
  // Artifacts are extracted once per flow execution and shared across its nodes
  // (see artifacts.ts). Fall back to the jobId when a job has no executionId so
  // a stray node still gets its own cleanup bucket.
  const execKey: string = job.executionId || jobId;
  const hasArtifacts = jobHasArtifacts(job);
  const onLog = (type: 'log' | 'error', message: string) => {
    return http.post(`/api/v1/workers/${workerId}/jobs/${jobId}/log`, { type, message }).then(() => {}, () => {});
  };
  if (job.node?.type === COLLECT_JOB || job.node?.type === BROWSE_JOB) return runFolderJob(workerId, job, onLog);
  try {
    await http.post(`/api/v1/workers/${workerId}/jobs/${jobId}/status`, { status: 'running' });
    onLog('log', `[worker] running ${job.node?.type ?? 'node'} on "${WORKER_NAME}" (${process.platform}, cwd=${EXECUTION_DIR})`);

    if (hasArtifacts) {
      await ensureArtifactsExtracted(workerId, job, execKey, onLog);
      markExecNodeStart(execKey);
    }

    if (job.node?.data) {
      job.node.data.code = await resolveSecrets(workerId, jobId, job.node.data.code || '', onLog, job.node?.type);
    }
    const result = await executeNode(job.node, onLog);
    await http.post(`/api/v1/workers/${workerId}/jobs/${jobId}/complete`, {
      output: result.output, variables: result.variables, status: 'success',
    });
    console.log(`[worker] Job ${jobId} completed`);
  } catch (err: any) {
    onLog('error', `[worker] ${err.message}`);
    await http.post(`/api/v1/workers/${workerId}/jobs/${jobId}/complete`, {
      status: 'failed', error: err.message,
    }).catch(() => {});
    console.error(`[worker] Job ${jobId} failed:`, err.message);
  } finally {
    if (hasArtifacts) markExecNodeEnd(execKey);
  }
}
