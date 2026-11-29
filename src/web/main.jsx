// Entry for the standalone deck builder (GitHub Pages build — see
// vite.web.config.js and .github/workflows/pages.yml). Same styles and theme
// system as the app; only the deck builder is mounted.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import '../App.css';
import '../pages.css';
import { applyTheme, loadThemeId } from '../themes';
import WebApp from './WebApp.jsx';
import './web.css';
// Phone layout last, so it overrides desktop and theme styles.
import '../mobile.css';

applyTheme(loadThemeId());

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <WebApp />
  </StrictMode>,
);
