import { tr, trx } from '../../i18n';
import React, { useMemo } from 'react';
import DraftInput from './DraftInput';
import { nodeTypeIconClass } from '../../constants/nodeTypes';
import { useNavigate } from 'react-router-dom';
import {
  Code2,
  Hash,
  Edit2,
  Play,
  Trash2,
  GitBranch,
  FileCode,
  Server,
  Coffee,
  Terminal,
  TerminalSquare,
  MessageSquare,
  Flag,
  Ban,
  ChevronsRight,
  RotateCw,
  Square,
  CornerRightDown,
  Link2,
  Database,
  AppWindow,
  ScanEye,
  Settings2
} from 'lucide-react';
import { describe, isCodeTweaked, MDM_MODE_LABELS } from '../../utils/mdmBrick';
import { describeUrl, PW_BROWSERS } from '../../utils/playwrightBrick';
import { listScripts } from '../../utils/playwrightScripts';
import { NodeData } from '../../types/node';
import { useFlowStore } from '../../store/sessionFlowStore';
import { useSessionStore } from '../../store/sessionStore';
import { useUIStore } from '../../store/uiStore';
import { openFlowNodeEditor } from '../../store/flowNodeContent';

interface NodeHeaderProps {
  data: NodeData;
  nodeId: string;
  onLabelChange: (label: string) => void;
  onValueChange?: (value: string) => void;
  onExecute: () => void;
  onDelete: () => void;
}

