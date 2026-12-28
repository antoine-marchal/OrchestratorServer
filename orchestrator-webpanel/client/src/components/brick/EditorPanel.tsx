// The frame of a panel shown in place of the canvas: it covers it (the canvas
// keeps its zoom and selection underneath), handles Escape, Ctrl+S and leaving
// with unsaved work, and docks the output of the node's last run at the bottom.
import { tr } from '../../i18n';
import React, { useEffect, useRef } from 'react';
import { ArrowLeft, Play, Square } from 'lucide-react';
import { useFlowStore } from '../../store/sessionFlowStore';
import { useUIStore } from '../../store/uiStore';
import { NodeRunOutput } from '../editor/NodeRunOutput';
import { ask } from '../feedback';

interface Props {
  name: string;
  /** Absent while the node does not exist yet. */
  nodeId?: string;
  dirty: boolean;
  /** Ctrl+S: save and stay. */
  onSave: () => void;
  /** Leave the panel; unsaved work was confirmed as lost. */
  onClose: () => void;
  /** Before a run: save what is on screen. False when it cannot be. */
  beforeRun: () => boolean | Promise<boolean>;
  /** Left and right parts of the header, around the run button. */
  heading: React.ReactNode;
  tools?: React.ReactNode;
  primary: React.ReactNode;
  children: React.ReactNode;
}

export const EditorPanel: React.FC<Props> = ({ name, nodeId, dirty, onSave, onClose, beforeRun, heading, tools, primary, children }) => {
  const root = useRef<HTMLDivElement>(null);
  const { nodes, nodeLoading, executeNode, stopNodeExecution } = useFlowStore();
  const node = nodeId ? nodes.find(n => n.id === nodeId) : undefined;
  const running = !!nodeId && !!nodeLoading?.[nodeId];

  const close = async () => {
    if (dirty && !await ask({
      title: nodeId ? tr('Discard the changes made in this panel?') : tr('Discard this new node?'),
      action: tr('Discard'), danger: true,
    })) return false;
    onClose();
    return true;
  };
  const latest = useRef(close);
  useEffect(() => { latest.current = close; });
  useEffect(() => {
    const { setClosePanel } = useUIStore.getState();
    const fn = () => latest.current();
    setClosePanel(fn);
    return () => { if (useUIStore.getState().closePanel === fn) setClosePanel(null); };
  }, []);

  // The canvas underneath is out of reach: no focus, no clicks.
  useEffect(() => {
    const el = root.current;
    if (!el?.parentElement) return;
    const covered = [...el.parentElement.children].filter(c => c !== el && !c.hasAttribute('inert'));
    covered.forEach(c => c.setAttribute('inert', ''));
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    return () => covered.forEach(c => c.removeAttribute('inert'));
  }, []);

  const run = async () => {
    if (!nodeId) return;
    if (running) { stopNodeExecution(nodeId); return; }
    if (await beforeRun()) setTimeout(() => executeNode(nodeId), 0);
  };

  return (
    <div ref={root} className="tc-brick" role="region" aria-label={name} tabIndex={-1}
      onKeyDown={e => {
        e.stopPropagation(); // the canvas has shortcuts of its own (Delete, Ctrl+C…)
        if (e.defaultPrevented) return;
        if (e.key === 'Escape' && !(e.target as HTMLElement).closest('.monaco-editor')) { e.preventDefault(); close(); }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave(); }
      }}>
      <header className="tc-brick-bar">
        <button type="button" onClick={close} className="tc-btn ghost" title={tr('Return to the graph (Esc)')}><ArrowLeft size={12} />{' '}{tr('Graph')}</button>
        {heading}
        {tools}
        {nodeId && (
          <button type="button" onClick={run} className={`tc-btn${running ? ' danger' : ''}`} title={running ? tr('Stop this node') : dirty ? tr('Save, then run this node') : tr('Run this node')}>
            {running ? <Square size={12} /> : <Play size={12} />} {running ? tr('Stop') : tr('Run node')}
          </button>
        )}
        {primary}
      </header>
      {children}
      {node && <NodeRunOutput running={running} status={node.data?.executionStatus} error={node.data?.executionError} output={node.data?.output} executionTime={node.data?.executionTime} />}
    </div>
  );
};
