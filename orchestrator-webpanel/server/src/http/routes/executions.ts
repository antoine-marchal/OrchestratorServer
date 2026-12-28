import { Router, Response } from 'express';
import type { Request } from '../request';
import { executionRepository, flowRepository } from '../../data/repositories';
import { jobs, jobLogBuffers, terminateJobAndChildren, executionSSEListeners, executionNodeStatuses } from '../../domain/execution/nodeExecutor';
import { loadExecutionLogs, deleteExecutionLogs } from '../../domain/execution/executionLogs';
import { deleteOutputs, getOutputs, removeOutputs } from '../../domain/execution/executionOutputs';
import { BadExecutionQuery, executionCounts, executionListQuery } from '../../domain/execution/executionQueries';
import { artifactChunks } from '../../domain/execution/artifactStore';
import { zipArchive, ZIP_MAX_BYTES, ZIP_MAX_FILES } from '../../domain/execution/zipStream';
import { flowFieldsAtCommit } from '../../infra/git/flowCommit';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';

const router = Router();

// Heavy fields kept out of list responses — reconstructed/fetched only when a
// single execution's detail is opened. Keeps the list payload to metadata.
const LIST_PROJECTION = { logs: 0, nodes: 0, edges: 0, nodeStatuses: 0 } as const;

// Fill an execution doc with the fields a detail view needs: logs (from the
// separate store or the live in-memory buffer) and the node/edge graph
// (reconstructed from the pinned git commit when not inlined).
export async function hydrateExecution(exec: any): Promise<any> {
  if (!Array.isArray(exec.logs) || exec.logs.length === 0) {
    // A run can be marked as ended (killed, or by GET /:id) before the executor has
    // stored its logs. The buffer outlives that moment: use it until they are there.
    const live = (exec.jobId && jobLogBuffers.get(exec.jobId)) || [];
    const stored = exec.status === 'RUNNING' && live.length ? [] : await loadExecutionLogs(exec._id);
    exec.logs = stored.length ? stored : live;
  }
  if ((!Array.isArray(exec.nodes) || !exec.nodes.length) && exec.flowCommit) {
    try {
      const fields = await flowFieldsAtCommit(exec.flowId, exec.flowCommit);
      exec.nodes = fields.nodes;
      exec.edges = fields.edges;
    } catch { /* commit gone / git-less flow — leave undefined, client falls back to flow def */ }
  }
  return exec;
}

