import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App.jsx';
import { debug } from './debug.js';
import { initSentry, SentryErrorBoundary } from './observability/sentry.js';

debug('Bootstrap', 'main.jsx running', { dev: import.meta.env.DEV });
initSentry();

// An installed PWA is often never closed — a diner keeps the tab open through the
// meal, and a home-screen app can survive for days. Without a periodic re-check
// it never asks whether a newer build exists, so it stays on the bundle it was
// installed with. Mirrors client/src/registerPWA.js.
const UPDATE_CHECK_MS = 60 * 60 * 1000; // hourly

const vapidSet = !!import.meta.env.VITE_VAPID_PUBLIC_KEY;
if (import.meta.env.PROD || vapidSet) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      setInterval(() => {
        registration.update().catch(() => {});
      }, UPDATE_CHECK_MS);
    },
  });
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
