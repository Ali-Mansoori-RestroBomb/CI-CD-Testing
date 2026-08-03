import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('rider notifications', () => {
  test('parseRiderCookie pulls the rider token out of a cookie header', async () => {
    const { parseRiderCookie } = await import('../sockets/order.socket.js');
    assert.equal(parseRiderCookie('rb_rider_auth=abc123'), 'abc123');
    assert.equal(parseRiderCookie('foo=1; rb_rider_auth=abc123; bar=2'), 'abc123');
    assert.equal(parseRiderCookie('rb_auth=staff-token'), null, 'must not match the STAFF cookie');
    assert.equal(parseRiderCookie(''), null);
    assert.equal(parseRiderCookie(undefined), null);
  });

  test('parseRiderCookie url-decodes the value', async () => {
    const { parseRiderCookie } = await import('../sockets/order.socket.js');
    assert.equal(parseRiderCookie('rb_rider_auth=a%20b'), 'a b');
  });
});
