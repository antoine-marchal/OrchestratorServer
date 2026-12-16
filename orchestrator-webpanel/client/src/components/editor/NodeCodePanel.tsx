import React, { useState, useEffect, useRef } from 'react';
import { Bot } from 'lucide-react';
import { AssistantContext } from './assistant/context';
import Editor, { OnMount, BeforeMount } from '@monaco-editor/react';
import type { editor, IDisposable } from 'monaco-editor';
import { ArrowLeft, FileCode, Save, HelpCircle, X, Play, Square, Check, AlertCircle, Loader2 } from 'lucide-react';
import { useFlowStore } from '../../store/sessionFlowStore';
import { useSessionStore } from '../../store/sessionStore';
import { useTheme } from '../../context/ThemeContext';
import { jsSnippets, groovySnippets, batchSnippets, powershellSnippets, pythonSnippets } from '../../utils/monacoSnippets';
import prettier from 'prettier/standalone';
import parserBabel from 'prettier/plugins/babel';
import pluginEstree from 'prettier/plugins/estree';

const languageToMonacoLang: Record<string, string> = {
  // jsbackend runs as .mts on Node >= 22.6 (types stripped), so it is edited
  // as TypeScript: TS syntax is highlighted and valid; plain JS stays valid.
  javascript: 'javascript', jsbackend: 'typescript', playwright: 'javascript',
  groovy: 'java', batch: 'bat', powershell: 'powershell', python: 'python', shell: 'shell',
};

const FORMATTABLE = new Set(['javascript', 'jsbackend', 'playwright']);

// Ambient declarations for what the jsbackend wrapper injects, so hovers and
// completions know them. Flow variables are dynamic, hence semantic checks
// stay off (see configureTypeScript): only syntax errors are reported.
const JSBACKEND_LIB = `declare const input: any;
declare let output: any;
`;

let tsConfigured = false;
function configureTypeScript(monaco: any): void {
  if (tsConfigured) return;
  const ts = monaco.typescript ?? monaco.languages?.typescript;
  if (!ts?.typescriptDefaults) return;
  tsConfigured = true;
  ts.typescriptDefaults.setCompilerOptions({
    ...ts.typescriptDefaults.getCompilerOptions(),
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    allowNonTsExtensions: true,
    strict: false,
    noEmit: true,
    esModuleInterop: true,
  });
  // Semantic validation would flag injected flow variables and unresolved
  // packages; the runtime never type-checks either. Keep syntax errors only.
  ts.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
  ts.typescriptDefaults.addExtraLib(JSBACKEND_LIB, 'file:///orchestrator/jsbackend-globals.d.ts');
}

// Monaco cannot read CSS variables, so the Terminal Cobalt theme is built from
// the computed tokens of the current theme when the editor mounts.
function defineTerminalCobaltTheme(monaco: any, mode: 'dark' | 'light'): string {
  const css = getComputedStyle(document.documentElement);
  const hex = (name: string, fallback: string) => {
    const v = css.getPropertyValue(name).trim();
    return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
  };
  const dark = mode === 'dark';
  const bg = hex('--bg-2', dark ? '#0E141C' : '#FAFAF7');
  const text = hex('--text', dark ? '#E6ECF2' : '#0E1116');
  const text2 = hex('--text-2', dark ? '#A6B0BD' : '#424A56');
  const text3 = hex('--text-3', dark ? '#6E7889' : '#6A7280');
  const mute = hex('--text-mute', dark ? '#4A5365' : '#9AA1AB');
  const hi = hex('--surface-hi', dark ? '#18202C' : '#F1F1EC');
  const surface = hex('--surface', dark ? '#10161F' : '#FFFFFF');
  const accent = hex('--accent', '#1972DB');
  const name = dark ? 'terminal-cobalt-dark' : 'terminal-cobalt-light';
  monaco.editor.defineTheme(name, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [{ token: 'comment', foreground: text3.slice(1), fontStyle: 'italic' }],
    colors: {
      'editor.background': bg,
      'editor.foreground': text,
      'editorLineNumber.foreground': mute,
      'editorLineNumber.activeForeground': text2,
      'editor.lineHighlightBackground': hi,
      'editor.lineHighlightBorder': hi,
      'editorCursor.foreground': accent,
      'editor.selectionBackground': accent + '55',
      'editor.inactiveSelectionBackground': accent + '30',
      'editorIndentGuide.background1': hi,
      'editorWidget.background': surface,
      'editorSuggestWidget.background': surface,
      'editorSuggestWidget.selectedBackground': hi,
      'editorGutter.background': bg,
      'minimap.background': bg,
      'scrollbarSlider.background': text3 + '33',
      'scrollbarSlider.hoverBackground': text3 + '55',
      'focusBorder': accent + '80',
    },
  });
  return name;
}

