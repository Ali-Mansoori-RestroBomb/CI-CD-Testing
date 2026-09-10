/**
 * Drains the SiteBuild queue.
 *
 * Runs under PM2 beside the API:
 *   pm2 start src/scripts/site-build-runner.js --name restrobomb-site-builder
 *
 * One build at a time by construction — this process claims a build, runs it
 * to completion, and only then looks for another.
 */

// Must stay the FIRST import. PM2 does not load .env, and ES module imports
// are hoisted and evaluated in order before this file's body runs, so a
// dotenv.config() call in the body would run after every import had already
// been evaluated. Loading it here, first, guarantees process.env is populated
// before anything reads it: this file's top-level WEBSITE_DIR/RELEASES/CURRENT
// constants, MONGODB_URI in main(), and CMS_BUILD_URL/CMS_BUILD_TOKEN passed to
// the build child.
import './loadServerEnv.js';

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { rm, mkdir } from 'node:fs/promises';
import mongoose from 'mongoose';

import { claimNextBuild, finishBuild, recordBuildPgid, reclaimOrphanedBuilds } from '../services/siteBuild.service.js';
import { publishRelease, releaseName } from '../services/siteRelease.js';

const POLL_MS = 10000;
const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
const RUNNER_ID = `${process.env.HOSTNAME || 'host'}-${randomUUID().slice(0, 8)}`;

const WEBSITE_DIR = process.env.WEBSITE_DIR || join(process.cwd(), '..', 'website');
const RELEASES_DIR = process.env.WEBSITE_RELEASES_DIR || join(WEBSITE_DIR, 'releases');
const CURRENT_LINK = process.env.WEBSITE_CURRENT_LINK || join(WEBSITE_DIR, 'current');
const OUT_DIR = join(WEBSITE_DIR, 'out');

/** Run `npm run build` under nice so it cannot starve the API on this box. */
async function runBuild(buildId) {
  // out/ is shared across builds, not per-build. If a previous build's
  // process was orphaned past its timeout (see below) and is still writing
  // here, starting the next build into the same directory could produce a
  // corrupted-but-present index.html that slips past publishRelease's
  // empty-output check. Delete and recreate it before every build so that
  // cannot happen.
  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });

  return new Promise((resolve) => {
    const child = spawn('nice', ['-n', '10', 'npm', 'run', 'build'], {
      cwd: WEBSITE_DIR,
      // Own process group so a timeout can kill the whole tree, not just the
      // immediate child — see the timeout handler below.
      detached: true,
      env: {
        ...process.env,
        CMS_BUILD_URL: process.env.CMS_BUILD_URL,
        CMS_BUILD_TOKEN: process.env.CMS_BUILD_TOKEN,
      },
    });

    // detached: true makes `child` the leader of its own process group, so
    // its pid IS the pgid. Record it so that if THIS runner dies mid-build
    // (crash, deploy, memory cap), the next runner's startup sweep
    // (reclaimOrphanedBuilds) can find and kill the orphaned group instead of
    // leaving it to keep writing into out/ underneath a fresh build. Best
    // effort — fire-and-forget; losing this write only means the eventual
    // reclaim can't kill the group, not that the build fails to be reclaimed.
    if (child.pid) {
      recordBuildPgid({ buildId, pgid: child.pid }).catch((err) => {
        console.error(`[runner] failed to record pgid for build ${buildId}: ${err.message}`);
      });
    }

    let output = '';
    const capture = (chunk) => { output += chunk.toString(); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);

    const timer = setTimeout(() => {
      // `nice -n 10 npm run build` can fork `next build` as a further
      // descendant rather than exec-replacing itself. Killing only `child`
      // (the `nice`/`npm` process) can leave that descendant running,
      // orphaned, still writing into out/ after we've already moved on to
      // the next queued build. `detached: true` makes `child` the leader of
      // its own process group, so the negative pid reaches the whole group.
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Group may already be gone (build finished right as the timer fired).
      }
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
  const { code, output } = await runBuild(build._id);

  if (code !== 0) {
    // The symlink is untouched, so the site keeps serving the last good build.
    await finishBuild({ buildId: build._id, status: 'failed', log: output });
    console.error(`[runner] build ${build._id} failed with code ${code}`);
    return true;
  }

  try {
    const releasePath = await publishRelease({
      outDir: OUT_DIR,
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

  // A previous runner (crash, deploy, memory cap) may have died mid-build,
  // leaving a SiteBuild stuck in 'running' and possibly a detached process
  // group still writing into out/. Reclaim before this runner starts its own
  // build into that same directory.
  const reclaimed = await reclaimOrphanedBuilds();
  if (reclaimed > 0) {
    console.log(`[runner] reclaimed ${reclaimed} build(s) orphaned by a previous runner`);
  }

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
