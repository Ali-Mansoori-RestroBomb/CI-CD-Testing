/**
 * Drains the SiteBuild queue.
 *
 * Runs under PM2 beside the API:
 *   pm2 start src/scripts/site-build-runner.js --name restrobomb-site-builder
 *
 * One build at a time by construction — this process claims a build, runs it
 * to completion, and only then looks for another.
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import mongoose from 'mongoose';

import { claimNextBuild, finishBuild } from '../services/siteBuild.service.js';
import { publishRelease, releaseName } from '../services/siteRelease.js';

const POLL_MS = 10000;
const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
const RUNNER_ID = `${process.env.HOSTNAME || 'host'}-${randomUUID().slice(0, 8)}`;

const WEBSITE_DIR = process.env.WEBSITE_DIR || join(process.cwd(), '..', 'website');
const RELEASES_DIR = process.env.WEBSITE_RELEASES_DIR || join(WEBSITE_DIR, 'releases');
const CURRENT_LINK = process.env.WEBSITE_CURRENT_LINK || join(WEBSITE_DIR, 'current');

/** Run `npm run build` under nice so it cannot starve the API on this box. */
function runBuild() {
  return new Promise((resolve) => {
    const child = spawn('nice', ['-n', '10', 'npm', 'run', 'build'], {
      cwd: WEBSITE_DIR,
      env: {
        ...process.env,
        CMS_BUILD_URL: process.env.CMS_BUILD_URL,
        CMS_BUILD_TOKEN: process.env.CMS_BUILD_TOKEN,
      },
    });

    let output = '';
    const capture = (chunk) => { output += chunk.toString(); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      output += `\n[runner] killed after ${BUILD_TIMEOUT_MS / 1000}s`;
    }, BUILD_TIMEOUT_MS);

    // spawn() failing to launch the process at all (bad cwd, missing binary,
    // permissions) emits 'error' instead of — or in addition to — 'close'.
    // An EventEmitter that emits 'error' with no listener throws, which would
    // crash this long-running process instead of just failing the one build.
    child.on('error', (err) => {
      clearTimeout(timer);
      output += `\n[runner] failed to start build: ${err.message}`;
      resolve({ code: 1, output });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

async function drainOnce() {
  const build = await claimNextBuild({ runnerId: RUNNER_ID });
  if (!build) return false;

  console.log(`[runner] building ${build._id} (${build.reason})`);
  const { code, output } = await runBuild();

  if (code !== 0) {
    // The symlink is untouched, so the site keeps serving the last good build.
    await finishBuild({ buildId: build._id, status: 'failed', log: output });
    console.error(`[runner] build ${build._id} failed with code ${code}`);
    return true;
  }

  try {
    const releasePath = await publishRelease({
      outDir: join(WEBSITE_DIR, 'out'),
      releasesDir: RELEASES_DIR,
      currentLink: CURRENT_LINK,
      name: releaseName(),
    });
    await finishBuild({ buildId: build._id, status: 'succeeded', log: output, releasePath });
    console.log(`[runner] published ${releasePath}`);
  } catch (err) {
    await finishBuild({ buildId: build._id, status: 'failed', log: `${output}\n[runner] ${err.message}` });
    console.error(`[runner] release failed: ${err.message}`);
  }
  return true;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`[runner] ${RUNNER_ID} watching for builds`);
  for (;;) {
    try {
      const worked = await drainOnce();
      if (!worked) await new Promise((r) => setTimeout(r, POLL_MS));
    } catch (err) {
      console.error('[runner] loop error', err);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

main();
