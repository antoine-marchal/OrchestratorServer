import { tr } from '../../i18n';
import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import Editor, { type BeforeMount, type OnMount } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import { useTheme } from '../../context/ThemeContext';
import { configureTypeScript, defineTerminalCobaltTheme, formatSnippet, registerSecretCompletions } from './monacoSetup';

export interface SnippetHandle { format: () => Promise<void> }

interface Props {
  /** Unique model name, without extension. */
  name: string;
  value: string;
  onChange?: (v: string) => void;
  label: string;
  height?: string | number;
  readOnly?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  onSave?: () => void;
  /** Result of a formatting: null when it worked, else why it did not. */
  onFormatted?: (error: string | null) => void;
  ref?: React.Ref<SnippetHandle>;
}

/** Monaco for a piece of JavaScript: a script, an expression, or generated code to read. */
export const SnippetEditor: React.FC<Props> = ({ name, value, onChange, label, height = '100%', readOnly, autoFocus, placeholder, onSave, onFormatted, ref }) => {
  const { theme } = useTheme();
  const mode = theme === 'dark' ? 'dark' : 'light';
  const [monacoTheme, setMonacoTheme] = useState(mode === 'dark' ? 'vs-dark' : 'light');
  const monacoRef = useRef<unknown>(null);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);

  const format = async () => {
    const ed = editorRef.current;
    if (!ed) return;
    try {
      const text = await formatSnippet(ed.getValue());
      const model = ed.getModel();
      // An edit rather than setValue: Ctrl+Z undoes the formatting.
      if (model && text !== ed.getValue()) { ed.pushUndoStop(); ed.executeEdits('format', [{ range: model.getFullModelRange(), text }]); ed.pushUndoStop(); }
      onFormatted?.(null);
    } catch (e) {
      onFormatted?.(String((e as Error)?.message || e).split('\n')[0]);
    }
  };
  useImperativeHandle(ref, () => ({ format }));

  // Monaco keeps the handlers given at mount: go through a ref to reach the latest.
  const actions = useRef({ format, onSave });
  useEffect(() => { actions.current = { format, onSave }; });
  useEffect(() => {
    if (monacoRef.current) setMonacoTheme(defineTerminalCobaltTheme(monacoRef.current, mode));
  }, [mode]);

  const beforeMount: BeforeMount = monaco => {
    configureTypeScript(monaco);
    registerSecretCompletions(monaco);
    monacoRef.current = monaco;
    setMonacoTheme(defineTerminalCobaltTheme(monaco, mode));
  };
  const onMount: OnMount = (ed, monaco) => {
    editorRef.current = ed;
    if (!readOnly) {
      // addAction, unlike addCommand, stays with this editor when several are open.
      ed.addAction({ id: 'brick-save', label: tr('Save'), keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS], run: () => { actions.current.onSave?.(); } });
      ed.addAction({ id: 'brick-format', label: tr('Format'), keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF], run: () => actions.current.format() });
    }
    if (autoFocus) requestAnimationFrame(() => ed.focus());
  };

  return (
    <Editor
      height={height} language="typescript" theme={monacoTheme}
      path={`file:///orchestrator/snippets/${name.replace(/[^\w/-]/g, '-')}.ts`}
      value={value} onChange={v => onChange?.(v ?? '')} beforeMount={beforeMount} onMount={onMount}
      loading={<span className="tc-brick-help">{tr('Loading the editor…')}</span>}
      options={{
        ariaLabel: label, readOnly, placeholder, domReadOnly: readOnly,
        fontSize: readOnly ? 12 : 13, fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontLigatures: false,
        minimap: { enabled: false }, tabSize: 2, wordWrap: readOnly ? 'off' : 'on', automaticLayout: true, scrollBeyondLastLine: false, fixedOverflowWidgets: true,
        renderLineHighlight: readOnly ? 'none' : 'line', lineNumbersMinChars: 3, padding: { top: 8, bottom: 8 },
        // A short field must not trap the wheel of the page around it.
        scrollbar: { alwaysConsumeMouseWheel: false },
      }}
    />
  );
};
