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
