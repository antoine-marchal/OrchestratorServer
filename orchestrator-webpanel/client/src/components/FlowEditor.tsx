import { tr } from '../i18n';
import type { Edge, Node } from '../types/xyflow';
import React, { useCallback, useEffect, useState, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import FlowNodeCreationModal from './FlowNodeCreationModal';
import MdmBrickPanel, { type MdmBrickResult } from './mdm/MdmBrickPanel';
import PlaywrightBrickPanel, { type PlaywrightBrickResult } from './playwright/PlaywrightBrickPanel';
import type { BrickThen } from './brick/BrickPanel';
import type { NodeData } from '../types/node';
import { nodeViews, openNodeView } from '../utils/nodeViews';
import PlaywrightScriptEditor from './playwright/PlaywrightScriptEditor';
import { listScripts } from '../utils/playwrightScripts';
import { hashCode, isCodeTweaked } from '../utils/mdmBrick';
import FlowEditorToolbar from './FlowEditorToolbar';
import { AssistantContext } from './editor/assistant/context';
import NodeCreationMenu from './NodeCreationMenu';
import { useContextMenu, type ContextMenuItem } from './ContextMenu';
import { Code2, Play, Square, PencilLine, CopyPlus, Copy, Flag, Trash2, Unlink, Network, Database, AppWindow, ScanEye } from 'lucide-react';
import { nodeTypeIconClass } from '../constants/nodeTypes';

import {
  ReactFlow, Background, BackgroundVariant, Controls, MiniMap, NodeTypes, OnNodesChange, Connection, getOutgoers, addEdge, applyNodeChanges, useReactFlow, ReactFlowProvider, IsValidConnection } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useFlowStore } from '../store/sessionFlowStore';
import { useSessionStore } from '../store/sessionStore';
import { ask, toast } from './feedback';
import { useUIStore } from '../store/uiStore';
import { useFlowLibraryStore } from '../store/flowLibraryStore';
import { flowsApi } from '../api';
import { openFlowNodeEditor, makeFlowNode } from '../store/flowNodeContent';
import { sanitizeNodesForSave, sanitizeEdgesForSave } from '../utils/flowSanitize';
import CustomNode from './node/CustomNode';
import Console from './Console';
import { useTheme } from '../context/ThemeContext';
import { NODE_TYPES } from '../constants/nodeTypes';
import { getLayoutedElements } from '../utils/flowLayout';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import {
  handleFlowNodeFromFile as flowNodeFromFileHandler,
  handleFlowNodeFromLibrary as flowNodeFromLibraryHandler,
  handleFlowNodeNewSession as flowNodeNewSessionHandler,
} from '../utils/flowNodeHandlers';

import CommentNode from './node/CommentNode';

// Minimap: failures in the err signal, everything else neutral (Color-Is-State).
const minimapNodeColor = (n: Node) => {
  const s = (n.data as any)?.executionStatus;
  if (s === 'failed') return 'var(--err)';
  if (s === 'running' || s === 'retrying') return 'var(--warn)';
  return 'var(--border-strong)';
};

const nodeTypes: NodeTypes = {
  custom: CustomNode,
  comment: CommentNode,
};

interface FlowEditorProps {
  embedded?: boolean;
  readOnly?: boolean;
  flowId?: string;
  versionsVisible?: boolean;
  onToggleVersions?: () => void;
}

