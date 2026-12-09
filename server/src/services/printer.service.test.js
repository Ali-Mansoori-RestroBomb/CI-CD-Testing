import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bufDoubleHeight, bufInverse } from './printer.service.js';

test('bufDoubleHeight(true) emits ESC ! 0x10', () => {
  assert.deepEqual([...bufDoubleHeight(true)], [0x1B, 0x21, 0x10]);
});

test('bufDoubleHeight(false) emits ESC ! 0x00', () => {
  assert.deepEqual([...bufDoubleHeight(false)], [0x1B, 0x21, 0x00]);
});

test('bufInverse(true) emits GS B 0x01', () => {
  assert.deepEqual([...bufInverse(true)], [0x1D, 0x42, 0x01]);
});

test('bufInverse(false) emits GS B 0x00', () => {
  assert.deepEqual([...bufInverse(false)], [0x1D, 0x42, 0x00]);
});

import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('printOrderReceipt — always queues with printerKey=bill', () => {
  let mongoServer, Restaurant, PrintJob, printOrderReceipt;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    process.env.PRINT_MODE = 'relay';
    printOrderReceipt = (await import('./printer.service.js')).printOrderReceipt;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  });

  async function makeRestaurant(printerType = 'agent') {
    return await Restaurant.create({
      name: 'T', slug: 'r-' + printerType + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType },
    });
  }

  test('printerType=agent → queues a PrintJob with printerKey=bill', async () => {
    const r = await makeRestaurant('agent');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0001', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'bill');
    assert.equal(jobs[0].type, 'receipt');
  });

  test('printerType=bluetooth → still queues (gate dropped)', async () => {
    const r = await makeRestaurant('bluetooth');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0002', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
  });

  test('printerType=browser_print → still queues (gate dropped)', async () => {
    const r = await makeRestaurant('browser_print');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0003', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
  });

  test('printerType=none → does NOT queue (no printer configured)', async () => {
    const r = await makeRestaurant('none');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0004', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 0);
  });
});

describe('queuePrintJob — printerKey + emit', () => {
  let mongoServer2, PrintJob2, queuePrintJob2;

  before(async () => {
    if (mongoose.connection.readyState === 0) {
      mongoServer2 = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
      await mongoose.connect(mongoServer2.getUri());
    }
    PrintJob2 = (await import('../models/PrintJob.js')).default;
    process.env.PRINT_MODE = 'relay';
    queuePrintJob2 = (await import('./printer.service.js')).queuePrintJob;
  });

  after(async () => {
    if (mongoServer2) {
      await mongoose.disconnect();
      await mongoServer2.stop();
    }
  });

  beforeEach(async () => {
    await PrintJob2.deleteMany({});
    process.env.PRINT_MODE = 'relay';
  });

  test('persists printerKey on the PrintJob doc', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const buf = Buffer.from('test');
    await queuePrintJob2(restaurantId, buf, { type: 'kot', printerKey: 'tandoor', label: 'Test KOT' });
    const job = await PrintJob2.findOne({ restaurantId });
    assert.equal(job.printerKey, 'tandoor');
    assert.equal(job.type, 'kot');
    assert.equal(job.label, 'Test KOT');
  });

  test('defaults printerKey to "bill" when omitted', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const buf = Buffer.from('test');
    await queuePrintJob2(restaurantId, buf, { type: 'receipt', label: 'Test bill' });
    const job = await PrintJob2.findOne({ restaurantId });
    assert.equal(job.printerKey, 'bill');
  });

  /**
   * Live on Jalaram: five copies of the agent app were running on the counter PC.
   * All five authenticate with the same token and join the same rooms, so a
   * room-wide emit handed each of them the same ticket and five slips came out
   * for every KOT and every bill. Nothing in the job record showed it — the ack
   * is a conditional update on status 'pending', so the first ack wins and the
   * other four are silent no-ops, leaving status 'printed', attempts 1.
   */
  describe('one job reaches exactly ONE agent, however many are connected', () => {
    let setPrinterIo, agentKeyRoom, agentRoom;
    before(async () => {
      ({ setPrinterIo } = await import('./printer.service.js'));
      ({ agentKeyRoom, agentRoom } = await import('../sockets/rooms.js'));
    });
    after(() => setPrinterIo(null));

    /** @param {Record<string, {id:string,issued:number}[]>} roster room → sockets */
    function mockIo(roster, { throwOnFetch = false } = {}) {
      const emits = [];
      return {
        emits,
        in(room) {
          return {
            async fetchSockets() {
              if (throwOnFetch) throw new Error('redis adapter down');
              return (roster[room] || []).map((s) => ({ id: s.id, handshake: { issued: s.issued } }));
            },
          };
        },
        to(target) {
          return { emit(event, payload) { emits.push({ target, event, payload }); } };
        },
      };
    }

    test('five agents on one printer key → one emit, to the newest connection', async () => {
      const rid = new mongoose.Types.ObjectId();
      const io = mockIo({
        [agentKeyRoom(rid, 'kot')]: [
          { id: 'a1', issued: 1000 }, { id: 'a2', issued: 5000 },
          { id: 'a3', issued: 2000 }, { id: 'a4', issued: 4000 }, { id: 'a5', issued: 3000 },
        ],
      });
      setPrinterIo(io);
      await queuePrintJob2(rid, Buffer.from('x'), { type: 'kot', printerKey: 'kot', label: 'KOT' });

      assert.equal(io.emits.length, 1, 'exactly one delivery, not one per running agent');
      assert.equal(io.emits[0].target, 'a2', 'the most recently connected agent gets it');
      assert.equal(io.emits[0].event, 'print:job');
      assert.notEqual(io.emits[0].target, agentKeyRoom(rid, 'kot'), 'addressed to a socket, never to the room');
    });

    test('nobody claims the key → one emit to a single agent, not every agent', async () => {
      const rid = new mongoose.Types.ObjectId();
      const io = mockIo({
        [agentRoom(rid)]: [{ id: 'b1', issued: 100 }, { id: 'b2', issued: 900 }],
      });
      setPrinterIo(io);
      await queuePrintJob2(rid, Buffer.from('x'), { type: 'kot', printerKey: 'unclaimed', label: 'KOT' });

      assert.equal(io.emits.length, 1);
      assert.equal(io.emits[0].target, 'b2', 'falls back to one agent, which prints on its default printer');
    });

    test('no agent connected → nothing emitted, job left pending for the reconnect replay', async () => {
      const rid = new mongoose.Types.ObjectId();
      const io = mockIo({});
      setPrinterIo(io);
      await queuePrintJob2(rid, Buffer.from('x'), { type: 'receipt', printerKey: 'bill', label: 'Bill' });

      assert.equal(io.emits.length, 0);
      const job = await PrintJob2.findOne({ restaurantId: rid });
      assert.equal(job.status, 'pending', 'still queued, so a reconnecting agent picks it up');
    });

    test('adapter failure falls back to the room — a duplicate beats never printing', async () => {
      const rid = new mongoose.Types.ObjectId();
      const io = mockIo({}, { throwOnFetch: true });
      setPrinterIo(io);
      await queuePrintJob2(rid, Buffer.from('x'), { type: 'receipt', printerKey: 'bill', label: 'Bill' });

      assert.equal(io.emits.length, 1);
      assert.equal(io.emits[0].target, agentKeyRoom(rid, 'bill'), 'cannot enumerate, so broadcast rather than drop it');
    });
  });
});
