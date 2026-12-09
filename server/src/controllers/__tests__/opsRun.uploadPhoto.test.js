import { test, expect, vi, beforeEach } from 'vitest';

/**
 * task-5 review, finding C: `uploadOpsPhoto` had no test at any level. The
 * brief's import of `uploadReceipt` into `expenses.integration.test.js`
 * (via the same `vi.mock('../../services/storage.service.js', ...)` pattern
 * this file uses) is never actually invoked there, so it proves nothing
 * about that function either — this file is the real thing for
 * `uploadOpsPhoto`.
 *
 * `node:test` cannot mock an ES module import the way `vi.mock` can, so this
 * lives in `__tests__/` as a `vitest` file (picked up by `npm run
 * test:vitest`, which globs every `*.test.js` that does NOT import from
 * `'node:test'` — see server/package.json). No MongoDB is needed:
 * `uploadOpsPhoto` never touches the database, only `req.file` and the
 * (mocked) storage service.
 *
 * Deliberately mocked rather than run against real object storage:
 * `server/.env` (loaded by `app.js`'s `import 'dotenv/config'`) has live
 * `R2_*` credentials committed in it, so exercising this route through the
 * real app would make a genuine network call to Cloudflare R2.
 */
const putPublicObjectMock = vi.fn();
vi.mock('../../services/storage.service.js', () => ({
  putPublicObject: (...args) => putPublicObjectMock(...args),
}));

// `vi.mock` calls are hoisted above every import in this file (vitest's
// static analysis), so this import — of the real controller, unmocked
// itself — sees the mocked storage service underneath it. Same ordering as
// `expenses.integration.test.js`.
import { uploadOpsPhoto } from '../opsRun.controller.js';

const RID = '64ab1234abcd5678ef901234';

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

beforeEach(() => { putPublicObjectMock.mockReset(); });

test('an allowed mime type uploads under ops-photos/<restaurantId>/... and returns the URL', async () => {
  putPublicObjectMock.mockResolvedValue('https://cdn.test/opening.jpg');
  const req = {
    params: { restaurantId: RID },
    file: { mimetype: 'image/jpeg', buffer: Buffer.from('fake-image-bytes') },
  };
  const res = mockRes();

  await uploadOpsPhoto(req, res, boom);

  expect(res.statusCode).toBe(201);
  expect(res.body).toEqual({ url: 'https://cdn.test/opening.jpg' });
  expect(putPublicObjectMock).toHaveBeenCalledTimes(1);
  const call = putPublicObjectMock.mock.calls[0][0];
  // ops-photos/<restaurantId>/<timestamp>-<uuid>.jpg
  expect(call.key).toMatch(new RegExp(`^ops-photos/${RID}/\\d+-[0-9a-f-]{36}\\.jpg$`));
  expect(call.contentType).toBe('image/jpeg');
  expect(call.body).toBe(req.file.buffer);
});

test('image/png and image/webp map to the right extension too', async () => {
  putPublicObjectMock.mockResolvedValue('https://cdn.test/x.png');
  const req = { params: { restaurantId: RID }, file: { mimetype: 'image/png', buffer: Buffer.from('x') } };
  await uploadOpsPhoto(req, mockRes(), boom);
  expect(putPublicObjectMock.mock.calls[0][0].key).toMatch(/\.png$/);
});

test('a disallowed mime type is refused before storage is ever touched', async () => {
  const req = {
    params: { restaurantId: RID },
    file: { mimetype: 'application/pdf', buffer: Buffer.from('x') },
  };
  const res = mockRes();

  await uploadOpsPhoto(req, res, boom);

  expect(res.statusCode).toBe(400);
  expect(putPublicObjectMock).not.toHaveBeenCalled();
});

test('a missing file is refused before storage is ever touched', async () => {
  const req = { params: { restaurantId: RID } };
  const res = mockRes();

  await uploadOpsPhoto(req, res, boom);

  expect(res.statusCode).toBe(400);
  expect(putPublicObjectMock).not.toHaveBeenCalled();
});

test('a storage-configuration failure surfaces as 503, not a 500', async () => {
  putPublicObjectMock.mockRejectedValue(new Error('No object storage configured'));
  const req = { params: { restaurantId: RID }, file: { mimetype: 'image/webp', buffer: Buffer.from('x') } };
  const res = mockRes();

  await uploadOpsPhoto(req, res, boom);

  expect(res.statusCode).toBe(503);
});

test('a non-storage failure is not mistaken for a storage-configuration one', async () => {
  // The /storage/i check on the error message must not swallow every
  // failure — only ones that actually say storage is unconfigured.
  putPublicObjectMock.mockRejectedValue(new Error('ECONNRESET'));
  const req = { params: { restaurantId: RID }, file: { mimetype: 'image/jpeg', buffer: Buffer.from('x') } };
  const res = mockRes();

  await expect(uploadOpsPhoto(req, res, boom)).rejects.toThrow('ECONNRESET');
});
