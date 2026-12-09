/**
 * Digital Ocean Spaces (S3-compatible). Used in Phase 2 for uploads.
 * Phase 1: export stub; no uploads.
 */
export const spacesClient = null;
export const spacesBucket = process.env.DO_SPACES_BUCKET || '';
export const spacesCdnUrl = process.env.DO_SPACES_CDN_URL || '';
