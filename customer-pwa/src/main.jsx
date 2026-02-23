import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { debug } from './debug.js';

debug('Bootstrap', 'main.jsx running', { dev: import.meta.env.DEV });

// Register SW in production always; in dev too when VAPID is set so push subscription can be created (localhost testing)
const vapidSet = !!import.meta.env.VITE_VAPID_PUBLIC_KEY;
if ('serviceWorker' in navigator && (import.meta.env.PROD || vapidSet)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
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
