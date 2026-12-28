// Flow library types — used by the flow library store, executions UI, and schedule UI.

export type ExecutionStatus = 'RUNNING' | 'SUCCESS' | 'FAILED' | 'KILLED' | 'QUEUED';

export interface FlowArtifact {
  name: string;
  // Content-addressed sha of the artifact body (stored in artifact_blobs, not on
  // the flow doc). `data` only appears transiently on legacy/unmigrated flows.
  sha?: string;
  size?: number; // bytes (refs created since folder uploads carry it)
  data?: string; // base64 — legacy inline only
}

export interface FlowVariant {
  id: string;
  workerId: string; // '' = local/server
  branch: string;
}

export interface OrchestratorFlow {
  id: string;
  name: string;
  namespace: string;
  description: string;
  workerId: string;
  owner?: string;
  // Active git branch whose HEAD the executor runs. Defaults to 'main'.
  activeBranch?: string;
  // Per-flow execution variants ("subrows") — alternate worker/branch targets.
  variants?: FlowVariant[];
  nodes: any[];
  edges: any[];
  artifacts?: FlowArtifact[];
  /** Files, folders or globs of the execution folder saved with each execution. */
  outputs?: string[];
  /** Cron of the flow itself; `crons` also holds those of its variants. Set by the server. */
  schedule: { cron: string; enabled: boolean; timezone: string } | null;
  crons?: Array<{ variantId?: string; cron: string; enabled: boolean; timezone: string }>;
  /** Active triggers besides the crons. Set by the server. */
  triggers?: { api: number; event: number };
  createdAt: string;
  updatedAt: string;
  lastExecution: {
    id: string;
    status: ExecutionStatus;
    startTime: string;
    endTime: string | null;
    duration: number | null;
  } | null;
}

export interface LogEntry {
  type: 'log' | 'error' | 'output' | 'input' | 'flow';
  message: string;
  timestamp: number;
  nodeId?: string | null;
  /**
   * Ancestor flow-node chain (SEP-joined) of the node that emitted this log.
   * Distinguishes the same subflow node reached via different parents — e.g.
   * A.F1 vs B.F1 share `nodeId` but differ in `parentScope`. See execScope.ts.
   */
  parentScope?: string | null;
}

export interface FlowExecution {
  id: string;
  displayName?: string;
  flowId: string;
  flowName: string;
  namespace: string;
  workerId: string;
  workerName: string;
  // Git branch the run was executed from (recorded at execution time).
  branch?: string;
  jobId: string;
  status: ExecutionStatus;
  triggeredBy: 'manual' | 'cron' | 'event' | 'api' | 'schedule';
  triggeredUser?: string | null;
  startTime: string;
  endTime: string | null;
  duration: number | null;
  logs: LogEntry[];
  output: any;
  /** Files saved with this run. */
  outputFiles?: { count: number; size: number } | null;
  error: string | null;
  // Snapshot of the flow graph at execution time. Falls back to the flow's
  // current nodes/edges if absent (e.g., older executions created before the
  // server started persisting the snapshot).
  nodes?: any[];
  edges?: any[];
}
