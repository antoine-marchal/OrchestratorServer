import { tr } from '../../i18n';
import React, { useState } from 'react';
import { Package } from 'lucide-react';
import type { FlowExecution } from '../../types/flows';
import { formatBytes } from './artifactUpload';
import { ExecutionFilesDialog } from './ExecutionFilesDialog';

/** Opens the output files of an execution. Nothing when it has none. */
export const ExecutionFilesButton: React.FC<{ exec: FlowExecution; canDelete: boolean }> = ({ exec, canDelete }) => {
  const [open, setOpen] = useState(false);
  const files = exec.outputFiles;
  if (!files?.count && !open) return null;
  return <>
    {!!files?.count && (
      <button type="button" className="tc-exec-files" title={tr('{0} output file(s), {1}: download or delete', files.count, formatBytes(files.size))}
        aria-label={tr('Output files ({0})', files.count)} onClick={e => { e.stopPropagation(); setOpen(true); }}>
        <Package size={12} /> {files.count}
      </button>
    )}
    {open && <ExecutionFilesDialog exec={exec} canDelete={canDelete} onClose={() => setOpen(false)} />}
  </>;
};
