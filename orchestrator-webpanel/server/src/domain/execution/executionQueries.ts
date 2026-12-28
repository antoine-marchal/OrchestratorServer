import { executionRepository, flowRepository } from '../../data/repositories';

/** Bad query parameter: the route answers 400 with this message. */
export class BadExecutionQuery extends Error {}

const isoDate = (name: string, value: unknown): string => {
  const d = new Date(String(value));
  if (isNaN(d.getTime())) throw new BadExecutionQuery(`Invalid "${name}" date`);
  return d.toISOString();
};

/**
 * Filter of the execution list. `status` accepts a comma-separated list. `before`
 * pages back through the history: unlike an offset it stays right while new runs
 * arrive. It is inclusive, so runs that share a start time are never skipped; the
 * caller drops the ones it already has.
 */
export function executionListQuery(params: Record<string, any>): Record<string, any> {
  const query: Record<string, any> = {};
  if (params.flowId) query.flowId = params.flowId;
  if (params.status) {
    const statuses = String(params.status).split(',').filter(Boolean);
    query.status = statuses.length === 1 ? statuses[0] : { $in: statuses };
  }
  if (params.since || params.before) {
    query.startTime = {
      ...(params.since ? { $gt: isoDate('since', params.since) } : {}),
      ...(params.before ? { $lte: isoDate('before', params.before) } : {}),
    };
  }
  return query;
}

const STATUSES = ['RUNNING', 'SUCCESS', 'FAILED', 'KILLED', 'QUEUED'] as const;

/** Exact run counts, for one flow or for every flow that still exists. */
export async function executionCounts(flowId?: string): Promise<{ total: number; byStatus: Record<string, number> }> {
  const scope = flowId
    ? { flowId }
    : { flowId: { $in: (await flowRepository.find({}, { projection: { name: 1 } })).map((f: any) => f._id) } };
  const [total, ...counts] = await Promise.all([
    executionRepository.count(scope),
    ...STATUSES.map(status => executionRepository.count({ ...scope, status })),
  ]);
  return { total, byStatus: Object.fromEntries(STATUSES.map((s, i) => [s, counts[i]])) };
}
