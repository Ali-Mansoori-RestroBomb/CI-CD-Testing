import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mongoCompressionOptions } from './db.js';

test('wire compression defaults to zlib (built into the driver)', () => {
  assert.deepEqual(mongoCompressionOptions(undefined), { compressors: ['zlib'] });
});

test('MONGODB_COMPRESSORS can list several, unknown names are dropped, "none" turns it off', () => {
  assert.deepEqual(mongoCompressionOptions('zstd, zlib'), { compressors: ['zstd', 'zlib'] });
  assert.deepEqual(mongoCompressionOptions('lz4,zlib'), { compressors: ['zlib'] });
  assert.deepEqual(mongoCompressionOptions('none'), {});
  assert.deepEqual(mongoCompressionOptions('bogus'), {});
});
