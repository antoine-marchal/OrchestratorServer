import { createContext, useEffect, useMemo, useState } from 'react';

export const AssistantContext = createContext<{ open: boolean; toggle: () => void } | null>(null);

export const ASSISTANT_SHORTCUT = 'Ctrl+I';

/** Open state of the editor's assistant, toggled by its button and Ctrl+I (Cmd+I). */
export function useAssistantState() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'i') {
        if (document.querySelector('dialog[open]')) return;
        // Capture phase: wins over Monaco's own Ctrl+I (trigger suggest).
        e.preventDefault();
        e.stopPropagation();
        setOpen(value => !value);
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);
  return useMemo(() => ({ open, toggle: () => setOpen(value => !value) }), [open]);
}
