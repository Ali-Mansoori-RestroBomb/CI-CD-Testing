// K1 (#174): a queue that will not load must not stop the kitchen questions.
// Run: node --test --test-timeout=60000 <this file>  (no mock.module: uses the chefQueueLoader seam)
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../models/Restaurant.js';
import { __setChefQueueLoader } from '../../kitchen/chefQueueLoader.js';
import { onOrderPunched } from './onOrderPunched.js';

const tickets = [];
const getSpine = () => ({ kitchen: { onTicket: async (t) => { tickets.push(t.stationName); return { askedOf: 'c1' }; } } });

describe('K1 — onOrderPunched survives a broken queue', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { __setChefQueueLoader(); await mongoose.disconnect(); await mem.stop(); });

  it('still asks every station', async () => {
    const cid = new mongoose.Types.ObjectId();
    const r = await Restaurant.create({
      name: 'F', slug: `f-${Date.now()}`, segment: 'restro',
      owner: { name: 'O', email: `f${Date.now()}@t.com`, phone: '1', passwordHash: 'h' },
      flags: { posVoiceSpine: true, posVoiceKitchenQueue: true },
      settings: { kitchen: { stations: [
        { name: 'Tandoor', staffIds: [cid], categories: ['Bread'] },
        { name: 'Desserts', staffIds: [cid], categories: ['Sweet'] },
      ] } },
    });
    const order = {
      _id: new mongoose.Types.ObjectId(), status: 'received', orderType: 'dine_in',
      items: [{ name: 'Naan', category: 'Bread', quantity: 1 }, { name: 'Kulfi', category: 'Sweet', quantity: 1 }],
    };
    __setChefQueueLoader(() => { throw new Error('queue module exploded'); });
    await onOrderPunched(r._id, order, { getSpine });
    assert.deepEqual(tickets.sort(), ['Desserts', 'Tandoor']);
  });
});
