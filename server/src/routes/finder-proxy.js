// server/src/routes/finder-proxy.js
import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';

const SLING_BASE = process.env.SLING_URL || process.env.BRAIN_URL || 'http://127.0.0.1:8080';

const router = express.Router();

// Shared proxy options. The Node side adds no business logic — scoring + ranking
// remain in Sling for auditability (PRD §8.6). Forwards the X-Finder-Device-Id
// header diners use to identify themselves.
const baseOptions = {
  target: SLING_BASE,
  changeOrigin: true,
  pathRewrite: (path) => `/finder${path}`,
  on: {
    proxyReq: (proxyReq, req) => {
      const did = req.header('x-finder-device-id');
      if (did) proxyReq.setHeader('X-Finder-Device-Id', did);
    },
    error: (err, req, res) => {
      if (!res.headersSent) {
        res.status(502).json({ error: 'finder upstream unavailable', detail: err.message });
      }
    },
  },
};

// Fast endpoints (recommend, coverage, trending, …) — keep the tight 15s guard so
// a hung Sling fails fast rather than holding the socket.
const fastProxy = createProxyMiddleware({
  ...baseOptions,
  proxyTimeout: 15_000,
  timeout: 15_000,
});

// The concierge is a long-lived SSE stream: a multi-tool chat turn (LLM call →
// recommend → LLM call …, up to 4 iterations) routinely runs past 15s. Give it a
// generous 120s timeout so the proxy doesn't sever the stream mid-conversation.
// Sling enforces its own per-operation timeouts upstream, so this only bounds the
// outer connection. Same pathRewrite/header forwarding as fastProxy.
const conciergeProxy = createProxyMiddleware({
  ...baseOptions,
  proxyTimeout: 120_000,
  timeout: 120_000,
});

// Mount at '/' for both so req.url (e.g. '/concierge') is preserved and the shared
// pathRewrite produces the right upstream path. Dispatch only differs by timeout.
router.use('/', (req, res, next) =>
  (req.path === '/concierge' ? conciergeProxy : fastProxy)(req, res, next)
);

export default router;
