import { test, describe, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handlePrintJob, startHeartbeat, stopHeartbeat } from '../src/agent.js';

describe('agent — handlePrintJob', () => {
  test('routes by printerKey, emits print:ack with status=ok on success', async () => {
    let acked = null;
    const socket = {
      emit: (event, payload) => { if (event === 'print:ack') acked = payload; },
    };
    let routed = null;
    const fakeRoute = async ({ printerKey, escposBytes }) => {
      routed = { printerKey, length: escposBytes.length };
    };
    await handlePrintJob(socket, {
      jobId: 'job-1',
      printerKey: 'kot',
      payload: Buffer.from('hello').toString('base64'),
      label: 'Test KOT',
    }, { agentId: 'agent-test', route: fakeRoute });
    assert.equal(routed.printerKey, 'kot');
    assert.equal(routed.length, 5);
    assert.equal(acked.jobId, 'job-1');
    assert.equal(acked.status, 'ok');
    assert.equal(acked.agentId, 'agent-test');
  });

  test('emits print:ack with status=fail on driver error', async () => {
    let acked = null;
    const socket = {
      emit: (event, payload) => { if (event === 'print:ack') acked = payload; },
    };
    const fakeRoute = async () => { throw new Error('printer offline'); };
    await handlePrintJob(socket, {
      jobId: 'job-2', printerKey: 'bill', payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'agent-test', route: fakeRoute });
    assert.equal(acked.status, 'fail');
    assert.equal(acked.error, 'printer offline');
    assert.equal(acked.jobId, 'job-2');
  });

  test('defaults printerKey to "bill" when missing', async () => {
    let routed = null;
    const socket = { emit: () => {} };
    const fakeRoute = async ({ printerKey }) => { routed = printerKey; };
    await handlePrintJob(socket, {
      jobId: 'job-3', payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(routed, 'bill');
  });

  test('passes the job type through so the router can pick the right fallback', async () => {
    // Without the type a KOT for an unconfigured station would fall back to the
    // BILL printer — the ticket would print at the counter, not the kitchen.
    let routed = null;
    const socket = { emit: () => {} };
    const fakeRoute = async (job) => { routed = job; };
    await handlePrintJob(socket, {
      jobId: 'job-4', printerKey: 'kot-tandoor', type: 'kot',
      payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(routed.type, 'kot');
  });

  test('a rerouted job still acks ok, and says where it actually printed', async () => {
    // It DID print — failing the job would be a lie and would hide the ticket. The
    // reroute rides along so the server can tell the owner their mapping is stale.
    let acked = null;
    const socket = { emit: (event, payload) => { if (event === 'print:ack') acked = payload; } };
    const fakeRoute = async () => ({ printerKey: 'kot', requestedKey: 'kot-tandoor', rerouted: true });
    await handlePrintJob(socket, {
      jobId: 'job-5', printerKey: 'kot-tandoor', type: 'kot',
      payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(acked.status, 'ok');
    assert.equal(acked.rerouted, true);
    assert.equal(acked.printedOnKey, 'kot');
  });

  test('a normally-routed job carries no reroute noise', async () => {
    let acked = null;
    const socket = { emit: (event, payload) => { if (event === 'print:ack') acked = payload; } };
    const fakeRoute = async () => ({ printerKey: 'kot', requestedKey: 'kot', rerouted: false });
    await handlePrintJob(socket, {
      jobId: 'job-6', printerKey: 'kot', payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(acked.status, 'ok');
    assert.equal(acked.rerouted, undefined);
  });
});

describe('agent — heartbeat keeps lastSeenAt fresh', () => {
  afterEach(() => {
    stopHeartbeat();
    mock.timers.reset();
  });

  test('re-sends hello every interval until stopped (prevents false "offline")', () => {
    mock.timers.enable({ apis: ['setInterval'] });
    const sent = [];
    const send = (s, id) => sent.push(id);

    startHeartbeat({}, 'agent-x', { intervalMs: 30000, send });
    assert.equal(sent.length, 0, 'heartbeat arms a timer, does not send immediately');

    mock.timers.tick(30000);
    mock.timers.tick(30000);
    mock.timers.tick(30000);
    assert.equal(sent.length, 3, 'sends one hello per interval');
    assert.deepEqual(sent, ['agent-x', 'agent-x', 'agent-x']);

    stopHeartbeat();
    mock.timers.tick(30000);
    assert.equal(sent.length, 3, 'no further hellos after stop');
  });

  test('arming twice does not stack duplicate timers (reconnect-safe)', () => {
    mock.timers.enable({ apis: ['setInterval'] });
    const sent = [];
    const send = (s, id) => sent.push(id);

    startHeartbeat({}, 'a', { intervalMs: 30000, send });
    startHeartbeat({}, 'a', { intervalMs: 30000, send });

    mock.timers.tick(30000);
    assert.equal(sent.length, 1, 'only the most recent timer fires, not both');
  });
});
