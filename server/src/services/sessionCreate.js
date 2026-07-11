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

/** Create a login Session row for a freshly signed token. Shared by owner/group login + branch-enter. */
export async function createLoginSession(token, userId, userModel, restaurantId, req) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const { browser, os, deviceType } = parseDevice(req.headers?.['user-agent']);
  const ip = req.ip || req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() || '';
  await Session.create({ userId, userModel, restaurantId, tokenHash, browser, os, deviceType, ip });
}