function Flow({ embedded = false, readOnly = false, flowId, versionsVisible, onToggleVersions }: FlowEditorProps) {
  const navigate = useNavigate();
  const { theme } = useTheme();
  const edgeLabelStyles = useMemo(() => {
    return {
      labelStyle: {
        fontSize: 11,
        fontFamily: 'var(--font-mono)',
        fill: 'var(--text-2)',
      },
      labelBgStyle: {
        fill: 'var(--surface)',
      },
      labelBgPadding: [8, 4] as [number, number],
      labelBgBorderRadius: 4,
    };
  }, [theme]);

  const {
    nodes,
    edges,
    setNodes,
    setEdges,
    saveFlow,
    loadFlow,
    executeFlow,
    stopFlow,
    panOnDrag,
    zoomOnScroll,
    clearFlow,
    updateNodeData,
    openEditorModal,
    clearAllOutputs,
    // History navigation
    undo,
    redo,
    canUndo,
    canRedo,
    // Copy/Paste functionality
    copySelectedNodes,
    pasteNodes,
    // Additional state needed for keyboard shortcuts
    isOutputZoneActive,
    isTitleEditing,
    editorModal,
    isMouseOverConsole,
    addToHistory,
    setNodesWithHistory,
    executeNode,
    stopNodeExecution,
    nodeLoading,
    setStarterNode,
    removeNode,
    removeConnection,
    setGraphWithHistory,
  } = useFlowStore();
  const nodeMenu = useContextMenu();

  // Add state for edge animations
  const { fitView, getNodes, getEdges, screenToFlowPosition } = useReactFlow();
  const [contextMenu, setContextMenu] = useState<null | {
    x: number;
    y: number;
    flowX: number;
    flowY: number;
    /** Tells one right-click from the next, even at the same point. */
    opened: number;
  }>(null);

  const [dropdownMenu, setDropdownMenu] = useState(false);
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  // Transient hint shown when a connection drag is rejected by
  // isValidConnection (otherwise the drag just vanishes with no explanation).
  const [connectHint, setConnectHint] = useState<string | null>(null);
  const connectStartNodeRef = useRef<string | null>(null);
  const connectMadeRef = useRef(false);
  const connectHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [flowNodeModal, setFlowNodeModal] = useState<{
    isOpen: boolean;
    position?: { x: number; y: number };
  }>({ isOpen: false });

  // Get active session ID to detect session switches
  const activeSessionId = useSessionStore((state) => state.activeSessionId);
  const prevSessionIdRef = useRef<string | null>(null);

  // Some browsers/layouts mount this editor before the container has a real
  // size (e.g. it's inside a tab that just became visible). When that happens
  // ReactFlow measures 0×0, `fitView` is a no-op and `onlyRenderVisibleElements`
  // culls every node — so the canvas looks empty until a resize/scroll forces a
  // re-measure. Watch the wrapper and re-fit the first time it has real
  // dimensions so the graph shows up immediately.
  const wrapperRef = useRef<HTMLDivElement>(null);
  const didInitialFitRef = useRef(false);
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (didInitialFitRef.current) return;
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) {
        didInitialFitRef.current = true;
        // Defer a frame so ReactFlow has picked up the same dimensions.
        requestAnimationFrame(() => {
          fitView({ padding: 0.2, minZoom: 0.3, maxZoom: 1.5 });
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitView]);

  // Auto-fit view when switching sessions
  useEffect(() => {
    // Skip on initial render (when prevSessionIdRef is null and we're just mounting)
    if (prevSessionIdRef.current !== null && prevSessionIdRef.current !== activeSessionId) {
      // Session changed - fit view with a small delay to let nodes render
      setTimeout(() => {
        fitView({
          padding: 0.2,
          duration: 400,
          minZoom: 0.5,
          maxZoom: 1.5,
        });
      }, 50);
    }
    prevSessionIdRef.current = activeSessionId;
  }, [activeSessionId, fitView]);

  // Force a version snapshot on the server right now (bypasses the autosave
  // debounce window). Push the live graph first so the snapshot captures the latest
  // edits, then create the manual version and reveal the history panel so the new
  // entry is visible. The flow is its canonical session: from another tab, the
  // canvas shows something else and must not replace it.
  const forceSaveVersion = useCallback(async () => {
    if (!flowId) return;
    try {
      // Use the shared sanitizer so manual snapshots strip exactly the same
      // transient UI/run state as autosave (selection, drag, measured size,
      // output, executionTime, …) — keeps git diffs to real edits.
      const canonical = useSessionStore.getState().getCanonicalSession(flowId);
      const graph = canonical && canonical.id !== activeSessionId ? canonical.flowState : { nodes: getNodes(), edges: getEdges() };
      const cleanNodes = sanitizeNodesForSave((graph.nodes || []) as any[]);
      const cleanEdges = sanitizeEdgesForSave((graph.edges || []) as any[]);
      // Await the persist so the snapshot below sees the latest graph. A refused
      // save is reported by the SaveErrorBar; there is nothing new to snapshot.
      if (!await useFlowLibraryStore.getState().updateFlow(flowId, { nodes: cleanNodes, edges: cleanEdges })) return;
      await flowsApi.createVersion(flowId);
      if (!versionsVisible) onToggleVersions?.();
    } catch (e) {
      console.error('Force save version failed:', e);
      toast.err(tr('The version was not created: {0}', e instanceof Error ? e.message : String(e)));
    }
  }, [flowId, activeSessionId, getNodes, getEdges, versionsVisible, onToggleVersions]);

  // Function to create a new flow
  const createNewFlow = async () => {
    if (nodes.length > 0 && !await ask({ title: tr('Start a new flow?'), body: tr('The current canvas is cleared (Ctrl+Z restores it).'), action: tr('New flow'), danger: true })) return;
    clearFlow(); // This clears nodes, edges, and sets flowPath to null
    // TODO: Replace with browser API for title management
    // window.electronAPI?.setTitle?.('New Flow');
  };

  // Toolbar "Erase Flow": confirm, and stay undoable (clearFlow keeps history).
  const eraseFlow = useCallback(async () => {
    if (nodes.length === 0) return;
    if (!await ask({ title: tr('Erase all {0} node{1} from this flow?', nodes.length, nodes.length > 1 ? 's' : ''), body: tr('Ctrl+Z restores them.'), action: tr('Erase flow'), danger: true })) return;
    clearFlow();
  }, [nodes.length, clearFlow]);

  // Handle copy selected nodes
  const handleCopyNodes = useCallback(() => {
    if (selectedNodes.length > 0) {
      copySelectedNodes(selectedNodes);
    }
  }, [selectedNodes, copySelectedNodes]);

  // Handle paste nodes with deselection
  const handlePasteNodes = useCallback(() => {
    pasteNodes();
    // Note: pasteNodes now handles deselection internally
  }, [pasteNodes]);

  const assistantOpen = React.useContext(AssistantContext)?.open;
  useEffect(() => {
    const fit = () => requestAnimationFrame(() => requestAnimationFrame(() => fitView({ padding: 0.2, maxZoom: 1.5 })));
    if (assistantOpen) fit();
    window.addEventListener('ai-graph-applied', fit);
    return () => window.removeEventListener('ai-graph-applied', fit);
  }, [fitView, assistantOpen]);

  const handlePrettifyFlow = () => {
    // Only layout non-comment nodes
    const nonCommentNodes = nodes.filter((n) => n.type !== 'comment');
    const commentNodes = nodes.filter((n) => n.type === 'comment');
    const layoutedNodes = getLayoutedElements(nonCommentNodes, edges);

    // Merge back comment nodes, preserving their original positions
    const allNodes = [...layoutedNodes, ...commentNodes].sort((a, b) => {
      // Keep original order (optional)
      return nodes.findIndex((n) => n.id === a.id) - nodes.findIndex((n) => n.id === b.id);
    });

    setNodesWithHistory(allNodes); // one undoable step

    setTimeout(() => {
      fitView({
        padding: 0.2,
        duration: 800,
        minZoom: 0.5,
        maxZoom: 1.5,
      });
    }, 50);
  };

  // Add keyboard shortcuts
  useKeyboardShortcuts({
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
  });

  const isValidConnection: IsValidConnection = useCallback(
    (connection) => {
      // we are using getNodes and getEdges helpers here
      // to make sure we create isValidConnection function only once
      const nodes = getNodes();
      const edges = getEdges();
      const target = nodes.find((node) => node.id === connection.target);
      const hasCycle = (node: Node, visited = new Set()) => {
        if (visited.has(node.id)) return false;

        visited.add(node.id);

        // Goto nodes are explicit, condition-guarded loop points. A cycle that
        // closes through a Goto can always terminate (its condition decides
        // whether to jump), so paths through a Goto are NOT illegal infinite
        // loops — stop traversal here. Cycles with no Goto on the path are real
        // infinite loops and stay blocked.
        if ((node.data as any)?.type === 'goto') return false;

        for (const outgoer of getOutgoers(node, nodes, edges)) {
          if (outgoer.id === connection.source) return true;
          if (hasCycle(outgoer, visited)) return true;
        }
      };
      if (!target) return false;
      if (target.id === connection.source) return false;
      return !hasCycle(target);
    },
    [getNodes, getEdges]
  );

  const onNodesChange: OnNodesChange = useCallback(
    (changes) => {
      // Selection and measurement events can outlive their canvas. Never
      // apply the old graph to the session that just became active.
      if (useSessionStore.getState().activeSessionId !== activeSessionId) return;
      // Check if any of the changes is a position change (dragging)
      const hasDragChange = changes.some(
        (change) => change.type === 'position' && change.dragging !== undefined
      );

      // If there's a drag change, update the dragging state
      if (hasDragChange) {
        const isDraggingNow = changes.some(
          (change) => change.type === 'position' && change.dragging === true
        );

        if (isDraggingNow !== isDragging) {
          setIsDragging(isDraggingNow);

          // If dragging just ended, add to history
          if (isDragging && !isDraggingNow) {
            // Add to history after the position update is applied
            setTimeout(() => {
              addToHistory();
            }, 0);
          }
        }
      }

      // During dragging, don't add to history
      if (isDragging) {
        // Apply changes directly without adding to history
        const updatedNodes = applyNodeChanges(changes, nodes);
        // Use the store's set function directly to avoid adding to history
        setNodes(updatedNodes);
      } else {
        // For non-dragging changes, use the normal setNodes which adds to history
        setNodes((nds) => applyNodeChanges(changes, nds));
      }
    },
    [setNodes, isDragging, nodes, addToHistory, activeSessionId]
  );

  // Build dashed, labeled edges for forwardInput + restyle real edges if they match
  const displayEdges = useMemo<Edge[]>(() => {
    // Map forward pairs and the condition text(s)
    const forwardLabels = new Map<string, string[]>();
    const nodeIds = new Set(nodes.map((n) => n.id));

    nodes.forEach((n) => {
      if (n.data?.type !== 'goto') return;
      const conds = Array.isArray(n.data?.conditions) ? n.data.conditions : [];
      conds.forEach((c: any) => {
        if (!c?.forwardInput) return;
        const targets: string[] = (Array.isArray(c?.goto) ? c.goto : c?.goto ? [c.goto] : []);
        targets.forEach((t) => {
          if (!nodeIds.has(t)) return;
          const key = `${n.id}->${t}`;
          const label = (c.expr ?? '').trim() || '(no expr)';
          if (!forwardLabels.has(key)) forwardLabels.set(key, []);
          forwardLabels.get(key)!.push(label);
        });
      });
    });

    // Helper to join multiple conditions to the same (source,target)
    const labelFor = (key: string) => {
      const arr = forwardLabels.get(key);
      if (!arr || arr.length === 0) return undefined;
      return arr.length === 1 ? arr[0] : arr.map((s) => `(${s})`).join(' OR ');
    };

    // Edge state follows its source node (Color-Is-State): motion only while
    // the source runs, the err signal when it failed, a calm line otherwise.
    const statusOf = new Map(nodes.map((n) => [n.id, n.data?.executionStatus]));
    const stateStyle = (source: string) => {
      const s = statusOf.get(source);
      if (s === 'running' || s === 'retrying') return { animated: true, stroke: 'var(--warn)' };
      if (s === 'failed') return { animated: false, stroke: 'var(--err)' };
      return { animated: false, stroke: 'var(--text-3)' };
    };

    // Restyle any existing edges that match a forward pair + attach label
    const restyled = edges.map((e) => {
      const key = `${e.source}->${e.target}`;
      const st = stateStyle(e.source);
      if (!forwardLabels.has(key)) {
        return {
          ...e,
          animated: st.animated,
          style: { ...(e.style || {}), strokeDasharray: st.animated ? '6 4' : undefined, strokeWidth: 1.5, stroke: st.stroke },
        };
      }
      return {
        ...e,
        style: { ...(e.style || {}), strokeDasharray: '4 6', strokeWidth: 1.25, stroke: st.stroke },
        animated: st.animated,
        label: labelFor(key),
        data: { ...(e.data || {}), __forwardOverlay: false },
      };
    });

    // Add synthetic dashed edges for forward pairs that don't exist as real edges
    const existingKeys = new Set(restyled.map((e) => `${e.source}->${e.target}`));
    const synthetic: Edge[] = [];
    forwardLabels.forEach((_labels, key) => {
      if (existingKeys.has(key)) return;
      const [source, target] = key.split('->');
      synthetic.push({
        id: `fwd-${source}-${target}`,
        source,
        target,
        type: 'smoothstep',
        style: { strokeDasharray: '4 6', strokeWidth: 1.25, opacity: 0.9, stroke: stateStyle(source).stroke },
        animated: stateStyle(source).animated,
        focusable: false,
        deletable: false,
        interactionWidth: 0,
        data: { __forwardOverlay: true },
        zIndex: 0,
        label: labelFor(key),
        labelStyle: edgeLabelStyles.labelStyle,
        labelBgStyle: edgeLabelStyles.labelBgStyle,
        labelBgPadding: edgeLabelStyles.labelBgPadding,
        labelBgBorderRadius: edgeLabelStyles.labelBgBorderRadius,
      });
    });

    return [...restyled, ...synthetic];
  }, [nodes, edges, edgeLabelStyles]);

  const onConnect = useCallback(
    (params: Connection) => {
      connectMadeRef.current = true;
      setEdges((eds) => addEdge({ ...params, id: `e${Date.now()}` }, eds));
    },
    [setEdges]
  );

  const showConnectHint = useCallback((msg: string) => {
    setConnectHint(msg);
    if (connectHintTimer.current) clearTimeout(connectHintTimer.current);
    connectHintTimer.current = setTimeout(() => setConnectHint(null), 4000);
  }, []);

  const onConnectStart = useCallback(
    (_e: unknown, params: { nodeId?: string | null }) => {
      connectStartNodeRef.current = params?.nodeId ?? null;
      connectMadeRef.current = false;
    },
    []
  );

  // ReactFlow drops a rejected connection silently (isValidConnection returned
  // false). Detect the case where the drag ended on another node's handle but
  // no edge was created, and explain why — almost always a cycle, which the
  // editor forbids (loops are expressed via a Goto node's condition instead).
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent) => {
      if (connectMadeRef.current) return;
      // During a connection drag ReactFlow overlays a connection line, so
      // event.target is usually that line, not the handle under the cursor.
      // Resolve what's actually beneath the drop point instead.
      const pt: { clientX: number; clientY: number } | undefined =
        'changedTouches' in event ? event.changedTouches[0] : (event as MouseEvent);
      const el = pt ? (document.elementFromPoint(pt.clientX, pt.clientY) as Element | null) : null;
      const handle = el?.closest?.('.react-flow__handle');
      if (!handle) return; // dropped on empty canvas — normal cancel, no hint
      const targetNodeId = handle.closest('.react-flow__node')?.getAttribute('data-id') ?? null;
      const sourceNodeId = connectStartNodeRef.current;
      if (targetNodeId && sourceNodeId && targetNodeId === sourceNodeId) {
        showConnectHint(tr("Can't connect a node to itself."));
      } else {
        showConnectHint(tr('Connection blocked — it would create a loop. To loop back, use a Goto node condition.'));
      }
    },
    [showConnectHint]
  );

  useEffect(() => () => { if (connectHintTimer.current) clearTimeout(connectHintTimer.current); }, []);

  const getUniqueNodeLabel = (baseLabel: string) => {
    const existingLabels = nodes.map((node) => node.data.label);
    let counter = 1;
    let newLabel = baseLabel;

    while (existingLabels.includes(newLabel)) {
      newLabel = `${baseLabel} ${counter}`;
      counter++;
    }

    return newLabel;
  };

  // For context menu (right-click in pane)
  const handlePaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      // screenToFlowPosition takes screen (client) coordinates as they are.
      const flowPoint = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      setContextMenu({
        x: event.clientX, // <- screen X for menu position
        y: event.clientY, // <- screen Y; the menu keeps itself inside the window
        flowX: flowPoint.x, // <- if you want to use for node creation
        flowY: flowPoint.y,
        opened: event.timeStamp,
      });
      setDropdownMenu(false);
    },
    [screenToFlowPosition]
  );

  // For Add Node button (dropdown)
  const handleAddNodeClick = () => {
    setDropdownMenu(true);
    setContextMenu(null); // close context menu if open
  };

  const closeMenus = () => {
    setContextMenu(null);
    setDropdownMenu(false);
  };

  // Escape closes whichever add-node menu is open.
  useEffect(() => {
    if (!contextMenu && !dropdownMenu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setContextMenu(null); setDropdownMenu(false); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [contextMenu, dropdownMenu]);

  // When clicking anywhere else, close all menus
  const handlePaneClick = () => {
    closeMenus();
  };

  // ── Right-click menus on nodes and edges ──────────────────────────────────
  const duplicateNodes = (ids: string[]) => {
    const picked = nodes.filter((n) => ids.includes(n.id));
    if (!picked.length) return;
    const stamp = Date.now();
    const copies = picked.map((n, i) => ({
      ...n,
      id: `node-${stamp}-${i}`,
      selected: true,
      position: { x: n.position.x + 40, y: n.position.y + 40 },
      data: {
        ...n.data,
        label: n.type === 'comment' ? n.data.label : getUniqueNodeLabel(String(n.data?.label || 'Node')),
        isStarterNode: false,
        output: undefined, executionStatus: undefined, executionError: undefined, executionTime: undefined,
      },
    }));
    setNodesWithHistory([...nodes.map((n) => ({ ...n, selected: false })), ...copies] as any);
  };
  const focusNodeTitle = (id: string) => {
    const input = document.querySelector<HTMLInputElement>(`.react-flow__node[data-id="${CSS.escape(id)}"] input[aria-label="Node name"]`);
    input?.focus();
    input?.select();
  };

  const handleNodeContextMenu = (event: React.MouseEvent, node: Node) => {
    const selection = selectedNodes.includes(node.id) && selectedNodes.length > 1 ? selectedNodes : [node.id];
    if (selection.length > 1) {
      nodeMenu.open(event, [
        { caption: tr('{0} nodes', selection.length) },
        { label: tr('Duplicate'), icon: CopyPlus, onSelect: () => duplicateNodes(selection) },
        { label: tr('Copy'), icon: Copy, hint: tr('Ctrl+C'), onSelect: () => copySelectedNodes(selection) },
        { label: tr('Auto-layout'), icon: Network, onSelect: () => handlePrettifyFlow() },
        'separator',
        {
          label: tr('Delete {0} nodes', selection.length), icon: Trash2, danger: true,
          disabled: selection.some((id) => nodeLoading?.[id]),
          onSelect: () => {
            const keep = new Set(selection);
            setGraphWithHistory(
              nodes.filter((n) => !keep.has(n.id)),
              edges.filter((e) => !keep.has(e.source) && !keep.has(e.target)),
            );
          },
        },
      ], 'Node selection');
      return;
    }
    const type = String(node.data?.type || node.type || '');
    const isComment = node.type === 'comment';
    const hasCode = !isComment && !['variable', 'flow', 'goto'].includes(type);
    const runnable = !isComment && !['variable', 'goto'].includes(type) && type !== 'flow';
    const running = !!nodeLoading?.[node.id];
    const items: ContextMenuItem[] = [];
    if (hasCode) items.push({ label: tr('Edit code'), icon: Code2, iconClassName: nodeTypeIconClass(type), onSelect: () => useSessionStore.getState().openNodeEditor(node.id) });
    if (node.data?.mdm) items.push({ label: tr('Configure MDM brick'), icon: Database, iconClassName: nodeTypeIconClass('mdm'), onSelect: () => useUIStore.getState().setMdmNodeId(node.id) });
    if (node.data?.playwright) items.push({ label: tr('Configure Playwright brick'), icon: AppWindow, iconClassName: nodeTypeIconClass('playwright'), onSelect: () => useUIStore.getState().setPlaywrightNodeId(node.id) });
    if (node.data?.playwright && listScripts(node.data.code || '', node.data.playwright).length) items.push({ label: tr('Edit evaluated JavaScript'), icon: ScanEye, iconClassName: nodeTypeIconClass('playwright'), onSelect: () => useUIStore.getState().setPlaywrightScriptNodeId(node.id) });
    if (type === 'flow') items.push({ label: tr('Open sub-flow'), icon: Code2, iconClassName: nodeTypeIconClass(type), onSelect: () => handleNodeDoubleClick(event, node) });
    if (runnable) items.push(running
      ? { label: tr('Stop'), icon: Square, danger: true, onSelect: () => stopNodeExecution(node.id) }
      : { label: tr('Run this node'), icon: Play, onSelect: () => executeNode(node.id) });
    if (!isComment) items.push({ label: tr('Rename'), icon: PencilLine, onSelect: () => focusNodeTitle(node.id) });
    items.push('separator');
    items.push({ label: tr('Duplicate'), icon: CopyPlus, onSelect: () => duplicateNodes([node.id]) });
    items.push({ label: tr('Copy'), icon: Copy, hint: tr('Ctrl+C'), onSelect: () => copySelectedNodes([node.id]) });
    if (!isComment) items.push({
      label: node.data?.isStarterNode ? tr('Unset starter node') : tr('Set as starter node'), icon: Flag,
      onSelect: () => setStarterNode(node.id),
    });
    items.push('separator');
    items.push({ label: tr('Delete'), icon: Trash2, danger: true, hint: tr('Del'), disabled: running, onSelect: () => removeNode(node.id) });
    nodeMenu.open(event, items, String(node.data?.label || 'Node'));
  };

  const handleEdgeContextMenu = (event: React.MouseEvent, edge: Edge) => {
    const label = (id: string) => String(nodes.find((n) => n.id === id)?.data?.label || id);
    nodeMenu.open(event, [
      { caption: `${label(edge.source)} → ${label(edge.target)}` },
      { label: tr('Delete connection'), icon: Unlink, danger: true, onSelect: () => removeConnection(edge.id) },
    ], 'Connection');
  };

  const addNewNode = async (type: string, pos?: { x: number; y: number }) => {
    if (readOnly) return;
    // Handle flow node type - show modal for selection
    if (type === 'flow') {
      setFlowNodeModal({ isOpen: true, position: pos });
      closeMenus();
      return;
    }
    const nodeType = NODE_TYPES.find((t) => t.id === type);
    if (!nodeType) return;
    const uniqueLabel = getUniqueNodeLabel(nodeType.label);
    let position = pos;

    if (!position) {
      const container = document.querySelector('.react-flow') as HTMLElement;
      let center;
      if (container) {
        const rect = container.getBoundingClientRect();
        center = { x: rect.width / 2, y: rect.height / 2 };
        position = screenToFlowPosition(center);
      } else {
        position = { x: 100, y: 100 };
      }
      // Cascade away from any node already near this spot so new nodes from the
      // "Add Node" button don't all stack on the exact viewport center.
      const tooClose = (p: { x: number; y: number }) =>
        nodes.some((n) => Math.abs(n.position.x - p.x) < 40 && Math.abs(n.position.y - p.y) < 40);
      let guard = 0;
      while (tooClose(position) && guard < 50) {
        position = { x: position.x + 40, y: position.y + 40 };
        guard++;
      }
    }

    // MDM brick: the assistant creates the node once it is configured.
    if (type === 'mdm') {
      setMdmCreate({ position });
      closeMenus();
      return;
    }

    // Playwright brick: same.
    if (type === 'playwright') {
      setPlaywrightCreate({ position });
      closeMenus();
      return;
    }

    // goto node behavior
    if (type === 'goto') {
      const newNode = {
        id: `node-${Date.now()}`,
        type: 'custom',
        position,
        data: {
          label: tr('Goto'),
          type: 'goto',

          conditions: [
            // starter example row users can edit/remove:
            { expr: 'input < 50', goto: '', forwardInput: true },
          ],
        },
        draggable: true,
      };

      setNodesWithHistory([...nodes, newNode]); // undoable with Ctrl+Z
      closeMenus();
      return;
    }
    // Comment nodes only have label/value, and type "comment"
    const newNode =
      type === 'comment'
        ? {
            id: `node-${Date.now()}`,
            type: 'comment',
            position,
            data: {
              label: uniqueLabel,
              value: nodeType.value || '',
              type: 'comment',
            },
            draggable: true,
          }
        : {
            id: `node-${Date.now()}`,
            type: 'custom',
            position,
            data: {
              label: uniqueLabel,
              type: type,
              language: type === 'variable' ? undefined : type,
              code: type === 'variable' ? undefined : nodeType.code,
              value: type === 'variable' ? nodeType.value : undefined,
            },
            draggable: true,
          };

    setNodesWithHistory([...nodes, newNode]); // undoable with Ctrl+Z
    closeMenus();
  };

  // Handle opening the editor modal for flow nodes
  const handleNodeDoubleClick = async (_event: React.MouseEvent, node: Node) => {
    if (readOnly) return;
    // In browser environment, we can't access external files directly
    // The code is already stored in the node data, so we just open the editor

    if (node.data.type === 'flow') {
      try {
        const { navigateTo } = await openFlowNodeEditor(node, useSessionStore.getState().activeSessionId);
        if (navigateTo) navigate(navigateTo);
      } catch (error) {
        console.error('Error opening flow node:', error);
        toast.err(tr('Error opening flow: {0}', error instanceof Error ? error.message : String(error)));
      }
      return;
    } else if (node.data.mdm) {
      useUIStore.getState().setMdmNodeId(node.id);
    } else if (node.data.playwright) {
      useUIStore.getState().setPlaywrightNodeId(node.id);
    } else if (node.data.type !== 'goto' && node.data.type !== 'variable') {
      // For other node types (not goto, variable), open the regular editor modal
      openEditorModal(node.id);
    }
  };

  // Track selected nodes
  const onSelectionChange = useCallback(({ nodes }: { nodes: Node[] }) => {
    setSelectedNodes(nodes.map((node) => node.id));
  }, []);

  // Handle flow node creation from an existing session — live OR closed. A
  // closed session has no store entry, so reconstruct its snapshot from any flow
  // node that still references it (avoids the "Session not found" error).
  const handleFlowNodeFromSession = useCallback(
    (sessionId: string, sessionName: string) => {
      const position = flowNodeModal.position || { x: 100, y: 100 };
      const live = useSessionStore.getState().getSession(sessionId);
      let code: string;
      if (live) {
        code = JSON.stringify({ nodes: live.flowState.nodes, edges: live.flowState.edges });
      } else {
        const ref = nodes.find((n) => n.data?.linkedSessionId === sessionId && n.data?.code);
        code = ref?.data?.code || JSON.stringify({ nodes: [], edges: [] });
      }
      const newNode = makeFlowNode({ label: sessionName, linkedSessionId: sessionId, code, position });
      setNodesWithHistory([...nodes, newNode]); // undoable with Ctrl+Z
    },
    [flowNodeModal.position, setNodesWithHistory, nodes]
  );

  // Handle flow node creation from file upload (create new session)
  const handleFlowNodeFromFile = useCallback(
    async (file: File) => {
      await flowNodeFromFileHandler({
        file,
        position: flowNodeModal.position || { x: 100, y: 100 },
        setNodes,
        currentSessionId: useSessionStore.getState().activeSessionId,
        parentFlowId: flowId,
      });
    },
    [flowNodeModal.position, setNodes, flowId]
  );

  // Handle flow node creation referencing a library flow by ID
  const handleFlowNodeFromLibrary = useCallback(
    (refFlowId: string, refFlowName: string) => {
      flowNodeFromLibraryHandler({
        flowId: refFlowId,
        flowName: refFlowName,
        position: flowNodeModal.position || { x: 100, y: 100 },
        setNodes,
      });
    },
    [flowNodeModal.position, setNodes]
  );

  // Create flow node from a brand-new empty session (create modal).
  const handleFlowNodeNewSession = useCallback(() => {
    flowNodeNewSessionHandler({
      position: flowNodeModal.position || { x: 100, y: 100 },
      setNodes,
      parentFlowId: flowId,
    });
  }, [flowNodeModal.position, setNodes, flowId]);

  // ---- MDM brick: create (from the add-node menu) or reconfigure (⚙ on the node) ----
  const [mdmCreate, setMdmCreate] = useState<{ position: { x: number; y: number } } | null>(null);
  const mdmNodeId = useUIStore((s) => s.mdmNodeId);
  const setMdmNodeId = useUIStore((s) => s.setMdmNodeId);
  const mdmNode = mdmNodeId ? nodes.find((n) => n.id === mdmNodeId) : null;

  // A brick IS a code node: its settings sit next to the code they generated, with
  // the hash of that code (to spot later hand edits).
  const saveBrick = (nodeId: string | null, position: { x: number; y: number } | undefined, label: string, data: Partial<NodeData>, then: BrickThen) => {
    const id = nodeId || `node-${Date.now()}`;
    if (nodeId) updateNodeData(id, { ...data, label });
    else {
      setNodesWithHistory([...nodes, {
        id, type: 'custom', position: position || { x: 100, y: 100 }, data: { label: getUniqueNodeLabel(label), ...data }, draggable: true,
      } as Node]);
    }
    if (then === 'stay') return;
    closeBricks();
    if (then !== 'close') setTimeout(() => openNodeView(id, then, data), 0);
  };
  const closeBricks = () => {
    setMdmCreate(null); setPlaywrightCreate(null);
    setMdmNodeId(null); setPlaywrightNodeId(null); setScriptNodeId(null);
  };
  // Nothing reopens by itself after the editor was left (another tab, another page).
  // Deferred: StrictMode unmounts and mounts again at once.
  const forget = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(forget.current);
    return () => { forget.current = setTimeout(() => useUIStore.setState({ mdmNodeId: null, playwrightNodeId: null, playwrightScriptNodeId: null }), 0); };
  }, []);

  const handleMdmSubmit = (r: MdmBrickResult) => saveBrick(mdmNodeId, mdmCreate?.position, r.label,
    { type: r.config.mode, language: r.config.mode, code: r.code, mdm: { ...r.config, codeHash: hashCode(r.code) } }, r.then);

  // ---- Playwright brick: same life cycle, always a Backend JS node ----
  const [playwrightCreate, setPlaywrightCreate] = useState<{ position: { x: number; y: number } } | null>(null);
  const playwrightNodeId = useUIStore((s) => s.playwrightNodeId);
  const setPlaywrightNodeId = useUIStore((s) => s.setPlaywrightNodeId);
  const playwrightNode = playwrightNodeId ? nodes.find((n) => n.id === playwrightNodeId) : null;

  const scriptNodeId = useUIStore((s) => s.playwrightScriptNodeId);
  const setScriptNodeId = useUIStore((s) => s.setPlaywrightScriptNodeId);
  const scriptNode = scriptNodeId ? nodes.find((n) => n.id === scriptNodeId) : null;

  const handlePlaywrightSubmit = (r: PlaywrightBrickResult) => saveBrick(playwrightNodeId, playwrightCreate?.position, r.label,
    { type: 'jsbackend', language: 'jsbackend', code: r.code, playwright: { ...r.config, codeHash: hashCode(r.code) } }, r.then);

  // ---- Re-point an EXISTING flow node ("Modify Flow Node") — issue 3 ----
  const repointNodeId = useUIStore((s) => s.repointNodeId);
  const setRepointNodeId = useUIStore((s) => s.setRepointNodeId);
  const repointNode = repointNodeId ? nodes.find((n) => n.id === repointNodeId) : null;

  // Sub-flow sessions of this flow whose tab was closed — still reachable via the
  // flow nodes that reference them, so they stay selectable in the modal.
  const closedSessions = useMemo(() => {
    const live = new Set(useSessionStore.getState().sessions.map((s) => s.id));
    const seen = new Set<string>();
    const out: Array<{ id: string; name: string }> = [];
    for (const n of nodes) {
      const sid = n.data?.type === 'flow' ? n.data?.linkedSessionId : null;
      if (sid && !live.has(sid) && !seen.has(sid)) { seen.add(sid); out.push({ id: sid, name: n.data?.label || sid }); }
    }
    return out;
  }, [nodes, repointNodeId]);

  const repointSelectSession = useCallback((sid: string) => {
    if (!repointNodeId) return;
    const live = useSessionStore.getState().getSession(sid);
    let code = '';
    if (live) code = JSON.stringify({ nodes: live.flowState.nodes, edges: live.flowState.edges });
    else { const ref = nodes.find((n) => n.data?.linkedSessionId === sid && n.data?.code); code = ref?.data?.code || ''; }
    updateNodeData(repointNodeId, { linkedSessionId: sid, flowRef: undefined, code });
    setRepointNodeId(null);
  }, [repointNodeId, nodes, updateNodeData, setRepointNodeId]);

  const repointSelectLibrary = useCallback((refFlowId: string) => {
    if (!repointNodeId) return;
    updateNodeData(repointNodeId, { flowRef: refFlowId, linkedSessionId: undefined, code: '' });
    setRepointNodeId(null);
  }, [repointNodeId, updateNodeData, setRepointNodeId]);

  const repointUploadFile = useCallback(async (file: File) => {
    if (!repointNodeId) return;
    try {
      const text = await file.text();
      updateNodeData(repointNodeId, { code: text, linkedSessionId: undefined, flowRef: undefined });
    } catch (e) {
      toast.err(tr('Error reading flow file: {0}', e instanceof Error ? e.message : String(e)));
    }
    setRepointNodeId(null);
  }, [repointNodeId, updateNodeData, setRepointNodeId]);

  // Re-point an existing flow node to a brand-new empty session (modify modal).
  const repointNewSession = useCallback(async () => {
    if (!repointNodeId) return;
    const store = useSessionStore.getState();
    const originalSessionId = store.activeSessionId;
    const sid = await store.createSession('Sub-flow', flowId); // switches active to new empty session
    if (originalSessionId) store.switchSession(originalSessionId);
    updateNodeData(repointNodeId, { linkedSessionId: sid, flowRef: undefined, code: JSON.stringify({ nodes: [], edges: [] }) });
    setRepointNodeId(null);
  }, [repointNodeId, flowId, updateNodeData, setRepointNodeId]);

  return (
    <div ref={wrapperRef} className="w-full h-full relative" style={{ height: embedded ? '100%' : 'calc(100vh - 46px)' }}>
      {connectHint && (
        <div
          role="status"
          className="absolute left-1/2 -translate-x-1/2 top-3 z-20 px-3 py-2 rounded-md text-xs shadow-lg"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--accent-line, rgba(255,255,255,0.15))',
            color: 'var(--text, #E6ECF2)',
            fontFamily: 'var(--font-mono)',
            maxWidth: 420,
          }}
        >
          {connectHint}
        </div>
      )}
      <ReactFlow
        className="react-flow__dark"
        nodes={nodes}
        edges={displayEdges}
        onNodesChange={readOnly ? undefined : onNodesChange}
        onConnect={readOnly ? undefined : onConnect}
        onConnectStart={readOnly ? undefined : onConnectStart}
        onConnectEnd={readOnly ? undefined : onConnectEnd}
        nodeTypes={nodeTypes}
        fitView
        snapToGrid={true}
        snapGrid={[15, 15]}
        deleteKeyCode="Delete"
        onPaneClick={handlePaneClick}
        minZoom={0.1}
        maxZoom={2}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable={!readOnly}
        panOnDrag={readOnly ? true : panOnDrag}
        panOnScroll={false}
        zoomOnScroll={zoomOnScroll}
        zoomOnPinch={false}
        onlyRenderVisibleElements={true}
        isValidConnection={isValidConnection}
        onPaneContextMenu={readOnly ? undefined : handlePaneContextMenu}
        onNodeDoubleClick={readOnly ? undefined : handleNodeDoubleClick}
        onNodeContextMenu={readOnly ? undefined : (e, n) => { closeMenus(); handleNodeContextMenu(e, n as Node); }}
        onEdgeContextMenu={readOnly ? undefined : (e, ed) => { closeMenus(); handleEdgeContextMenu(e, ed as Edge); }}
        onSelectionChange={readOnly ? undefined : onSelectionChange}
        multiSelectionKeyCode="Shift"
        panActivationKeyCode={null}
        defaultEdgeOptions={{
          type: 'smoothstep',
          style: { strokeWidth: 1.5 },
          animated: false,
        }}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={15} size={1} color="var(--border-strong)" />
        <Controls position="bottom-right" showInteractive={false} aria-label={tr('Zoom controls')} />
        <MiniMap
          position="bottom-right"
          style={{ marginBottom: 128 }}
          pannable
          zoomable
          ariaLabel="Flow overview"
          nodeColor={minimapNodeColor}
          nodeStrokeWidth={0}
          maskColor="color-mix(in srgb, var(--bg) 70%, transparent)"
          bgColor="var(--surface)"
        />
        <FlowEditorToolbar
          embedded={embedded}
          readOnly={readOnly}
          createNewFlow={createNewFlow}
          saveFlow={saveFlow}
          loadFlow={loadFlow}
          clearFlow={eraseFlow}
          executeFlow={executeFlow}
          stopFlow={stopFlow}
          undo={undo}
          redo={redo}
          canUndo={canUndo}
          canRedo={canRedo}
          handleCopyNodes={handleCopyNodes}
          handlePasteNodes={handlePasteNodes}
          selectedNodes={selectedNodes}
          handlePrettifyFlow={handlePrettifyFlow}
          clearAllOutputs={clearAllOutputs}
          handleAddNodeClick={handleAddNodeClick}
          dropdownMenu={dropdownMenu}
          addNewNode={addNewNode}
          versionsVisible={versionsVisible}
          onToggleVersions={onToggleVersions}
          onForceSaveVersion={forceSaveVersion}
        />
        {contextMenu && !readOnly && (
          <NodeCreationMenu
            // Each right-click opens a new menu: it places itself once, from where it is first drawn.
            key={contextMenu.opened}
            onAddNode={addNewNode}
            position={{ x: contextMenu.x, y: contextMenu.y }}
            flowPosition={{ x: contextMenu.flowX, y: contextMenu.flowY }}
            type="context"
            onClose={closeMenus}
          />
        )}
      </ReactFlow>
      {!readOnly && <Console />}
      {nodeMenu.element}

      {/* Flow Node Creation Modal */}
      {!readOnly && <FlowNodeCreationModal
        isOpen={flowNodeModal.isOpen}
        onClose={() => setFlowNodeModal({ isOpen: false })}
        onSelectSession={handleFlowNodeFromSession}
        onUploadFile={handleFlowNodeFromFile}
        onSelectLibraryFlow={handleFlowNodeFromLibrary}
        onCreateNewSession={handleFlowNodeNewSession}
        flowId={flowId}
        closedSessions={closedSessions}
      />}

      {/* MDM brick assistant */}
      {!readOnly && (mdmCreate || mdmNode) && (
        <MdmBrickPanel
          key={mdmNode?.id || 'new'}
          initial={mdmNode?.data?.mdm ? {
            nodeId: mdmNode.id, views: nodeViews(mdmNode.data), config: mdmNode.data.mdm,
            label: String(mdmNode.data.label || ''),
            codeTweaked: isCodeTweaked(mdmNode.data.code, mdmNode.data.mdm),
          } : undefined}
          onSubmit={handleMdmSubmit}
          onSwitch={view => { if (mdmNode) openNodeView(mdmNode.id, view, mdmNode.data); }}
          onClose={closeBricks}
        />
      )}

      {/* Playwright brick assistant */}
      {!readOnly && (playwrightCreate || playwrightNode) && (
        <PlaywrightBrickPanel
          key={playwrightNode?.id || 'new'}
          initial={playwrightNode?.data?.playwright ? {
            nodeId: playwrightNode.id, views: nodeViews(playwrightNode.data), config: playwrightNode.data.playwright,
            label: String(playwrightNode.data.label || ''),
            codeTweaked: isCodeTweaked(playwrightNode.data.code, playwrightNode.data.playwright),
          } : undefined}
          onSubmit={handlePlaywrightSubmit}
          onSwitch={view => { if (playwrightNode) openNodeView(playwrightNode.id, view, playwrightNode.data); }}
          onClose={closeBricks}
        />
      )}

      {/* Scripts of a Playwright brick, one at a time */}
      {!readOnly && scriptNode?.data?.playwright && (
        <PlaywrightScriptEditor
          key={scriptNode.id} nodeId={scriptNode.id}
          label={String(scriptNode.data.label || 'node')} code={scriptNode.data.code || ''} config={scriptNode.data.playwright}
          onSave={(data) => updateNodeData(scriptNode.id, data)}
          onSwitch={view => openNodeView(scriptNode.id, view, scriptNode.data)}
          onClose={closeBricks}
        />
      )}

      {/* Modify Flow Node modal — re-point an existing flow node (issue 3) */}
      {!readOnly && <FlowNodeCreationModal
        isOpen={!!repointNodeId}
        mode="modify"
        onClose={() => setRepointNodeId(null)}
        onSelectSession={repointSelectSession}
        onUploadFile={repointUploadFile}
        onSelectLibraryFlow={repointSelectLibrary}
        onCreateNewSession={repointNewSession}
        flowId={flowId}
        closedSessions={closedSessions}
        currentLinkedSessionId={repointNode?.data?.linkedSessionId}
      />}
    </div>
  );
}

export default function FlowEditor(props: FlowEditorProps) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}
