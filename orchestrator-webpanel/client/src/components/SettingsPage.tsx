import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Bot, Database, SlidersHorizontal } from 'lucide-react';
import { tr } from '../i18n';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../hooks/useAuth';
import { AiWorkspaceSettings } from './AiSettingsDialog';
import { MdmPanel } from './admin/MdmPanel';
import { useGuide } from './Guide';
import { useGuideSteps } from './guideSteps';
import { Preferences } from './Preferences';
import { TagTitle } from './Shell';

/** The preferences of each person, and the connections of the platform. */
const SettingsPage: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const steps = useGuideSteps();
  const { canAccessAdmin, canManageUsers } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = [
    { key: 'preferences', label: tr('Preferences'), icon: SlidersHorizontal },
    ...(canAccessAdmin ? [{ key: 'mdm', label: tr('MDM'), icon: Database }] : []),
    ...(canManageUsers ? [{ key: 'ai', label: tr('AI'), icon: Bot }] : []),
  ];
  const tab = tabs.find(t => t.key === params.get('tab'))?.key ?? 'preferences';
  return (
    <div className="tc-page">
      <div className="tc-page-header">
        <div className="tc-page-title">
          <TagTitle>{tr('Settings')}</TagTitle>
          <span className="subtitle">{tabs.length > 1 ? tr('// preferences and connections') : tr('// your preferences in this browser')}</span>
        </div>
        {tabs.length > 1 && (
          <div className="tc-seg" role="tablist" aria-label={tr('Settings sections')}>
            {tabs.map(({ key, label, icon: Icon }) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={`tc-btn ${tab === key ? 'primary' : 'ghost'}`} onClick={() => setParams({ tab: key }, { replace: true })}><Icon size={12} />{label}</button>)}
          </div>
        )}
      </div>
      {tab === 'preferences' && <Preferences theme={theme} setTheme={t => { if (t !== theme) toggleTheme(); }}
        onGuide={steps.length ? () => { useGuide.getState().dismiss(false); navigate('/home?guide=1'); } : undefined} />}
      {tab === 'mdm' && <MdmPanel />}
      {tab === 'ai' && <AiWorkspaceSettings />}
    </div>
  );
};

export default SettingsPage;
