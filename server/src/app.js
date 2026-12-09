import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import connectDB from './config/db.js';
import { sentryErrorContextMiddleware, attachSentryErrorHandler } from './observability/sentry.js';
console.log(1);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
import authRoutes from './routes/auth.routes.js';
import restaurantRoutes from './routes/restaurant.routes.js';
import tableRoutes from './routes/table.routes.js';
import waitlistRoutes from './routes/waitlist.routes.js';
import staffRoutes from './routes/staff.routes.js';
import menuRoutes from './routes/menu.routes.js';
import offlineRoutes from './routes/offline.routes.js';
import whatsappRoutes from './routes/whatsapp.routes.js';
import orderRoutes from './routes/order.routes.js';
import printJobsRoutes from './routes/printJobs.routes.js';
import reviewRoutes from './routes/review.routes.js';
import complaintRoutes from './routes/complaint.routes.js';
import supportTicketRoutes from './routes/supportTicket.routes.js';
import supportChatOwnerRoutes from './routes/supportChat.owner.routes.js';
import riderRoutes from './routes/rider.routes.js';
import riderAppRoutes from './routes/riderApp.routes.js';
import analyticsRoutes from './routes/analytics.routes.js';
import bannerRoutes from './routes/banner.routes.js';
import offerRoutes from './routes/offer.routes.js';
import mergedTableRoutes from './routes/mergedTable.routes.js';
import roomServiceRoutes from './routes/roomService.routes.js';
import superadminRoutes from './routes/superadmin.routes.js';
import publicRoutes from './routes/public.routes.js';
import marketingPublicRoutes from './routes/marketingPublic.routes.js';
import marketingRoutes from './routes/marketing.routes.js';
import googleOauthRoutes from './routes/googleOauth.routes.js';
import upsellRoutes from './routes/upsell.routes.js';
import paymentRoutes from './routes/payment.routes.js';
import shiftRoutes from './routes/shift.routes.js';
import inventoryRoutes from './routes/inventory.routes.js';
import unifiedInventoryRoutes from './routes/unifiedInventory.routes.js';
import todayReportRoutes from './routes/todayReport.routes.js';
import gstReportRoutes from './routes/gstReport.routes.js';
import pnlReportRoutes from './routes/pnlReport.routes.js';
import salesReportRoutes from './routes/salesReport.routes.js';
import masterRegisterRoutes from './routes/masterRegister.routes.js';
import giveawayReportRoutes from './routes/giveawayReport.routes.js';
import offerReportRoutes from './routes/offerReport.routes.js';
import expensesRoutes from './routes/expenses.routes.js';
import opsRoutes from './routes/ops.routes.js';
import hrRoutes, { publicHrKioskRouter } from './routes/hr.routes.js';
import chotuRoutes from './routes/chotu.routes.js';
import billsRoutes from './routes/bills.routes.js';
import staffAppRoutes from './routes/staffApp.routes.js';
import brainRoutes from './routes/brain.routes.js';
import brainInternalRoutes from './routes/brain.internal.routes.js';
import comboTemplateRoutes from './routes/comboTemplate.routes.js';
import menuTemplateRoutes from './routes/menuTemplate.routes.js';
import qsrAiRoutes from './routes/qsrAi.routes.js';
import voiceEnrollRoutes from './routes/voiceEnroll.routes.js';
import customerRoutes from './routes/customer.routes.js';
import aggregatorRoutes from './routes/aggregator.routes.js';
import aggregatorWebhookRoutes from './routes/aggregator.webhook.routes.js';
import superadminAggregatorRoutes from './routes/superadmin.aggregator.routes.js';
import superadminWhatsappRoutes from './routes/superadmin.whatsapp.routes.js';
import {
  restaurantPairingRouter, publicPairingRouter,
  restaurantKdsRouter, publicKdsRouter,
} from './routes/pairing.routes.js';
import { kdsBootstrapRouter } from './routes/kdsBootstrap.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import connectRoutes from './routes/connect.routes.js';
import connectFunnelRoutes from './routes/connectFunnel.routes.js';
import cmsBuildRouter from './routes/cmsBuild.routes.js';
import cmsAuthRoutes from './routes/cms.auth.routes.js';
import cmsRoutes from './routes/cms.routes.js';
import connectPairingRoutes, { claimRouter as connectPairClaimRouter } from './routes/connectPairing.routes.js';
import brainExtensionRoutes from './routes/brainExtension.routes.js';
import * as paymentWebhook from './controllers/payment.controller.js';
import * as orderController from './controllers/order.controller.js';
import { sanitizeBody } from './middleware/sanitize.js';
import groupRoutes from './routes/group.routes.js';
import { enforceViewOnly } from './middleware/viewOnly.middleware.js';
import finderProxy from './routes/finder-proxy.js';
import { getFinderLimitConfig, makeSseTracker } from './finder_limits.js';
import { requireOrderQuota } from './middleware/planFeatures.js';
import { brain } from './services/brainClient.js';
import { redactPath } from './log_redact.js';
import { isAllowedOrigin } from './cors_origin.js';
import { resolveTrustProxy } from './trust_proxy.js';

