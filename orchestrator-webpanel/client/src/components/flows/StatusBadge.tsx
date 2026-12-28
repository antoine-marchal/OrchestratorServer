import { tr } from '../../i18n';
import React from 'react';
import type { ExecutionStatus } from '../../types/flows';

const STATUS_MAP: Record<ExecutionStatus, { label: string; cls: string }> = {
  SUCCESS: { label: tr('Success'), cls: 'ok' },
  FAILED:  { label: tr('Failed'),  cls: 'err' },
  RUNNING: { label: tr('Running'), cls: 'running' },
  KILLED:  { label: tr('Killed'),  cls: 'err' },
  QUEUED:  { label: tr('Queued'),  cls: 'idle' },
};

interface StatusBadgeProps {
  status: ExecutionStatus;
  size?: 'sm' | 'md';
}

const StatusBadge: React.FC<StatusBadgeProps> = ({ status }) => {
  const cfg = STATUS_MAP[status] ?? STATUS_MAP.QUEUED;
  return (
    <span className={`tc-status ${cfg.cls}`}>
      <span className="dot" />
      {cfg.label}
    </span>
  );
};

export default StatusBadge;