export const NodeHeader: React.FC<NodeHeaderProps> = ({
  data,
  nodeId,
  onLabelChange,
  onValueChange,
  onExecute,
  onDelete,
}) => {
  const navigate = useNavigate();
  const { updateNodeDraggable, updatePanOnDrag, setStarterNode, nodeLoading, stopNodeExecution, setTitleEditing, updateCodeFilePath, updateNodeData } = useFlowStore();
  const sessionStore = useSessionStore();

  // Check if the node is currently loading/executing
  const isNodeExecuting = nodeLoading?.[nodeId] || false;

  // On-error policy: stop (default) → continue → retry, cycled by the button.
  const onErrorMode: 'stop' | 'continue' | 'retry' =
    data.onError === 'continue' || data.onError === 'retry' ? data.onError : 'stop';
  const retryCfg = data.retry || { maxAttempts: 3, delaySec: 5, backoff: 'fixed' as const };
  const cycleErrorMode = () => {
    const order = ['stop', 'continue', 'retry'] as const;
    const next = order[(order.indexOf(onErrorMode) + 1) % order.length];
    updateNodeData(nodeId, next === 'retry' && !data.retry ? { onError: next, retry: retryCfg } : { onError: next });
  };
  const errorModeMeta = {
    stop: { Icon: Ban, label: tr('On error: stop the flow — click for "continue"') },
    continue: { Icon: ChevronsRight, label: tr('On error: continue the flow — click for "retry"') },
    retry: { Icon: RotateCw, label: tr('On error: retry, then stop — click for "stop"') },
  }[onErrorMode];

  const handleEditFlowNode = async () => {
    const { navigateTo } = await openFlowNodeEditor({ id: nodeId, data }, sessionStore.activeSessionId);
    if (navigateTo) navigate(navigateTo);
  };

  // Re-point a flow node at a different sub-flow AFTER creation (issue 3):
  // opens the "Modify Flow Node" modal (same UI as Create Flow Node).
  const setRepointNodeId = useUIStore(s => s.setRepointNodeId);
  const setMdmNodeId = useUIStore(s => s.setMdmNodeId);
  const setPlaywrightNodeId = useUIStore(s => s.setPlaywrightNodeId);
  const mdm = data.mdm;
  const mdmTweaked = isCodeTweaked(data.code, mdm);
  const pw = data.playwright;
  const setPlaywrightScriptNodeId = useUIStore(s => s.setPlaywrightScriptNodeId);
  const hasScripts = useMemo(() => !!pw && listScripts(data.code || '', pw).length > 0, [data.code, pw]);
  const pwSteps = pw?.steps.filter(s => !s.disabled).length ?? 0;
  // Hovering an editable control must not drag the node or pan the canvas.
  const lockCanvas = {
    onMouseEnter: () => { updateNodeDraggable(nodeId, false); updatePanOnDrag(false); },
    onMouseLeave: () => { updateNodeDraggable(nodeId, true); updatePanOnDrag(true); },
  };
  const TypeIcon = mdm ? Database : pw ? AppWindow : (() => {
    switch (data.type) {
      case 'variable': return Hash;
      case 'flow': return GitBranch;
      case 'javascript': return FileCode;
      case 'jsbackend': return Server;
      case 'groovy': return Coffee;
      case 'batch': return Terminal;
      case 'powershell': return TerminalSquare;
      case 'python': return Code2;
      case 'goto': return CornerRightDown;
      case 'comment': return MessageSquare;
      default: return Code2;
    }
  })();
  const label = data.label || 'node';

  return (
    <div className="tc-node-section px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <TypeIcon className={`w-4 h-4 shrink-0 ${nodeTypeIconClass(mdm ? 'mdm' : pw ? 'playwright' : data.type)}`} aria-hidden="true" />
          <DraftInput
            type="text"
            value={data.label || ''}
            aria-label={tr('Node name')}
            onValueChange={onLabelChange}
            onFocus={(e) => {
              e.target.select();
              setTitleEditing(true);
            }}
            onBlur={(e) => {
              setTitleEditing(false);
              updateCodeFilePath(nodeId,e.target.value);
            }}
            {...lockCanvas}
            className="tc-node-title bg-transparent border border-transparent rounded-sm px-1.5 py-0.5 w-full min-w-0"
            style={{ font: '600 13px var(--font-sans)', color: 'var(--text)' }}
          />
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {mdm && (
            <button
              type="button"
              className="tc-node-btn nodrag"
              onClick={event => { event.stopPropagation(); setMdmNodeId(nodeId); }}
              aria-label={tr('Configure MDM brick {0}', label)}
              title={tr('Configure the MDM brick (mode, MDM, action, inputs, output)')}
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
          )}
          {pw && (
            <button
              type="button"
              className="tc-node-btn nodrag"
              onClick={event => { event.stopPropagation(); setPlaywrightNodeId(nodeId); }}
              aria-label={tr('Configure Playwright brick {0}', label)}
              title={tr('Configure the Playwright brick (URL, browser, steps, output)')}
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
          )}
          {data.type !== 'variable' && data.type !== 'flow' && data.type !== 'goto' && (
            <button
              type="button"
              className="tc-node-btn"
              onClick={() => sessionStore.openNodeEditor(nodeId)}
              aria-label={tr('Edit code of {0}', label)}
              title={tr('Edit code')}
            >
              <Edit2 className="w-3.5 h-3.5" />
            </button>
          )}
          {hasScripts && (
            <button
              type="button"
              className="tc-node-btn nodrag"
              onClick={event => { event.stopPropagation(); setPlaywrightScriptNodeId(nodeId); }}
              aria-label={tr('Edit the evaluated JavaScript of {0}', label)}
              title={tr('Edit the evaluated JavaScript only')}
            >
              <ScanEye className="w-3.5 h-3.5" />
            </button>
          )}
          {data.type === 'flow' && (
            <button
              type="button"
              className="tc-node-btn nodrag"
              onClick={event => {
                // React Flow selects the parent on bubble, after the child has opened.
                event.stopPropagation();
                void handleEditFlowNode();
              }}
              aria-label={data.linkedSessionId ? tr('Open linked sub-flow') : tr('Create a session from this sub-flow')}
              title={data.linkedSessionId ? tr('Open linked sub-flow') : tr('Create a session from this sub-flow')}
            >
              <Edit2 className="w-3.5 h-3.5" />
            </button>
          )}
          {data.type === 'flow' && (
            <button
              type="button"
              className="tc-node-btn"
              onClick={() => setRepointNodeId(nodeId)}
              aria-label={tr('Point this node at another flow')}
              title={tr('Point this node at another session or flow')}
            >
              <Link2 className="w-3.5 h-3.5" />
            </button>
          )}
          {data.type !== 'goto' && !isNodeExecuting && (
            <button
              type="button"
              className="tc-node-btn run"
              onClick={onExecute}
              aria-label={tr('Run {0}', label)}
              title={tr('Run this node')}
            >
              <Play className="w-3.5 h-3.5" />
            </button>
          )}
          {/* Stop replaces Run while the node executes */}
          {data.type !== 'goto' && isNodeExecuting && (
            <button
              type="button"
              className="tc-node-btn danger"
              onClick={() => stopNodeExecution(nodeId)}
              aria-label={tr('Stop {0}', label)}
              title={tr('Stop execution')}
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          )}
          {data.type !== 'goto' && (
            <button
              type="button"
              className={`tc-node-btn${data.isStarterNode ? ' is-pressed' : ''}`}
              onClick={() => setStarterNode(nodeId)}
              aria-pressed={!!data.isStarterNode}
              aria-label={data.isStarterNode ? tr('Starter node — click to unset') : tr('Set as starter node')}
              title={data.isStarterNode ? tr('Starter node (click to unset)') : tr('Set as starter node')}
            >
              <Flag className="w-3.5 h-3.5" />
            </button>
          )}
          {data.type !== 'goto' && data.type !== 'comment' && data.type !== 'variable' && !isNodeExecuting && (
            <button
              type="button"
              className={`tc-node-btn${onErrorMode !== 'stop' ? ' is-pressed' : ''}`}
              onClick={cycleErrorMode}
              aria-label={errorModeMeta.label}
              title={errorModeMeta.label}
            >
              <errorModeMeta.Icon className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            className="tc-node-btn danger"
            onClick={onDelete}
            disabled={isNodeExecuting}
            aria-label={tr('Delete {0}', label)}
            title={isNodeExecuting ? tr('Stop the node before deleting it') : tr('Delete node (Ctrl+Z restores it)')}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      {/* MDM brick summary */}
      {mdm && (
        <div className="mt-1.5 flex items-center gap-1.5 text-xs min-w-0" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
          <span className="truncate" title={`${mdm.connectionName} — ${mdm.url}`}>{mdm.connectionName || tr('MDM')}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate" style={{ color: 'var(--text-2)' }}>
            {describe(mdm)}{mdm.each && mdm.action !== 'bulk' ? tr(' ×n') : ''}
          </span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{MDM_MODE_LABELS[mdm.mode]?.label || mdm.mode}</span>
          {mdmTweaked && (
            <span className="shrink-0" style={{ color: 'var(--warn)' }} title={tr('The generated code was edited by hand')}>{tr('· code edited')}</span>
          )}
        </div>
      )}

      {/* Playwright brick summary */}
      {pw && (
        <div className="mt-1.5 flex items-center gap-1.5 text-xs min-w-0" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
          <span className="truncate" style={{ color: 'var(--text-2)' }} title={pw.url.value}>{describeUrl(pw) || tr('no URL')}</span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{trx('{0} step', pwSteps)}{pwSteps === 1 ? '' : 's'}{pw.each ? tr(' ×n') : ''}</span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{PW_BROWSERS.find(b => b.id === pw.browser)?.label || pw.browser}</span>
          {isCodeTweaked(data.code, pw) && (
            <span className="shrink-0" style={{ color: 'var(--warn)' }} title={tr('The generated code was edited by hand')}>{tr('· code edited')}</span>
          )}
        </div>
      )}

      {/* Retry config row — only when the on-error policy is "retry" */}
      {onErrorMode === 'retry' && data.type !== 'goto' && (
        <div
          className="mt-2 flex items-center gap-2 text-xs"
          style={{ color: 'var(--text-2)' }}
          {...lockCanvas}
        >
          <RotateCw className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-3)' }} aria-hidden="true" />
          <label className="flex items-center gap-1">
            ×
            <input
              type="number" min={1}
              value={retryCfg.maxAttempts}
              onChange={(e) => updateNodeData(nodeId, { retry: { ...retryCfg, maxAttempts: Math.max(1, parseInt(e.target.value) || 1) } })}
              className="tc-node-field w-12 px-1 py-0.5"
              title={tr('Total attempts (1 = no retry)')}
            />
          </label>
          <label className="flex items-center gap-1">
            {tr('every')}
            <input
              type="number" min={0}
              value={retryCfg.delaySec}
              onChange={(e) => updateNodeData(nodeId, { retry: { ...retryCfg, delaySec: Math.max(0, parseInt(e.target.value) || 0) } })}
              className="tc-node-field w-12 px-1 py-0.5"
              title={tr('Delay before each retry, in seconds')}
            />s
          </label>
          <select
            value={retryCfg.backoff}
            onChange={(e) => updateNodeData(nodeId, { retry: { ...retryCfg, backoff: e.target.value as 'fixed' | 'linear' | 'exponential' } })}
            className="tc-node-field px-1 py-0.5"
            aria-label={tr('Retry backoff')}
            title={tr('Backoff: fixed (constant), linear (×attempt), exponential (×2^attempt)')}
          >
            <option value="fixed">{tr('fixed')}</option>
            <option value="linear">{tr('linear')}</option>
            <option value="exponential">{tr('exponential')}</option>
          </select>
        </div>
      )}

      {/* Value input below title for variables */}
      {data.type === 'variable' && onValueChange && (
        <DraftInput
          type="text"
          value={data.value || ''}
          onValueChange={onValueChange}
          className="tc-node-field mt-2 px-2 py-1 w-full"
          aria-label={tr('Variable value')}
          placeholder={tr('Value…')}
          onFocus={(e) => {
            e.target.select();
            setTitleEditing(true);
          }}
          onBlur={() => {
            setTitleEditing(false);
          }}
          onMouseEnter={() => {
            updateNodeDraggable(nodeId, false);
            updatePanOnDrag(false);
          }}
          onMouseLeave={() => {
            updateNodeDraggable(nodeId, true);
            updatePanOnDrag(true);
          }}
        />
      )}
    </div>
  );
};
