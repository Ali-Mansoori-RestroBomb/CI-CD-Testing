/**
 * Task 8 — Registry-walk migration coverage test.
 *
 * Contract: every section id listed in the migration table MUST resolve to
 * a registered section in SETTINGS_CATEGORIES (either directly in the raw
 * registry or via getVisibleCategories for some restaurant configuration).
 *
 * The test builds a UNION of:
 *   1. Section ids visible for representative restaurant configs (between them,
 *      every gate is exercised).
 *   2. All section ids from the raw SETTINGS_CATEGORIES registry (ungated) so
 *      gated-but-registered sections are also counted.
 *
 * If any canonical id is absent from the union, the test fails and lists them.
 */

import { describe, it, expect } from 'vitest';
import { SETTINGS_CATEGORIES, getVisibleCategories } from '../settingsCategories.jsx';

// ---------------------------------------------------------------------------
// Canonical migration-table section-id list (the contract).
// This list is authoritative — registry ids MUST match these exactly.
// ---------------------------------------------------------------------------

const CANONICAL_SECTION_IDS = [
  'business-type',
  'web-address',
  'business-page',
  'operating-hours',
  'qsr-counter',
  'table-sessions',
  'pwa-approval',
  'pwa-customer-capture',
  'stock-availability',
  // Switch for settings.hideUnavailableOnApp (existed server-side since 2026-11-13).
  'hide-unavailable',
  'upsell',
  'fast-pos-toggles',
  'category-colours',
  'discount-presets',
  'upi-pos',
  'receipt-designer',
  'keyboard-shortcuts',
  'kot',
  'smart-features',
  'kot-routing',
  'service-areas',
  'pos-devices',
  'paper-width',
  'inventory-lock',
  'printer-mode',
  'kitchen-extras',
  // Android TV KDS pairing (2026-08-10 spec, Task 5) — same devices section
  // as printer-mode, one section down.
  'kitchen-screens',
  // The ONE place every kitchen-screen behaviour lives (unified-kds spec,
  // 2026-10-07, Task 6). Gated on flags.unifiedKds, Sip & Kush first.
  'kitchen-display',
  'charges',
  'zone-pricing',
  'payment-gateway',
  'delivery-area',
  'notification-sounds',
  'browser-push',
  'cash-register-reminders',
  'cash-register-auto-close',
  'current-plan',
  'loyalty',
  'active-sessions',
  'whatsapp',
  'offline',
  'kiosk-settings',
  // HR self-marking (project B, task-13) — pair/revoke counter tablets, the
  // enabled toggle, the fence radius. Two-gated (hr plan feature + hrms flag),
  // same shape as kitchen-screens above.
  'hr-self-marking',
];

// ---------------------------------------------------------------------------
// Representative restaurant fixtures.
// Between them, every gate in the registry is exercised at least once.
// ---------------------------------------------------------------------------

/**
 * QSR with Growth plan + fastPos feature override + delivery enabled.
 * Gates exercised:
 *   - qsr-counter (segment === 'qsr')
 *   - fast-pos category + all 6 sections (hasPlanFeature(r, 'fastPos'))
 *   - delivery-area (settings.deliveryEnabled)
 *   - browser-push (hasPlanFeature(r, 'push') — push: true in growth tier)
 *   - table-sessions / pwa-approval (segment !== 'cloud_kitchen')
 */
const QSR_FULL = {
  _id: 'r-qsr',
  segment: 'qsr',
  settings: { deliveryEnabled: true },
  plan: {
    tier: 'growth',
    isActive: true,
    // Overrides exercise the whatsapp / offline / cash-register-reminders gates.
    featureOverrides: { fastPos: true, whatsapp: true, offlineMode: true, shiftReports: true },
  },
};

/**
 * Standard restro with Growth plan.
 * Gates exercised:
 *   - table-sessions / pwa-approval (segment !== 'cloud_kitchen')
 *   - browser-push (push: true in growth tier)
 */