const app = express();

// Required when running behind Nginx/reverse proxy so rate-limit and req.ip use X-Forwarded-For correctly.
// Hop count is configurable via TRUST_PROXY_HOPS env var (default 1). Set to the real number of proxy
// hops in prod (e.g. Cloudflare-only=1, CF+LB=2) so XFF can't be spoofed to bypass per-IP rate limits.
app.set('trust proxy', resolveTrustProxy());

// HTTP access logger — method, redacted-path, status, IP, latency.
// NEVER logs: request body, Authorization header, or query string (PII).
// Skips noisy health-check paths.
app.use((req, res, next) => {
  if (
    req.path === '/healthz' ||
    req.path === '/status' ||
    req.path === '/api/v1/health' ||
    req.path === '/api/v1/brain/health'
  ) return next();
  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    console.log(JSON.stringify({
      t: new Date().toISOString(),
      method: req.method,
      path: redactPath(req.originalUrl),
      status: res.statusCode,
      ip: req.ip,
      ms,
    }));
  });
  next();
});

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
      },
    },
    hsts: {
      maxAge: process.env.NODE_ENV === 'production' ? 31536000 : 0,
      includeSubDomains: process.env.NODE_ENV === 'production',
      preload: process.env.NODE_ENV === 'production',
    },
    frameguard: { action: 'deny' },
    noSniff: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);
app.use(
  cors({
    origin: (origin, cb) => {
      if (isAllowedOrigin(origin)) return cb(null, origin || true);
      cb(null, false);
    },
    credentials: true,
    optionsSuccessStatus: 200,
  })
);
app.use(cookieParser());
// WhatsApp webhook verification (Meta sends GET with hub.challenge)
app.get('/api/v1/webhooks/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === process.env.META_WA_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  res.sendStatus(403);
});

// WhatsApp incoming messages (Meta sends POST with JSON)
app.post('/api/v1/webhooks/whatsapp', express.json(), (req, res) => {
  // Acknowledge immediately — Meta requires 200 within 5s
  res.sendStatus(200);
  // TODO: process incoming messages (req.body) if needed
});

// Webhook route must receive raw body for signature verification; mount before express.json()
app.post(
  '/api/v1/webhooks/:gateway/:restaurantId',
  express.raw({ type: '*/*' }),
  paymentWebhook.gatewayWebhook
);

// Dyno aggregator webhooks: token-in-path auth (verifyDynoToken middleware).
// Healthcheck is public; all other endpoints are gated by /:token.
app.use('/api/v1/webhooks/aggregator', aggregatorWebhookRoutes);

// Restaurant Finder pass-through proxy to Sling (:8080).
// MUST mount before express.json() — http-proxy-middleware needs the raw
// request stream to forward POST bodies; if express.json() runs first the
// upstream proxy sees an empty body. Same constraint as the webhook routers
// above.
//
// These endpoints are anonymous/public and each /recommend triggers ~2 Claude
// Haiku calls in Sling, so they MUST be rate-limited here — they sit before the
// global `limiter` (mount order), which would otherwise never see them.
// Keyed on IP (the X-Finder-Device-Id header is client-controlled/spoofable).
// express-rate-limit does NOT read the body, so this is safe before express.json().
const finderMax = Math.max(20, parseInt(process.env.RATE_LIMIT_FINDER_MAX, 10) || 60);
const finderLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: finderMax,
  message: { error: 'Too many requests' },
  standardHeaders: true,
  skip: (req) => req.path === '/healthz' || req.path === '/status',
});

// Tighter per-endpoint limits for the expensive Finder paths.
// Mount ORDER matters: express runs middleware in registration order, so the
// specific /finder/recommend and /finder/concierge mounts below run BEFORE the
// catch-all /finder mount further down. An IP-bouncing attacker defeats these
// per-IP limits — the brain's global LLM cost-cap (FINDER_DAILY_LLM_TOKENS)
// is the real wall.
const _finderCfg = getFinderLimitConfig(process.env);

// /finder/recommend — each call triggers ~2 LLM Haiku invocations in Sling.
const recommendLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: _finderCfg.recommendMax,
  standardHeaders: true,
  message: { error: 'Too many requests' },
});
app.use('/finder/recommend', recommendLimiter);

