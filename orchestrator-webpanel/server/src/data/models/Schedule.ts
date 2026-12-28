export interface Schedule {
  _id: string;
  flowId: string;
  type: 'cron' | 'event' | 'api';
  cronExpr?: string;
  timezone?: string;
  eventName?: string;
  /** Event triggers: only react to this flow (flow.completed / flow.failed). */
  sourceFlowId?: string;
  /** Event triggers: only react to files of this name, e.g. *.csv (file.arrived). */
  filePattern?: string;
  label?: string;
  // Set when this schedule belongs to a flow "subrow" variant — fires the flow
  // with this worker/branch override instead of the flow defaults.
  variantId?: string;
  workerId?: string;
  branch?: string;
  createdBy: string;
  enabled: boolean;
  lastFiredAt?: string;
  createdAt: string;
  updatedAt: string;
}
