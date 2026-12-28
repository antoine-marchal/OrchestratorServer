import { SkCode } from '../../Skeleton';
import { tr, trx, trMsg } from '../../../i18n';
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowUp, Bot, ChevronRight, History, Maximize2, Minimize2, PanelRightClose,
  Plus, Settings, Square, Trash2, ArrowLeft, Copy, Check } from 'lucide-react';
import type { editor } from 'monaco-editor';
import { useAuth } from '../../../hooks/useAuth';
import { useFlowStore } from '../../../store/sessionFlowStore';
import { useSessionStore } from '../../../store/sessionStore';
import { useFlowLibraryStore } from '../../../store/flowLibraryStore';
import { flowsApi } from '../../../api/flowsApi';
import { checkSessions, updateSessions } from '../../../store/linkedHistory';
import { stageChanges, fingerprint } from './nested';
import { normContent, sanitizeNodesForSave, sanitizeEdgesForSave } from '../../../utils/flowSanitize';
import { AiSettingsDialog } from '../../AiSettingsDialog';
import { getSettings, chat, type AiSettings, type Reply } from '../../../api/ai';
import { AssistantContext } from './context';
import { artifactTree, buildMessages, describeGraph, scriptBlock, titleOnly } from './skill';
import { collectDefinitions } from './definitions';
import { validateBackend } from './backend';
import { graphReply, planGraph } from './graph';
import { readThreads, replay, saveThreads, type Exchange, type Thread } from './history';
import { Review, type Proposal } from './Review';
import { Markdown } from './Markdown';
import { resolveProfile } from './edit';
import './panel.css';

interface Props {
  flowId?: string;
  nodeId: string | null;
  editorRef: RefObject<editor.IStandaloneCodeEditor | null>;
  artifactPaths: string[];
  narrow: boolean;
}

export function AssistantPanel(props: Props) {
  const { open, toggle } = useContext(AssistantContext)!;
  const [settings, setSettings] = useState<AiSettings>();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(() => Number(localStorage.getItem('ai-width')) || 390);
  const resize = (size: number) => setWidth(Math.round(Math.min(850, Math.max(310, size))));
  const { login } = useAuth();
  const sessionId = useSessionStore(s => s.activeSessionId);
  const config = settings?.personal ?? settings?.shared;
  const [started, setStarted] = useState(false);
  useEffect(() => { if (open) setStarted(true); }, [open]);
  useEffect(() => {
    if (!started) return;
    let mounted = true;
    function reload() {
      setError('');
      getSettings().then(data => { if (mounted) setSettings(data); })
        .catch(e => { if (mounted) setError(e.message); });
    }
    reload();
    window.addEventListener('ai-settings-changed', reload);
    return () => { mounted = false; window.removeEventListener('ai-settings-changed', reload); };
  }, [started]);
  useEffect(() => { localStorage.setItem('ai-width', String(width)); }, [width]);
  if (!started) return null;
  const storageKey = JSON.stringify(['orchestrator-ai', login, props.flowId, sessionId]);
  const windowButtons = <>
    <button className="tc-icon-btn" title={tr('AI settings')} aria-label={tr('AI settings')} onClick={() => setEditing(true)}><Settings size={15}/></button>
    <button className="tc-icon-btn" title={expanded ? tr('Restore panel') : tr('Expand panel')} onClick={() => setExpanded(!expanded)}>
      {expanded ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}
    </button>
    <button className="tc-icon-btn" title={tr('Close assistant (Ctrl+I)')} onClick={toggle}><PanelRightClose size={16}/></button>
  </>;
  return <aside aria-label={tr('AI assistant')} hidden={!open}
    className={'ai-panel' + (props.narrow || expanded ? ' floating' : '')}
    style={{ width: expanded ? '100%' : width, maxWidth: expanded || props.narrow ? '100%' : '62%' }}>
    {!expanded && <div role="separator" aria-label={tr('Resize assistant')} aria-orientation="vertical"
      aria-valuenow={width} aria-valuemin={310} aria-valuemax={850} tabIndex={0} className="ai-resize"
      onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          resize(e.currentTarget.parentElement!.getBoundingClientRect().right - e.clientX);
      }}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') resize(width + (e.key === 'ArrowLeft' ? 24 : -24));
      }}/>}
    {editing && <AiSettingsDialog close={() => setEditing(false)}/>}
    {(error || !config) && <Header windowButtons={windowButtons}/>}
    {error ? <p role="alert">{error}</p> : !settings ? <SkCode />
      : !config ? <div className="ai-empty">
        <h3>{tr('Connect a model')}</h3><p>{tr('Choose an OpenAI-compatible server to start a conversation.')}</p>
        <button className="tc-btn" onClick={() => setEditing(true)}>{tr('Open settings')}</button>
      </div> : <Conversation {...props} key={storageKey} storageKey={storageKey} config={config} windowButtons={windowButtons}
        collapse={() => { if (expanded || props.narrow) toggle(); }}/>}
  </aside>;
}

