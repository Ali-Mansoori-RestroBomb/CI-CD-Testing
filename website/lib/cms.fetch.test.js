// fetchPublishedPosts' transport, against a throwaway local server. Kept in
// its own file (node --test runs each file in its own process) so the
// module-level `cached` memo in cms.js starts empty for every case here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { fetchPublishedPosts } from './cms.js';

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('a connection reset mid-body rejects with a clear message instead of crashing the worker', async () => {
  // Headers promise 10 000 bytes, a few arrive, then the socket dies. Without
  // an error handler on the response stream this is an uncaught exception
  // that takes the whole build worker down.
  const server = await listen((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '10000' });
    res.write('{"posts":[');
    setTimeout(() => res.socket.destroy(), 20);
  });
  const { port } = server.address();
  process.env.CMS_BUILD_URL = `http://127.0.0.1:${port}`;
  process.env.CMS_BUILD_TOKEN = 'reset-test-token';
  try {
    await assert.rejects(() => fetchPublishedPosts(), /CMS content fetch failed mid-response/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