// /finder/concierge — runs a multi-turn LLM loop (streaming SSE).
// Two guards: request-rate limit + per-IP concurrent-stream cap.
const conciergeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: _finderCfg.conciergeMax,
  standardHeaders: true,
  message: { error: 'Too many requests' },
});
const sseTracker = makeSseTracker(_finderCfg.sseMaxPerIp);
function sseGuard(req, res, next) {
  if (!sseTracker.acquire(req.ip)) {
    return res.status(429).json({ error: 'too many concurrent streams' });
  }
  res.on('close', () => sseTracker.release(req.ip));
  next();
}
app.use('/finder/concierge', conciergeLimiter, sseGuard);

// Finder payloads are tiny query JSON. Since this mounts before express.json()
// (the proxy needs the raw stream), there's no global body cap here — add a
// best-effort Content-Length guard so an oversized POST isn't streamed to
// Sling (audit M8). Chunked uploads without Content-Length still stream, but
// the common abuse case (a large declared body) is rejected cheaply.
const FINDER_MAX_BODY = 32 * 1024; // 32KB
function finderBodyGuard(req, res, next) {
  const len = parseInt(req.headers['content-length'] || '0', 10);
  if (len > FINDER_MAX_BODY) {
    return res.status(413).json({ error: 'payload too large' });
  }
  next();
}
// Catch-all for all /finder/* traffic — runs after the specific mounts above.
app.use('/finder', finderLimiter, finderBodyGuard, finderProxy);

// JSON body: 1MB global; 14MB only for upload-photo (an 8MB image base64-encodes to
// ~10.7MB, plus headroom so the controller's own 8MB check is what rejects — with a
// clear message — rather than a confusing body-parser 413).
app.use((req, res, next) => {
  const limit = req.originalUrl?.includes('/upload-photo') ? '14mb' : '1mb';
  return express.json({ limit })(req, res, next);
});
app.use(sanitizeBody);
app.use(enforceViewOnly);

app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

const globalMax = Math.max(100, parseInt(process.env.RATE_LIMIT_GLOBAL_MAX, 10) || 300);

/**
 * Paths the global per-IP limiter must not count.
 *
 * The limiter keys on IP, and a restaurant is ONE IP: a dozen tablets, the KDS and the
 * counter PC all sit behind the same NAT, so they share a single 300/min budget. That
 * makes any burst from one device an outage for all the others.
 *
 * The offline hub's bundle sync is exactly such a burst — 174 files fetched back to
 * back. It has its own dedicated per-IP limiters below (30/min for the manifest and
 * snapshot, and a wider one for files), so counting it a SECOND time here bought no
 * protection and cost the shop its tills: on 2026-09-04 Jalaram's hub reported
 * "Bundle not refreshed: http-429" on every cycle and never once downloaded the
 * dashboard, while staff reported tablets flipping to "Offline" at random — the same
 * exhausted bucket, seen from both ends.
 *
 * `/health` stays exempt for the reason it always was: it is the offline detector's own
 * probe, and rate-limiting it makes a working shop look disconnected.
 */
const GLOBAL_LIMIT_EXEMPT = [
  '/api/v1/health',
  '/api/v1/print-agent/hub-snapshot',
  '/api/v1/print-agent/dashboard-bundle/manifest',
  '/api/v1/print-agent/dashboard-bundle/file',
];
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: globalMax,
  message: { error: 'Too many requests' },
  skip: (req) => GLOBAL_LIMIT_EXEMPT.includes(req.path),
});
app.use(limiter);

app.get('/api/v1/health', (req, res) => {
  const db = process.env.MONGODB_URI
    ? (mongoose.connection.readyState === 1 ? 'connected' : 'disconnected')
    : 'not configured';
  // `server` + `ok` let the offline detector reject captive-portal HTML that returns 200.
  res.json({ status: 'ok', ok: true, server: 'restrobomb', db });
});

app.get('/api/v1/brain/health', async (req, res) => {
  const data = await brain.health();
  if (!data) {
    return res.status(503).json({ status: 'unavailable', error: 'Brain service not reachable' });
  }
  res.json(data);
});

