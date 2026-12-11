/**
 * One-time migration: copy images from legacy URLs (e.g. DO Spaces) into R2 and update DB references.
 *
 * Prerequisites: R2_* env vars set (same as upload). MONGODB_URI set.
 *
 * Usage:
 *   node scripts/migrate-images-to-r2.js              # run
 *   node scripts/migrate-images-to-r2.js --dry-run    # log only
 *
 * Optional env:
 *   MIGRATE_SOURCE_HOSTS=blr1.digitaloceanspaces.com,cdn.digitaloceanspaces.com
 *     (comma-separated hostnames to treat as migration sources; default includes common DO patterns)
 */

import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../.env') });

const dryRun = process.argv.includes('--dry-run');

const DEFAULT_SOURCE_HOSTS = [
  'digitaloceanspaces.com',
  'cdn.digitaloceanspaces.com',
  'spaces.amazonaws.com',
];

function sourceHosts() {
  const raw = process.env.MIGRATE_SOURCE_HOSTS;
  if (raw && raw.trim()) {
    return raw
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
  }
  return DEFAULT_SOURCE_HOSTS;
}

function shouldMigrateUrl(urlStr, r2PublicHostname) {
  if (!urlStr || typeof urlStr !== 'string' || !urlStr.startsWith('http')) return false;
  try {
    const u = new URL(urlStr);
    if (r2PublicHostname && u.hostname.toLowerCase() === r2PublicHostname.toLowerCase()) {
      return false;
    }
    const h = u.hostname.toLowerCase();
    return sourceHosts().some((pattern) => h === pattern || h.endsWith(`.${pattern}`) || h.includes(pattern));
  } catch {
    return false;
  }
}

function r2PublicHostname() {
  const base = process.env.R2_PUBLIC_URL;
  if (!base) return null;
  try {
    return new URL(base).hostname;
  } catch {
    return null;
  }
}

async function migrateOneUrl(url, putPublicObject) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 15 * 1024 * 1024) throw new Error('file too large');
  let ext = 'jpg';
  try {
    const p = new URL(url).pathname;
    const e = path.extname(p).replace(/^\./, '').toLowerCase();
    if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(e)) ext = e === 'jpeg' ? 'jpg' : e;
  } catch {
    /* ignore */
  }
  const ct = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
  const key = `uploads/migrated-${randomUUID()}.${ext}`;
  const newUrl = await putPublicObject({ key, body: buf, contentType: ct });
  return newUrl;
}

async function main() {
  const { getObjectStorage, putPublicObject } = await import('../src/services/storage.service.js');
  const storage = getObjectStorage();
  if (storage.mode !== 'r2') {
    console.error('R2 is not configured (set R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ENDPOINT, R2_BUCKET).');
    process.exit(1);
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI required');
    process.exit(1);
  }

  const r2Host = r2PublicHostname();
  const MenuItem = (await import('../src/models/MenuItem.js')).default;
  const Restaurant = (await import('../src/models/Restaurant.js')).default;
  const Complaint = (await import('../src/models/Complaint.js')).default;

  await mongoose.connect(uri);
  console.log('Connected. dryRun=%s sourceHosts=%j', dryRun, sourceHosts());

  let ok = 0;
  let fail = 0;
  let skip = 0;

  const items = await MenuItem.find({ imageUrl: { $regex: /^https?:\/\// } }).select('_id imageUrl').lean();
  for (const doc of items) {
    if (!shouldMigrateUrl(doc.imageUrl, r2Host)) {
      skip += 1;
      continue;
    }
    try {
      if (dryRun) {
        console.log('[dry-run] MenuItem', doc._id, doc.imageUrl);
        ok += 1;
        continue;
      }
      const newUrl = await migrateOneUrl(doc.imageUrl, putPublicObject);
      await MenuItem.updateOne({ _id: doc._id }, { $set: { imageUrl: newUrl } });
      console.log('MenuItem', doc._id, '->', newUrl);
      ok += 1;
    } catch (e) {
      console.error('MenuItem', doc._id, doc.imageUrl, e.message);
      fail += 1;
    }
  }

  const rests = await Restaurant.find({
    $or: [{ logo: { $regex: /^https?:\/\// } }, { 'banners.imageUrl': { $exists: true } }],
  })
    .select('_id logo banners')
    .lean();

  for (const doc of rests) {
    const updates = {};
    if (doc.logo && shouldMigrateUrl(doc.logo, r2Host)) {
      try {
        if (dryRun) {
          console.log('[dry-run] Restaurant logo', doc._id, doc.logo);
        } else {
          updates.logo = await migrateOneUrl(doc.logo, putPublicObject);
          console.log('Restaurant', doc._id, 'logo ->', updates.logo);
        }
        ok += 1;
      } catch (e) {
        console.error('Restaurant logo', doc._id, e.message);
        fail += 1;
      }
    }
    if (Array.isArray(doc.banners) && doc.banners.length) {
      const newBanners = [];
      let bannerChanged = false;
      for (const b of doc.banners) {
        const img = b.imageUrl;
        if (img && shouldMigrateUrl(img, r2Host)) {
          try {
            if (dryRun) {
              console.log('[dry-run] Restaurant banner', doc._id, img);
              newBanners.push(b);
            } else {
              const nu = await migrateOneUrl(img, putPublicObject);
              newBanners.push({ ...b, imageUrl: nu });
              bannerChanged = true;
              console.log('Restaurant', doc._id, 'banner ->', nu);
              ok += 1;
            }
          } catch (e) {
            console.error('Restaurant banner', doc._id, e.message);
            newBanners.push(b);
            fail += 1;
          }
        } else {
          newBanners.push(b);
        }
      }
      if (!dryRun && bannerChanged) {
        updates.banners = newBanners;
      }
    }
    if (!dryRun && Object.keys(updates).length) {
      await Restaurant.updateOne({ _id: doc._id }, { $set: updates });
    }
  }

  const complaints = await Complaint.find({ photos: { $exists: true, $ne: [] } }).select('_id photos').lean();
  for (const doc of complaints) {
    const photos = Array.isArray(doc.photos) ? [...doc.photos] : [];
    let changed = false;
    for (let i = 0; i < photos.length; i += 1) {
      const p = photos[i];
      if (!shouldMigrateUrl(p, r2Host)) continue;
      try {
        if (dryRun) {
          console.log('[dry-run] Complaint photo', doc._id, p);
        } else {
          photos[i] = await migrateOneUrl(p, putPublicObject);
          changed = true;
          console.log('Complaint', doc._id, 'photo ->', photos[i]);
        }
        ok += 1;
      } catch (e) {
        console.error('Complaint', doc._id, p, e.message);
        fail += 1;
      }
    }
    if (!dryRun && changed) {
      await Complaint.updateOne({ _id: doc._id }, { $set: { photos } });
    }
  }

  console.log('Done. migrated=%s failed=%s skipped(menu items not matching host)=%s', ok, fail, skip);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
