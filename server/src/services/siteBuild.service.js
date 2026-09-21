/** The publish queue. One build at a time; a burst of publishes is one build. */

import SiteBuild from '../models/SiteBuild.js';

const MAX_LOG_CHARS = 20000;

const KINDS = ['live', 'preview'];

/** A missing kind is a build from before previews existed, which was live. */
const ofKind = (kind) => (kind === 'preview' ? { kind: 'preview' } : { kind: { $ne: 'preview' } });

/**
 * Queue a rebuild. If one of the same kind is already pending it has not read
 * content yet, so this change will be included in it — return that one
 * instead of stacking a duplicate. A RUNNING build has already read its
 * content, so it does not count. Kinds never coalesce: a live apply folded
 * into a preview build would never reach the site.
 */
export async function enqueueBuild({ triggeredBy = null, reason = '', kind = 'live', pageId = null } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`unknown build kind "${kind}"`);
  const pending = await SiteBuild.findOne({ status: 'pending', ...ofKind(kind) }).sort({ createdAt: 1 });
  if (pending) return pending;
  return SiteBuild.create({ status: 'pending', triggeredBy, reason, kind, pageId });
}

/**
 * Atomically take ownership of the next build. Same first-to-ack conditional
 * update the print agents use, so two runners cannot both win. A pending live
 * build goes before any pending preview, however old: an approved change
 * should not wait behind someone's preview. A running build is never
 * interrupted, so a live apply can still wait up to one build.
 */
export async function claimNextBuild({ runnerId }) {
  for (const kind of KINDS) {
    const claimed = await SiteBuild.findOneAndUpdate(
      { status: 'pending', ...ofKind(kind) },
      { $set: { status: 'running', runnerId, startedAt: new Date() } },
      { sort: { createdAt: 1 }, new: true },
    );
    if (claimed) return claimed;
  }
  return null;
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

export async function latestBuild({ kind } = {}) {
  return SiteBuild.findOne(kind ? ofKind(kind) : {}).sort({ createdAt: -1 });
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
