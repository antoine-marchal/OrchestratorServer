// .or flow files: build, export and import.
//
// A .or file is the flow as JSON. Its artifacts are written one of two ways:
//  - refs   {name, sha, size}       — light, but only usable on a server that
//                                     already stores those blobs;
//  - inline {name, size, data}      — the bytes are embedded (base64), so the
//                                     file is self-contained and imports on
//                                     any server. Marked `artifactsEmbedded`.
import { apiClient } from '../api';
import { flowsApi } from '../api/flowsApi';
import type { FlowArtifact, OrchestratorFlow } from '../types/flows';

// The server's JSON body limit (JSON_BODY_LIMIT, 100 MB by default) caps what
// an import can carry; base64 inflates bytes by 4/3.
export const IMPORT_BODY_LIMIT = 100 * 1024 * 1024;
export const embeddedSize = (bytes: number) => Math.ceil(bytes / 3) * 4;

export function artifactTotals(flow: Pick<OrchestratorFlow, 'artifacts'>): { count: number; bytes: number } {
  const list = flow.artifacts || [];
  return { count: list.length, bytes: list.reduce((s, a) => s + (a.size || 0), 0) };
}

// Inline sub-flow references so the file stands alone.
function resolveNodes(flow: OrchestratorFlow, allFlows: OrchestratorFlow[]): any[] {
  return (flow.nodes || []).map((node: any) => {
    if (node.data?.flowRef) {
      const ref = allFlows.find((f) => f.id === node.data.flowRef);
      if (ref) {
        const { flowRef: _flowRef, ...dataWithoutRef } = node.data;
        return { ...node, data: { ...dataWithoutRef, code: JSON.stringify({ nodes: ref.nodes || [], edges: ref.edges || [] }) } };
      }
    }
    return node;
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { const s = String(r.result || ''); resolve(s.slice(s.indexOf(',') + 1)); };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export interface ExportProgress { done: number; total: number; name?: string }

export async function exportOrFile(
  flow: OrchestratorFlow,
  allFlows: OrchestratorFlow[],
  opts: { includeArtifacts?: boolean; onProgress?: (p: ExportProgress) => void } = {},
): Promise<void> {
  const refs: FlowArtifact[] = flow.artifacts || [];
  let artifacts: any[] = refs;
  if (opts.includeArtifacts && refs.length) {
    artifacts = [];
    let done = 0;
    for (const a of refs) {
      opts.onProgress?.({ done, total: refs.length, name: a.name });
      if (typeof a.data === 'string') {
        artifacts.push({ name: a.name, size: a.size, data: a.data });
      } else if (a.sha) {
        const blob = await apiClient.downloadBinary(`/api/v1/flows/${flow.id}/artifacts/${a.sha}/raw`);
        artifacts.push({ name: a.name, size: blob.size, data: await blobToBase64(blob) });
      }
      done++;
    }
    opts.onProgress?.({ done, total: refs.length });
  }
  const data: any = {
    name: flow.name,
    namespace: flow.namespace,
    description: flow.description,
    nodes: resolveNodes(flow, allFlows),
    edges: flow.edges || [],
    artifacts,
    ...(flow.outputs?.length ? { outputs: flow.outputs } : {}),
  };
  if (opts.includeArtifacts && refs.length) data.artifactsEmbedded = true;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${flow.name.replace(/\s+/g, '-')}.or`;
  link.click();
  URL.revokeObjectURL(url);
}

// After an imported flow exists: send its artifacts. Embedded bodies go inline
// (the server stores them and answers with refs); plain refs are kept as is.
// Returns the refs the flow now holds, for the local store.
export async function importOrArtifacts(flowId: string, list: any[] | undefined): Promise<FlowArtifact[]> {
  if (!Array.isArray(list) || !list.length) return [];
  const body = list
    .filter((a) => a && typeof a.name === 'string')
    // An embedded body wins over its sha: the target server may not hold that blob.
    .map((a) => (typeof a.data === 'string' ? { name: a.name, data: a.data } : a));
  const res: any = await flowsApi.update(flowId, { artifacts: body });
  return Array.isArray(res?.artifacts) ? res.artifacts : body.filter((a: any) => a.sha);
}
