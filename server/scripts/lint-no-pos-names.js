#!/usr/bin/env node
//
// SCOPE NOTE: This lint scans ONLY surfaces introduced by Restrobomb Connect Spec A.
// The existing marketing site (website/) and pre-Connect dashboard pages
// (client/src/pages/owner/{OnboardingWizard,MenuManager,...}) contain legitimate
// historical brand references — those will be cleaned up as part of:
//   - PRD §11 P2: the restrobomb.com/connect landing page rewrite (Spec C)
//   - A future onboarding-wizard cleanup ticket
// Adding them to this lint here would block Spec A on unrelated work.
//
// Fails CI if any user-facing file mentions a POS brand name.
// Per PRD §3.4 / Spec A §2.7 decision D10, owner-facing surfaces (dashboard, legal docs, marketing site,
// chrome extension popup) must use only generic "your existing POS" language. Internal code (detectors,
// internal services, specs, plans) is exempt.

import fs from 'node:fs';
import path from 'node:path';

const FORBIDDEN = ['petpooja', 'tmbill', 'dotpe', 'posist', 'restroworks', 'ristro365'];
const SCAN_ROOTS = [
  'docs/legal',                          // DPA + future legal docs
  'client/src/pages/owner/connect',      // Plan 2 will create these
  'connect-extension/src/popup',         // Plan 3 will create these
];
const WHITELIST_PATH_FRAGMENTS = [
  'posDisplayName',    // translation map: maps brand -> generic label
  'README',
];

const ROOT = process.cwd();

let fails = 0;
for (const root of SCAN_ROOTS) {
  const abs = path.join(ROOT, root);
  if (fs.existsSync(abs)) walk(abs);
}

if (fails > 0) {
  console.error(`\n${fails} POS-name violation(s) found in user-facing files.`);
  console.error('Replace brand names with generic phrasing like "your existing POS" or "your POS export".');
  process.exit(1);
}
console.log('OK: no POS brand names in user-facing files.');

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      // Test directories are not user-facing — they often hold negative
      // assertions that the brand names DON'T render to the owner.
      if (entry.name === '__tests__' || entry.name === '__mocks__') continue;
      walk(p);
      continue;
    }
    if (!/\.(js|jsx|ts|tsx|md|html|json|svelte|vue)$/i.test(entry.name)) continue;
    if (/\.test\.(js|jsx|ts|tsx)$/i.test(entry.name)) continue;
    if (WHITELIST_PATH_FRAGMENTS.some((w) => p.includes(w))) continue;

    const text = fs.readFileSync(p, 'utf8').toLowerCase();
    for (const f of FORBIDDEN) {
      if (text.includes(f)) {
        console.error(`POS brand name '${f}' found in user-facing file: ${path.relative(ROOT, p)}`);
        fails++;
      }
    }
  }
}
