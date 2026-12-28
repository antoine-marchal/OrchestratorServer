import { flowRepository, scheduleRepository } from '../data/repositories';
import type { Schedule } from '../data/models/Schedule';
import { executeOrchestratorFlow } from './execution/flowExecutor';

/** What a flow started by an event receives as input. */
export interface TriggerEvent {
  event: 'flow.completed' | 'flow.failed' | 'file.arrived' | string;
  /** flow.completed / flow.failed */
  flowId?: string;
  flowName?: string;
  executionId?: string;
  status?: string;
  output?: any;
  /** file.arrived */
  path?: string;
  filename?: string;
}

const glob = (pattern: string): RegExp =>
  new RegExp(`^${pattern.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');

/**
 * Whether an event starts the flow of a schedule. `chain` holds the flows whose
 * runs led to this event: a flow already in it is not started again, otherwise
 * a flow listening to "any flow succeeds" would restart itself for ever, and two
 * flows listening to each other would never stop.
 */
export function eventStartsFlow(s: Pick<Schedule, 'flowId' | 'sourceFlowId' | 'filePattern'>, e: TriggerEvent, chain: string[]): boolean {
  if (chain.includes(s.flowId)) return false;
  if (s.sourceFlowId && s.sourceFlowId !== e.flowId) return false;
  if (s.filePattern?.trim() && !glob(s.filePattern).test(e.filename ?? '')) return false;
  return true;
}

export async function fireEventTriggers(e: TriggerEvent, previous: string[] = []): Promise<void> {
  const chain = e.flowId ? [...previous, e.flowId] : previous;
  const schedules: Schedule[] = await scheduleRepository.find({ type: 'event', eventName: e.event, enabled: true });
  for (const s of schedules) {
    if (!eventStartsFlow(s, e, chain)) continue;
    // One trigger that fails must not keep the others from firing.
    try {
      let overrides: { workerId?: string; branch?: string } | undefined;
      if (s.variantId) {
        const flow = await flowRepository.findOne({ _id: s.flowId });
        const variant = flow?.variants?.find((v: any) => v.id === s.variantId);
        if (!variant) continue; // configuration removed since
        overrides = { workerId: variant.workerId ?? '', branch: variant.branch };
      }
      console.log(`[EventBus] Triggering flow ${s.flowId} for event ${e.event}`);
      await executeOrchestratorFlow(s.flowId, 'event', undefined, overrides, { input: e, eventChain: chain });
      await scheduleRepository.update({ _id: s._id }, { $set: { lastFiredAt: new Date().toISOString() } });
    } catch (err) {
      console.error(`[EventBus] Error triggering flow ${s.flowId} for ${e.event}:`, (err as Error).message);
    }
  }
}
