import { tr } from '../../i18n';
import React, { useId, useRef, useState } from 'react';
import { FileCode } from 'lucide-react';
import { SnippetEditor, type SnippetHandle } from '../editor/SnippetEditor';

/** A JavaScript field: as tall as its content, up to 24 lines, with a formatter. */
export const JsField: React.FC<{ label: string; value: string; onChange: (v: string) => void; placeholder?: string }> = ({ label, value, onChange, placeholder }) => {
  const id = useId();
  const editor = useRef<SnippetHandle>(null);
  const [error, setError] = useState<string | null>(null);
  const lines = (value || placeholder || '').split('\n').length;
  return (
    <div className="tc-jsfield">
      <SnippetEditor ref={editor} name={`field/${id}`} label={label} value={value} placeholder={placeholder} height={Math.min(24, Math.max(5, lines + 1)) * 19 + 16}
        onChange={v => { onChange(v); setError(null); }} onFormatted={setError} />
      <div className="foot">
        {error && <span role="alert" className="truncate" style={{ flex: 1, color: 'var(--err)' }} title={error}>{error}</span>}
        <button type="button" className="tc-btn ghost" onClick={() => void editor.current?.format()} title={tr('Format with Prettier (Ctrl+Shift+F)')}><FileCode size={12} />{' '}{tr('Format')}</button>
      </div>
    </div>
  );
};
