import React, { useEffect, useRef, useState } from 'react';

// Text field for node data. The node's data comes back from the session store
// through React Flow one render late, so a plainly controlled <input> gets its
// value re-set after the keystroke and the browser drops the caret at the end.
// This keeps a local draft while the field has focus, writes every change
// through, and only takes the outside value when the user is not typing in it.

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
};

const DraftInput = React.forwardRef<HTMLInputElement, Props>(({ value, onValueChange, onFocus, onBlur, ...rest }, ref) => {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);

  return (
    <input
      {...rest}
      ref={ref}
      value={draft}
      onChange={(e) => { setDraft(e.target.value); onValueChange(e.target.value); }}
      onFocus={(e) => { focused.current = true; onFocus?.(e); }}
      onBlur={(e) => { focused.current = false; setDraft(value); onBlur?.(e); }}
    />
  );
});
DraftInput.displayName = 'DraftInput';

export default DraftInput;

type TextareaProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
};

// Same as DraftInput, for multi-line fields (comment nodes).
export const DraftTextarea: React.FC<TextareaProps> = ({ value, onValueChange, onFocus, onBlur, ...rest }) => {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  return (
    <textarea
      {...rest}
      value={draft}
      onChange={(e) => { setDraft(e.target.value); onValueChange(e.target.value); }}
      onFocus={(e) => { focused.current = true; onFocus?.(e); }}
      onBlur={(e) => { focused.current = false; setDraft(value); onBlur?.(e); }}
    />
  );
};