router.get('/', async (req: Request, res: Response) => {
  try {
    const col = executionRepository;
    const query = executionListQuery(req.query);

    const limit = Math.min(parseInt((req.query.limit as string) || '50', 10) || 50, 500);
    const offset = Math.max(parseInt((req.query.offset as string) || '0', 10) || 0, 0);

    // DB-level sort + skip + limit — uses the (flowId, startTime) index on
    // Mongo. NeDB still scans but at least doesn't materialise every doc
    // through this Node process before slicing.
    // List is metadata-only — logs/nodes/edges/nodeStatuses are excluded (see
    // LIST_PROJECTION) and fetched lazily by GET /:id when an execution opens.
    const [page, total] = await Promise.all([
      col.find(query, { sort: { startTime: -1 }, skip: offset, limit, projection: LIST_PROJECTION }),
      col.count(query),
    ]);

    res.json({ executions: page, total });
  } catch (err: any) {
    if (err instanceof BadExecutionQuery) return res.status(400).json({ error: { code: 'BAD_REQUEST', message: err.message } }) as any;
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// Exact counts per status: the client only holds the pages it has loaded.
// Declared before /:id, which would otherwise take "stats" for an execution id.
router.get('/stats', async (req: Request, res: Response) => {
  try {
    res.json(await executionCounts(req.query.flowId as string | undefined));
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// Bulk clear (all executions, or all for one flow). Destructive and global —
// admins only. Operators/viewers must delete executions individually via
// DELETE /:id (operators only their own).
router.delete('/', async (req: Request, res: Response) => {
  try {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only admins can clear execution history' } }) as any;
    }
    const execsCol = executionRepository;
    const flowsCol = flowRepository;
    const flowId = req.query.flowId ? String(req.query.flowId) : null;

    const query = flowId ? { flowId } : {};
    const toDelete = await execsCol.find(query, { projection: { jobId: 1 } });

    for (const exec of toDelete) {
      if (exec.jobId) jobLogBuffers.delete(exec.jobId);
    }

    const removed = await execsCol.remove(query, { multi: true });
    await deleteExecutionLogs(toDelete.map((e: any) => e._id));
    await deleteOutputs(toDelete.map((e: any) => e._id));

    if (flowId) {
      await flowsCol.update({ _id: flowId }, { $set: { lastExecution: null } });
    } else {
      await flowsCol.update({}, { $set: { lastExecution: null } }, { multi: true });
    }

    res.json({ deleted: removed });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// Bulk delete an explicit list of executions — what the UI's "Clear filtered"
// sends (the ids currently shown under the active filters). Same per-row rules
// as DELETE /:id: admins any, operators only their own, never a RUNNING one.
// Rows that fail a rule are skipped and reported, not fatal.
const BULK_DELETE_MAX = 1000;
router.post('/bulk-delete', async (req: Request, res: Response) => {
  try {
    const ids: unknown = req.body?.ids;
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) {
      return res.status(400).json({ error: { code: 'BAD_REQUEST', message: '"ids" must be an array of strings' } }) as any;
    }
    const unique = [...new Set(ids as string[])];
    if (unique.length > BULK_DELETE_MAX) {
      return res.status(400).json({ error: { code: 'BAD_REQUEST', message: `At most ${BULK_DELETE_MAX} ids per request` } }) as any;
    }
    const role = req.user?.role;
    const isAdmin = role === 'admin';
    const login = req.user?.login;
    if (!isAdmin && role !== 'operator') {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You cannot delete executions' } }) as any;
    }

    const execsCol = executionRepository;
    const flowsCol = flowRepository;
    const found: any[] = unique.length
      ? await execsCol.find({ _id: { $in: unique } }, { projection: { _id: 1, flowId: 1, jobId: 1, status: 1, triggeredUser: 1 } })
      : [];
    const skipped = { running: 0, forbidden: 0, notFound: unique.length - found.length };
    const toDelete: any[] = [];
    for (const exec of found) {
      if (exec.status === 'RUNNING') { skipped.running++; continue; }
      if (!isAdmin && !(login && exec.triggeredUser === login)) { skipped.forbidden++; continue; }
      toDelete.push(exec);
    }

    const deletedIds = toDelete.map((e) => e._id);
    if (deletedIds.length) {
      for (const exec of toDelete) if (exec.jobId) jobLogBuffers.delete(exec.jobId);
      await execsCol.remove({ _id: { $in: deletedIds } }, { multi: true });
      await deleteExecutionLogs(deletedIds);
      await deleteOutputs(deletedIds);

      // Repoint each affected flow's lastExecution when it referenced a deleted row.
      const deletedSet = new Set(deletedIds);
      const flowIds = [...new Set(toDelete.map((e) => e.flowId).filter(Boolean))];
      for (const flowId of flowIds) {
        const flow = await flowsCol.findOne({ _id: flowId });
        if (!flow?.lastExecution || !deletedSet.has(flow.lastExecution.id)) continue;
        const [latest] = await execsCol.find({ flowId }, { sort: { startTime: -1 }, limit: 1 });
        const lastExecution = latest
          ? { id: latest._id, status: latest.status, startTime: latest.startTime, endTime: latest.endTime, duration: latest.duration }
          : null;
        await flowsCol.update({ _id: flowId }, { $set: { lastExecution } });
      }
    }

    res.json({ deleted: deletedIds.length, deletedIds, skipped });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// Delete a single execution. Admins may delete any; operators may delete only
// executions they themselves triggered (exec.triggeredUser === their login);
// viewers may delete none. Cron/api/event runs have triggeredUser=null, so only
// an admin can remove those.
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const execsCol = executionRepository;
    const flowsCol = flowRepository;
    const exec = await execsCol.findOne({ _id: req.params.id });
    if (!exec) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Execution not found' } }) as any;

    const role = req.user?.role;
    const isAdmin = role === 'admin';
    const isAuthor = !!req.user?.login && exec.triggeredUser === req.user.login;
    if (!isAdmin && !(role === 'operator' && isAuthor)) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You can only delete executions you triggered' } }) as any;
    }

    // Don't yank a running execution out from under the executor — kill first.
    if (exec.status === 'RUNNING') {
      return res.status(409).json({ error: { code: 'CONFLICT', message: 'Cannot delete a running execution — kill it first' } }) as any;
    }

    if (exec.jobId) jobLogBuffers.delete(exec.jobId);
    await execsCol.remove({ _id: exec._id });
    await deleteExecutionLogs([exec._id]);
    await deleteOutputs([exec._id]);

    // If the flow's lastExecution pointer referenced this row, repoint it to the
    // most recent surviving execution for that flow (or null when none remain).
    const flow = await flowsCol.findOne({ _id: exec.flowId });
    if (flow && flow.lastExecution && flow.lastExecution.id === exec._id) {
      const [latest] = await execsCol.find({ flowId: exec.flowId }, { sort: { startTime: -1 }, limit: 1 });
      const lastExecution = latest
        ? { id: latest._id, status: latest.status, startTime: latest.startTime, endTime: latest.endTime, duration: latest.duration }
        : null;
      await flowsCol.update({ _id: exec.flowId }, { $set: { lastExecution } });
    }

    res.json({ deleted: 1 });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

/* ─── output artifacts ───────────────────────────────────────────────────── */

router.get('/:id/outputs', async (req: Request, res: Response) => {
  try {
    if (!await executionRepository.findOne({ _id: req.params.id })) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Execution not found' } }) as any;
    res.json({ files: await getOutputs(req.params.id) });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

const sendFile = async (res: Response, name: string, type: string, body: AsyncIterable<Buffer>, size?: number) => {
  res.setHeader('Content-Type', type);
  if (size !== undefined) res.setHeader('Content-Length', String(size));
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  // Ends quietly when the browser leaves; a failure cuts the download short.
  await pipeline(Readable.from(body), res).catch((e: any) => { if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.warn(`[outputs] download of ${name} failed: ${e.message}`); });
};

// One file, by path.
router.get('/:id/outputs/raw', async (req: Request, res: Response) => {
  try {
    const file = (await getOutputs(req.params.id)).find(f => f.name === req.query.path);
    if (!file) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'File not found' } }) as any;
    await sendFile(res, file.name.split('/').pop()!, 'application/octet-stream', artifactChunks(file.sha), file.size);
  } catch (err: any) {
    if (!res.headersSent) res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// Everything, or one folder (?folder=), as a ZIP.
router.get('/:id/outputs/archive', async (req: Request, res: Response) => {
  try {
    const folder = typeof req.query.folder === 'string' ? req.query.folder : '';
    const files = (await getOutputs(req.params.id)).filter(f => !folder || f.name.startsWith(`${folder}/`));
    if (!files.length) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No output file' } }) as any;
    if (files.length > ZIP_MAX_FILES || files.reduce((n, f) => n + f.size, 0) > ZIP_MAX_BYTES) {
      return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Too large for one archive: download a folder or single files' } }) as any;
    }
    const name = `${folder.split('/').pop() || `outputs-${req.params.id}`}.zip`;
    await sendFile(res, name, 'application/zip', zipArchive(files.map(f => ({ name: f.name, size: f.size, body: () => artifactChunks(f.sha) }))));
  } catch (err: any) {
    if (!res.headersSent) res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// Delete output files, keeping the execution: { names, folders } or { all: true }.
// Same rule as deleting the execution.
router.post('/:id/outputs/delete', async (req: Request, res: Response) => {
  try {
    const exec = await executionRepository.findOne({ _id: req.params.id });
    if (!exec) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Execution not found' } }) as any;
    const isAuthor = !!req.user?.login && exec.triggeredUser === req.user.login;
    if (req.user?.role !== 'admin' && !(req.user?.role === 'operator' && isAuthor)) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You can only delete the files of executions you triggered' } }) as any;
    }
    if (exec.status === 'RUNNING') return res.status(409).json({ error: { code: 'CONFLICT', message: 'This execution is still running' } }) as any;
    const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [];
    const names = req.body?.all === true ? (await getOutputs(exec._id)).map(f => f.name) : strings(req.body?.names);
    res.json({ files: await removeOutputs(exec._id, names, strings(req.body?.folders)) });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.get('/:id', async (req: Request, res: Response) => {
  try {
    const execsCol = executionRepository;
    const flowsCol = flowRepository;
    let exec = await execsCol.findOne({ _id: req.params.id });
    if (!exec) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Execution not found' } }) as any;

    if (exec.status === 'RUNNING' && exec.jobId) {
      const j = jobs.get(exec.jobId);
      if (j) {
        exec.logs = jobLogBuffers.get(exec.jobId) || [];
        if (['completed', 'failed', 'stopped'].includes(j.status)) {
          const endTime = new Date().toISOString();
          const status = j.status === 'completed' ? 'SUCCESS' : j.status === 'stopped' ? 'KILLED' : 'FAILED';
          const updates = { status, endTime, duration: new Date(endTime).getTime() - new Date(exec.startTime).getTime(), output: j.output, error: j.error };
          await execsCol.update({ _id: req.params.id }, { $set: updates });
          exec = { ...exec, ...updates };
          await flowsCol.update({ _id: exec.flowId }, { $set: { lastExecution: { id: exec._id, status, startTime: exec.startTime, endTime, duration: updates.duration } } });
        }
      } else {
        // No in-memory job — server restarted while it was running, or the
        // job record was already drained. Reconcile to FAILED so the UI
        // stops polling instead of spinning forever.
        const endTime = new Date().toISOString();
        const duration = new Date(endTime).getTime() - new Date(exec.startTime).getTime();
        const updates = { status: 'FAILED', endTime, duration, error: 'Execution lost: server restarted while running' };
        await execsCol.update({ _id: req.params.id }, { $set: updates });
        exec = { ...exec, ...updates };
        await flowsCol.update({ _id: exec.flowId }, { $set: { lastExecution: { id: exec._id, status: 'FAILED', startTime: exec.startTime, endTime, duration } } });
      }
    }
    res.json(await hydrateExecution(exec));
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const col = executionRepository;
    const exec = await col.findOne({ _id: req.params.id });
    if (!exec) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Execution not found' } }) as any;

    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'displayName')) {
      const displayName = String(req.body.displayName || '').trim();
      if (displayName) {
        await col.update({ _id: req.params.id }, { $set: { displayName: displayName.slice(0, 160) } });
      } else {
        await col.update({ _id: req.params.id }, { $unset: { displayName: true } });
      }
    }

    res.json(await col.findOne({ _id: req.params.id }));
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

router.post('/:id/kill', async (req: Request, res: Response) => {
  try {
    const execsCol = executionRepository;
    const flowsCol = flowRepository;
    const exec = await execsCol.findOne({ _id: req.params.id });
    if (!exec) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Execution not found' } }) as any;
    if (exec.status !== 'RUNNING') return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Execution is not running' } }) as any;

    if (exec.jobId) {
      const j = jobs.get(exec.jobId);
      if (j) { j.stopRequested = true; terminateJobAndChildren(exec.jobId); }
    }

    const endTime = new Date().toISOString();
    const duration = new Date(endTime).getTime() - new Date(exec.startTime).getTime();
    await execsCol.update({ _id: req.params.id }, { $set: { status: 'KILLED', endTime, duration } });
    await flowsCol.update({ _id: exec.flowId }, { $set: { lastExecution: { id: exec._id, status: 'KILLED', startTime: exec.startTime, endTime, duration } } });

    res.json({ message: 'Execution killed', execution: await execsCol.findOne({ _id: req.params.id }) });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  }
});

// SSE stream for per-node execution status.
// The executor emits on jobId (see flowExecutor.ts emitNodeStatus calls), so register
// the listener under both execId and the exec's jobId so events reach the browser.
// On connect, replay every node's last known status — first from the in-memory
// buffer (live or recently-completed runs), then from the persisted execution
// record (older runs). This is what lets the user flip between executions
// without losing the overlay state.
router.get('/:id/stream', async (req: Request, res: Response) => {
  const execId = req.params.id;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let jobId: string | null = null;
  let persistedStatuses: Record<string, any> | null = null;
  try {
    const exec = await executionRepository.findOne({ _id: execId });
    jobId = exec?.jobId || null;
    if (exec && exec.nodeStatuses && typeof exec.nodeStatuses === 'object') {
      persistedStatuses = exec.nodeStatuses;
    }
  } catch { /* exec lookup non-fatal */ }

  // Prefer the in-memory buffer (latest truth) over the DB snapshot.
  const liveStatuses = executionNodeStatuses.get(execId)
    ?? (jobId ? executionNodeStatuses.get(jobId) : undefined)
    ?? persistedStatuses;
  if (liveStatuses) {
    for (const payload of Object.values(liveStatuses)) {
      try { res.write(`data: ${JSON.stringify(payload)}\n\n`); } catch { /* client gone */ }
    }
  }

  const keys = [execId, ...(jobId ? [jobId] : [])];
  for (const k of keys) {
    if (!executionSSEListeners.has(k)) executionSSEListeners.set(k, new Set());
    executionSSEListeners.get(k)!.add(res);
  }

  // Keep-alive: idle proxies/load balancers drop long-lived SSE connections.
  // A comment frame every 20s keeps the pipe warm without affecting the client.
  const keepAlive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* client gone */ }
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    for (const k of keys) {
      const set = executionSSEListeners.get(k);
      if (set) { set.delete(res); if (!set.size) executionSSEListeners.delete(k); }
    }
  });
});

export default router;
