// Executions domain client.
import { apiClient } from './http';

export const executionsApi = {
  get: <T = any>(id: string): Promise<T> => apiClient.get(`/api/v1/executions/${id}`),
  list: <T = any>(query = ''): Promise<T> => apiClient.get(`/api/v1/executions${query}`),
  /** Exact counts on the server, whatever the list has loaded. */
  stats: (flowId?: string): Promise<ExecutionCounts> => apiClient.get(`/api/v1/executions/stats${flowId ? `?flowId=${encodeURIComponent(flowId)}` : ''}`),
  kill: <T = any>(id: string): Promise<T> => apiClient.post(`/api/v1/executions/${id}/kill`),
  rename: <T = any>(id: string, displayName: string): Promise<T> => apiClient.patch(`/api/v1/executions/${id}`, { displayName }),
  remove: <T = any>(id: string): Promise<T> => apiClient.delete(`/api/v1/executions/${encodeURIComponent(id)}`),
  outputs: (id: string): Promise<{ files: OutputFile[] }> => apiClient.get(`/api/v1/executions/${encodeURIComponent(id)}/outputs`),
  /** Answers with the files left. */
  deleteOutputs: (id: string, what: { names?: string[]; folders?: string[]; all?: true }): Promise<{ files: OutputFile[] }> =>
    apiClient.post(`/api/v1/executions/${encodeURIComponent(id)}/outputs/delete`, what),
  // Delete an explicit list (e.g. the rows shown under the active filters).
  // Server skips running rows and rows the user may not delete, and reports them.
  removeMany: (ids: string[]): Promise<BulkDeleteResult> => apiClient.post(`/api/v1/executions/bulk-delete`, { ids }),
};

/** A file saved with an execution; `name` is its path in the execution folder. */
export interface OutputFile { name: string; sha: string; size: number }

export interface ExecutionCounts { total: number; byStatus: Record<string, number> }

export interface BulkDeleteResult {
  deleted: number;
  deletedIds: string[];
  skipped: { running: number; forbidden: number; notFound: number };
}
