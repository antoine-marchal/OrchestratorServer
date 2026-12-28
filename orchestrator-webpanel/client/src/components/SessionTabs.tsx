import { tr } from '../i18n';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSessionStore } from '../store/sessionStore';
import { ask } from './feedback';
import { leaveOpenPanel } from '../store/uiStore';
import { useFlowLibraryStore } from '../store/flowLibraryStore';
import { sanitizeNodesForSave, sanitizeEdgesForSave } from '../utils/flowSanitize';
import { X, Plus, Edit2, Server, GripVertical, KeyRound, Star } from 'lucide-react';
import { useContextMenu } from './ContextMenu';
import { apiClient } from '../utils/apiClient';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  horizontalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';

type ConnectionStatus = 'connected' | 'disconnected' | 'checking';

interface SortableTabProps {
  session: {
    id: string;
    name: string;
    isMain?: boolean;
  };
  isActive: boolean;
  isMain: boolean;
  isEditing: boolean;
  editingName: string;
  onSwitch: () => void;
  onClose: (e: React.MouseEvent) => void;
  onEdit: (e: React.MouseEvent) => void;
  onSetMain: (e: React.MouseEvent) => void;
  onNameChange: (name: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  canClose: boolean;
  isLoading: boolean;
}

const SortableTab: React.FC<SortableTabProps> = ({
  session,
  isActive,
  isMain,
  isEditing,
  editingName,
  onSwitch,
  onClose,
  onEdit,
  onSetMain,
  onNameChange,
  onSaveEdit,
  onCancelEdit,
  canClose,
  isLoading,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: session.id });
  const menu = useContextMenu();
  // Keep the right-click's event: the handlers stop its propagation themselves.
  const openMenu = (e: React.MouseEvent) => {
    e.persist?.();
    menu.open(e, [
      { label: tr('Rename'), icon: Edit2, onSelect: () => onEdit(e) },
      { label: isMain ? tr('No longer the main flow') : tr('Use as the main flow…'), icon: Star, onSelect: () => onSetMain(e) },
      ...(canClose ? ['separator' as const, { label: tr('Close tab'), icon: X, danger: true, disabled: isLoading, onSelect: () => onClose(e) }] : []),
    ], session.name);
  };

