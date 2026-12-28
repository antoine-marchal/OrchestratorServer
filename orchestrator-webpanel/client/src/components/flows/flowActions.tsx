import { FileDown } from 'lucide-react';
import { tr } from '../../i18n';
import type { OrchestratorFlow } from '../../types/flows';
import { useFlowLibraryStore } from '../../store/flowLibraryStore';
import { artifactTotals, embeddedSize, exportOrFile, IMPORT_BODY_LIMIT } from '../../utils/orFile';
import type { ContextMenuItem } from '../ContextMenu';
import { ask, toast } from '../feedback';
import { formatBytes } from './artifactUpload';

/** "Export .or", and the same with its artifact files inside when it has some. */
export function exportItems(flow: OrchestratorFlow): ContextMenuItem[] {
  const { count, bytes } = artifactTotals(flow);
  const run = async (includeArtifacts: boolean) => {
    if (includeArtifacts && embeddedSize(bytes) > IMPORT_BODY_LIMIT &&
      !await ask({ title: tr('Export {0} of artifacts?', formatBytes(bytes)), body: tr('The file will be over the 100 MB import limit: Orchestrator will refuse to import it back.'), action: tr('Export anyway') })) return;
    try {
      if (includeArtifacts) toast.ok(tr('Reading {0} artifact(s)…', count));
      await exportOrFile(flow, useFlowLibraryStore.getState().flows, { includeArtifacts });
    } catch (err) { toast.err(tr('Export failed: {0}', err instanceof Error ? err.message : String(err))); }
  };
  return [
    { label: tr('Export .or'), icon: FileDown, onSelect: () => void run(false) },
    ...(count ? [{ label: tr('Export .or with artifacts ({0})', formatBytes(bytes)), icon: FileDown, onSelect: () => void run(true) }] : []),
  ];
}

/** Resolves to true when the flow was deleted. */
export async function deleteFlowAsking(flow: OrchestratorFlow): Promise<boolean> {
  const triggers = (flow.crons?.length ?? 0) + (flow.triggers?.api ?? 0) + (flow.triggers?.event ?? 0);
  const ok = await ask({
    title: tr('Delete the flow "{0}"?', flow.name),
    body: triggers
      ? tr('Its versions, branches and artifacts go with it, and its {0} trigger(s) stop. This cannot be undone.', triggers)
      : tr('Its versions, branches and artifacts go with it. This cannot be undone.'),
    action: tr('Delete flow'), danger: true,
  });
  if (ok) useFlowLibraryStore.getState().deleteFlow(flow.id);
  return ok;
}
