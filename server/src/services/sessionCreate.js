import crypto from 'crypto';
import { UAParser } from 'ua-parser-js';
import Session from '../models/Session.js';

function parseDevice(userAgent) {
  const p = new UAParser(userAgent || '');
  const b = p.getBrowser(), o = p.getOS(), d = p.getDevice();
  const deviceType = d.type === 'mobile' ? 'Mobile' : d.type === 'tablet' ? 'Tablet' : 'Desktop';
  const browser = [b.name, b.version?.split('.')[0]].filter(Boolean).join(' ') || 'Unknown';
  const os = [o.name, o.version].filter(Boolean).join(' ') || 'Unknown';
  return { browser, os, deviceType };
}

/**
 * Create (or refresh) a login Session row for a freshly signed token. Shared by
 * owner/group login + branch-enter + group-resume. Upsert by tokenHash: re-issuing a
 * byte-identical token (same JWT payload + iat second — happens on a fast branch-enter →
 * back-to-group round trip) reuses its session instead of throwing a duplicate-key error.
 */
export async function createLoginSession(token, userId, userModel, restaurantId, req) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const { browser, os, deviceType } = parseDevice(req.headers?.['user-agent']);
  const ip = req.ip || req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() || '';
  await Session.updateOne(
    { tokenHash },
    { $set: { userId, userModel, restaurantId, browser, os, deviceType, ip, isRevoked: false, revokedAt: null, lastActive: new Date() } },
    { upsert: true },
  );
}
