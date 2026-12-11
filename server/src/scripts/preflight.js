#!/usr/bin/env node
/**
 * Preflight check — verifies all brain endpoints are registered and the
 * server can start without crashing. Run before deploy:
 *
 *   node src/scripts/preflight.js
 *
 * Exits 0 on success, 1 on failure.
 */

import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../../.env') });

// Suppress lifespan side-effects (MongoDB connect, crons, etc.)
process.env.SKIP_DB_CONNECT = '1';

const EXPECTED_BRAIN_ROUTES = [
  { method: 'GET',  path: '/:restaurantId/brain/pulse' },
  { method: 'GET',  path: '/:restaurantId/brain/inventory-alerts' },
  { method: 'GET',  path: '/:restaurantId/brain/prep-today' },
  { method: 'GET',  path: '/:restaurantId/brain/churn' },
  { method: 'GET',  path: '/:restaurantId/brain/offer-suggestions' },
  { method: 'POST', path: '/:restaurantId/brain/offer-suggestions/activate' },
  { method: 'GET',  path: '/:restaurantId/brain/kitchen/bottlenecks' },
  { method: 'GET',  path: '/:restaurantId/brain/staff/insights' },
  { method: 'GET',  path: '/:restaurantId/brain/complaints/patterns' },
  { method: 'GET',  path: '/:restaurantId/brain/forecast' },
  { method: 'GET',  path: '/:restaurantId/brain/pricing/suggestions' },
  { method: 'GET',  path: '/:restaurantId/brain/menu-doctor' },
  { method: 'POST', path: '/:restaurantId/brain/ask' },
  { method: 'POST', path: '/:restaurantId/brain/ask/confirm' },
  { method: 'POST', path: '/:restaurantId/brain/kitchen/sequence' },
  { method: 'POST', path: '/:restaurantId/brain/nudge' },
  { method: 'POST', path: '/:restaurantId/brain/reorder' },
  { method: 'POST', path: '/:restaurantId/brain/review-response' },
  { method: 'GET',  path: '/:restaurantId/brain/stats' },
  { method: 'POST', path: '/:restaurantId/brain/inventory/scan' },
  { method: 'POST', path: '/:restaurantId/brain/inventory/action' },
];

const EXPECTED_CORE_ROUTES = [
  { method: 'POST', path: '/auth/login' },
  { method: 'POST', path: '/auth/register' },
  { method: 'GET',  path: '/auth/me' },
  { method: 'GET',  path: '/restaurants/:restaurantId/menu' },
];

const REQUIRED_ENV = [
  'MONGODB_URI',
  'JWT_SECRET',
];

