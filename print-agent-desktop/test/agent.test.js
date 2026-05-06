import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { handlePrintJob } from '../src/agent.js';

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
});
