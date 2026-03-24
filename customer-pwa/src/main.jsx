import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App.jsx';
import { debug } from './debug.js';

debug('Bootstrap', 'main.jsx running', { dev: import.meta.env.DEV });

const vapidSet = !!import.meta.env.VITE_VAPID_PUBLIC_KEY;
if (import.meta.env.PROD || vapidSet) {
  registerSW({ immediate: true });
}

const root = document.getElementById('root');
debug('Bootstrap', 'root element', root ? 'found' : 'MISSING');
if (root) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
  debug('Bootstrap', 'App rendered');
}
