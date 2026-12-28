import React from 'react';
import { useNavigate } from 'react-router-dom';
import { tr } from '../i18n';
import { useTheme } from '../context/ThemeContext';
import { useGuide } from './Guide';
import { useGuideSteps } from './guideSteps';
import { Preferences } from './Preferences';

const SettingsPage: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const steps = useGuideSteps();
  return (
    <div className="tc-page">
      <div className="tc-page-header">
        <div className="tc-page-title">
          <h1><span className="br">&lt;</span><span className="name">{tr('Settings')}</span><span className="slash"> /&gt;</span></h1>
          <span className="subtitle">{tr('// your preferences in this browser')}</span>
        </div>
      </div>
      <Preferences theme={theme} setTheme={t => { if (t !== theme) toggleTheme(); }}
        onGuide={steps.length ? () => { useGuide.getState().dismiss(false); navigate('/home?guide=1'); } : undefined} />
    </div>
  );
};

export default SettingsPage;
