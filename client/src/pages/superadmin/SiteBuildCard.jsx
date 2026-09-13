import { useEffect, useState, useCallback } from 'react';
import * as cmsApi from '../../api/cms.js';

const POLL_MS = 5000;
const IN_FLIGHT = new Set(['pending', 'running']);
const inFlight = (b) => !!b && IN_FLIGHT.has(b.status);
/** The preview site's build, in words that never suggest the live site changed. */
const PREVIEW_STATUS = {
  pending: 'queued',
  running: 'updating now',
  succeeded: 'up to date with every draft',
  failed: 'its last build failed — the live site is unaffected',
};

/**
 * Build status + one-click rollback for the live site.
 *
 * `canPublish` gates the rollback controls: the server requires
 * `content_publish` (or role `root`) for the rollback endpoint and returns
 * 403 to everyone else, so a writer should never be offered a button that
 * only fails. A missing prop defaults to false — the restrictive default,
 * matching Task 12's `viewer.canPublish` rule.
 */
export default function SiteBuildCard({ canPublish = false }) {
  const [build, setBuild] = useState(undefined);
  const [preview, setPreview] = useState(null);
  const [releases, setReleases] = useState([]);
  const [rollbackMessage, setRollbackMessage] = useState('');
  const [rollingBack, setRollingBack] = useState(false);
  // One flag, not a message per attempt: a poll that keeps failing must not
  // stack up errors, and a later success clears it.
  const [loadFailed, setLoadFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [{ build: latest, preview: latestPreview }, { releases: list }] = await Promise.all([
        cmsApi.getLatestBuild(),
        cmsApi.listReleases(),
      ]);
      setBuild(latest);
      setPreview(latestPreview ?? null);
      setReleases(list || []);
      setLoadFailed(false);
      return latest;
    } catch {
      // Keep whatever was last known on screen; the flag says it is stale.
      setLoadFailed(true);
      return undefined;
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  // Only poll while something is actually happening, on either site.
  useEffect(() => {
    if (!inFlight(build) && !inFlight(preview)) return undefined;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [build, preview, refresh]);

  async function rollback(name) {
    if (!window.confirm(`Roll the live site back to ${name}? This takes effect immediately.`)) return;
    setRollingBack(true);
    try {
      await cmsApi.rollbackTo(name);
      // Clear any earlier failure message on a successful refresh — the site
      // did change, the operator no longer needs the old warning.
      setRollbackMessage('');
      await refresh();
    } catch (err) {
      // Rollback is reached for during an incident: a silent failure here is
      // the worst possible behaviour, so every path below must make clear
      // that the live site did NOT change.
      if (err?.response?.status === 409) {
        setRollbackMessage('Another publish or rollback is in progress. Try again in a moment. The site has not changed.');
      } else {
        const detail = err?.response?.data?.error;
        setRollbackMessage(
          detail
            ? `Rollback failed: ${detail}. The site has not changed.`
            : 'Rollback failed. The site has not changed.',
        );
      }
    } finally {
      setRollingBack(false);
    }
  }

  if (build === undefined) {
    if (loadFailed) {
      return (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 p-4 text-red-900">
          <span>Could not load build status. The live site is unaffected.</span>
          <button type="button" className="rounded border border-red-300 px-3 py-1" onClick={refresh}>
            Try again
          </button>
        </div>
      );
    }
    return <div className="rounded-lg border p-4 text-gray-500">Checking build status…</div>;
  }

  const buildInFlight = IN_FLIGHT.has(build?.status);

  return (
    <div className="space-y-3 rounded-lg border p-4">
      {loadFailed && (
        <p className="text-sm text-gray-500">Could not refresh build status — showing the last known state.</p>
      )}

      {build === null && <p className="text-gray-600">No builds yet.</p>}

      {build?.status === 'failed' && (
        <div className="rounded border border-red-300 bg-red-50 p-3 text-red-900">
          <strong>Last build failed</strong> — the site is still showing the previous version.
          {build.log && <pre className="mt-2 max-h-40 overflow-auto text-xs">{build.log.slice(-2000)}</pre>}
        </div>
      )}

      {buildInFlight && (
        <p className="text-blue-800">Building the site — this takes a minute or two.</p>
      )}

      {build?.status === 'succeeded' && <p className="text-green-800">Site is up to date.</p>}

      {/* Everything above is the live site. The preview site is reported on
          its own, so a failed preview never reads as a failed publish. */}
      {preview && (
        <p className="text-sm text-gray-600">Preview site: {PREVIEW_STATUS[preview.status] || preview.status}</p>
      )}

      {/* A rollback made while a build is running takes effect immediately and
          is then superseded when that build publishes a moment later. This
          only concerns people who can actually roll back. */}
      {buildInFlight && canPublish && (
        <p className="text-amber-700">
          A build is in progress. A rollback now will be replaced when it finishes.
        </p>
      )}

      {rollbackMessage && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">{rollbackMessage}</div>
      )}

      {releases.length > 0 && (
        <ul className="divide-y text-sm">
          {releases.map((r) => (
            <li key={r.name} className="flex items-center justify-between py-2">
              <span className={r.current ? 'font-semibold' : ''}>
                {r.name}{r.current ? ' — live' : ''}
              </span>
              {!r.current && canPublish && (
                <button
                  type="button"
                  disabled={rollingBack}
                  className="rounded border px-3 py-1 disabled:opacity-50"
                  onClick={() => rollback(r.name)}
                >
                  Roll back to {r.name}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