async function prettierFormat(code: string, language: string): Promise<string> {
  if (language === 'jsbackend') {
    // TypeScript parser (lazy-loaded) — also accepts plain JS.
    const parserTs = await import('prettier/plugins/typescript');
    return prettier.format(code, { parser: 'typescript', plugins: [parserTs, pluginEstree] });
  }
  return prettier.format(code, { parser: 'babel', plugins: [parserBabel, pluginEstree] });
}

interface NodeCodePanelProps {
  nodeId: string;
  editorRef: React.RefObject<editor.IStandaloneCodeEditor | null>;
}

export const NodeCodePanel: React.FC<NodeCodePanelProps> = ({ nodeId, editorRef }) => {
  const { theme } = useTheme();
  const { nodes, updateNodeData, executeNode, stopNodeExecution, nodeLoading } = useFlowStore();
  const sessionStore = useSessionStore();
  const disposablesRef = useRef<IDisposable[]>([]);

  const node = nodes.find(n => n.id === nodeId);
  const language = node?.data?.type || 'javascript';
  const monacoLang = languageToMonacoLang[language] ?? 'javascript';
  const [value, setValue] = useState(node?.data?.code || '');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const assistant = React.useContext(AssistantContext);
  const [formatError, setFormatError] = useState<string | null>(null);
  const [monacoTheme, setMonacoTheme] = useState<string>(theme === 'dark' ? 'vs-dark' : 'light');
  const monacoRef = useRef<any>(null);
  const isRunning = !!nodeLoading?.[nodeId];
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setValue(node?.data?.code || '');
  }, [nodeId]);

  // Debounced auto-save: when `value` diverges from the persisted code,
  // schedule a write 600ms after the user stops typing.
  useEffect(() => {
    if (!node) return;
    if ((node.data?.code || '') === value) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => {
      updateNodeData(nodeId, { code: value });
      setSavedAt(Date.now());
    }, 600);
    return () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); };
  }, [value, nodeId, node?.data?.code]);

  useEffect(() => {
    return () => { disposablesRef.current.forEach(d => d.dispose()); disposablesRef.current = []; };
  }, []);

  // Write the pending code now (Ctrl+S). Cancels any pending autosave so we
  // don't fire a redundant write. Stays in the editor.
  const flushCode = () => {
    if (autosaveTimer.current) { clearTimeout(autosaveTimer.current); autosaveTimer.current = null; }
    if ((node?.data?.code || '') !== value) updateNodeData(nodeId, { code: value });
  };
  const handleSave = () => {
    flushCode();
    setSavedAt(Date.now());
  };
  // "Done": save and return to the graph.
  const handleDone = () => {
    flushCode();
    sessionStore.closeNodeEditor();
  };
  // Run this node from the editor: flush first so the run uses what is on screen.
  const handleRun = () => {
    if (isRunning) { stopNodeExecution(nodeId); return; }
    flushCode();
    setTimeout(() => executeNode(nodeId), 0);
  };

  const formatWithPrettier = async () => {
    if (!editorRef.current) return;
    const code = editorRef.current.getValue();
    if (!FORMATTABLE.has(language)) return;
    try {
      const formatted = await prettierFormat(code, language);
      const pos = editorRef.current.getPosition();
      editorRef.current.setValue(formatted);
      if (pos) editorRef.current.setPosition(pos);
      setFormatError(null);
    } catch (e: any) {
      // Usually a syntax error: show its first line instead of failing silently.
      setFormatError(String(e?.message || e).split('\n')[0]);
    }
  };

  const handleWillMount: BeforeMount = (monaco) => {
    const reg = (lang: string, snippets: any[]) => {
      const p = monaco.languages.registerCompletionItemProvider(lang, {
        provideCompletionItems: (model: any, position: any) => {
          const word = model.getWordUntilPosition(position);
          const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
          return { suggestions: snippets.map((s, i) => ({ label: s.label, kind: monaco.languages.CompletionItemKind.Snippet, insertText: s.insertText, insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, documentation: s.documentation || '', sortText: `0${String(i).padStart(4, '0')}`, range })) };
        },
      });
      disposablesRef.current.push(p);
    };
    configureTypeScript(monaco);
    reg('javascript', jsSnippets);
    reg('typescript', jsSnippets);
    reg('java', groovySnippets);
    reg('bat', batchSnippets);
    reg('powershell', powershellSnippets);
    reg('python', pythonSnippets);
  };

  // Stable refs so the global keydown listener can be registered once and still
  // see the latest handler closures. Previously the effect depended on `value`
  // and re-registered on every keystroke — the capture-phase add/remove cycle
  // was racing with the first keystroke being delivered to Monaco, causing the
  // initial character to be dropped.
  const handleSaveRef = useRef(handleSave);
  const handleCloseRef = useRef(handleDone);
  handleSaveRef.current = handleSave;
  handleCloseRef.current = handleDone;

  const handleMount: OnMount = (ed, monaco) => {
    editorRef.current = ed;
    monacoRef.current = monaco;
    setMonacoTheme(defineTerminalCobaltTheme(monaco, theme === 'dark' ? 'dark' : 'light'));
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => handleSaveRef.current());
    // Escape leaves the editor only when Monaco has nothing of its own to
    // dismiss (suggestions, find, parameter hints, snippet or multi-cursor).
    ed.addCommand(
      monaco.KeyCode.Escape,
      () => handleCloseRef.current(),
      '!suggestWidgetVisible && !findWidgetVisible && !parameterHintsVisible && !inSnippetMode && !hasMultipleSelections && !renameInputVisible && !markersNavigationVisible',
    );
    if (FORMATTABLE.has(language)) {
      ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, () => formatWithPrettier());
    }
    // Defer focus past the current paint so React's parent re-render (which
    // re-mounts the wrapping panel when activeCard flips to 'code') has
    // finished and won't steal focus back. Otherwise the first key after
    // opening the panel was being swallowed.
    requestAnimationFrame(() => {
      ed.focus();
      const model = ed.getModel();
      if (model) ed.setPosition({ lineNumber: model.getLineCount(), column: model.getLineMaxColumn(model.getLineCount()) });
    });
  };

  // Re-theme Monaco when the app theme flips.
  useEffect(() => {
    if (monacoRef.current) setMonacoTheme(defineTerminalCobaltTheme(monacoRef.current, theme === 'dark' ? 'dark' : 'light'));
  }, [theme]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Inside Monaco, Escape belongs to the editor (see the command above).
      const inMonaco = (e.target as HTMLElement | null)?.closest?.('.monaco-editor');
      if (document.querySelector('dialog[open]') || (e.target as HTMLElement)?.closest?.('.ai-panel')) return;
      if (e.key === 'Escape' && !inMonaco) {
        e.preventDefault();
        if (assistant?.open) assistant.toggle();
        else handleCloseRef.current();
      }
      const isSave = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';
      if (isSave) { e.preventDefault(); handleSaveRef.current(); }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [assistant]);

  if (!node) return (
    <div className="flex items-center justify-center h-full text-sm" style={{ color: 'var(--text-3)' }}>Node not found</div>
  );

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-center gap-3 px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-2)' }}>
        <button onClick={handleDone} className="tc-btn ghost" style={{ height: 28, padding: '0 8px', gap: 4, fontSize: 12 }} title="Save and return to the graph (Esc)">
          <ArrowLeft size={12} />
          Graph
        </button>
        <span className="text-sm font-medium flex-1 truncate" style={{ color: 'var(--text)' }}>{node.data?.label || nodeId}</span>
        <span className="px-1.5 py-0.5 rounded-sm" style={{ background: 'var(--surface-2)', color: 'var(--text-3)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>{language}</span>
        <button className="tc-btn ghost" aria-expanded={assistant?.open} onClick={assistant?.toggle}
          style={{ height: 26, padding: '0 8px', gap: 5, color: assistant?.open ? 'var(--accent-text)' : undefined }}>
          <Bot size={15}/> AI
        </button>
        {FORMATTABLE.has(language) && (
          <button onClick={formatWithPrettier} className="tc-btn ghost" style={{ height: 26, padding: '0 8px', gap: 4, fontSize: 12 }}>
            <FileCode size={12} />
            Format
          </button>
        )}
        {language === 'jsbackend' && (
          <button
            onClick={() => setShowHelp(v => !v)}
            className="tc-btn ghost"
            title="JavaScript & TypeScript in Backend JS nodes"
            style={{ height: 26, padding: '0 8px', gap: 4, fontSize: 12, color: showHelp ? 'var(--accent)' : undefined }}
          >
            <HelpCircle size={12} />
            JS / TS
          </button>
        )}
        <span className="text-xs flex items-center gap-1" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)', minWidth: 64 }} aria-live="polite">
          {savedAt ? <><Save size={11} /> saved</> : 'autosave'}
        </span>
        <button onClick={handleRun} className={`tc-btn${isRunning ? ' danger' : ''}`} style={{ height: 28, padding: '0 10px', gap: 6, fontSize: 12 }} title={isRunning ? 'Stop this node' : 'Run this node with the code on screen'}>
          {isRunning ? <Square size={12} /> : <Play size={12} />}
          {isRunning ? 'Stop' : 'Run node'}
        </button>
        <button onClick={handleDone} className="tc-btn" style={{ height: 28, padding: '0 10px', gap: 6, fontSize: 12 }} title="Save and return to the graph (Esc)">
          <Check size={12} />
          Done
        </button>
      </div>
      {formatError && (
        <div className="flex items-center gap-2 px-3 py-1 text-xs shrink-0" style={{ background: 'oklch(0.66 0.18 22 / 0.10)', borderBottom: '1px solid var(--border)', color: 'var(--err)', fontFamily: 'var(--font-mono)' }}>
          <span className="flex-1 truncate" title={formatError}>Format failed: {formatError}</span>
          <button onClick={() => setFormatError(null)} title="Dismiss" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}><X size={12} /></button>
        </div>
      )}
      {showHelp && language === 'jsbackend' && <JsBackendHelp onClose={() => setShowHelp(false)} />}
      <div className="flex-1 overflow-hidden">
        <Editor
          height="100%"
          // A .ts model URI: without an extension the TS worker treats the
          // model as JavaScript and flags every annotation (TS8010…).
          path={monacoLang === 'typescript' ? `file:///orchestrator/nodes/${nodeId}.ts` : undefined}
          language={monacoLang}
          value={value}
          theme={monacoTheme}
          onChange={(val) => setValue(val ?? '')}
          beforeMount={handleWillMount}
          onMount={handleMount}
          options={{
            fontSize: 13, fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontLigatures: false,
            minimap: { enabled: true, side: 'right' }, lineNumbers: 'on', tabSize: 2,
            wordWrap: 'on', automaticLayout: true, scrollBeyondLastLine: false,
            snippetSuggestions: 'top', suggestOnTriggerCharacters: true, quickSuggestions: true,
            acceptSuggestionOnEnter: 'on', tabCompletion: 'on', parameterHints: { enabled: true },
            suggest: { showSnippets: true, snippetsPreventQuickSuggestions: false, localityBonus: true },
          }}
        />
      </div>
      <NodeRunOutput
        running={isRunning}
        status={node.data?.executionStatus}
        error={node.data?.executionError}
        output={node.data?.output}
        executionTime={node.data?.executionTime}
      />
    </div>
  );
};

