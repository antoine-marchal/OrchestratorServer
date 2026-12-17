import type { Reply, Turn } from '../../../api/ai';

export type Exchange = Reply & { prompt: string; model: string; status?: 'Applied' | 'Discarded'; issue?: string; changes?: string[]; target?: string };
export type Thread = { id: string; messages: Exchange[] };

export function readThreads(key: string): Thread[] {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}

export function saveThreads(key: string, threads: Thread[]) {
  // Persist replies only in this tab, never the automatic prompt context.
  // Leave raw reasoning out of storage and subsequent conversation turns.
  const data = threads.slice(0, 15).map(t => ({ ...t,
    messages: t.messages.slice(-30).map(m => ({ ...m, thinking: '' })),
  }));
  try { sessionStorage.setItem(key, JSON.stringify(data)); return true; }
  catch { return false; }
}

export function replay(messages: Exchange[]): Turn[] {
  return messages.flatMap(m => [
    { role: 'user' as const, content: (m.target ? '[About ' + m.target + '] ' : '') + m.prompt },
    { role: 'assistant' as const, content: m.text + (m.issue ? '\n[Rejected: ' + m.issue + ']' : m.status ? '\n[' + m.status + ']' : '') },
  ]);
}
