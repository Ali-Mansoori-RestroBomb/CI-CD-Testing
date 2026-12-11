// The chain console fails CLOSED. Under /restaurants/* an unmapped path is
// allowed because a role gate still runs beneath it; here the only gate is
// "are you in this group at all", which every member passes. So an unmapped
// path must be refused, and the drift guard below stops that becoming a
// mystery 403 six months from now.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import app from '../app.js';
import { collectMountedPaths } from './routeCoverage.js';
import { canAccessGroupPath, groupModuleForPath, sanitizeGroupPermissions } from './groupModules.js';

describe('groupModules', () => {
  test('an empty tick list grants nothing', () => {
    assert.equal(canAccessGroupPath([], '/group/summary', 'GET'), false);
    assert.equal(canAccessGroupPath(undefined, '/group/summary', 'GET'), false);
  });

  test('the shell bootstrap and navigation always work', () => {
    assert.equal(canAccessGroupPath([], '/group/me', 'GET'), true);
    assert.equal(canAccessGroupPath([], '/group/resume', 'POST'), true);
  });

  test('an unmapped path is refused, not waved through', () => {
    assert.equal(groupModuleForPath('/group/experimental', 'GET'), null);
    assert.equal(canAccessGroupPath(['overview', 'finance'], '/group/experimental', 'GET'), false);
  });

  test('finance ticks do not grant offers, and vice versa', () => {
    const cfo = ['overview', 'finance'];
    assert.equal(canAccessGroupPath(cfo, '/group/finance/pnl', 'GET'), true);
    assert.equal(canAccessGroupPath(cfo, '/group/offers', 'POST'), false);

    const cmo = ['overview', 'offers', 'offers:publish'];
    assert.equal(canAccessGroupPath(cmo, '/group/offers', 'POST'), true);
    assert.equal(canAccessGroupPath(cmo, '/group/finance/pnl', 'GET'), false);
    assert.equal(canAccessGroupPath(cmo, '/group/finance/gst', 'GET'), false);
  });

  test('a single finance area can be granted without the rest', () => {
    const perms = ['finance:cash'];
    assert.equal(canAccessGroupPath(perms, '/group/finance/cash', 'GET'), true);
    assert.equal(canAccessGroupPath(perms, '/group/finance/pnl', 'GET'), false);
  });

  test('reading approvals does not mean acting on them', () => {
    assert.equal(canAccessGroupPath(['finance:approvals'], '/group/finance/approvals', 'GET'), true);
    assert.equal(
      canAccessGroupPath(['finance:approvals'], '/group/finance/approvals/64ab/64cd', 'POST'),
      false
    );
    assert.equal(
      canAccessGroupPath(['finance:approvals', 'finance:approve'], '/group/finance/approvals/64ab/64cd', 'POST'),
      true
    );
  });

  test('paying a chain supplier needs finance:approve, not just the read-only chain-suppliers tick', () => {
    // Deliberately NOT bare 'finance': holding the module key wholesale is
    // already a blanket write grant (same as approvals above), so that
    // permission set can never show this distinction. 'finance:chain-suppliers'
    // is the narrow read grant this action sits on top of.
    assert.equal(canAccessGroupPath(['finance:chain-suppliers'], '/group/finance/supplier-payments', 'POST'), false);
    assert.equal(
      canAccessGroupPath(['finance:chain-suppliers', 'finance:approve'], '/group/finance/supplier-payments', 'POST'),
      true
    );
  });

  test('applying a head-office advance needs finance:approve', () => {
    const path = '/group/finance/supplier-payments/abc123/apply-advance';
    assert.equal(canAccessGroupPath(['finance:chain-suppliers'], path, 'POST'), false);
    assert.equal(canAccessGroupPath(['finance:chain-suppliers', 'finance:approve'], path, 'POST'), true);
  });

  test('offers:publish alone reaches the match preview it needs', () => {
    assert.equal(canAccessGroupPath(['offers:publish'], '/group/offers/resolve-preview', 'POST'), true);
  });

  test('a tick list without any offers grant does not reach the preview', () => {
    assert.equal(canAccessGroupPath(['finance', 'reports'], '/group/offers/resolve-preview', 'POST'), false);
  });

  test('viewing offers does not mean publishing them', () => {
    assert.equal(canAccessGroupPath(['offers:view'], '/group/offers', 'GET'), true);
    assert.equal(canAccessGroupPath(['offers:view'], '/group/offers', 'POST'), false);
    assert.equal(canAccessGroupPath(['offers:view'], '/group/offers/toggle', 'PATCH'), false);
  });

  test('exporting a report needs both the export key and the report key', () => {
    assert.equal(canAccessGroupPath(['reports:export'], '/group/reports/export/expenses', 'GET'), false);
    assert.equal(canAccessGroupPath(['reports:expenses'], '/group/reports/export/expenses', 'GET'), false);
    assert.equal(
      canAccessGroupPath(['reports:export', 'reports:expenses'], '/group/reports/export/expenses', 'GET'),
      true
    );
  });

  test('sales sub-types ride on the sales key', () => {
    assert.equal(canAccessGroupPath(['reports:sales'], '/group/reports/sales/items', 'GET'), true);
    assert.equal(canAccessGroupPath(['reports:sales'], '/group/reports/sales/category', 'GET'), true);
    assert.equal(canAccessGroupPath(['reports:sales'], '/group/reports/payments', 'GET'), false);
  });

  test('entering a branch needs its own key', () => {
    assert.equal(canAccessGroupPath(['branches:enter'], '/group/branches/64ab/enter', 'POST'), true);
    assert.equal(canAccessGroupPath(['overview'], '/group/branches/64ab/enter', 'POST'), false);
  });

  test('redundant slashes cannot smuggle an owner-only target route past the CFO gate', () => {
    // A CFO holds `finance` (read + propose), never the owner-only decision
    // route. Before the fix, an extra slash anywhere ahead of `targets/<id>`
    // made the OWNER_ONLY regex miss while the parts-based module lookup
    // still resolved to `finance` — so canAccessGroupPath returned true.
    const cfo = ['finance'];
    assert.equal(canAccessGroupPath(cfo, '/group//finance/targets/64ab/decision', 'POST'), false);
    assert.equal(canAccessGroupPath(cfo, '/group/finance//targets/64ab/decision', 'POST'), false);
    assert.equal(canAccessGroupPath(cfo, '/group//finance/targets/64ab', 'DELETE'), false);
    assert.equal(canAccessGroupPath(cfo, '/group/finance//targets/64ab', 'DELETE'), false);
    assert.equal(groupModuleForPath('/group//finance/targets/64ab/decision'), 'chain-owner');
    assert.equal(groupModuleForPath('/group/finance//targets/64ab/decision'), 'chain-owner');

    // The clean, non-owner-only route stays open on both verbs it actually has.
    assert.equal(canAccessGroupPath(cfo, '/group/finance/targets', 'GET'), true);
    assert.equal(canAccessGroupPath(cfo, '/group/finance/targets', 'PUT'), true);
  });

  test('a key that is not in the config at all is dropped rather than stored', () => {
    // This test used to be called "no hollow ticks: every key governs at least
    // one real path" — a name describing a guard that was never written. Its
    // body checks ONE hardcoded key, and four genuinely hollow keys shipped
    // past it (marketing:campaigns, :content, :events, :broadcast).
    //
    // The real invariant now lives in groupModulesGovernance.test.js, which
    // computes the hollow set from the LIVE router and compares it against the
    // comingSoon marks in both directions. This one is what its body always
    // was: a check that sanitize rejects an unknown key.
    assert.equal(sanitizeGroupPermissions(['branches:view']), undefined);
  });

  test('DRIFT GUARD: every mounted group route resolves to a module', () => {
    const mounted = collectMountedPaths(app, '/api/v1/group');
    const scoped = mounted.map((p) => p.slice('/api/v1'.length).replace(/:[a-zA-Z]+/g, 'ID'));

    // The walker must have actually FOUND the routes. Asserting only that the
    // orphan list is empty passes vacuously when collectMountedPaths returns
    // [] — the guard then reports success while checking nothing, which is the
    // exact defect this file exists to prevent elsewhere. Express internals
    // change; a silently-blind guard is worse than no guard.
    assert.ok(scoped.length >= 15, `walker found only ${scoped.length} group paths — it has gone blind`);
    for (const golden of ['/group/summary', '/group/finance/pnl', '/group/offers', '/group/branches/ID/enter']) {
      assert.ok(scoped.includes(golden), `walker lost a known route: ${golden}`);
    }
    assert.ok(
      !scoped.some((p) => /[\\^$?(){}[\]]/.test(p)),
      `walker leaked regex metacharacters into a path: ${scoped.filter((p) => /[\\^$?(){}[\]]/.test(p)).join(', ')}`
    );

    const orphans = [
      ...new Set(
        scoped
          .filter((p) => !/^\/group\/(me(\/password|\/push-(un)?subscribe)?|resume)$/.test(p))
          .filter((p) => !groupModuleForPath(p, 'GET'))
      ),
    ].sort();
    assert.deepEqual(orphans, [], `Ungoverned group paths:\n  ${orphans.join('\n  ')}`);
  });
});
