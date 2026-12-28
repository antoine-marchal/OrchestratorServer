import { tr, trx, trMsg } from '../../../i18n';
import { useLayoutEffect, useRef } from 'react';
import { DiffEditor } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import { Check, ArrowLeft } from 'lucide-react';
import { useTheme } from '../../../context/ThemeContext';
import type { planGraph } from './graph';

export type Proposal = { original: string; replacement: string; language: string }
  | { graph: ReturnType<typeof planGraph>; scope: number; path: string; warning?: string; snapshot: string; source: string };

export function Review({ proposal, back, apply, discard, saving }: {
  proposal: Proposal; saving: boolean; back: () => void; apply: () => void; discard: () => void;
}) {
  const { theme } = useTheme();
  const diff = useRef<editor.IStandaloneDiffEditor | null>(null);
  useLayoutEffect(() => () => {
    // Detach the diff before disposing either model (Monaco 0.57).
    const models = diff.current?.getModel();
    diff.current?.setModel(null);
    models?.original.dispose();
    models?.modified.dispose();
    diff.current = null;
  }, []);
  return <>
    <div className="ai-review-title">
      <button className="tc-icon-btn" title={tr('Back to chat')} disabled={saving} onClick={back}><ArrowLeft size={15}/></button>
      {tr('Review changes')}
    </div>
    {'graph' in proposal ? <div className="ai-scroll">
      <div className="ai-target">
        <div className="ai-muted">{trx('Target flow · Scope {0}', proposal.scope)}</div>
        <strong>{proposal.path}</strong>
        {proposal.warning && <p>{proposal.warning}</p>}
      </div>
      <ul className="ai-changes">{proposal.graph.changes.map((change, i) => <li key={i}>{trMsg(change)}</li>)}</ul>
      {proposal.graph.edits.filter(edit => Object.keys(edit.after).some(key => key !== 'label')).map(edit => <section key={edit.id}>
        <strong>{edit.label}</strong>
        {Object.keys(edit.after).filter(key => key !== 'label').map(key => <div key={key}>
          <div className="ai-muted">{trx('{0} · Before', key)}</div>
          <pre>{typeof edit.before[key] === 'string' ? edit.before[key] : JSON.stringify(edit.before[key], null, 2)}</pre>
          <div className="ai-muted">{trx('{0} · After', key)}</div>
          <pre>{typeof edit.after[key] === 'string' ? edit.after[key] : JSON.stringify(edit.after[key], null, 2)}</pre>
        </div>)}
      </section>)}
      {proposal.graph.additions.map(node => <div key={node.id}>
        <strong>{node.label}</strong>
        <pre>{node.conditions ? JSON.stringify(node.conditions, null, 2) : node.code ?? node.value}</pre>
      </div>)}
    </div> : <div className="flex-1 min-h-0">
      <DiffEditor original={proposal.original} modified={proposal.replacement} language={proposal.language}
        theme={'terminal-cobalt-' + theme} keepCurrentOriginalModel keepCurrentModifiedModel
        onMount={instance => { diff.current = instance; }}
        options={{ readOnly: true, originalEditable: false, renderSideBySide: false, automaticLayout: true,
          wordWrap: 'on', ignoreTrimWhitespace: false, scrollBeyondLastLine: false, fontSize: 13,
          minimap: { enabled: false }, lineNumbersMinChars: 2 }}/>
    </div>}
    <div className="ai-review-actions">
      <button className="tc-btn" disabled={saving} onClick={discard}>{tr('Discard')}</button>
      <button className="tc-btn primary" disabled={saving} onClick={apply}><Check size={14}/> {saving ? tr('Saving…') : tr('Apply changes')}</button>
    </div>
  </>;
}
