import { tr } from '../../i18n';
import React, { useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, FileCode, ScanEye } from 'lucide-react';
import { applyScripts, listScripts, syntaxError } from '../../utils/playwrightScripts';
import { isCodeTweaked } from '../../utils/mdmBrick';
import type { NodeView } from '../../utils/nodeViews';
import type { PlaywrightBrickConfig } from '../../utils/playwrightBrick';
import { Hint } from '../brick/brickUi';
import { EditorPanel } from '../brick/EditorPanel';
import { NodeViewSwitch } from '../brick/NodeViewSwitch';
import { SnippetEditor, type SnippetHandle } from '../editor/SnippetEditor';

interface Props {
  nodeId: string;
  label: string;
  code: string;
  config: PlaywrightBrickConfig;
  onSave: (data: { code: string; playwright: PlaywrightBrickConfig }) => void;
  onSwitch: (view: NodeView) => void;
  onClose: () => void;
}

/** Edits one script of a Playwright brick at a time, without going through the whole node code. */
export const PlaywrightScriptEditor: React.FC<Props> = ({ nodeId, label, code, config, onSave, onSwitch, onClose }) => {
  // The scripts as last saved here: ids and offsets refer to that code.
  const [opened, setOpened] = useState({ code, config });
  const scripts = useMemo(() => listScripts(opened.code, opened.config), [opened]);
  const tweaked = isCodeTweaked(opened.code, opened.config);
  const [chosen, setCurrent] = useState(scripts.find(s => s.side === 'page')?.id ?? scripts[0]?.id);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const editor = useRef<SnippetHandle>(null);
  const script = scripts.find(s => s.id === chosen) ?? scripts[0];
  const textOf = (id: string) => edits[id] ?? scripts.find(s => s.id === id)?.code ?? '';
  const changed = scripts.filter(s => edits[s.id] !== undefined && edits[s.id] !== s.code);

  const save = (): boolean => {
    if (!changed.length) return true;
    if (code !== opened.code) { setError(tr('The node changed in the meantime. Copy your script, return to the graph and open this panel again.')); return false; }
    const empty = changed.find(s => !edits[s.id].trim());
    if (empty) { setCurrent(empty.id); setError(tr('This script is empty.')); return false; }
    const data = applyScripts(opened.code, opened.config, Object.fromEntries(changed.map(s => [s.id, edits[s.id]])));
    const syntax = syntaxError(data.code);
    if (syntax) { setError(syntax); return false; }
    onSave(data);
    setOpened({ code: data.code, config: data.playwright });
    setEdits({});
    setError(null);
    return true;
  };

  const pages = scripts.filter(s => s.side === 'page');
  const groups = [{ caption: tr('runs in the page'), list: pages }, { caption: tr('runs in the node'), list: scripts.filter(s => s.side !== 'page') }].filter(g => g.list.length);

  return (
    <EditorPanel name={tr('Evaluated JavaScript')} nodeId={nodeId} dirty={changed.length > 0} onSave={save} onClose={onClose} beforeRun={save}
      heading={<>
        <ScanEye size={15} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
        <h2 className="tc-brick-title truncate">{label}</h2>
        <NodeViewSwitch views={['settings', 'scripts', 'code']} current="scripts" onSwitch={view => { if (save()) onSwitch(view); }} />
      </>}
      tools={<>
        <span className="tc-brick-state" aria-live="polite">{changed.length ? tr('{0} not saved', changed.length) : tr('saved')}</span>
        <button type="button" onClick={() => void editor.current?.format()} disabled={!script} className="tc-btn ghost" title={tr('Format with Prettier (Ctrl+Shift+F)')}><FileCode size={12} />{' '}{tr('Format')}</button>
      </>}
      primary={
        <button type="button" onClick={() => { if (save()) onClose(); }} className={`tc-btn${changed.length ? ' primary' : ''}`} title={tr('Save and return to the graph (Ctrl+S saves and stays)')}>
          <Check size={12} /> {changed.length ? tr('Save') : tr('Done')}
        </button>
      }>
      <div className="tc-brick-body" data-wide>
        <nav className="tc-brick-nav" aria-label={tr('Scripts')}>
          {groups.map(g => (
            <div key={g.caption} className="group">
              <div className="tc-tree-caption">{g.caption}</div>
              {g.list.map(s => (
                <button key={s.id} type="button" aria-current={s.id === script?.id ? 'true' : undefined} onClick={() => { setCurrent(s.id); setError(null); }}>
                  <span className="min-w-0 flex-1">
                    <span className="name" title={s.title}>{s.title}</span>
                    <span className="summary">{textOf(s.id).replace(/\s+/g, ' ').trim() || tr('empty')}</span>
                  </span>
                  {changed.includes(s) && <span className="unsaved" role="img" aria-label={tr('Not saved yet')} title={tr('Not saved yet')} />}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="flex-1 min-w-0 flex flex-col">
          {script ? <>
            {(script.help || tweaked) && (
              <p className="tc-brick-strip">
                {script.help && <Hint>{tr(script.help)}</Hint>}{script.help && tweaked && ' '}
                {tweaked && tr('The node code was edited by hand: scripts are replaced in it, the rest is kept.')}
              </p>
            )}
            {error && <div role="alert" className="tc-brick-error"><AlertCircle size={13} /> <span>{error}</span></div>}
            <div className="flex-1 min-h-0">
              <SnippetEditor ref={editor} autoFocus name={`${nodeId}/${script.id}`} label={script.title} value={textOf(script.id)}
                onChange={v => { setEdits(e => ({ ...e, [script.id]: v })); setError(null); }}
                onSave={save} onFormatted={e => setError(e && tr('Format failed: {0}', e))} />
            </div>
          </> : <p className="tc-brick-help" style={{ margin: 'auto' }}>{tr('No script was found in the code of this node.')}</p>}
        </div>
      </div>
    </EditorPanel>
  );
};

export default PlaywrightScriptEditor;
