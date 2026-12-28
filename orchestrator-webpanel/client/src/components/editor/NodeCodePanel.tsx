import { tr, trx } from '../../i18n';
import React, { useState, useEffect, useRef } from 'react';
import { AssistantContext } from './assistant/context';
import Editor, { OnMount, BeforeMount } from '@monaco-editor/react';
import type { editor, IDisposable } from 'monaco-editor';
import { ArrowLeft, FileCode, Save, HelpCircle, X, Play, Square, Check } from 'lucide-react';
import { useFlowStore } from '../../store/sessionFlowStore';
import { useSessionStore } from '../../store/sessionStore';
import { NodeRunOutput } from './NodeRunOutput';
import { NodeViewSwitch } from '../brick/NodeViewSwitch';
import { nodeViews, openNodeView } from '../../utils/nodeViews';
import { useTheme } from '../../context/ThemeContext';
import { jsSnippets, groovySnippets, batchSnippets, powershellSnippets, pythonSnippets } from '../../utils/monacoSnippets';
import { configureTypeScript, defineTerminalCobaltTheme, prettierFormat, registerSecretCompletions } from './monacoSetup';

const languageToMonacoLang: Record<string, string> = {
  // jsbackend runs as .mts on Node >= 22.6 (types stripped), so it is edited
  // as TypeScript: TS syntax is highlighted and valid; plain JS stays valid.
  javascript: 'javascript', jsbackend: 'typescript', playwright: 'javascript',
  groovy: 'java', batch: 'bat', powershell: 'powershell', python: 'python', shell: 'shell',
};

const FORMATTABLE = new Set(['javascript', 'jsbackend', 'playwright']);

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
    registerSecretCompletions(monaco);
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
    <div className="flex items-center justify-center h-full text-sm" style={{ color: 'var(--text-3)' }}>{tr('Node not found')}</div>
  );

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-center gap-3 px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-2)' }}>
        <button onClick={handleDone} className="tc-btn ghost" style={{ height: 28, padding: '0 8px', gap: 4, fontSize: 12 }} title={tr('Save and return to the graph (Esc)')}>
          <ArrowLeft size={12} />
          {tr('Graph')}
        </button>
        <span className="text-sm font-medium flex-1 truncate" style={{ color: 'var(--text)' }}>{node.data?.label || nodeId}</span>
        <NodeViewSwitch views={nodeViews(node.data)} current="code" onSwitch={view => { flushCode(); openNodeView(nodeId, view, node.data); }} />
        <span className="px-1.5 py-0.5 rounded-sm" style={{ background: 'var(--surface-2)', color: 'var(--text-3)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>{language}</span>
        {FORMATTABLE.has(language) && (
          <button onClick={formatWithPrettier} className="tc-btn ghost" style={{ height: 26, padding: '0 8px', gap: 4, fontSize: 12 }}>
            <FileCode size={12} />
            {tr('Format')}
          </button>
        )}
        {language === 'jsbackend' && (
          <button
            onClick={() => setShowHelp(v => !v)}
            className="tc-btn ghost"
            title={tr('JavaScript & TypeScript in Backend JS nodes')}
            style={{ height: 26, padding: '0 8px', gap: 4, fontSize: 12, color: showHelp ? 'var(--accent)' : undefined }}
          >
            <HelpCircle size={12} />
            {tr('JS / TS')}
          </button>
        )}
        <span className="text-xs flex items-center gap-1" style={{ color: 'var(--text-3)', fontFamily: 'var(--font-mono)', minWidth: 64 }} aria-live="polite">
          {savedAt ? <><Save size={11} />{' '}{tr('saved')}</> : tr('autosave')}
        </span>
        <button onClick={handleRun} className={`tc-btn${isRunning ? ' danger' : ''}`} style={{ height: 28, padding: '0 10px', gap: 6, fontSize: 12 }} title={isRunning ? tr('Stop this node') : tr('Run this node with the code on screen')}>
          {isRunning ? <Square size={12} /> : <Play size={12} />}
          {isRunning ? tr('Stop') : tr('Run node')}
        </button>
        <button onClick={handleDone} className="tc-btn" style={{ height: 28, padding: '0 10px', gap: 6, fontSize: 12 }} title={tr('Save and return to the graph (Esc)')}>
          <Check size={12} />
          {tr('Done')}
        </button>
      </div>
      {formatError && (
        <div className="flex items-center gap-2 px-3 py-1 text-xs shrink-0" style={{ background: 'oklch(0.66 0.18 22 / 0.10)', borderBottom: '1px solid var(--border)', color: 'var(--err)', fontFamily: 'var(--font-mono)' }}>
          <span className="flex-1 truncate" title={formatError}>{trx('Format failed: {0}', formatError)}</span>
          <button onClick={() => setFormatError(null)} title={tr('Dismiss')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}><X size={12} /></button>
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
      <span className="text-sm font-medium flex-1" style={{ color: 'var(--text)' }}>{tr('Backend JS — JavaScript & TypeScript')}</span>
      <button onClick={onClose} title={tr('Close help')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}><X size={14} /></button>
    </div>
    <p>{trx('Write {0} in the same node. Types are {1} when the node runs — they are never checked, so a type error does not stop execution.', <b>{tr('JavaScript, TypeScript, or both')}</b>, <b>{tr('erased')}</b>)}</p>
    <ul className="list-disc pl-5 my-2">
      <li>{trx("{0} holds the previous node's output; assign the result to {1}. Flow variables are available by name.", <span style={code}>input</span>, <span style={code}>output</span>)}</li>
      <li>{trx('ESM {0} of installed packages and top-level {1} work as usual.', <span style={code}>import</span>, <span style={code}>await</span>)}</li>
      <li>{trx('{0} type annotations, {1}, {2}, generics, {3}, {4}, {5}, non-null {6}.', <b>{tr('Supported TS:')}</b>, <span style={code}>interface</span>, <span style={code}>type</span>, <span style={code}>as</span>, <span style={code}>satisfies</span>, <span style={code}>import type</span>, <span style={code}>!</span>)}</li>
      <li>{trx('{0} {1} (use an {2} object), {3}, constructor parameter properties ({4}).', <b>{tr('Not supported:')}</b>, <span style={code}>enum</span>, <span style={code}>as const</span>, <span style={code}>namespace</span>, <span style={code}>constructor(private x: number)</span>)}</li>
      <li>{trx('Requires {0} where the node runs (server or assigned worker). Older Node: plain JavaScript only.', <b>{tr('Node ≥ 22.6')}</b>)}</li>
      <li>{trx('The editor reports syntax errors only. {0} (Ctrl+Shift+F) handles both JS and TS.', <b>{tr('Format')}</b>)}</li>
    </ul>
    <pre className="p-2 rounded-sm overflow-auto" style={{ background: 'var(--surface-2)', color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 11, margin: 0 }}>{HELP_EXAMPLE}</pre>
  </div>
);

export default NodeCodePanel;
