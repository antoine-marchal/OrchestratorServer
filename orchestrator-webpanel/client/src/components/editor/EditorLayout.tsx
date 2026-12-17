import React, { useContext, useEffect, useRef, useState } from 'react';
import { useSessionStore } from '../../store/sessionStore';
import type { editor } from 'monaco-editor';
import { AssistantContext } from './assistant/context';
import { AssistantPanel } from './assistant/AssistantPanel';
import NodeFileTree from './NodeFileTree';
import NodeCodePanel from './NodeCodePanel';
import VersionHistoryPanel from './VersionHistoryPanel';

interface EditorLayoutProps {
  graphPanel: React.ReactNode;
  artifactPaths?: string[];
  embedded?: boolean;
  flowId?: string;
  showVersions?: boolean;
  onToggleVersions?: () => void;
  /** Extra section shown in the file tree under the nodes (flow artifacts). */
  treeExtra?: React.ReactNode;
}

export const EditorLayout: React.FC<EditorLayoutProps> = ({ graphPanel, flowId, showVersions, onToggleVersions, treeExtra, artifactPaths = [] }) => {
  const assistant = useContext(AssistantContext);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const sessionStore = useSessionStore();
  const flowState = sessionStore.getActiveFlowState();
  const activeCard = flowState?.activeCard ?? 'graph';
  const editingNodeId = flowState?.editingNodeId ?? null;
  const [treeWidth, setTreeWidth] = useState(200);
  const [versionsWidth, setVersionsWidth] = useState(280);
  const drag = useRef<{ x: number; w: number; side: 'left' | 'right' } | null>(null);
  // Below this width a docked version panel would squeeze the canvas to a
  // sliver, so it floats over the canvas instead.
  const rootRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 1100));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Docked side by side when there is room; when narrow both float over the
  // canvas, so opening one closes the other.
  const assistantOpen = !!assistant?.open;
  useEffect(() => {
    if (assistantOpen && narrow && showVersions) onToggleVersions?.();
  }, [assistantOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (showVersions && narrow && assistantOpen) assistant?.toggle();
  }, [showVersions]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!drag.current) return;
      const dx = e.clientX - drag.current.x;
      if (drag.current.side === 'left') {
        setTreeWidth(Math.min(Math.max(drag.current.w + dx, 100), 420));
      } else {
        // Right handle: drag left to widen.
        setVersionsWidth(Math.min(Math.max(drag.current.w - dx, 200), 560));
      }
    };
    const onUp = () => {
      if (!drag.current) return;
      drag.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, []);

  return (
    <div ref={rootRef} className="relative flex h-full w-full overflow-hidden">
      {/* Node file tree sidebar — resizable */}
      <div style={{ width: treeWidth, flexShrink: 0, overflow: 'hidden' }}>
        <NodeFileTree extraSection={treeExtra} />
      </div>

      {/* Drag handle */}
      <div
        onMouseDown={e => {
          drag.current = { x: e.clientX, w: treeWidth, side: 'left' };
          document.body.style.cursor = 'ew-resize';
          document.body.style.userSelect = 'none';
        }}
        style={{
          width: 9, cursor: 'ew-resize', flexShrink: 0,
          background: 'var(--surface)', borderRight: '1px solid var(--border)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        <div style={{ width: 3, height: 24, borderLeft: '1px solid var(--border)', borderRight: '1px solid var(--border)' }} />
      </div>

      {/* Main panel — switches between graph and code editor */}
      <div className="flex-1 min-w-0 overflow-hidden">
        {activeCard === 'code' && editingNodeId ? (
          <NodeCodePanel key={editingNodeId} nodeId={editingNodeId} editorRef={editorRef} />
        ) : (
          graphPanel
        )}
      </div>

      {/* One conversation per flow session: it follows the graph and the script being edited. */}
      {assistant && <AssistantPanel key={JSON.stringify([flowId, sessionStore.activeSessionId])}
        flowId={flowId} editorRef={editorRef} nodeId={activeCard === 'code' ? editingNodeId : null}
        artifactPaths={artifactPaths} narrow={narrow}/>}

      {showVersions && narrow && (
        <div
          className="absolute top-0 right-0 bottom-0 z-20"
          style={{
            width: Math.min(versionsWidth, 320),
            boxShadow: '0 12px 32px -8px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.18)',
          }}
        >
          <VersionHistoryPanel flowId={flowId} />
        </div>
      )}

      {showVersions && !narrow && (
        <>
          <div
            onMouseDown={e => {
              drag.current = { x: e.clientX, w: versionsWidth, side: 'right' };
              document.body.style.cursor = 'ew-resize';
              document.body.style.userSelect = 'none';
            }}
            style={{
              width: 9, cursor: 'ew-resize', flexShrink: 0,
              background: 'var(--surface)', borderLeft: '1px solid var(--border)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            <div style={{ width: 3, height: 24, borderLeft: '1px solid var(--border)', borderRight: '1px solid var(--border)' }} />
          </div>
          <div style={{ width: versionsWidth, flexShrink: 0, overflow: 'hidden' }}>
            <VersionHistoryPanel flowId={flowId} />
          </div>
        </>
      )}
    </div>
  );
};

export default EditorLayout;
