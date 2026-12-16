import React from 'react';
import { Panel } from '@xyflow/react';
import { AssistantContext } from './editor/assistant/context';
import NodeCreationMenu from './NodeCreationMenu';
import {
  Bot, Save,
  Upload,
  Trash2,
  PlayCircle,
  Network,
  Plus,
  FilePlus,
  Square,
  Undo2,
  Redo2,
  Copy,
  ClipboardPaste,
  History,
  BookmarkPlus,
  Eraser,
  type LucideIcon,
} from 'lucide-react';

interface FlowEditorToolbarProps {
  embedded?: boolean;
  readOnly?: boolean;

  // File operations
  createNewFlow: () => void;
  saveFlow: () => void;
  loadFlow: () => void;

  // Flow operations
  clearFlow: () => void;
  executeFlow: () => void;
  stopFlow: () => void;

  // History
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;

  // Clipboard
  handleCopyNodes: () => void;
  handlePasteNodes: () => void;
  selectedNodes: string[];

  // Utility
  handlePrettifyFlow: () => void;
  clearAllOutputs: () => void;

  // Add node
  handleAddNodeClick: () => void;
  dropdownMenu: boolean;
  addNewNode: (type: string, position?: { x: number; y: number }) => void;

  // Versions panel toggle
  versionsVisible?: boolean;
  onToggleVersions?: () => void;
  // Force an immediate version snapshot (bypasses autosave debounce)
  onForceSaveVersion?: () => void;
}

// One flat, tokenised bar (DESIGN.md: The One Blue Rule, Color-Is-State).
// Icons are neutral; only a pressed toggle takes the cobalt, only the
// destructive actions turn red, and only on hover.
const ToolButton: React.FC<{
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  danger?: boolean;
}> = ({ icon: Icon, label, shortcut, onClick, disabled, pressed, danger }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    aria-pressed={pressed}
    title={shortcut ? `${label} (${shortcut})` : label}
    className={`tc-icon-btn tc-canvas-tool${danger ? ' danger' : ''}${pressed ? ' is-pressed' : ''}`}
  >
    <Icon size={15} strokeWidth={1.75} />
  </button>
);

function AssistantButton() {
  const assistant = React.useContext(AssistantContext);
  return assistant && <ToolButton icon={Bot} label="AI assistant" onClick={assistant.toggle} pressed={assistant.open}/>;
}

const Divider = () => <span className="tc-canvas-toolbar-sep" aria-hidden="true" />;

const FlowEditorToolbar: React.FC<FlowEditorToolbarProps> = ({
  embedded = false,
  readOnly = false,
  createNewFlow,
  saveFlow,
  loadFlow,
  clearFlow,
  executeFlow,
  stopFlow,
  undo,
  redo,
  canUndo,
  canRedo,
  handleCopyNodes,
  handlePasteNodes,
  selectedNodes,
  handlePrettifyFlow,
  clearAllOutputs,
  handleAddNodeClick,
  dropdownMenu,
  addNewNode,
  versionsVisible,
  onToggleVersions,
  onForceSaveVersion,
}) => {
  if (readOnly) return null;

  return (
    <Panel position="top-right">
      <div className="tc-canvas-toolbar" role="toolbar" aria-label="Canvas tools">
        {!embedded && (
          <>
            <ToolButton icon={FilePlus} label="New flow" onClick={createNewFlow} />
            <ToolButton icon={Save} label="Save flow" onClick={saveFlow} />
            <ToolButton icon={Upload} label="Load flow" onClick={loadFlow} />
            <Divider />
          </>
        )}
        {/* Debug run inside the editor (outputs land on the nodes). The page
            header's Execute dispatches a recorded server execution instead. */}
        <ToolButton icon={PlayCircle} label="Run in editor" onClick={executeFlow} />
        <ToolButton icon={Square} label="Stop running nodes" onClick={stopFlow} danger />
        <Divider />
        <ToolButton icon={Undo2} label="Undo" shortcut="Ctrl+Z" onClick={undo} disabled={!canUndo()} />
        <ToolButton icon={Redo2} label="Redo" shortcut="Ctrl+Y" onClick={redo} disabled={!canRedo()} />
        <Divider />
        <ToolButton icon={Copy} label="Copy selected nodes" shortcut="Ctrl+C" onClick={handleCopyNodes} disabled={selectedNodes.length === 0} />
        <ToolButton icon={ClipboardPaste} label="Paste nodes" shortcut="Ctrl+V" onClick={handlePasteNodes} />
        <Divider />
        <AssistantButton/>
        <ToolButton icon={Network} label="Auto-layout nodes" onClick={handlePrettifyFlow} />
        <ToolButton icon={Eraser} label="Clear all node outputs" onClick={clearAllOutputs} />
        {!embedded && <ToolButton icon={Trash2} label="Erase flow" onClick={clearFlow} danger />}
        {(onToggleVersions || onForceSaveVersion) && <Divider />}
        {onToggleVersions && (
          <ToolButton icon={History} label={versionsVisible ? 'Hide version history' : 'Show version history'} onClick={onToggleVersions} pressed={!!versionsVisible} />
        )}
        {onForceSaveVersion && (
          <ToolButton icon={BookmarkPlus} label="Save a version now" onClick={onForceSaveVersion} />
        )}
        <Divider />
        <div className="relative">
          <button
            type="button"
            onClick={handleAddNodeClick}
            aria-haspopup="menu"
            aria-expanded={dropdownMenu}
            className="tc-btn"
            style={{ height: 28, padding: '0 10px', gap: 6 }}
          >
            <Plus size={14} />
            Add node
          </button>
          {dropdownMenu && <NodeCreationMenu onAddNode={addNewNode} type="dropdown" />}
        </div>
      </div>
    </Panel>
  );
};

export default FlowEditorToolbar;
