import { beforeAll, describe, expect, it } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';

process.env.ORCHESTRATOR_WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-endlogs-'));
delete process.env.MONGO_URI;

import { connectDB } from '../src/data/db/index';
import { jobLogBuffers } from '../src/domain/execution/nodeExecutor';
import { saveExecutionLogs } from '../src/domain/execution/executionLogs';
import { hydrateExecution } from '../src/http/routes/executions';

const line = (message: string) => ({ type: 'log', message, nodeId: 'n', timestamp: 1 }) as any;
const messages = async (exec: any) => (await hydrateExecution(exec)).logs.map((l: any) => l.message);

beforeAll(async () => { await connectDB(); });

describe('logs of a run that has just ended', () => {
  it('come from memory until they are stored, then from the store', async () => {
    jobLogBuffers.set('job1', [line('one'), line('two')]);
    expect(await messages({ _id: 'x1', jobId: 'job1', status: 'FAILED' })).toEqual(['one', 'two']);
    expect(await messages({ _id: 'x1', jobId: 'job1', status: 'KILLED' })).toEqual(['one', 'two']);
    await saveExecutionLogs('x1', [line('one'), line('two'), line('three')]);
    expect(await messages({ _id: 'x1', jobId: 'job1', status: 'FAILED' })).toEqual(['one', 'two', 'three']);
    jobLogBuffers.delete('job1');
    expect(await messages({ _id: 'x1', jobId: 'job1', status: 'FAILED' })).toHaveLength(3);
  });

  it('are the live ones while it runs, and none when it wrote none', async () => {
    jobLogBuffers.set('job2', [line('so far')]);
    expect(await messages({ _id: 'x2', jobId: 'job2', status: 'RUNNING' })).toEqual(['so far']);
    expect(await messages({ _id: 'x3', jobId: 'gone', status: 'SUCCESS' })).toEqual([]);
  });
});
