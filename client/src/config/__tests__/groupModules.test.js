// The client keeps a hand-written mirror of the server's chain-console module
// list. The SERVER is the source of truth and enforces these; this copy only
// draws the tick boxes. When the two drift, the picker offers powers the server
// refuses (or hides ones it allows) — and nothing fails until someone notices
// their CFO cannot do the job they were given.
//
// modules.js has had a guard like this since #28; the chain mirror shipped
// without one, and was already wrong on `branches` when this test was written.
//
// This imports the server file directly rather than regex-scraping it. The
// server module has no imports of its own, so it loads cleanly here, and a
// structural comparison cannot be fooled by formatting the way a regex can —
// the first version of this test passed a multi-line action block straight
// through without noticing it.

import { describe, it, expect } from 'vitest';

import { GROUP_MODULES, GROUP_MODULE_KEYS, ALL_GROUP_PERMISSION_KEYS } from '../groupModules.js';
import {
  GROUP_MODULES as SERVER_MODULES,
  ALL_GROUP_PERMISSION_KEYS as SERVER_KEYS,
} from '../../../../server/src/config/groupModules.js';

// Labels are part of the contract, not decoration: they are the whole of what
// the admin reads when deciding what to grant. Comparing only keys let a
// renamed segment drift silently — the first version of this test did exactly
// that and passed against an injected change.
// `comingSoon` rides in the projection because a flag set on one side only
// would re-open the tick in the picker while the server kept dropping it —
// the admin would grant a permission, see it accepted, and find it gone on
// reload. That is the exact class of silent drift this file exists to catch.
const shape = (mods) =>
  mods.map((m) => ({
    key: m.key,
    label: m.label,
    segments: m.segments.map((s) => `${s.key}|${s.label}|${s.comingSoon ? 'soon' : ''}`),
    actions: (m.actions || []).map((a) => `${a.key}|${a.label}|${a.comingSoon ? 'soon' : ''}`),
  }));

describe('groupModules mirror', () => {
  it('has the same module keys as the server, in the same order', () => {
    expect(SERVER_MODULES.length).toBeGreaterThan(0);
    expect(GROUP_MODULE_KEYS).toEqual(SERVER_MODULES.map((m) => m.key));
  });

  it('has the same segments and actions as the server, module for module', () => {
    expect(shape(GROUP_MODULES)).toEqual(shape(SERVER_MODULES));
  });

  it('derives exactly the permission keys the server will accept', () => {
    // Not "a superset" and not "close enough". A key the client offers but the
    // server drops saves as nothing, with no error shown to the admin.
    expect(ALL_GROUP_PERMISSION_KEYS).toEqual(SERVER_KEYS);
  });

  it('offers no key the server would silently drop', () => {
    // `branches:view` is the one that bit: the picker wrote it, the server's
    // sanitizeGroupPermissions did not recognise it, and the selection saved
    // as nothing at all.
    expect(ALL_GROUP_PERMISSION_KEYS).not.toContain('branches:view');
    expect(ALL_GROUP_PERMISSION_KEYS).toContain('branches:enter');
  });

  it('keeps the labels in step, since these are what the admin actually reads', () => {
    const labels = (mods) => mods.map((m) => [m.key, m.label].join('|'));
    expect(labels(GROUP_MODULES)).toEqual(labels(SERVER_MODULES));
  });
});
