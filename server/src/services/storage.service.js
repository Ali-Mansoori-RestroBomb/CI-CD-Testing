import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const R2_ENDPOINT = process.env.R2_ENDPOINT;
const R2_BUCKET = process.env.R2_BUCKET;
const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL;
const R2_REGION = process.env.R2_REGION || 'auto';

const DO_SPACES_KEY = process.env.DO_SPACES_KEY;
const DO_SPACES_SECRET = process.env.DO_SPACES_SECRET;
const DO_SPACES_ENDPOINT = process.env.DO_SPACES_ENDPOINT;
const DO_SPACES_BUCKET = process.env.DO_SPACES_BUCKET;
const DO_SPACES_CDN_URL = process.env.DO_SPACES_CDN_URL;

function r2Configured() {
  return !!(R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_ENDPOINT && R2_BUCKET);
}

function doConfigured() {
  return !!(DO_SPACES_KEY && DO_SPACES_SECRET && DO_SPACES_ENDPOINT && DO_SPACES_BUCKET);
}

/**
 * @returns {{ mode: 'r2'|'do', client: S3Client, bucket: string, useAcl: boolean } | { mode: 'none', client: null, bucket: null, useAcl: false }}
 */
export function getObjectStorage() {
  if (r2Configured()) {
    const endpoint = R2_ENDPOINT.startsWith('http') ? R2_ENDPOINT : `https://${R2_ENDPOINT}`;
    const client = new S3Client({
      region: R2_REGION,
      endpoint,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
      forcePathStyle: true,
    });
    return { mode: 'r2', client, bucket: R2_BUCKET, useAcl: false };
  }
  if (doConfigured()) {
    const endpoint = DO_SPACES_ENDPOINT.startsWith('http')
      ? DO_SPACES_ENDPOINT
      : `https://${DO_SPACES_ENDPOINT}`;
    const client = new S3Client({
      region: 'blr1',
      endpoint,
      credentials: {
        accessKeyId: DO_SPACES_KEY,
        secretAccessKey: DO_SPACES_SECRET,
      },
      forcePathStyle: false,
    });
    return { mode: 'do', client, bucket: DO_SPACES_BUCKET, useAcl: true };
  }
  return { mode: 'none', client: null, bucket: null, useAcl: false };
}

export function buildPublicUrlForKey(key, storage = getObjectStorage()) {
  if (storage.mode === 'r2') {
    const base = (R2_PUBLIC_URL || '').replace(/\/$/, '');
    if (!base) {
      const ep = R2_ENDPOINT.startsWith('http') ? R2_ENDPOINT : `https://${R2_ENDPOINT}`;
      // Strip trailing slash and any accidentally-included bucket name from endpoint
      const cleanEp = ep.replace(/\/$/, '').replace(new RegExp(`/${storage.bucket}(/.*)?$`), '');
      return `${cleanEp}/${storage.bucket}/${key}`;
    }
    return `${base}/${key}`;
  }
  if (storage.mode === 'do') {
    if (DO_SPACES_CDN_URL) {
      const base = DO_SPACES_CDN_URL.replace(/\/$/, '');
      return `${base}/${key}`;
    }
    const base = DO_SPACES_ENDPOINT.startsWith('http')
      ? DO_SPACES_ENDPOINT.replace(/^https?:\/\//, '')
      : DO_SPACES_ENDPOINT;
    return `https://${storage.bucket}.${base}/${key}`;
  }
  return null;
}

/**
 * @param {{ key: string, body: Buffer, contentType: string }} params
 * @returns {Promise<string>} public URL
 */
export async function putPublicObject({ key, body, contentType }) {
  const storage = getObjectStorage();
  if (storage.mode === 'none') {
    throw new Error('No object storage configured');
  }
  const input = {
    Bucket: storage.bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
  };
  if (storage.useAcl) {
    input.ACL = 'public-read';
  }
  await storage.client.send(new PutObjectCommand(input));
  return buildPublicUrlForKey(key, storage);
}

export async function deletePublicObject(key) {
  const storage = getObjectStorage();
  if (storage.mode === 'none') throw new Error('No object storage configured');
  await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: key }));
}

export function isR2Active() {
  return r2Configured();
}

export function isDoActive() {
  return doConfigured();
}
