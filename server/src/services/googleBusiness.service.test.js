import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';

// Env must be set before importing the service (encryption + jwt read process.env).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-at-least-32-chars-long!!';
process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');
process.env.GOOGLE_OAUTH_CLIENT_ID = 'cid.apps.googleusercontent.com';
process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'secret-xyz';
process.env.GOOGLE_OAUTH_REDIRECT_URI = 'http://localhost:8001/api/v1/marketing/google/callback';

let svc;
before(async () => { svc = await import('./googleBusiness.service.js'); });

describe('googleBusiness.service', () => {
  test('isConfigured true when client id/secret/redirect present', () => {
    assert.equal(svc.isConfigured(), true);
  });

  test('createOAuthState → readOAuthState round-trips rid + a secret PKCE verifier', () => {
    const { state, codeChallenge } = svc.createOAuthState('rid-123');
    // state is opaque (encrypted) — rid/verifier NOT readable in it
    assert.doesNotMatch(state, /rid-123/);
    assert.ok(codeChallenge && codeChallenge.length > 20);
    const { rid, verifier } = svc.readOAuthState(state);
    assert.equal(rid, 'rid-123');
    assert.ok(verifier && verifier.length > 20);
    // challenge must be S256(verifier)
    const expected = crypto.createHash('sha256').update(verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    assert.equal(codeChallenge, expected);
  });

  test('readOAuthState rejects a forged/garbage state', () => {
    assert.throws(() => svc.readOAuthState('not-a-valid-state'), (e) => e.status === 400);
  });

  test('buildAuthUrl includes scope, offline access, consent, PKCE challenge, redirect and state', () => {
    const url = new URL(svc.buildAuthUrl('STATE123', 'CHALLENGE456'));
    assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/business.manage');
    assert.equal(url.searchParams.get('access_type'), 'offline');
    assert.equal(url.searchParams.get('prompt'), 'consent');
    assert.equal(url.searchParams.get('code_challenge'), 'CHALLENGE456');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('state'), 'STATE123');
    assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:8001/api/v1/marketing/google/callback');
    assert.equal(url.searchParams.get('client_id'), 'cid.apps.googleusercontent.com');
  });

  test('exchangeCode posts the code + PKCE verifier and returns tokens (injected fetch)', async () => {
    let sentBody;
    const fakeFetch = async (u, opts) => {
      sentBody = opts.body.toString();
      return { ok: true, json: async () => ({ access_token: 'at', refresh_token: 'rt', expires_in: 3599 }) };
    };
    const tok = await svc.exchangeCode('AUTHCODE', 'VERIFIER789', { fetch: fakeFetch });
    assert.equal(tok.refresh_token, 'rt');
    assert.match(sentBody, /grant_type=authorization_code/);
    assert.match(sentBody, /code=AUTHCODE/);
    assert.match(sentBody, /code_verifier=VERIFIER789/);
  });

  test('exchangeCode throws on Google error', async () => {
    const fakeFetch = async () => ({ ok: false, json: async () => ({ error: 'invalid_grant' }) });
    await assert.rejects(() => svc.exchangeCode('bad', 'v', { fetch: fakeFetch }), (e) => e.status === 400);
  });

  test('storeConnection encrypts the refresh token; getRefreshToken decrypts it', () => {
    const restaurant = { settings: { marketing: {} } };
    svc.storeConnection(restaurant, { refreshToken: 'my-refresh-token', account: 'accounts/9' });
    const gb = restaurant.settings.marketing.googleBusiness;
    assert.equal(gb.connected, true);
    assert.equal(gb.accountName, 'accounts/9');
    assert.notEqual(gb.refreshTokenEnc, 'my-refresh-token'); // stored encrypted
    assert.equal(svc.getRefreshToken(restaurant), 'my-refresh-token');
  });
});
