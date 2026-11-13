import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

test('MenuItem accepts dataOrigin.kind photo', async () => {
  const MenuItem = (await import('./MenuItem.js')).default;
  const doc = new MenuItem({ restaurantId: new mongoose.Types.ObjectId(), name: 'A', category: 'B', price: 1,
    dataOrigin: { kind: 'photo' } });
  assert.equal(doc.validateSync()?.errors?.['dataOrigin.kind'], undefined);
});

test('MenuExtraction defaults and enums', async () => {
  const MenuExtraction = (await import('./MenuExtraction.js')).default;
  const job = new MenuExtraction({ restaurantId: new mongoose.Types.ObjectId(), files: [{ name: 'p.jpg', mime: 'image/jpeg' }] });
  assert.equal(job.validateSync(), undefined);
  assert.equal(job.status, 'extracting');
  assert.equal(job.files[0].status, 'queued');
  assert.equal(job.files[0].attempts, 0);
  assert.equal(job.totals.costUsd, 0);
  job.status = 'nope';
  assert.ok(job.validateSync().errors.status);
});
