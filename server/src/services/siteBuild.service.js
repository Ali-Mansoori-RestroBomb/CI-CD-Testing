/** The publish queue. One build at a time; a burst of publishes is one build. */

import SiteBuild from '../models/SiteBuild.js';

const MAX_LOG_CHARS = 20000;

/**
 * Queue a rebuild. If one is already pending it has not read content yet, so
 * this publish will be included in it — return that one instead of stacking a
 * duplicate. A RUNNING build has already read its content, so it does not
 * count.
 */
export async function enqueueBuild({ triggeredBy = null, reason = '' } = {}) {
  const pending = await SiteBuild.findOne({ status: 'pending' }).sort({ createdAt: 1 });
  if (pending) return pending;
  return SiteBuild.create({ status: 'pending', triggeredBy, reason });
}

/**
 * Atomically take ownership of the oldest pending build. Same first-to-ack
 * conditional update the print agents use, so two runners cannot both win.
 */
export async function claimNextBuild({ runnerId }) {
  return SiteBuild.findOneAndUpdate(
    { status: 'pending' },
    { $set: { status: 'running', runnerId, startedAt: new Date() } },
    { sort: { createdAt: 1 }, new: true }
  );
}

export async function finishBuild({ buildId, status, log = '', releasePath = '' }) {
  return SiteBuild.findByIdAndUpdate(
    buildId,
    {
      $set: {
        status,
        finishedAt: new Date(),
        log: String(log).slice(-MAX_LOG_CHARS),
        releasePath: status === 'succeeded' ? releasePath : '',
      },
    },
    { new: true }
  );
}

export async function latestBuild() {
  return SiteBuild.findOne().sort({ createdAt: -1 });
}

/**
 * Record the process-group id of a build's spawned child, right after a
 * successful spawn. The runner spawns detached, so the child's pid IS the
 * pgid — this is what a future `reclaimOrphanedBuilds` needs to kill the
 * whole tree if the runner that started it dies mid-build.
 */
export async function recordBuildPgid({ buildId, pgid }) {
  return SiteBuild.findByIdAndUpdate(buildId, { $set: { pgid } }, { new: true });
}

/**
 * Recover builds left in `running` by a runner that died mid-build (crash,
 * deploy, memory cap). That runner's own 15-minute timeout lived in its own
 * memory and never fires once it's dead, so a detached child — process group
 * and all — can outlive it and keep writing into `out/` after a new runner
 * starts its own build there: the same corruption the build timeout closes,
 * arriving by a different door. It also fixes builds that would otherwise
 * sit in `running` forever, showing as a phantom in-progress build on the
 * dashboard.
 *
 * Call once, on runner startup, before the poll loop begins. Killing the
 * process group is best-effort: ESRCH (the group is already gone) is the
 * expected, common outcome, not a failure worth surfacing.
 */
export async function reclaimOrphanedBuilds() {
  const orphaned = await SiteBuild.find({ status: 'running' });

  for (const build of orphaned) {
    if (build.pgid) {
      try {
        process.kill(-build.pgid, 'SIGKILL');
      } catch {
        // Expected: the group is usually already gone.
      }
    }
    await finishBuild({
      buildId: build._id,
      status: 'failed',
      log: '[runner] reclaimed after a runner restart — this build was left in '
        + '"running" by a runner that died mid-build; any surviving build process has been killed.',
    });
  }

  return orphaned.length;
}
