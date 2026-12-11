// The chain-owner surface must be the SAME logic as the superadmin one, with
// the group id coming from the token instead of the URL. A second copy of the
// permission-sanitising rules would drift, and these are the last rules that
// should have two implementations.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { groupScopedReq } from './groupTeam.controller.js';

describe('groupScopedReq', () => {
  test('the group id comes from the TOKEN, never the URL', () => {
    const req = {
      user: { groupId: 'g-real', role: 'group_owner' },
      params: { id: 'g-attacker', mid: 'm1' },
      body: { name: 'x' },
    };
    const scoped = groupScopedReq(req);
    assert.equal(scoped.params.id, 'g-real');
    assert.equal(scoped.params.mid, 'm1');
  });

  test('body and user pass through untouched', () => {
    const req = { user: { groupId: 'g1', id: 'u1' }, params: {}, body: { name: 'Asha' } };
    const scoped = groupScopedReq(req);
    assert.deepEqual(scoped.body, { name: 'Asha' });
    assert.equal(scoped.user.id, 'u1');
  });

  test('the request itself is passed through, not copied', () => {
    // A shallow copy loses req.ip, req.get() and req.headers — they live on the
    // prototype. Nothing here needs them yet; createLoginSession does, so the
    // first handler that grows a session write would record a blank device.
    // Pinning identity is the cheapest way to stop that being reintroduced.
    class FakeReq {
      constructor() { this.params = {}; this.user = { groupId: 'g1' }; }
      get ip() { return '1.2.3.4'; }        // prototype getter, as Express has
      get(h) { return `hdr:${h}`; }         // prototype method, as Express has
    }
    const req = new FakeReq();
    const scoped = groupScopedReq(req);
    assert.equal(scoped, req, 'must be the same object, not a copy');
    assert.equal(scoped.ip, '1.2.3.4');
    assert.equal(typeof scoped.get, 'function');
  });
});