// Last run of this node, docked under the code so a test run never needs a
// trip back to the graph.
const NodeRunOutput: React.FC<{ running: boolean; status?: string; error?: string; output?: any; executionTime?: number }> = ({ running, status, error, output, executionTime }) => {
  if (!running && status === undefined && output === undefined) return null;
  const failed = status === 'failed';
  const text = failed
    ? (error || 'The node failed. Open the console for details.')
    : output === undefined ? ''
    : typeof output === 'object' && output !== null && 'output' in output
      ? (typeof output.output === 'string' ? output.output : JSON.stringify(output.output, null, 2))
      : (typeof output === 'string' ? output : JSON.stringify(output, null, 2));
  const caption = running ? 'running…' : failed ? 'failed' : 'output';
  return (
    <div className="shrink-0 flex flex-col" style={{ maxHeight: '32%', minHeight: 72, borderTop: '1px solid var(--border)', background: 'var(--bg-2)' }}>
      <div className="flex items-center gap-1.5 px-3 py-1.5 shrink-0" style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, letterSpacing: '0.04em', color: failed ? 'var(--err)' : 'var(--text-3)' }}>
        {running ? <Loader2 size={11} className="animate-spin" /> : failed ? <AlertCircle size={11} /> : null}
        <span><span style={{ color: 'var(--text-mute)' }}>// </span>{caption}{!running && executionTime !== undefined ? ` · ${(executionTime / 1000).toFixed(1)} s` : ''}</span>
      </div>
      {!running && (
        <pre
          role={failed ? 'alert' : undefined}
          className="flex-1 overflow-auto px-3 pb-2 m-0 whitespace-pre-wrap"
          style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, lineHeight: 1.5, color: failed ? 'var(--err)' : 'var(--text-2)' }}
        >{text}</pre>
      )}
    </div>
  );
};

