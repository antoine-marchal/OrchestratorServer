import React, { useState, useEffect, useRef } from 'react';
import Editor, { OnMount, BeforeMount } from '@monaco-editor/react';
import type { editor, IDisposable } from 'monaco-editor';
import { ArrowLeft, FileCode, Save, HelpCircle, X } from 'lucide-react';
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
  groovy: 'java', batch: 'bat', powershell: 'powershell', python: 'python',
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
}

export const NodeCodePanel: React.FC<NodeCodePanelProps> = ({ nodeId }) => {
  const { theme } = useTheme();
  const { nodes, updateNodeData } = useFlowStore();
  const sessionStore = useSessionStore();
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const disposablesRef = useRef<IDisposable[]>([]);

  const node = nodes.find(n => n.id === nodeId);
  const language = node?.data?.type || 'javascript';
  const monacoLang = languageToMonacoLang[language] ?? 'javascript';
  const [value, setValue] = useState(node?.data?.code || '');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [formatError, setFormatError] = useState<string | null>(null);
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

  const handleClose = () => sessionStore.closeNodeEditor();

  // Save & return to graph (Ctrl+S, save button, or auto-triggered).
  // Cancels any pending autosave so we don't fire a redundant write.
  const handleSave = () => {
    if (autosaveTimer.current) { clearTimeout(autosaveTimer.current); autosaveTimer.current = null; }
    updateNodeData(nodeId, { code: value });
    sessionStore.closeNodeEditor();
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
  const handleCloseRef = useRef(handleClose);
  handleSaveRef.current = handleSave;
  handleCloseRef.current = handleClose;

  const handleMount: OnMount = (ed, monaco) => {
    editorRef.current = ed;
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => handleSaveRef.current());
    ed.addCommand(monaco.KeyCode.Escape, () => handleCloseRef.current());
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

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); handleCloseRef.current(); }
      const isSave = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';
      if (isSave) { e.preventDefault(); handleSaveRef.current(); }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);

  if (!node) return (
    <div className="flex items-center justify-center h-full text-sm" style={{ color: 'var(--text-3)' }}>Node not found</div>
  );

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-3 px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-2)' }}>
        <button onClick={handleClose} className="tc-btn ghost" style={{ height: 26, padding: '0 8px', gap: 4, fontSize: 12 }}>
          <ArrowLeft size={12} />
          Graph
        </button>
        <span className="text-sm font-medium flex-1 truncate" style={{ color: 'var(--text)' }}>{node.data?.label || nodeId}</span>
        <span className="text-xs px-1.5 py-0.5 rounded-sm" style={{ background: 'var(--bg-3)', color: 'var(--text-3)' }}>{language}</span>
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
        {savedAt && (Date.now() - savedAt) < 2500 && (
          <span className="text-xs flex items-center gap-1" style={{ color: 'var(--ok)', fontFamily: 'var(--font-mono)' }}>
            <Save size={11} /> Saved
          </span>
        )}
        <button onClick={handleSave} className="tc-btn" style={{ height: 26, padding: '0 8px', gap: 4, fontSize: 12 }}>
          <Save size={12} />
          Save
        </button>
      </div>
      {formatError && (
        <div className="flex items-center gap-2 px-3 py-1 text-xs shrink-0" style={{ background: 'rgba(239,68,68,0.08)', borderBottom: '1px solid var(--border)', color: 'var(--err)', fontFamily: 'var(--font-mono)' }}>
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
          theme={theme === 'dark' ? 'vs-dark' : 'light'}
          onChange={(val) => setValue(val ?? '')}
          beforeMount={handleWillMount}
          onMount={handleMount}
          options={{
            fontSize: 13, minimap: { enabled: true, side: 'right' }, lineNumbers: 'on', tabSize: 2,
            wordWrap: 'on', automaticLayout: true, scrollBeyondLastLine: false,
            snippetSuggestions: 'top', suggestOnTriggerCharacters: true, quickSuggestions: true,
            acceptSuggestionOnEnter: 'on', tabCompletion: 'on', parameterHints: { enabled: true },
            suggest: { showSnippets: true, snippetsPreventQuickSuggestions: false, localityBonus: true },
          }}
        />
      </div>
    </div>
  );
};

const code: React.CSSProperties = { fontFamily: 'var(--font-mono)', background: 'var(--bg-3)', padding: '0 4px', borderRadius: 2, color: 'var(--text)' };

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
    <pre className="p-2 rounded-sm overflow-auto" style={{ background: 'var(--bg-3)', color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 11, margin: 0 }}>{HELP_EXAMPLE}</pre>
  </div>
);

export default NodeCodePanel;
