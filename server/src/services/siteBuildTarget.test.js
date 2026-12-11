// A preview build must never reach `current`, and a live build must never be
// built as a preview. Both are decided here.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildTarget, finalizeOutput, PREVIEW_ROBOTS } from './siteBuildTarget.js';

const env = { WEBSITE_DIR: '/srv/site/website' };

describe('buildTarget', () => {
  test('a live build publishes to releases/ and current, keeping three', () => {
    assert.deepEqual(buildTarget('live', env), {
      kind: 'live',
      releasesDir: '/srv/site/website/releases',
      currentLink: '/srv/site/website/current',
      keep: 3,
      buildEnv: { CMS_MODE: 'live', SITE_PREVIEW: '' },
    });
  });

  test('a preview build publishes to preview-releases/ and preview, keeping one', () => {
    assert.deepEqual(buildTarget('preview', env), {
      kind: 'preview',
      releasesDir: '/srv/site/website/preview-releases',
      currentLink: '/srv/site/website/preview',
      keep: 1,
      buildEnv: { CMS_MODE: 'preview', SITE_PREVIEW: '1' },
    });
  });

  test('a live build clears SITE_PREVIEW even when the runner has it set', () => {
    const merged = { ...{ SITE_PREVIEW: '1', CMS_MODE: 'preview' }, ...buildTarget('live', env).buildEnv };
    assert.equal(merged.SITE_PREVIEW, '');
    assert.equal(merged.CMS_MODE, 'live');
  });

  test('preview and live never share a directory or a link', () => {
    const live = buildTarget('live', env);
    const preview = buildTarget('preview', env);
    assert.notEqual(preview.currentLink, live.currentLink);
    assert.notEqual(preview.releasesDir, live.releasesDir);
  });

  test('the runner env can move every directory', () => {
    const custom = { WEBSITE_DIR: '/w', WEBSITE_RELEASES_DIR: '/r', WEBSITE_CURRENT_LINK: '/c', WEBSITE_PREVIEW_RELEASES_DIR: '/pr', WEBSITE_PREVIEW_LINK: '/p' };
    assert.equal(buildTarget('live', custom).releasesDir, '/r');
    assert.equal(buildTarget('live', custom).currentLink, '/c');
    assert.equal(buildTarget('preview', custom).releasesDir, '/pr');
    assert.equal(buildTarget('preview', custom).currentLink, '/p');
  });

  test('without WEBSITE_DIR, the website sits beside the server', () => {
    assert.equal(buildTarget('live', {}, '/srv/site/server').currentLink, '/srv/site/website/current');
  });

  test('a build with no kind is a live build; an unknown kind is refused', () => {
    assert.equal(buildTarget(undefined, env).kind, 'live');
    assert.throws(() => buildTarget('staging', env), /unknown build kind/);
  });
});

describe('finalizeOutput', () => {
  test('a preview build\'s robots.txt disallows everything', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'site-out-'));
    writeFileSync(join(dir, 'robots.txt'), 'User-agent: *\nAllow: /\n');
    await finalizeOutput('preview', dir);
    assert.equal(readFileSync(join(dir, 'robots.txt'), 'utf8'), PREVIEW_ROBOTS);
    assert.equal(PREVIEW_ROBOTS, 'User-agent: *\nDisallow: /\n');
  });

  test('a live build\'s robots.txt is left exactly as the site ships it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'site-out-'));
    writeFileSync(join(dir, 'robots.txt'), 'User-agent: *\nAllow: /\n');
    await finalizeOutput('live', dir);
    assert.equal(readFileSync(join(dir, 'robots.txt'), 'utf8'), 'User-agent: *\nAllow: /\n');
  });
});
