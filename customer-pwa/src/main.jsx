import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App.jsx';
import { debug } from './debug.js';
import { initSentry, SentryErrorBoundary } from './observability/sentry.js';

debug('Bootstrap', 'main.jsx running', { dev: import.meta.env.DEV });
initSentry();

const vapidSet = !!import.meta.env.VITE_VAPID_PUBLIC_KEY;
if (import.meta.env.PROD || vapidSet) {
  registerSW({ immediate: true });
}

const root = document.getElementById('root');
debug('Bootstrap', 'root element', root ? 'found' : 'MISSING');
if (root) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <SentryErrorBoundary fallback={<div style={{ padding: 24 }}>Something went wrong. Please refresh.</div>}>
        <App />
      </SentryErrorBoundary>
    </React.StrictMode>
  );
  debug('Bootstrap', 'App rendered');
}
