import { tr, trx } from '../../i18n';
import React, { useRef, useEffect, useCallback, memo } from "react";
import DraftInput from './DraftInput';
import { ChevronDown, ChevronUp, AlertCircle } from 'lucide-react';
import { NodeData } from '../../types/node';
import { useFlowStore } from '../../store/sessionFlowStore';
import { useSessionStore } from '../../store/sessionStore';

// Function to format execution time in seconds or minutes
const formatExecutionTime = (timeMs: number): string => {
  if (timeMs < 60000) return `${(timeMs / 1000).toFixed(1)} sec`;
  return `${(timeMs / 60000).toFixed(1)} min`;
};

interface NodeBodyProps {
  data: NodeData;
  nodeId: string;
  isEditing: boolean;
  onCodeChange: (value: string | undefined) => void;
  expanded: boolean;
  setExpanded: React.Dispatch<React.SetStateAction<boolean>>;
}

export const NodeBody: React.FC<NodeBodyProps> = memo((
  { data, nodeId, expanded, setExpanded }
) => {
  const { updateZoomOnScroll, updatePanOnDrag, updateNodeDraggable, setOutputZoneActive } = useFlowStore();
  const outputRef = useRef<HTMLDivElement>(null);

  const handleMouseEnter = useCallback(() => {
    updateNodeDraggable(nodeId, false);
    updatePanOnDrag(false);
    updateZoomOnScroll(false);
    setOutputZoneActive(true);
  }, [nodeId, updateNodeDraggable, updatePanOnDrag, updateZoomOnScroll, setOutputZoneActive]);

  const handleMouseLeave = useCallback(() => {
    updateNodeDraggable(nodeId, true);
    updatePanOnDrag(true);
    updateZoomOnScroll(true);
    setOutputZoneActive(false);
  }, [nodeId, updateNodeDraggable, updatePanOnDrag, updateZoomOnScroll, setOutputZoneActive]);

  // Make the output zone scroll independently
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      e.stopPropagation();
      const target = e.currentTarget as HTMLDivElement;
      target.scrollTop += e.deltaY;
    };
    const el = outputRef.current;
    if (el) el.addEventListener('wheel', handleWheel, { passive: false });
    return () => { if (el) el.removeEventListener('wheel', handleWheel); };
  }, []);

  // VARIABLE node - show current runtime value if modified
  if (data.type === 'variable') {
    // If the variable has been modified (output differs from value), show it
    if (data.output !== undefined && data.output !== data.value) {
      const displayValue = typeof data.output === 'object'
        ? JSON.stringify(data.output, null, 1)
        : String(data.output);
      return (
        <div
          className="tc-node-section flex-1 overflow-hidden px-3 py-2"
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          <div className="tc-node-caption mb-1">{tr('current value')}</div>
          <div
            ref={outputRef}
            className="tc-node-output p-2 whitespace-pre-wrap w-full wrap-break-word max-h-32 overflow-y-auto select-text"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => {
              e.stopPropagation();
              const div = e.currentTarget;
              div.scrollTop += e.deltaY;
            }}
          >
            {displayValue}
          </div>
        </div>
      );
    }
    return null;
  }

  // FLOW node
  if (data.type === 'flow') {
    const { sessions } = useSessionStore();
    const linkedSession = data.linkedSessionId
      ? sessions.find(s => s.id === data.linkedSessionId)
      : null;
    // What the node points at. The session ID is the STABLE identity and is
    // shown verbatim — it must not track the node's title (issue 3).
    const kind = data.linkedSessionId ? 'session' : data.flowRef ? 'flowRef' : 'embedded';
    const headerLabel = kind === 'session'
      ? (linkedSession ? tr('Linked sub-flow') : tr('Linked sub-flow (closed)'))
      : kind === 'flowRef' ? tr('Library Flow') : 'Flow';
    const displayName = kind === 'session'
      ? (linkedSession?.name || tr('closed sub-flow'))
      : kind === 'flowRef' ? (data.flowRef as string) : (data.label || tr('Unlinked Flow'));

    return (
      <div
        className="tc-node-section flex-1 overflow-hidden px-3 py-3"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <div className="tc-node-caption mb-1">{headerLabel.toLowerCase()}</div>
        <div className="space-y-2 relative">
          <div className="tc-node-output p-2">
            <div className="truncate" style={{ color: 'var(--text)' }}>{displayName}</div>
            {data.linkedSessionId && (
              <div className="truncate mt-0.5" style={{ color: 'var(--text-3)', fontSize: 11 }} title={data.linkedSessionId}>
                {trx('id: {0}', data.linkedSessionId)}
              </div>
            )}
          </div>
          {data.output !== undefined && (
            <div className="tc-node-caption">
              {tr('output')}{data.executionTime !== undefined ? ` · ${formatExecutionTime(data.executionTime)}` : ''}
            </div>
          )}
          {data.output !== undefined && (
            <>
              <div
                ref={outputRef}
                className={
                  "tc-node-output p-2 pr-8 whitespace-pre-wrap w-full wrap-break-word " +
                  (expanded ? "max-h-[80vh]" : "max-h-64") +
                  " overflow-y-auto select-text"
                }
                key={`flow-output-${nodeId}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onMouseUp={(e) => {
                  e.stopPropagation();
                  if (window.getSelection()?.toString()) e.preventDefault();
                }}
                onWheel={(e) => {
                  e.stopPropagation();
                  const div = e.currentTarget;
                  div.scrollTop += e.deltaY;
                }}
              >
                {typeof data.output === 'object' && data.output !== null && 'output' in data.output
                  ? (typeof (data.output as any).output === 'string'
                    ? (data.output as any).output
                    : JSON.stringify((data.output as any).output, null, 1))
                  : (typeof data.output === 'string'
                    ? data.output
                    : JSON.stringify(data.output, null, 1))}
              </div>

            </>
          )}
        </div>
      </div>
    );
  }

  // GOTO node
  if (data.type === 'goto') {
    const { nodes, updateNodeData } = useFlowStore();
    const selectableTargets = nodes
      .filter(n => n.data?.type !== 'comment' && n.data?.type !== 'goto')
      .map(n => ({ id: n.id, label: n.data?.label || n.id }));
    type Rule = { expr: string; goto: string | string[]; forwardInput?: boolean };
    const asTargets = (g: string | string[] | undefined): string[] =>
      (Array.isArray(g) ? g : g ? [g] : []).filter(Boolean);
    const [localConds, setLocalConds] = React.useState<Rule[]>(
      Array.isArray(data.conditions) ? data.conditions : []
    );

    React.useEffect(() => {
      setLocalConds(Array.isArray(data.conditions) ? data.conditions : []);
    }, [nodeId, data.conditions]);
    const commit = (next: Rule[]) => {
      setLocalConds(next);
      updateNodeData(nodeId, { conditions: next });
    };
    const updateLocal = (idx: number, patch: Partial<Rule>) => {
      commit(localConds.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
    };

    const addCondition = () => {
      commit([...localConds, { expr: '', goto: [], forwardInput: false }]);
    };

    const removeCondition = (idx: number) => {
      commit(localConds.filter((_, i) => i !== idx));
    };



    const commitRow = (_idx?: number) => {
      const next = localConds;
      updateNodeData(nodeId, { conditions: next });
    };



    return (
      <div className="tc-node-section px-3 py-3 text-xs space-y-2 flex-1 overflow-hidden" style={{ color: 'var(--text-2)' }}>
        <div className="tc-node-caption">{tr('goto conditions (js)')}</div>

        <div className="space-y-3">
          {localConds.map((cond, i) => (
            <div key={i} className="p-2 space-y-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)' }}>
              <label className="block text-[11px]" style={{ color: 'var(--text-3)' }}>{tr('Condition')}</label>
              <DraftInput
                value={cond.expr || ''}
                onValueChange={(expr) => updateLocal(i, { expr })}
                onBlur={() => commitRow(i)}
                placeholder={tr('e.g. input < 50')}
                aria-label={tr('Condition {0}', i + 1)}
                className="tc-node-field w-full px-2 py-1"
                onMouseEnter={handleMouseEnter}
                onMouseLeave={handleMouseLeave}
              />

              {/* Header row with 'Goto Node(s)' label on the left and the forward toggle on the right */}
              <div className="flex items-center justify-between">
                <label className="text-[11px]" style={{ color: 'var(--text-3)' }}>{tr('Go to node(s)')}</label>

                <label className="inline-flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-3)' }}>
                  <span>{tr('Forward input')}</span>
                  <input
                    id={`forward-input-${nodeId}-${i}`}
                    type="checkbox"
                    checked={!!cond.forwardInput}
                    onChange={(e) => updateLocal(i, { forwardInput: e.target.checked })}
                    className="h-3 w-3"
                    style={{ accentColor: 'var(--accent)' }}
                  />
                </label>
              </div>

              {/* Multiple destinations: Ctrl/Cmd-click to select more than one.
                  All selected targets execute when the condition matches (issue 4). */}
              <select
                multiple
                value={asTargets(cond.goto)}
                onChange={(e) => updateLocal(i, { goto: Array.from(e.target.selectedOptions, o => o.value) })}
                size={Math.min(Math.max(selectableTargets.length, 2), 6)}
                // Stop ReactFlow's drag/pan from swallowing the click so options
                // are actually selectable with the mouse, and disable node drag
                // while the cursor is over the list.
                onMouseEnter={handleMouseEnter}
                onMouseLeave={handleMouseLeave}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                aria-label={tr('Target nodes for condition {0}', i + 1)}
                className="tc-node-field mt-1 w-full px-2 py-1"
              >
                {selectableTargets.map(n => (
                  <option key={n.id} value={n.id}>{n.label}</option>
                ))}
              </select>
              <div className="text-[11px]" style={{ color: 'var(--text-3)' }}>{tr('Ctrl/Cmd-click to target multiple nodes')}</div>



              <div className="flex justify-end">
                <button
                  onClick={() => removeCondition(i)}
                  type="button"
                  className="tc-btn ghost danger"
                  style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                >
                  {tr('Remove')}
                </button>
              </div>
            </div>
          ))}
        </div>

        <button
          onClick={addCondition}
          type="button"
          className="tc-btn"
          style={{ height: 24, padding: '0 8px', fontSize: 11 }}
        >
          {tr('+ Add condition')}
        </button>
      </div>
    );
  }

  // Regular nodes
  const failed = data.executionStatus === 'failed';
  const outputText = data.output === undefined ? undefined
    : typeof data.output === 'object' && data.output !== null && 'output' in data.output
      ? (typeof (data.output as any).output === 'string'
        ? (data.output as any).output
        : JSON.stringify((data.output as any).output, null, 1))
      : (typeof data.output === 'string' ? data.output : JSON.stringify(data.output, null, 1));
  // A failed run reports its error, never a green "null" (PRODUCT.md:
  // failures surface first).
  const errorText = failed ? (data.executionError || tr('The node failed. Open the console for details.')) : undefined;
  // Lead with the thrown message ("Error: …") rather than the stack's file path.
  const errorHeadline = errorText
    ? (errorText.split('\n').map(l => l.trim()).find(l => /^[A-Za-z]*(Error|Exception)\b.*:/.test(l)) || errorText.split('\n')[0])
    : undefined;
  if (outputText === undefined && !failed) return null;
  const toggle = () => {
    setExpanded(e => !e);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 10);
  };
  return (
    <div
      className="tc-node-section flex-1 overflow-hidden px-3 py-3"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className="space-y-1.5 relative">
        <div className="tc-node-caption flex items-center gap-1.5" style={failed ? { color: 'var(--err)' } : undefined}>
          {failed && <AlertCircle className="w-3 h-3" aria-hidden="true" />}
          {failed ? tr('failed') : tr('output')}{data.executionTime !== undefined ? ` · ${formatExecutionTime(data.executionTime)}` : ''}
        </div>
        <div className="relative">
          <div
            ref={outputRef}
            role={failed ? 'alert' : undefined}
            className={
              (failed ? 'tc-node-error' : 'tc-node-output') +
              " p-2 pr-8 whitespace-pre-wrap w-full wrap-break-word " +
              (expanded ? "max-h-[80vh]" : "max-h-64") +
              " overflow-y-auto select-text"
            }
            key={`output-${nodeId}`}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onMouseUp={(e) => {
              e.stopPropagation();
              if (window.getSelection()?.toString()) e.preventDefault();
            }}
            onWheel={(e) => {
              e.stopPropagation();
              const div = e.currentTarget;
              div.scrollTop += e.deltaY;
            }}
          >
            {failed ? (
              <>
                <div style={{ fontWeight: 500 }}>{errorHeadline}</div>
                {expanded && errorText !== errorHeadline && (
                  <div className="mt-2" style={{ opacity: 0.8 }}>{errorText}</div>
                )}
              </>
            ) : outputText}
          </div>
          <button
            type="button"
            className="tc-node-expand"
            onClick={toggle}
            aria-label={expanded ? (failed ? tr('Hide error details') : tr('Collapse output')) : (failed ? tr('Show error details') : tr('Expand output'))}
            title={expanded ? (failed ? tr('Hide error details') : tr('Collapse output')) : (failed ? tr('Show error details') : tr('Expand output'))}
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
}, (prev, next) => {
  const prevConds = JSON.stringify(prev.data?.conditions ?? []);
  const nextConds = JSON.stringify(next.data?.conditions ?? []);
  return (
    prev.nodeId === next.nodeId &&
    prev.expanded === next.expanded &&
    prev.data?.output === next.data?.output &&
    prev.data?.executionStatus === next.data?.executionStatus &&
    prev.data?.executionError === next.data?.executionError &&
    prev.data?.executionTime === next.data?.executionTime &&
    prevConds === nextConds
  );
});
