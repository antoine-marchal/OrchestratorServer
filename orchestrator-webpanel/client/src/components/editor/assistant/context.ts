import { createContext } from 'react';
export const AssistantContext = createContext<{ open: boolean; toggle: () => void } | null>(null);
