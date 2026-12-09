import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { getLanAddresses } from '../src/lanAddress.js';

describe('lanAddress — getLanAddresses', () => {
  const ifaces = {
    lo0: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    en0: [
      { family: 'IPv4', address: '192.168.0.188', internal: false },
      { family: 'IPv6', address: 'fe80::1', internal: false },
    ],
    en1: [{ family: 'IPv4', address: '10.0.0.5', internal: false }],
  };

  test('returns only external IPv4 addresses', () => {
    assert.deepEqual(getLanAddresses({ interfaces: () => ifaces }), ['192.168.0.188', '10.0.0.5']);
  });

  test('skips loopback and IPv6', () => {
    const out = getLanAddresses({ interfaces: () => ifaces });
    assert.ok(!out.includes('127.0.0.1'));
    assert.ok(!out.some((a) => a.includes(':')));
  });

  test('link-local 169.254.x.x is excluded — it means DHCP failed, nothing can reach us there', () => {
    const out = getLanAddresses({
      interfaces: () => ({ en0: [{ family: 'IPv4', address: '169.254.9.9', internal: false }] }),
    });
    assert.deepEqual(out, []);
  });

  test('never throws, even if the OS returns nothing', () => {
    assert.deepEqual(getLanAddresses({ interfaces: () => ({}) }), []);
    assert.deepEqual(getLanAddresses({ interfaces: () => { throw new Error('nope'); } }), []);
  });
});
