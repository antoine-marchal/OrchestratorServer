/* Short messages and confirmations, in place of the browser's own pop-ups. The same file in Orchestrator and in the MDM (see Shell.tsx). */
import React from 'react';
import { create } from 'zustand';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { tr } from '../i18n';
import { Dialog } from './Dialog';

type Toast = { id: number; kind: 'ok' | 'err'; text: string };
const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }));
let nextId = 1;
const drop = (id: number) => useToasts.setState(s => ({ items: s.items.filter(t => t.id !== id) }));
const push = (kind: Toast['kind'], text: string) => {
  const id = nextId++;
  useToasts.setState(s => ({ items: [...s.items.slice(-3), { id, kind, text }] }));
  setTimeout(() => drop(id), kind === 'err' ? 8000 : 3500);
};

export const toast = {
  ok: (text: string) => push('ok', text),
  /** `fallback` is said when the error carries no message. */
  err: (e: unknown, fallback = tr('Unknown error')) => push('err', (e instanceof Error ? e.message : typeof e === 'string' ? e : '') || fallback),
};

export const copyText = (text: string, done = tr('Copied')) =>
  navigator.clipboard?.writeText(text).then(() => toast.ok(done), err => toast.err(err, tr('Copy failed')));

interface Question { title: string; body?: React.ReactNode; action: string; danger?: boolean }
const useQuestion = create<{ q: (Question & { answer: (ok: boolean) => void }) | null }>(() => ({ q: null }));

/** Ask before an action that cannot be undone. Resolves to false when it is dismissed. */
export const ask = (question: Question): Promise<boolean> =>
  new Promise(resolve => {
    useQuestion.getState().q?.answer(false);
    useQuestion.setState({ q: { ...question, answer: ok => { useQuestion.setState({ q: null }); resolve(ok); } } });
  });

export const FeedbackHost: React.FC = () => {
  const items = useToasts(s => s.items);
  const q = useQuestion(s => s.q);
  return <>
    <div className="tc-toasts" role="status" aria-live="polite">
      {items.map(t => (
        <div key={t.id} className={`tc-toast ${t.kind}`}>
          {t.kind === 'ok' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
          <span>{t.text}</span>
          <button type="button" className="tc-icon-btn" aria-label={tr('Close')} onClick={() => drop(t.id)}><X size={12} /></button>
        </div>
      ))}
    </div>
    {q && (
      <Dialog title={q.title} onClose={() => q.answer(false)} footer={<>
        <button type="button" className="tc-btn ghost" onClick={() => q.answer(false)}>{tr('Cancel')}</button>
        <button type="button" autoFocus className={`tc-btn ${q.danger ? 'danger' : 'primary'}`} onClick={() => q.answer(true)}>{q.action}</button>
      </>}>
        {q.body && <p className="tc-ask-body">{q.body}</p>}
      </Dialog>
    )}
  </>;
};
