import { beforeAll, describe, expect, it } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';

process.env.ORCHESTRATOR_WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-execq-'));
delete process.env.MONGO_URI;

import { connectDB, getCollection } from '../src/data/db/index';
import { BadExecutionQuery, executionCounts, executionListQuery } from '../src/domain/execution/executionQueries';
import { cronsByFlow, serverTimezone } from '../src/domain/scheduleSummary';

const at = (min: number) => new Date(Date.UTC(2026, 0, 1, 0, min)).toISOString();

beforeAll(async () => {
  await connectDB();
  for (const id of ['a', 'b']) await getCollection('flows').insert({ _id: id, name: id });
  // 150 runs of a (every 10th failed), 5 of b, 3 of a deleted flow
  for (let i = 0; i < 150; i++) await getCollection('executions').insert({ _id: `a${i}`, flowId: 'a', status: i % 10 ? 'SUCCESS' : 'FAILED', startTime: at(i) });
  for (let i = 0; i < 5; i++) await getCollection('executions').insert({ _id: `b${i}`, flowId: 'b', status: 'KILLED', startTime: at(i) });
  for (let i = 0; i < 3; i++) await getCollection('executions').insert({ _id: `x${i}`, flowId: 'gone', status: 'FAILED', startTime: at(i) });
});

const list = (params: Record<string, any>, limit = 100) =>
  getCollection('executions').find(executionListQuery(params), { sort: { startTime: -1 }, limit });

describe('execution history', () => {
  it('pages back to the oldest run without skipping any', async () => {
    const seen = new Set<string>();
    let before: string | undefined;
    for (let page = 0; page < 10; page++) {
      const rows = await list({ flowId: 'a', before }, 40);
      rows.forEach(r => seen.add(r._id));
      if (rows.length < 40) break;
      before = rows.at(-1).startTime;
    }
    expect(seen.size).toBe(150);
  });

  it('filters on one status or several', async () => {
    expect(await list({ flowId: 'a', status: 'FAILED' })).toHaveLength(15);
    expect(await list({ status: 'FAILED,KILLED' })).toHaveLength(23);
  });

  it('combines since and before, and refuses a bad date', async () => {
    expect((await list({ flowId: 'a', since: at(10), before: at(12) })).map(r => r._id)).toEqual(['a12', 'a11']);
    expect(() => executionListQuery({ before: 'yesterday' })).toThrow(BadExecutionQuery);
  });

  it('counts every run, leaving out those of deleted flows', async () => {
    expect(await executionCounts()).toEqual({ total: 155, byStatus: { RUNNING: 0, SUCCESS: 135, FAILED: 15, KILLED: 5, QUEUED: 0 } });
    expect((await executionCounts('b')).total).toBe(5);
  });
});

describe('cron schedules shown next to a flow', () => {
  it('keeps the flow and its variants apart, and names the zone that applies', () => {
    const crons = cronsByFlow([
      { flowId: 'a', type: 'cron', cronExpr: '0 9 * * *', enabled: true },
      { flowId: 'a', type: 'cron', cronExpr: '0 1 * * *', enabled: false, variantId: 'v1', timezone: 'UTC' },
      { flowId: 'a', type: 'api', enabled: true },
      { flowId: 'b', type: 'event', eventName: 'file.arrived' },
    ]);
    expect(crons.get('a')).toEqual([
      { cron: '0 9 * * *', enabled: true, timezone: serverTimezone() },
      { variantId: 'v1', cron: '0 1 * * *', enabled: false, timezone: 'UTC' },
    ]);
    expect(crons.has('b')).toBe(false);
  });
});
