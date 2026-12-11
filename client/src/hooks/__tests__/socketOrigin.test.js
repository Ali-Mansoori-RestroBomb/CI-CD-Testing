import { describe, it, expect, afterEach, vi } from 'vitest';

/**
 * The socket base is resolved once at module load, so each case needs a fresh
 * import — same reason hubOrigin.test.js does it.
 */
async function loadWith({ socket, apiBase }) {
  vi.resetModules();
  vi.stubEnv('VITE_SOCKET_URL', socket);
  vi.stubEnv('VITE_API_BASE_URL', apiBase);
  return import('../useSocket.js');
}

describe('where the socket dials', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  // The regression. vite.config.js tells you to set VITE_API_BASE_URL=/api/v1 and
  // leave VITE_SOCKET_URL empty so one origin serves app, API and socket — and that
  // is exactly the pair that used to fall through to the hardcoded localhost:5000,
  // dialling past the dev proxy. A phone cannot reach the Mac's localhost, and on
  // macOS that port is AirPlay Receiver, which answers 403 with no CORS header.
  it('a relative API base means the current origin, not localhost', async () => {
    const m = await loadWith({ socket: '', apiBase: '/api/v1' });
    expect(m.builtInSocket()).toBe(window.location.origin);
    expect(m.builtInSocket()).not.toContain('5000');
  });

  it('an explicit socket URL always wins', async () => {
    const m = await loadWith({ socket: 'https://sockets.example.com', apiBase: '/api/v1' });
    expect(m.builtInSocket()).toBe('https://sockets.example.com');
  });

  it('an absolute API base is stripped back to its origin', async () => {
    const m = await loadWith({ socket: '', apiBase: 'https://api.restrobomb.com/api/v1' });
    expect(m.builtInSocket()).toBe('https://api.restrobomb.com');
  });

  it('with nothing configured at all it still falls back to the local API', async () => {
    const m = await loadWith({ socket: '', apiBase: '' });
    expect(m.builtInSocket()).toBe('http://localhost:5000');
  });
});