app.use('/api/v1/internal', brainInternalRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1', groupRoutes);
app.use('/api/v1/restaurants', restaurantRoutes);
app.use('/api/v1/restaurants', tableRoutes);
app.use('/api/v1/restaurants', waitlistRoutes);
app.use('/api/v1/restaurants', staffRoutes);
app.use('/api/v1/restaurants', menuRoutes);
app.use('/api/v1/restaurants', offlineRoutes);
app.use('/api/v1/restaurants', whatsappRoutes);
app.use('/api/v1/restaurants', menuTemplateRoutes);
app.use('/api/v1/restaurants', orderRoutes);
app.use('/api/v1/restaurants', printJobsRoutes);
app.use('/api/v1/restaurants', reviewRoutes);
app.use('/api/v1/restaurants', complaintRoutes);
app.use('/api/v1/restaurants', supportTicketRoutes);
app.use('/api/v1/restaurants', supportChatOwnerRoutes);
app.use('/api/v1/restaurants', riderRoutes);
app.use('/api/v1/rider', riderAppRoutes);
app.use('/api/v1/restaurants', analyticsRoutes);
app.use('/api/v1/restaurants', bannerRoutes);
app.use('/api/v1/restaurants', offerRoutes);
app.use('/api/v1/restaurants', mergedTableRoutes);
app.use('/api/v1/restaurants', roomServiceRoutes);
app.use('/api/v1/restaurants', shiftRoutes);
app.use('/api/v1/restaurants', inventoryRoutes);
app.use('/api/v1/restaurants', unifiedInventoryRoutes);
app.use('/api/v1/restaurants', todayReportRoutes);
app.use('/api/v1/restaurants', gstReportRoutes);
app.use('/api/v1/restaurants', pnlReportRoutes);
app.use('/api/v1/restaurants', salesReportRoutes);
app.use('/api/v1/restaurants', masterRegisterRoutes);
app.use('/api/v1/restaurants', giveawayReportRoutes);
app.use('/api/v1/restaurants', offerReportRoutes);
app.use('/api/v1/restaurants', expensesRoutes);
app.use('/api/v1/restaurants', opsRoutes);
app.use('/api/v1/restaurants', hrRoutes);
app.use('/api/v1/restaurants', chotuRoutes);
app.use('/api/v1/restaurants', billsRoutes);
app.use('/api/v1/restaurants', staffAppRoutes);
app.use('/api/v1/hr-kiosk', publicHrKioskRouter);
app.use('/api/v1/restaurants', brainRoutes);
app.use('/api/v1/restaurants/:rid/brain', brainExtensionRoutes);
app.use('/api/v1/restaurants', comboTemplateRoutes);
app.use('/api/v1/restaurants', qsrAiRoutes);
app.use('/api/v1/restaurants', voiceEnrollRoutes);
app.use('/api/v1/restaurants', customerRoutes);
app.use('/api/v1/restaurants', marketingRoutes);
app.use('/api/v1/marketing', googleOauthRoutes);
app.use('/api/v1/restaurants/:rid/aggregator', aggregatorRoutes);
app.use('/api/v1/restaurants/:restaurantId/notifications', notificationRoutes);
app.use('/api/v1/restaurants/me/print-agent', restaurantPairingRouter);
app.use('/api/v1/print-agent', publicPairingRouter);
app.use('/api/v1/restaurants/me/kds', restaurantKdsRouter);
app.use('/api/v1/kds', publicKdsRouter);
// The board's own restaurant read. A screen is NOT allowed /restaurants/me —
// see controllers/kdsBootstrap.controller.js for what it gets instead, and why.
app.use('/api/v1/kds', kdsBootstrapRouter);
app.use('/api/v1/connect', connectRoutes);
app.use('/api/v1/restaurants', connectPairingRoutes);
app.use('/api/v1/connect-agent', connectPairClaimRouter);
app.use('/api/v1/superadmin', superadminRoutes);
app.use('/api/v1/superadmin', superadminAggregatorRoutes);
app.use('/api/v1/superadmin', superadminWhatsappRoutes);
app.use('/api/v1/superadmin/connect', connectFunnelRoutes);
app.use('/api/v1/cms/build', cmsBuildRouter);
app.use('/api/v1/cms/auth', cmsAuthRoutes);
app.use('/api/v1/cms', cmsRoutes);
app.post('/api/v1/orders', requireOrderQuota(), orderController.createOrder);
const publicMax = Math.max(30, parseInt(process.env.RATE_LIMIT_PUBLIC_MAX, 10) || 200);
const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: publicMax,
  message: { error: 'Too many requests' },
  standardHeaders: true,
});
// PERF-010: ONE mount, so the limiter runs once per request. It used to sit in
// front of each of the four routers, and a request that fell through to a later
// router was counted once per mount — diners sharing a restaurant's Wi-Fi hit
// 429 at a quarter of the intended rate. Router order is unchanged.
app.use('/api/v1/public', publicLimiter, paymentRoutes, upsellRoutes, publicRoutes, marketingPublicRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use(sentryErrorContextMiddleware);
attachSentryErrorHandler(app); // captures errors before the JSON error handler responds

app.use((err, req, res, next) => {
  console.error(err);
  const status = err.status || 500;
  const message =
    process.env.NODE_ENV === 'production'
      ? 'Something went wrong. Please try again.'
      : (err.message || 'Internal server error');
  res.status(status).json({ error: message });
});

export default app;
