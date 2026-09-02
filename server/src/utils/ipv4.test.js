import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isStrictIpv4 } from './ipv4.js';

describe('isStrictIpv4', () => {
  test('accepts valid dotted-quad addresses', () => {
    assert.equal(isStrictIpv4('192.168.1.5'), true);
    assert.equal(isStrictIpv4('10.0.0.1'), true);
    assert.equal(isStrictIpv4('0.0.0.0'), true);
    assert.equal(isStrictIpv4('255.255.255.255'), true);
    assert.equal(isStrictIpv4('172.16.0.1'), true);
  });

  test('rejects out-of-range octets', () => {
    assert.equal(isStrictIpv4('999.1.1.1'), false);
    assert.equal(isStrictIpv4('256.1.1.1'), false);
    assert.equal(isStrictIpv4('1.1.1.256'), false);
  });

  test('rejects leading zeros — WHATWG URL parsing may read them as octal', () => {
    assert.equal(isStrictIpv4('192.168.010.1'), false);
    assert.equal(isStrictIpv4('010.0.0.1'), false);
    assert.equal(isStrictIpv4('00.0.0.1'), false);
    assert.equal(isStrictIpv4('1.1.1.01'), false);
  });

  test('rejects the userinfo-injection string', () => {
    assert.equal(isStrictIpv4('192.168.1.1@evil.com'), false);
  });

  test('rejects a bare hostname', () => {
    assert.equal(isStrictIpv4('evil.example.com'), false);
    assert.equal(isStrictIpv4('not-an-ip'), false);
  });

  test('rejects an empty string', () => {
    assert.equal(isStrictIpv4(''), false);
  });

  test('rejects a non-string value', () => {
    assert.equal(isStrictIpv4(null), false);
    assert.equal(isStrictIpv4(undefined), false);
    assert.equal(isStrictIpv4(1921681005), false);
    assert.equal(isStrictIpv4(['192.168.1.5']), false);
    assert.equal(isStrictIpv4({}), false);
  });

  test('rejects a value with leading, trailing, or embedded whitespace', () => {
    assert.equal(isStrictIpv4(' 192.168.1.5'), false);
    assert.equal(isStrictIpv4('192.168.1.5 '), false);
    assert.equal(isStrictIpv4('192.168. 1.5'), false);
    assert.equal(isStrictIpv4('192.168.1.5\n'), false);
  });

  test('rejects too few or too many octets', () => {
    assert.equal(isStrictIpv4('192.168.1'), false);
    assert.equal(isStrictIpv4('192.168.1.1.1'), false);
  });
});
