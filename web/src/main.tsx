import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
// Brand / heading face, bundled locally (OFL) — no font CDN.
import '@fontsource/archivo-black/latin-400.css';
import '@fontsource/archivo-black/latin-ext-400.css';
import './styles.css';
import './lib/theme'; // applies the saved theme before the first render

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
