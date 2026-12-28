import { create } from 'zustand';

/**
 * Small transient UI store decoupled from session/flow state.
 * `repointNodeId` carries the flow node the user asked to re-point (issue 3):
 * NodeHeader sets it, FlowEditor opens the "Modify Flow Node" modal for it.
 */
interface UIStore {
  repointNodeId: string | null;
  setRepointNodeId: (id: string | null) => void;
  /** MDM brick whose settings the user asked to edit (NodeHeader → FlowEditor). */
  mdmNodeId: string | null;
  setMdmNodeId: (id: string | null) => void;
  /** Same, for a Playwright brick. */
  playwrightNodeId: string | null;
  setPlaywrightNodeId: (id: string | null) => void;
  /** Playwright brick whose scripts are being edited one by one. */
  playwrightScriptNodeId: string | null;
  setPlaywrightScriptNodeId: (id: string | null) => void;
  /** Ctrl+K palette. */
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  /** Set by the panel open over the canvas: closes it, unless the user keeps unsaved work. */
  closePanel: (() => Promise<boolean>) | null;
  setClosePanel: (fn: (() => Promise<boolean>) | null) => void;
}

export const useUIStore = create<UIStore>((set) => ({
  repointNodeId: null,
  setRepointNodeId: (id) => set({ repointNodeId: id }),
  mdmNodeId: null,
  setMdmNodeId: (id) => set({ mdmNodeId: id }),
  playwrightNodeId: null,
  setPlaywrightNodeId: (id) => set({ playwrightNodeId: id }),
  playwrightScriptNodeId: null,
  setPlaywrightScriptNodeId: (id) => set({ playwrightScriptNodeId: id }),
  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  closePanel: null,
  setClosePanel: (closePanel) => set({ closePanel }),
}));

/** Before showing something else in place of the canvas. False: the user stays on the open panel. */
export const leaveOpenPanel = async (): Promise<boolean> => useUIStore.getState().closePanel?.() ?? true;