const RESTRO = {
  _id: 'r-restro',
  segment: 'restro',
  settings: {},
  plan: { tier: 'growth', isActive: true },
};

/**
 * Cloud kitchen with Growth plan.
 * Gates exercised:
 *   - delivery category (segment === 'cloud_kitchen' satisfies the delivery gate)
 *   - delivery-area section
 */
const CLOUD_KITCHEN = {
  _id: 'r-ck',
  segment: 'cloud_kitchen',
  settings: {},
  plan: { tier: 'growth', isActive: true },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sectionIdsFor(restaurant) {
  return getVisibleCategories(restaurant).flatMap((cat) =>
    cat.sections.map((s) => s.id),
  );
}

function registrySectionIds() {
  return SETTINGS_CATEGORIES.flatMap((cat) => cat.sections.map((s) => s.id));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('settings migration-table coverage walk', () => {
  it('every canonical section id resolves to a registered section', () => {
    // Union: all ids reachable via representative configs + all raw registry ids.
    const union = new Set([
      ...sectionIdsFor(QSR_FULL),
      ...sectionIdsFor(RESTRO),
      ...sectionIdsFor(CLOUD_KITCHEN),
      ...registrySectionIds(),
    ]);

    const missing = CANONICAL_SECTION_IDS.filter((id) => !union.has(id));

    if (missing.length > 0) {
      throw new Error(
        `Missing section ids — not registered in SETTINGS_CATEGORIES: ${missing.join(', ')}`,
      );
    }

    expect(missing).toHaveLength(0);
  });

  it('registry section count matches canonical count (no phantom sections)', () => {
    const registryIds = registrySectionIds();
    expect(registryIds).toHaveLength(CANONICAL_SECTION_IDS.length);
  });

  it('every registry section id is in the canonical list (no untracked sections)', () => {
    const canonical = new Set(CANONICAL_SECTION_IDS);
    const untracked = registrySectionIds().filter((id) => !canonical.has(id));
    if (untracked.length > 0) {
      throw new Error(
        `Registry sections not in canonical list: ${untracked.join(', ')}`,
      );
    }
    expect(untracked).toHaveLength(0);
  });

  it('QSR_FULL config exposes fast-pos-toggles (fastPos gate active)', () => {
    const ids = sectionIdsFor(QSR_FULL);
    expect(ids).toContain('fast-pos-toggles');
    expect(ids).toContain('category-colours');
    expect(ids).toContain('receipt-designer');
    expect(ids).toContain('keyboard-shortcuts');
  });

  it('QSR_FULL config exposes qsr-counter (qsr segment gate)', () => {
    const ids = sectionIdsFor(QSR_FULL);
    expect(ids).toContain('qsr-counter');
  });

  it('QSR_FULL config exposes delivery-area (deliveryEnabled gate)', () => {
    const ids = sectionIdsFor(QSR_FULL);
    expect(ids).toContain('delivery-area');
  });

  it('CLOUD_KITCHEN config exposes delivery-area (cloud_kitchen segment gate)', () => {
    const ids = sectionIdsFor(CLOUD_KITCHEN);
    expect(ids).toContain('delivery-area');
  });

  it('RESTRO config exposes table-sessions and pwa-approval', () => {
    const ids = sectionIdsFor(RESTRO);
    expect(ids).toContain('table-sessions');
    expect(ids).toContain('pwa-approval');
  });

  it('growth plan exposes browser-push', () => {
    const ids = sectionIdsFor(RESTRO);
    expect(ids).toContain('browser-push');
  });

  it('cloud_kitchen does NOT expose qsr-counter or table-sessions', () => {
    const ids = sectionIdsFor(CLOUD_KITCHEN);
    expect(ids).not.toContain('qsr-counter');
    expect(ids).not.toContain('table-sessions');
    expect(ids).not.toContain('pwa-approval');
  });
});
