import { useEffect } from 'react';

interface KeyboardShortcutsConfig {
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  selectedNodes: string[];
  copySelectedNodes: (nodeIds: string[]) => void;
  handlePasteNodes: () => void;
  editorModal: { isOpen: boolean };
  isOutputZoneActive: boolean;
  isTitleEditing: boolean;
  isMouseOverConsole: boolean;
}

// Canvas shortcuts. Only undo/redo/copy/paste are bound: the editor used to
// bind Ctrl+N/D/R/P/W too, which hijacked the browser's own shortcuts (new
// window, bookmark, reload, print, close tab) and let Ctrl+D erase the whole
// flow in one keystroke. Those actions stay on the toolbar.
const isEditableTarget = () => {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
};

export const useKeyboardShortcuts = (config: KeyboardShortcutsConfig) => {
  const {
    undo,
    redo,
    canUndo,
    canRedo,
    selectedNodes,
    copySelectedNodes,
    handlePasteNodes,
    editorModal,
    isOutputZoneActive,
    isTitleEditing,
    isMouseOverConsole,
  } = config;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      // Text fields keep their native undo/copy/paste.
      if (editorModal.isOpen || isTitleEditing || isEditableTarget()) return;
      const skipClipboard = isOutputZoneActive || isMouseOverConsole;

      switch (event.key.toLowerCase()) {
        case 'z':
          event.preventDefault();
          if (event.shiftKey) { if (canRedo()) redo(); }
          else if (canUndo()) undo();
          break;
        case 'y':
          event.preventDefault();
          if (canRedo()) redo();
          break;
        case 'c':
          if (!skipClipboard && selectedNodes.length > 0) {
            event.preventDefault();
            copySelectedNodes(selectedNodes);
          }
          break;
        case 'v':
          if (!skipClipboard) {
            event.preventDefault();
            handlePasteNodes();
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    undo,
    redo,
    canUndo,
    canRedo,
    selectedNodes,
    copySelectedNodes,
    handlePasteNodes,
    editorModal.isOpen,
    isOutputZoneActive,
    isTitleEditing,
    isMouseOverConsole,
  ]);
};
