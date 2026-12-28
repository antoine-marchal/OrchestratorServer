/** Zone of the cron schedules that store none: node-cron then follows the server's clock. */
export const serverTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export interface CronSummary { variantId?: string; cron: string; enabled: boolean; timezone: string }

/** Active triggers of each flow besides its cron schedules. */
export function triggerCounts(schedules: any[]): Map<string, { api: number; event: number }> {
  const byFlow = new Map<string, { api: number; event: number }>();
  for (const s of schedules) {
    if ((s.type !== 'api' && s.type !== 'event') || s.enabled === false) continue;
    const n = byFlow.get(s.flowId) ?? { api: 0, event: 0 };
    n[s.type as 'api' | 'event']++;
    byFlow.set(s.flowId, n);
  }
  return byFlow;
}

/**
 * Cron schedules by flow, as shown next to a flow. They come from the schedules
 * collection, the one the scheduler runs: `flow.schedule` on the flow document is
 * a legacy copy that the web panel never writes.
 */
export function cronsByFlow(schedules: any[]): Map<string, CronSummary[]> {
  const byFlow = new Map<string, CronSummary[]>();
  for (const s of schedules) {
    if (s.type !== 'cron' || !s.cronExpr) continue;
    const list = byFlow.get(s.flowId) ?? [];
    list.push({
      ...(s.variantId ? { variantId: s.variantId } : {}),
      cron: s.cronExpr, enabled: s.enabled !== false, timezone: s.timezone || serverTimezone(),
    });
    byFlow.set(s.flowId, list);
  }
  return byFlow;
}
