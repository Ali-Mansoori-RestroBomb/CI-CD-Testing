import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { pickHubUrl } from './hubDesignation.controller.js';

describe('hubDesignation — pickHubUrl', () => {
  const agents = [
    { agentId: 'a-1', lanAddresses: ['192.168.0.10'], connected: true },
    { agentId: 'a-2', lanAddresses: ['192.168.0.20', '10.8.0.2'], connected: true },
  ];

  test('builds the URL from the designated agent', () => {
    assert.equal(pickHubUrl(agents, { agentId: 'a-2', port: 7180 }), 'http://192.168.0.20:7180');
  });

  test('prefers a private 192.168/10/172.16 address over anything else', () => {
    const a = [{ agentId: 'x', lanAddresses: ['100.64.0.1', '192.168.1.5'], connected: true }];
    assert.equal(pickHubUrl(a, { agentId: 'x', port: 7180 }), 'http://192.168.1.5:7180');
  });

  test('no designation means no hub', () => {
    assert.equal(pickHubUrl(agents, null), null);
    assert.equal(pickHubUrl(agents, { agentId: null, port: 7180 }), null);
  });

  test('a designated agent that never reported an address yields no URL', () => {
    assert.equal(pickHubUrl([{ agentId: 'a-3', lanAddresses: [], connected: true }], { agentId: 'a-3', port: 7180 }), null);
  });

  test('a designation pointing at an agent that no longer exists yields no URL', () => {
    assert.equal(pickHubUrl(agents, { agentId: 'gone', port: 7180 }), null);
  });
});
