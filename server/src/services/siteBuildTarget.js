/**
 * Where a build of each kind publishes, and what its `next build` sees.
 *
 * Live builds go to `website/current` (what Nginx serves as restrobomb.com).
 * Preview builds go to `website/preview`, served as preview.restrobomb.com
 * behind basic auth, and never touch `current` (spec, "Preview builds").
 *
 * buildEnv is layered over the runner's own environment for the build child.
 * A live build sets CMS_MODE and clears SITE_PREVIEW explicitly, so a stray
 * variable on the runner can never turn the live site into a preview.
 */

import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

export const PREVIEW_ROBOTS = 'User-agent: *\nDisallow: /\n';

export function buildTarget(kind = 'live', env = process.env, cwd = process.cwd()) {
  const websiteDir = env.WEBSITE_DIR || join(cwd, '..', 'website');
  if (kind === 'live') {
    return {
      kind: 'live',
      releasesDir: env.WEBSITE_RELEASES_DIR || join(websiteDir, 'releases'),
      currentLink: env.WEBSITE_CURRENT_LINK || join(websiteDir, 'current'),
      keep: 3,
      buildEnv: { CMS_MODE: 'live', SITE_PREVIEW: '' },
    };
  }
  if (kind === 'preview') {
    return {
      kind: 'preview',
      releasesDir: env.WEBSITE_PREVIEW_RELEASES_DIR || join(websiteDir, 'preview-releases'),
      currentLink: env.WEBSITE_PREVIEW_LINK || join(websiteDir, 'preview'),
      keep: 1,
      buildEnv: { CMS_MODE: 'preview', SITE_PREVIEW: '1' },
    };
  }
  throw new Error(`unknown build kind "${kind}"`);
}

/**
 * Last touches to a finished build's output before it is published.
 * public/robots.txt is copied into every export verbatim, so a preview
 * overwrites it: search engines must never index a draft.
 */
export async function finalizeOutput(kind, outDir) {
  if (kind === 'preview') await writeFile(join(outDir, 'robots.txt'), PREVIEW_ROBOTS);
}
