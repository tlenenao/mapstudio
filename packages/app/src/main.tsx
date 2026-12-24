import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
// Not through the index of the package: every component used by any screen would load with the first one.
import '../../ui/src/tokens.css';
import './fonts.css';

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
// « Précédent » can bring back a page as it was left, with the data of a person who has signed out since.
addEventListener('pageshow', ({ persisted }) => {
  if (persisted) location.reload();
});
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
