// A brick (MDM, Playwright) can be edited three ways, each in a full panel:
// its settings, the JavaScript it evaluates, its whole code.
import { useSessionStore } from '../store/sessionStore';
import { useUIStore } from '../store/uiStore';
import type { NodeData } from '../types/node';
import { listScripts } from './playwrightScripts';

export type NodeView = 'settings' | 'scripts' | 'code';

export function nodeViews(data: Partial<NodeData> | undefined): NodeView[] {
  if (!data?.mdm && !data?.playwright) return ['code'];
  return ['settings', ...(data.playwright && listScripts(data.code || '', data.playwright).length ? ['scripts' as const] : []), 'code'];
}

export function openNodeView(nodeId: string, view: NodeView, data: Partial<NodeData> | undefined): void {
  const session = useSessionStore.getState();
  useUIStore.setState({
    mdmNodeId: view === 'settings' && data?.mdm ? nodeId : null,
    playwrightNodeId: view === 'settings' && data?.playwright ? nodeId : null,
    playwrightScriptNodeId: view === 'scripts' ? nodeId : null,
  });
  if (view === 'code') session.openNodeEditor(nodeId);
  else session.closeNodeEditor();
}
