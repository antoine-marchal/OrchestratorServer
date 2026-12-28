import './monacoConfig';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './shell.css';
import { ThemeProvider } from './context/ThemeContext';
import { loadLang } from './i18n';

// The app comes after its dictionary: labels held in module constants are read once.
void loadLang().catch(() => {}).then(() => import('./App')).then(({ default: App }) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </StrictMode>,
  );
});