  const style: React.CSSProperties = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 100 : undefined,
    ...(isMain
      ? {
          background: 'var(--accent-soft)',
          borderColor: 'var(--accent)',
          color: 'var(--accent-text)',
        }
      : {}),
  };

  const handleKeyPress = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter') {
      onSaveEdit();
    } else if (event.key === 'Escape') {
      onCancelEdit();
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex items-center min-w-0 max-w-xs px-3 py-2 mr-1 rounded-t-lg cursor-pointer transition-colors text-[var(--text)] ${
        isActive
          ? 'bg-[var(--surface)] border-t border-l border-r border-[var(--border-strong)]'
          : 'bg-[var(--surface-2)] hover:bg-[var(--surface-hi)]'
      }`}
      onClick={onSwitch}
      onContextMenu={openMenu}
    >
      {menu.element}
      {/* Drag handle */}
      <div
        {...attributes}
        {...listeners}
        className="mr-2 cursor-grab active:cursor-grabbing"
        onClick={(e) => e.stopPropagation()}
      >
        <GripVertical size={12} className="text-[var(--text-3)]" />
      </div>

      {isEditing ? (
        <input
          type="text"
          value={editingName}
          onChange={(e) => onNameChange(e.target.value)}
          onBlur={onSaveEdit}
          onKeyDown={handleKeyPress}
          className="tc-input flex-1" style={{ height: 24 }}
          autoFocus
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <span className="flex-1 truncate text-sm font-medium">
          {session.name}
        </span>
      )}

      <div className="flex items-center ml-2">
        <button
          onClick={onEdit}
          className="p-1 hover:bg-[var(--surface-hi)] rounded-sm opacity-60 hover:opacity-100 transition-opacity"
          title={tr('Rename')} aria-label={tr('Rename')}
        >
          <Edit2 size={12} />
        </button>

        <button
          onClick={onSetMain}
          className={`p-1 hover:bg-[var(--surface-hi)] rounded transition-opacity ml-1 ${
            isMain ? 'opacity-100' : 'opacity-60 hover:opacity-100'
          }`}
          title={isMain ? tr('Main flow: what Execute and the triggers run') : tr('Use as the main flow…')} aria-label={isMain ? tr('No longer the main flow') : tr('Use as the main flow…')}
          style={isMain ? { color: 'var(--accent-text)' } : undefined}
        >
          <Star size={12} fill={isMain ? 'currentColor' : 'none'} />
        </button>

        {canClose && (
          <button
            onClick={onClose}
            className="p-1 hover:bg-red-400 dark:hover:bg-red-400 rounded-sm opacity-60 hover:opacity-100 transition-opacity ml-1"
            title={tr('Close tab')} aria-label={tr('Close tab')}
            disabled={isLoading}
          >
            <X size={12} />
          </button>
        )}
      </div>
    </div>
  );
};

const SessionTabs: React.FC<{ flowId?: string; compact?: boolean }> = ({ flowId, compact = false }) => {
  const {
    sessions: allSessions,
    activeSessionId,
    createSession,
    switchSession,
    closeSession,
    reorderSessions,
    setMainSession,
    renameSession,
    isLoading
  } = useSessionStore();

  const sessions = flowId
    ? allSessions.filter(s => (s as any).linkedFlowId === flowId)
    : allSessions;

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [backendAddress, setBackendAddress] = useState('localhost:3000');
  const [apiKey, setApiKey] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('checking');
  const pingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pingBackend = useCallback(async () => {
    setConnStatus('checking');
    try {
      await apiClient.ping();
      setConnStatus('connected');
    } catch {
      setConnStatus('disconnected');
    }
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8, // Require 8px movement before drag starts
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Load backend address and API key from localStorage on mount and ping
  useEffect(() => {
    if (compact) {
      pingBackend();
      return;
    }

    const savedAddress = localStorage.getItem('orchestrator-backend-address');
    if (savedAddress) {
      setBackendAddress(savedAddress);
      apiClient.setBaseUrl(savedAddress);
    } else {
      localStorage.setItem('orchestrator-backend-address', 'localhost:3000');
      apiClient.setBaseUrl('localhost:3000');
    }
    const savedKey = localStorage.getItem('orchestrator-api-key');
    if (savedKey) {
      setApiKey(savedKey);
      apiClient.setApiKey(savedKey);
    }
    pingBackend();
  }, [pingBackend]);

  const handleBackendAddressChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newAddress = e.target.value;
    setBackendAddress(newAddress);
  };

  const applyBackendAddress = useCallback((addr: string) => {
    localStorage.setItem('orchestrator-backend-address', addr);
    apiClient.setBaseUrl(addr);
    if (pingTimeoutRef.current) clearTimeout(pingTimeoutRef.current);
    pingTimeoutRef.current = setTimeout(pingBackend, 300);
  }, [pingBackend]);

  const handleBackendAddressBlur = () => {
    applyBackendAddress(backendAddress);
  };

  const handleBackendAddressKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      applyBackendAddress(backendAddress);
      (e.target as HTMLInputElement).blur();
    }
  };


  const applyApiKey = useCallback((key: string) => {
    const trimmed = key.trim();
    localStorage.setItem('orchestrator-api-key', trimmed);
    apiClient.setApiKey(trimmed);
  }, []);

  const handleApiKeyBlur = () => {
    applyApiKey(apiKey);
  };

  const handleApiKeyKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      applyApiKey(apiKey);
      (e.target as HTMLInputElement).blur();
    }
  };


  const handleCreateSession = async () => {
    if (await leaveOpenPanel()) await createSession(undefined, flowId);
  };

  const handleCloseSession = async (sessionId: string, event: React.MouseEvent) => {
    event.stopPropagation();
    if (sessionId === activeSessionId && !await leaveOpenPanel()) return;
    await closeSession(sessionId);
  };

  const handleEditSession = (sessionId: string, currentName: string, event: React.MouseEvent) => {
    event.stopPropagation();
    setEditingSessionId(sessionId);
    setEditingName(currentName);
  };

  const handleSetMain = async (sessionId: string, event: React.MouseEvent) => {
    event.stopPropagation();
    const target = sessions.find(x => x.id === sessionId);
    // It replaces what Execute and the triggers run, for everyone.
    if (flowId && target && !target.isMain && !await ask({
      title: tr('Make "{0}" the main flow?', target.name),
      body: tr('Its content replaces the flow that Execute and the triggers run. The replaced one stays in the version history.'),
      action: tr('Replace the main flow'), danger: true,
    })) return;
    setMainSession(sessionId);
    // After toggle, if this session is now the main one, push its flow content
    // to the server flow definition so cron / API triggers / Execute run it.
    const s = useSessionStore.getState().sessions.find(x => x.id === sessionId);
    if (s?.isMain && s.linkedFlowId) {
      useFlowLibraryStore.getState().updateFlow(s.linkedFlowId, {
        nodes: sanitizeNodesForSave(s.flowState.nodes || []),
        edges: sanitizeEdgesForSave(s.flowState.edges || []),
      });
    }
  };

  const handleSaveEdit = () => {
    if (editingSessionId && editingName.trim()) {
      // Renames the tab AND stamps the name onto linked flow nodes so the file
      // tree + git clone fold the session under this name (not the session id).
      renameSession(editingSessionId, editingName.trim());
    }
    setEditingSessionId(null);
    setEditingName('');
  };

  const handleCancelEdit = () => {
    setEditingSessionId(null);
    setEditingName('');
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const oldIndex = sessions.findIndex(s => s.id === active.id);
      const newIndex = sessions.findIndex(s => s.id === over.id);

      if (oldIndex !== -1 && newIndex !== -1) {
        reorderSessions(oldIndex, newIndex);
      }
    }
  };

  const connDot =
    connStatus === 'connected'
      ? 'bg-green-500'
      : connStatus === 'checking'
      ? 'bg-yellow-400 animate-pulse'
      : 'bg-red-500';

  const connTitle =
    connStatus === 'connected'
      ? tr('Backend connected')
      : connStatus === 'checking'
      ? tr('Checking connection…')
      : tr('Backend unreachable');

  return (
    <div className={`flex items-center min-w-0 ${compact ? 'w-full flex-1 bg-[var(--bg)] border-0' : 'bg-[var(--bg-2)] border-b border-[var(--border)]'} px-2 py-1 overflow-x-auto`}>
      {/* Backend Address Input + connection indicator */}
      <div className={`${compact ? 'hidden' : 'flex'} items-center mr-2 shrink-0 text-[var(--text-2)]`}>
        <Server size={14} className="mr-2 text-[var(--text-3)] shrink-0" />
        <input
          type="text"
          value={backendAddress}
          onChange={handleBackendAddressChange}
          onBlur={handleBackendAddressBlur}
          onKeyPress={handleBackendAddressKeyPress}
          placeholder="localhost:3000"
          className="tc-input" style={{ width: 180 }}
          title={tr('Backend server address')}
        />
        <span
          className={`ml-2 w-2 h-2 rounded-full shrink-0 ${connDot}`}
          title={connTitle}
        />
      </div>

      {/* API Key Input — wrapped in a form so Chromium doesn't warn about a
          password field outside a form (also enables Enter-to-submit). */}
      <form
        onSubmit={(e) => e.preventDefault()}
        className={`${compact ? 'hidden' : 'flex'} items-center mr-4 shrink-0 text-[var(--text-2)]`}
      >
        <KeyRound size={14} className="mr-2 text-[var(--text-3)] shrink-0" />
        <input
          type={showApiKey ? 'text' : 'password'}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          onBlur={handleApiKeyBlur}
          onKeyPress={handleApiKeyKeyPress}
          placeholder={tr('API key')}
          autoComplete="off"
          name="orchestrator-api-key"
          className="tc-input" style={{ width: 144 }}
          title={tr('Server API key (shown in backend console)')}
        />
        <button
          onClick={() => setShowApiKey(v => !v)}
          className="tc-icon-btn ml-1"
          title={showApiKey ? tr('Hide key') : tr('Show key')}
        >
          {showApiKey ? '●' : '○'}
        </button>
      </form>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={sessions.map(s => s.id)}
          strategy={horizontalListSortingStrategy}
        >
          {sessions.map((session) => (
            <SortableTab
              key={session.id}
              session={session}
              isActive={activeSessionId === session.id}
              isMain={!!(session as any).isMain}
              isEditing={editingSessionId === session.id}
              editingName={editingName}
              onSwitch={async () => { if (session.id !== activeSessionId && await leaveOpenPanel()) switchSession(session.id); }}
              onClose={(e) => handleCloseSession(session.id, e)}
              onEdit={(e) => handleEditSession(session.id, session.name, e)}
              onSetMain={(e) => handleSetMain(session.id, e)}
              onNameChange={setEditingName}
              onSaveEdit={handleSaveEdit}
              onCancelEdit={handleCancelEdit}
              canClose={sessions.length > 1 && !(session as any).isMain}
              isLoading={isLoading}
            />
          ))}
        </SortableContext>
      </DndContext>

      <button
        onClick={handleCreateSession}
        className="flex items-center px-3 py-2 ml-1 rounded-t-lg bg-[var(--surface-2)] hover:bg-[var(--surface-hi)] text-[var(--text)] transition-colors"
        title={tr('Open an empty tab to draw a sub-flow')}
        disabled={isLoading}
      >
        <Plus size={14} />
        <span className="ml-1 text-sm">{tr('New sub-flow')}</span>
      </button>

      {/* Hero title */}
    </div>
  );
};

export default SessionTabs;
