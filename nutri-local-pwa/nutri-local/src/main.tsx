import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { initServiceWorker } from './pwa/updates.ts';
import './ui/styles.css';

initServiceWorker();
createRoot(document.getElementById('root')!).render(<App />);