async function main() {
  let failures = 0;

  // ── 1. Environment variables ──────────────────────────────
  console.log('\n── Environment ──');
  for (const key of REQUIRED_ENV) {
    if (process.env[key]) {
      console.log(`  ✓ ${key}`);
    } else {
      console.log(`  ✗ ${key} — missing`);
      failures++;
    }
  }

  // Warn (not fail) for production best practices
  if (process.env.NODE_ENV !== 'production') {
    console.log(`  ⚠ NODE_ENV="${process.env.NODE_ENV || ''}" — set to "production" for Secure cookies`);
  }
  if (!process.env.CLAUDE_API_KEY) {
    console.log('  ⚠ CLAUDE_API_KEY — not set, brain LLM features will use fallbacks');
  }

  // Connect (Spec A) — BRAIN_INTERNAL_KEY is required in production
  if (!process.env.BRAIN_INTERNAL_KEY) {
    if (process.env.NODE_ENV === 'production') {
      console.log('  ✗ BRAIN_INTERNAL_KEY — missing (required in production for Node ↔ Sling internal calls)');
      failures++;
    } else {
      console.log('  ⚠ BRAIN_INTERNAL_KEY — not set (required in production; generate: openssl rand -hex 32)');
    }
  } else {
    console.log('  ✓ BRAIN_INTERNAL_KEY');
  }

  // ── 2. App import (catches syntax errors, missing deps) ───
  console.log('\n── App Import ──');
  let app;
  try {
    const mod = await import('../../src/app.js');
    app = mod.default;
    console.log('  ✓ src/app.js loaded');
  } catch (err) {
    console.log(`  ✗ src/app.js failed to import: ${err.message}`);
    process.exit(1);
  }

  // ── 3. Route registration ────────────────────────────────
  console.log('\n── Brain Routes ──');
  const registered = [];
  for (const layer of app._router?.stack || []) {
    if (!layer.handle?.stack) continue; // skip non-router middleware
    for (const sub of layer.handle.stack) {
      if (!sub.route) continue;
      const methods = Object.keys(sub.route.methods).map(m => m.toUpperCase());
      const fullPath = (layer.keys?.length
        ? layer.regexp.source
        : '') ;
      registered.push({
        methods,
        path: sub.route.path,
        mountPath: layer.regexp?.source || '',
      });
    }
  }

  // Collect all route paths from Express stack (handles nested routers)
  function collectRoutes(stack, prefix = '') {
    const routes = [];
    for (const layer of stack) {
      if (layer.route) {
        const methods = Object.keys(layer.route.methods).map(m => m.toUpperCase());
        routes.push({ methods, path: prefix + layer.route.path });
      } else if (layer.handle?.stack) {
        // Router middleware — extract mount path from regexp
        let mountPath = '';
        if (layer.regexp) {
          const match = layer.regexp.source
            .replace(/\\\//g, '/')
            .replace(/\^/g, '')
            .replace(/\?\(\?=.*$/g, '')
            .replace(/\/$/g, '');
          if (match && match !== '') {
            mountPath = match.replace(/\\/g, '');
          }
        }
        routes.push(...collectRoutes(layer.handle.stack, prefix + mountPath));
      }
    }
    return routes;
  }

  const allRoutes = collectRoutes(app._router?.stack || []);

  // Check brain routes
  const brainPrefix = '/api/v1/restaurants';
  let brainPass = 0;
  for (const expected of EXPECTED_BRAIN_ROUTES) {
    const found = allRoutes.some(r =>
      r.methods.includes(expected.method) &&
      r.path.includes(expected.path)
    );
    if (found) {
      console.log(`  ✓ ${expected.method.padEnd(4)} ${expected.path}`);
      brainPass++;
    } else {
      console.log(`  ✗ ${expected.method.padEnd(4)} ${expected.path} — NOT REGISTERED`);
      failures++;
    }
  }
  console.log(`  ${brainPass}/${EXPECTED_BRAIN_ROUTES.length} brain routes registered`);

  // Check core routes
  console.log('\n── Core Routes ──');
  for (const expected of EXPECTED_CORE_ROUTES) {
    const found = allRoutes.some(r =>
      r.methods.includes(expected.method) &&
      r.path.includes(expected.path)
    );
    if (found) {
      console.log(`  ✓ ${expected.method.padEnd(4)} ${expected.path}`);
    } else {
      console.log(`  ✗ ${expected.method.padEnd(4)} ${expected.path} — NOT REGISTERED`);
      failures++;
    }
  }

  // ── 4. Brain client config ───────────────────────────────
  console.log('\n── Brain Client ──');
  try {
    const { brain } = await import('../../src/services/brainClient.js');
    const methods = Object.keys(brain);
    console.log(`  ✓ brainClient loaded — ${methods.length} methods`);

    const requiredMethods = [
      'bottlenecks', 'sequenceOrders', 'staffInsights', 'complaintPatterns',
      'forecast', 'pricingSuggestions', 'nudge', 'reorder', 'reviewResponse',
      'stats', 'scanInventory', 'inventoryAction', 'menuDoctor',
      'ask', 'pulse', 'churnReport', 'offerSuggestions',
    ];
    for (const m of requiredMethods) {
      if (typeof brain[m] === 'function') {
        console.log(`  ✓ brain.${m}()`);
      } else {
        console.log(`  ✗ brain.${m}() — missing`);
        failures++;
      }
    }
  } catch (err) {
    console.log(`  ✗ brainClient import failed: ${err.message}`);
    failures++;
  }

  // ── Summary ──────────────────────────────────────────────
  console.log('\n══════════════════════════════════════');
  if (failures === 0) {
    console.log('  PREFLIGHT PASSED — safe to deploy');
    console.log('══════════════════════════════════════\n');
    process.exit(0);
  } else {
    console.log(`  PREFLIGHT FAILED — ${failures} issue(s)`);
    console.log('══════════════════════════════════════\n');
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Preflight crashed:', err);
  process.exit(1);
});
