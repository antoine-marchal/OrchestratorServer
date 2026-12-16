// Executions domain client.
import { apiClient } from './http';

export const executionsApi = {
  get: <T = any>(id: string): Promise<T> => apiClient.get(`/api/v1/executions/${id}`),
  list: <T = any>(query = ''): Promise<T> => apiClient.get(`/api/v1/executions${query}`),
  kill: <T = any>(id: string): Promise<T> => apiClient.post(`/api/v1/executions/${id}/kill`),
  rename: <T = any>(id: string, displayName: string): Promise<T> => apiClient.patch(`/api/v1/executions/${id}`, { displayName }),
  remove: <T = any>(id: string): Promise<T> => apiClient.delete(`/api/v1/executions/${encodeURIComponent(id)}`),
  // Delete an explicit list (e.g. the rows shown under the active filters).
  // Server skips running rows and rows the user may not delete, and reports them.
  removeMany: (ids: string[]): Promise<BulkDeleteResult> => apiClient.post(`/api/v1/executions/bulk-delete`, { ids }),
};

export interface BulkDeleteResult {
  deleted: number;
  deletedIds: string[];
  skipped: { running: number; forbidden: number; notFound: number };
}
