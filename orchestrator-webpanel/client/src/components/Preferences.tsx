/* Personal preferences, kept in this browser: language, theme, first steps. */
import { type ReactNode } from 'react';
import { lang, langChoice, setLang, tr, type LangChoice } from '../i18n';

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="tc-choice" role="radiogroup" aria-label={label}>
      {options.map(o => <label key={o.value}><input type="radio" name={label} checked={o.value === value} onChange={() => onChange(o.value)} />{o.label}</label>)}
    </div>
  );
}

const Row = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <div className="tc-pref"><div><b>{title}</b><p>{text}</p></div>{children}</div>
);

/** Small switch for the sign-in page, before any account is known. */
export const LangSwitch = () => (
  <div className="tc-lang" role="group" aria-label={tr('Language')}>
    {([['en', 'English'], ['fr', 'Français']] as const).map(([v, label]) => <button key={v} type="button" lang={v} aria-pressed={lang === v} onClick={() => lang !== v && setLang(v)}>{label}</button>)}
  </div>
);

export function Preferences({ theme, setTheme, onGuide }: { theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light') => void; onGuide?: () => void }) {
  return (
    <section className="tc-card tc-prefs" aria-label={tr('Preferences')}>
      <Row title={tr('Language')} text={tr('Automatic follows the language of your browser. The page reloads when you change it.')}>
        <Choice<LangChoice> label={tr('Language')} value={langChoice} onChange={setLang} options={[{ value: 'auto', label: tr('Automatic') }, { value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} />
      </Row>
      <Row title={tr('Theme')} text={tr('Light or dark colours, on this browser only.')}>
        <Choice label={tr('Theme')} value={theme} onChange={setTheme} options={[{ value: 'light' as const, label: tr('Light') }, { value: 'dark' as const, label: tr('Dark') }]} />
      </Row>
      {onGuide && <Row title={tr('First steps')} text={tr('Bring back the step-by-step guide on the home page. Your data does not change.')}>
        <button type="button" className="tc-btn" onClick={onGuide}>{tr('Show the guide')}</button>
      </Row>}
    </section>
  );
}
