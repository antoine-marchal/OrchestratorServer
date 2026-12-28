import { tr } from '../../i18n';
import React from 'react';
import { Code2, ScanEye, Settings2 } from 'lucide-react';
import type { NodeView } from '../../utils/nodeViews';

const VIEWS: Record<NodeView, { label: string; title: string; icon: typeof Code2 }> = {
  settings: { label: tr('Settings'), title: tr("The brick's settings"), icon: Settings2 },
  scripts: { label: tr('Page JS'), title: tr('The JavaScript evaluated by the steps'), icon: ScanEye },
  code: { label: tr('Code'), title: tr('The whole code of the node'), icon: Code2 },
};

/** Settings | Page JS | Code, in the header of the three panels of a brick. */
export const NodeViewSwitch: React.FC<{ views: NodeView[]; current: NodeView; onSwitch: (v: NodeView) => void }> = ({ views, current, onSwitch }) => {
  if (views.length < 2) return null;
  return (
    <div className="tc-segmented" role="group" aria-label={tr('Edit this node through')}>
      {views.map(v => {
        const { label, title, icon: Icon } = VIEWS[v];
        return (
          <button key={v} type="button" aria-pressed={v === current} title={title} onClick={() => { if (v !== current) onSwitch(v); }}>
            <Icon size={12} /> {label}
          </button>
        );
      })}
    </div>
  );
};
