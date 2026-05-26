// server/src/routes/finder-proxy.js
import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';

const SLING_BASE = process.env.SLING_URL || process.env.BRAIN_URL || 'http://127.0.0.1:8080';

const router = express.Router();

// Forward all sub-paths under /finder to Sling, preserving the X-Finder-Device-Id
// header diners use to identify themselves. The Node side adds no business logic
// — scoring + ranking remain in Sling for auditability (PRD §8.6).
router.use(
  '/',
  createProxyMiddleware({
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
    proxyTimeout: 15_000,
    timeout: 15_000,
  })
);

export default router;