function Header({ windowButtons, children, target }: { windowButtons: ReactNode; children?: ReactNode; target?: string }) {
  return <header>
    <Bot size={16}/><strong>{tr('Assistant')}</strong>
    {target ? <span className="ai-target-chip truncate" title={target}>{target}</span> : <span className="flex-1"/>}
    {children}
    {children && <span className="ai-sep" aria-hidden="true"/>}
    {windowButtons}
  </header>;
}

function Conversation({ flowId, nodeId, editorRef, artifactPaths, storageKey, config, collapse, windowButtons }: Props & {
  storageKey: string; config: NonNullable<AiSettings['shared']>; collapse: () => void; windowButtons: ReactNode;
}) {
  const { nodes, edges, setGraphWithHistory, nodeLoading } = useFlowStore();
  const node = nodes.find(n => n.id === nodeId);
  const [threads, setThreads] = useState<Thread[]>(() => readThreads(storageKey));
  const [current, setCurrent] = useState(() => threads[0]?.id ?? '');
  const messages = threads.find(t => t.id === current)?.messages ?? [];
  const [draft, setDraft] = useState('');
  const [live, setLive] = useState<(Reply & { prompt: string })>();
  const [repairing, setRepairing] = useState(false);
  const [proposal, setProposal] = useState<Proposal>();
  const [view, setView] = useState<'chat' | 'history' | 'review'>('chat');
  const [error, setError] = useState('');
  const [stored, setStored] = useState(true);
  const [includeValues, setIncludeValues] = useState(false);
  const [includeFlows, setIncludeFlows] = useState(!nodeId);
  const active = useRef<AbortController | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const context = useMemo(() => describeGraph(nodes, edges), [nodes, edges]);
  const tree = useMemo(() => artifactTree(artifactPaths), [artifactPaths]);
  const { open, toggle } = useContext(AssistantContext)!;
  const profile = resolveProfile(config.profile, config.model);
  function definitions() {
    const sessions = useSessionStore.getState();
    const library = useFlowLibraryStore.getState().flows;
    const root = sessions.getActiveSession();
    const activeNodes = nodeId && editorRef.current?.getModel()
      ? nodes.map(n => n.id === nodeId ? { ...n, data: { ...n.data, code: editorRef.current!.getValue() } } : n)
      : nodes;
    const mainName = root?.isMain && library.find(flow => flow.id === flowId)?.name;
    return collectDefinitions({ nodes: activeNodes, edges, name: mainName || root?.name }, {
      rootSession: root?.id, rootFlow: root?.isMain ? flowId : undefined, includeValues,
      library: id => library.find(flow => flow.id === id),
      session: id => {
        const linked = sessions.getSession(id);
        if (linked) return { ...linked.flowState, name: linked.name };
      },
    }, includeFlows);
  }
  const [saving, setSaving] = useState(false);
  useEffect(() => () => active.current?.abort(), []);
  // The conversation follows the graph and the script being edited: a pending
  // proposal or answer belongs to the previous target, so drop it.
  const firstTarget = useRef(true);
  useEffect(() => {
    if (firstTarget.current) { firstTarget.current = false; return; }
    active.current?.abort();
    setProposal(undefined); setError('');
    setView(view => view === 'review' ? 'chat' : view);
  }, [nodeId]);
  const target = node ? (node.data.label || node.id) + ' · ' + node.data.type
    : 'Flow · ' + nodes.length + (nodes.length === 1 ? tr(' node') : tr(' nodes'));
  useEffect(() => {
    if (follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [live, threads, open, view, current, error]);
  useEffect(() => {
    if (open && view === 'chat') input.current?.focus();
  }, [open, view, current]);
  function persist(next: Thread[]) {
    setThreads(next);
    setStored(saveThreads(storageKey, next));
  }
  function select(id: string) {
    setCurrent(id); setProposal(undefined); setDraft(''); setError(''); setView('chat');
    follow.current = true;
  }
  function mark(status: Exchange['status']) {
    persist(threads.map(t => t.id === current ? { ...t, messages: t.messages.map((m, i) =>
      i === t.messages.length - 1 ? { ...m, status } : m) } : t));
    setView('chat'); setProposal(undefined); setError('');
  }
  async function apply() {
    if (!proposal || saving) return;
    try {
      if ('graph' in proposal) {
        if (Object.values(nodeLoading ?? {}).some(Boolean)) throw new Error(tr('Wait for execution to finish.'));
        const { scopes } = definitions();
        if (fingerprint(scopes) !== proposal.snapshot) throw new Error(tr('The flow or its context changed. Ask again using the latest graph.'));
        const target = scopes[proposal.scope].definition;
        const graph = planGraph(proposal.source, target.nodes, target.edges);
        const { owner, result, sessions } = stageChanges(scopes, proposal.scope, graph);
        if (owner.library) {
          const { updatedAt, activeBranch, nodes, edges } = owner.definition;
          if (!updatedAt) throw new Error(tr('Refresh the library before updating this flow.'));
          const openSession = useSessionStore.getState().getCanonicalSession(owner.library);
          if (openSession) {
            const current = openSession.flowState;
            if (normContent(current.nodes, current.edges) !== normContent(nodes, edges)) {
              throw new Error(tr('The library flow has local changes. Save it before applying this edit.'));
            }
            sessions.set(openSession.id, result);
          }
          const before = checkSessions(sessions);
          setSaving(true);
          const saved = await flowsApi.update(encodeURIComponent(owner.library), {
            nodes: sanitizeNodesForSave(result.nodes), edges: sanitizeEdgesForSave(result.edges),
            expectedUpdatedAt: updatedAt, expectedBranch: activeBranch || 'main',
          });
          useFlowLibraryStore.getState().updateFlowLocal(owner.library, {
            nodes: saved.nodes, edges: saved.edges, updatedAt: saved.updatedAt,
          });
          for (const [id, previous] of before) {
            const current = useSessionStore.getState().getSession(id)?.flowState;
            if (!current || normContent(current.nodes, current.edges) !== normContent(previous.nodes, previous.edges)) {
              sessions.delete(id);
            }
          }
          updateSessions(sessions);
        } else {
          checkSessions(sessions);
          setGraphWithHistory(result.nodes, result.edges);
          const current = useSessionStore.getState().getActiveFlowState()!;
          updateSessions(sessions, current.history[current.historyIndex]);
          if (!proposal.scope && graph.reframe) window.dispatchEvent(new Event('ai-graph-applied'));
        }
      } else {
        const ed = editorRef.current;
        const model = ed?.getModel();
        if (!ed || !model || model.getValue() !== proposal.original) throw new Error(tr('The script changed. Ask again with the current script.'));
        ed.pushUndoStop();
        ed.executeEdits('assistant', [{ range: model.getFullModelRange(), text: proposal.replacement }]);
        ed.pushUndoStop();
        requestAnimationFrame(() => ed.focus());
      }
      mark('Applied');
      collapse();
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }
  async function send(prompt = draft.trim()) {
    if (!prompt || live || active.current) return;
    const ed = editorRef.current;
    const model = nodeId ? ed?.getModel() : null;
    if (nodeId && (!node || !model)) { setError(tr('Wait for the script to load.')); return; }
    const original = model?.getValue() ?? '';
    const selection = model && ed?.getSelection();
    const controller = new AbortController();
    active.current = controller;
    setError(''); setDraft(''); setLive({ prompt, text: '', thinking: '' });
    follow.current = true;
    try {
      const { text: content, scopes } = definitions();
      const snapshot = node ? '' : fingerprint(scopes);
      const turns = buildMessages(node, {
        ...context, artifactPaths: tree,
        definitions: content,
        script: original,
        selection: selection && !selection.isEmpty() ? selection.toString() : undefined,
      }, prompt, replay(messages), profile);
      const reply = await chat(config, controller.signal, turns, part => setLive({ prompt, ...part }));
      if (controller.signal.aborted) return;
      const id = current || crypto.getRandomValues(new Uint32Array(4)).join('-');
      const last: Exchange = { ...reply, prompt, model: config.model, target };
      setProposal(undefined);
      try {
        if (node) {
          let block = scriptBlock(reply.text);
          if (block && node.data.type === 'jsbackend') {
            try { validateBackend(block); }
            catch (e) {
              if (block.length > 12000) throw e;
              setRepairing(true);
              setLive({ prompt, text: '', thinking: '' });
              const fixed = await chat(config, controller.signal, [
                ...turns, { role: 'assistant', content: block },
                { role: 'user', content: 'Correct this Backend JS proposal. ' + (e as Error).message + ' Return one fenced ESM script.' },
              ], part => setLive({ prompt, ...part }));
              if (controller.signal.aborted) return;
              Object.assign(last, fixed);
              block = scriptBlock(fixed.text);
              if (!block) throw new Error(tr('Expected one corrected script block.'));
              validateBackend(block);
            }
          }
          if (block && block !== original) setProposal({ original, replacement: block, language: model!.getLanguageId() });
        } else {
          const result = await graphReply(reply, nodes, edges, (source, issue) => {
            setRepairing(true);
            setLive({ prompt, text: '', thinking: '' });
            return chat(config, controller.signal, [
              ...turns,
              { role: 'assistant', content: source },
              { role: 'user', content: 'Validation failed: ' + issue + ' Correct the entire proposal. Check every variable, script and edge. Preserve requested identifiers and limits. ' +
                (profile === 'compact' ? 'Return ONE ```json block, then one ```<type> <id> block per script. No code inside the json.' : 'Return one fenced JSON delta only.') +
                ' Original request: ' + prompt },
            ], part => setLive({ prompt, ...part }));
          }, titleOnly(prompt), scopes, profile === 'compact' ? 2 : 1);
          if (controller.signal.aborted) return;
          Object.assign(last, result.reply);
          last.issue = result.issue;
          if (result.graph) {
            const { path, owner, shared } = stageChanges(scopes, result.scope, result.graph);
            const warning = owner.library
              ? tr('Saves directly to the library on ') + (owner.definition.activeBranch || 'main') + tr('. All flows using this reference will see the change.')
              : shared ? tr('This flow is used in several places. All references will change.') : undefined;
            last.changes = [path, ...result.graph.changes];
            setProposal({ graph: result.graph, scope: result.scope, path, warning, snapshot, source: result.source });
          }
        }
      } catch (e) {
        if (controller.signal.aborted) { setDraft(prompt); return; }
        last.issue = e instanceof SyntaxError ? 'Expected a valid JSON flow edit.' : (e as Error).message;
      }
      persist([{ id, messages: [...messages, last] }, ...threads.filter(t => t.id !== id)].slice(0, 15));
      setCurrent(id);
    } catch (e) {
      setDraft(prompt);
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally { active.current = null; setLive(undefined); setRepairing(false); }
  }

  const starters = node ? [tr('Explain this script'), tr('Check for errors'), tr('Write a script that ')]
    : [tr('Explain this flow'), tr('Arrange nodes left to right'), tr('Create a flow that ')];
  return <>
    <Header windowButtons={windowButtons} target={target}>
      <button className="tc-icon-btn" disabled={saving || !!live} title={view === 'history' ? tr('Back to chat') : tr('Chat history')}
        onClick={() => setView(view === 'history' ? 'chat' : 'history')}>{view === 'history' ? <ArrowLeft size={15}/> : <History size={15}/>}</button>
      <button className="tc-icon-btn" disabled={saving || !!live} title={tr('New chat')} onClick={() => select('')}><Plus size={16}/></button>
    </Header>
    {!stored && <p role="alert">{tr('Storage full. This conversation is only available until you leave.')}</p>}
    {view === 'history' ? <div className="ai-scroll">
      <strong>{tr('Chat history')}</strong><p className="ai-muted">{tr('Saved in this browser tab for this flow.')}</p>
      {!threads.length && <p>{tr('No conversations yet.')}</p>}
      {threads.map(t => <div key={t.id} className="ai-thread">
        <button className="truncate flex-1 text-left" onClick={() => select(t.id)}>{t.messages[0]?.prompt}</button>
        <button className="tc-icon-btn" title={tr('Delete chat')} onClick={() => {
          persist(threads.filter(item => item.id !== t.id));
          if (current === t.id) select('');
        }}><Trash2 size={14}/></button>
      </div>)}
    </div> : view === 'review' && proposal ?
      <Review saving={saving} proposal={proposal} back={() => setView('chat')} apply={apply} discard={() => mark('Discarded')}/> : <>
      <div className="ai-scroll" ref={scroll} onScroll={e => {
        const box = e.currentTarget;
        follow.current = box.scrollHeight - box.clientHeight - box.scrollTop < 50;
      }}>
        {!messages.length && !live && <div className="ai-empty">
          <h3>{node ? tr('What should this script do?') : tr('What would you like to build?')}</h3>
          <p>{node ? tr('Ask about the code or select lines in Monaco to focus an edit.') : tr('Explore sub-flows, rename nodes, edit scripts or connect steps. Review changes before applying them.')}</p>
          {starters.map(text => <button key={text} onClick={() => { setDraft(text); input.current?.focus(); }}>{text}<ChevronRight size={14}/></button>)}
        </div>}
        {messages.map((message, i) => <Message key={current + i} message={message}
          showTarget={i === 0 || message.target !== messages[i - 1].target}/>)}
        {repairing && <p role="status">{tr('Correcting the proposal…')}</p>}
        {live && <Message message={{...live, model: config.model, target}} live
          showTarget={!!messages.length && messages[messages.length - 1].target !== target}/>}
        {!live && messages[messages.length - 1]?.issue && <button className="tc-btn" disabled={!!draft}
          onClick={() => send('Correct the rejected proposal. ' + messages[messages.length - 1]?.issue)}>{tr('Ask for a correction')}</button>}
        {!live && proposal && <button className="tc-btn primary" onClick={() => { setError(''); setView('review'); }}>
          {'graph' in proposal ? tr('Review flow changes') : tr('Review script changes')} <ChevronRight size={14}/>
        </button>}
      </div>
      {node?.data.codeFilePath && <p className="ai-muted px-4 pb-2">{tr('An external file may override this inline script at runtime.')}</p>}
      <div className="ai-compose">
        <textarea ref={input} rows={2} maxLength={8000} aria-label={tr('Message assistant')} placeholder={node ? tr('Ask about this script…') : tr('Ask about this flow…')}
          value={draft} disabled={!!live} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') toggle();
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
          }}/>
        <div className="flex items-center gap-2">
          <span className="truncate flex-1" title={config.baseUrl + ' · ' + profile + tr(' harness')}>{config.model}
            <span className="ai-profile">{profile}</span></span>
          {live ? <button className="tc-icon-btn" title={tr('Stop generating')} onClick={() => active.current?.abort()}><Square size={15}/></button>
            : <button className="tc-btn primary" disabled={!draft.trim()} aria-label={tr('Send')} onClick={() => send()}><ArrowUp size={16}/></button>}
        </div>
      </div>
      <details className="ai-disclosure"><summary>{includeFlows ? tr('Scripts and sub-flows') : node ? tr('Active script') : tr('Flow structure')}{trx('{0} · {1} artifact paths', includeFlows && includeValues ? tr(' + values') : '', artifactPaths.length)}</summary>
        <label className="flex items-center gap-2 my-1"><input type="checkbox" checked={includeFlows} disabled={!!live}
          onChange={e => setIncludeFlows(e.target.checked)}/>{' '}{tr('Include all scripts and nested flows')}</label>
        {includeFlows && <label className="flex items-center gap-2 my-1"><input type="checkbox" checked={includeValues} disabled={!!live}
          onChange={e => setIncludeValues(e.target.checked)}/>{' '}{tr('Include initial variable values')}</label>}
        {trx('Sends recent messages, {0}node names, types, connections and paths to {1}. Remove secrets first. Artifact contents and execution results are excluded.{2}', includeFlows ? tr('scripts and sub-flow definitions, ') : node ? tr('the active script, ') : '', config.baseUrl, tree && <pre>{tree}</pre>)}
      </details>
    </>}
    {error && <p role="alert">{error}</p>}
  </>;
}

function Message({ message, live, showTarget }: { message: Exchange; live?: boolean; showTarget?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const thoughts = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live && thoughts.current) thoughts.current.scrollTop = thoughts.current.scrollHeight;
  }, [live, message.thinking]);
  return <article>
    {showTarget && message.target && <div className="ai-divider"><span>{message.target}</span></div>}
    <div className="ai-question">{message.prompt}</div>
    <div className="ai-byline"><Bot size={14}/><span className="truncate flex-1">{message.model}</span>
      {!live && <button className="tc-icon-btn" title={tr('Copy answer')} onClick={async () => {
        try {
          await navigator.clipboard.writeText(message.text);
          setCopyError(false); setCopied(true); setTimeout(() => setCopied(false), 1800);
        } catch { setCopyError(true); }
      }}>{copied ? <Check size={13}/> : <Copy size={13}/>}</button>}
    </div>
    {copyError && <p role="alert">{tr('Clipboard unavailable. Select the text to copy it.')}</p>}
    {message.thinking.trim() && <details open={live && !message.text} className="ai-thinking">
      <summary>{live && !message.text ? tr('Thinking…') : tr('Model reasoning')}</summary>
      <div ref={thoughts}>{message.thinking}</div>
    </details>}
    {live && !message.text && !message.thinking && <span role="status">{tr('Waiting for the model…')}</span>}
    {message.changes && <ul className="ai-changes">{message.changes.map((item, i) => <li key={i}>{trMsg(item)}</li>)}</ul>}
    <div className="ai-answer">{message.changes
      ? <details><summary>{tr('View model response')}</summary><pre>{message.text}</pre></details>
      : <Markdown text={message.text}/>}</div>
    {message.issue && <p role="alert">{message.issue}</p>}
    {message.status && <span className="ai-muted">{tr(message.status)}</span>}
  </article>;
}
