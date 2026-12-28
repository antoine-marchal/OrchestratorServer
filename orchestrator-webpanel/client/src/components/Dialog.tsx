import { tr } from '../i18n';
import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

/** A native modal dialog: title, scrolling body, footer. Escape and the backdrop close it. */
export const Dialog: React.FC<{ title: string; subtitle?: React.ReactNode; onClose: () => void; footer?: React.ReactNode; children: React.ReactNode }> = ({ title, subtitle, onClose, footer, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} className="tc-dialog" aria-label={title} onCancel={e => { e.preventDefault(); onClose(); }}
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