const code: React.CSSProperties = { fontFamily: 'var(--font-mono)', background: 'var(--surface-2)', padding: '0 4px', borderRadius: 2, color: 'var(--text)' };

const HELP_EXAMPLE = `import type { Stats } from 'fs';      // type-only: erased

interface Row { name: string; qty: number }

const rows: Row[] = (input as string[]).map((name, i) => ({ name, qty: i + 1 }));
const total = rows.reduce((sum, r) => sum + r.qty, 0);

const Status = { OK: 'ok', KO: 'ko' } as const;   // instead of enum
output = { total, status: Status.OK } satisfies { total: number; status: string };`;

const JsBackendHelp: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="shrink-0 px-4 py-3 text-xs overflow-auto" style={{ maxHeight: '45%', background: 'var(--bg-2)', borderBottom: '1px solid var(--border)', color: 'var(--text-2)', lineHeight: 1.6 }}>
    <div className="flex items-center mb-2">
      <span className="text-sm font-medium flex-1" style={{ color: 'var(--text)' }}>Backend JS — JavaScript &amp; TypeScript</span>
      <button onClick={onClose} title="Close help" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}><X size={14} /></button>
    </div>
    <p>Write <b>JavaScript, TypeScript, or both</b> in the same node. Types are <b>erased</b> when the node runs — they are never checked, so a type error does not stop execution.</p>
    <ul className="list-disc pl-5 my-2">
      <li><span style={code}>input</span> holds the previous node's output; assign the result to <span style={code}>output</span>. Flow variables are available by name.</li>
      <li>ESM <span style={code}>import</span> of installed packages and top-level <span style={code}>await</span> work as usual.</li>
      <li><b>Supported TS:</b> type annotations, <span style={code}>interface</span>, <span style={code}>type</span>, generics, <span style={code}>as</span>, <span style={code}>satisfies</span>, <span style={code}>import type</span>, non-null <span style={code}>!</span>.</li>
      <li><b>Not supported:</b> <span style={code}>enum</span> (use an <span style={code}>as const</span> object), <span style={code}>namespace</span>, constructor parameter properties (<span style={code}>constructor(private x: number)</span>).</li>
      <li>Requires <b>Node ≥ 22.6</b> where the node runs (server or assigned worker). Older Node: plain JavaScript only.</li>
      <li>The editor reports syntax errors only. <b>Format</b> (Ctrl+Shift+F) handles both JS and TS.</li>
    </ul>
    <pre className="p-2 rounded-sm overflow-auto" style={{ background: 'var(--surface-2)', color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 11, margin: 0 }}>{HELP_EXAMPLE}</pre>
  </div>
);

export default NodeCodePanel;
