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
export const RIDER_COOKIE = 'rb_rider_auth';
