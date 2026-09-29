const NODE_ENV = process.env.NODE_ENV || 'development';

export function setAuthCookie(res, cookieName, token, maxAgeMs) {
  res.cookie(cookieName, token, {
    httpOnly: true,
    secure: NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: maxAgeMs,
    path: '/',
  });
}

export function clearAuthCookie(res, cookieName) {
  res.clearCookie(cookieName, {
    httpOnly: true,
    secure: NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}

export const AUTH_COOKIE = 'rb_auth';
/**
 * The website CMS app's own session (cms.restrobomb.com). Kept apart from
 * rb_auth so a CMS sign-in never signs anyone into the platform dashboard —
 * both cookies live on the API host, so sharing one would let an SEO writer
 * open app.restrobomb.com/superadmin as themselves.
 */
export const CMS_AUTH_COOKIE = 'rb_cms_auth';
export const RIDER_COOKIE = 'rb_rider_auth';
