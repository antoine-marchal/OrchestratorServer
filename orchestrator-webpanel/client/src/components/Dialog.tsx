import { tr } from '../i18n';
import React, { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';

/** A native modal dialog: title, scrolling body, footer. Escape and the backdrop close it. */
export const Dialog: React.FC<{ title: string; subtitle?: React.ReactNode; onClose: () => void; footer?: React.ReactNode; wide?: boolean; children: React.ReactNode }> = ({ title, subtitle, onClose, footer, wide, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} className={`tc-dialog${wide ? ' wide' : ''}`} aria-label={title} onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { e.stopPropagation(); if (e.target === ref.current) onClose(); }} onKeyDown={e => e.stopPropagation()}>
      <div className="frame">
        <header>
          <div className="min-w-0"><h2>{title}</h2>{subtitle && <p className="truncate">{subtitle}</p>}</div>
          <button type="button" className="tc-icon-btn" aria-label={tr('Close')} onClick={onClose}><X size={16} /></button>
        </header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  );
};

export const PromptDialog: React.FC<{
  title: string;
  label: string;
  action: string;
  onClose: () => void;
  onSubmit: (value: string) => void;
}> = ({ title, label, action, onClose, onSubmit }) => {
  const formId = useId();
  const input = useRef<HTMLInputElement>(null);
  // Focus after Dialog has opened the native modal.
  useEffect(() => { input.current?.focus(); }, []);
  const [value, setValue] = useState('');
  const trimmed = value.trim();
  return (
    <Dialog title={title} onClose={onClose} footer={<>
      <button type="button" className="tc-btn ghost" onClick={onClose}>{tr('Cancel')}</button>
      <button type="submit" form={formId} className="tc-btn primary" disabled={!trimmed}>{action}</button>
    </>}>
      <form id={formId} className="tc-field" onSubmit={e => { e.preventDefault(); if (trimmed) onSubmit(trimmed); }}>
        <label htmlFor={formId + '-input'}>{label}</label>
        <input ref={input} id={formId + '-input'} className="tc-input" autoComplete="off" value={value} onChange={e => setValue(e.target.value)} />
      </form>
    </Dialog>
  );
};
