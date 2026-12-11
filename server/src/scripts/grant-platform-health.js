import mongoose from 'mongoose';
import Admin from '../models/Admin.js';

/**
 * Deploy-time grant for the super-admin-rework branch (#53).
 *
 * That branch moved System Health off `dashboard` and onto `platform_health`,
 * so an admin holding `dashboard` loses System Health on deploy unless granted.
 *
 * NOT a blanket migration on purpose: `platform_health` also gates Aggregator
 * Health (aggregator token set, Dyno token rotate) and the WhatsApp platform
 * link, which on main were root/superadmin-only. Granting it to every
 * `dashboard` holder widens those. So this defaults to a dry run that lists who
 * would gain it; `--apply` writes, `--only a,b` narrows to named usernames.
 *
 * Permissions ride in the admin JWT, so a grant takes effect at next login.
 * Idempotent — admins who already hold platform_health are not candidates.
 * Root is skipped: it bypasses permission checks entirely.
 *
 * @param {{ apply?: boolean, only?: string[] | null }} [opts]
 * @returns {Promise<{ applied: boolean, candidates: {username: string, role: string}[], granted: number, unmatched: string[] }>}
 */
export async function runGrant({ apply = false, only = null } = {}) {
  const filter = {
    role: { $ne: 'root' },
    isActive: true,
    permissions: { $eq: 'dashboard', $ne: 'platform_health' },
  };
  if (only) filter.username = { $in: only };

  const candidates = await Admin.find(filter).select('username role').sort({ username: 1 }).lean();
  const found = new Set(candidates.map((a) => a.username));
  const unmatched = only ? only.filter((u) => !found.has(u)) : [];

  let granted = 0;
  if (apply && candidates.length) {
    const result = await Admin.updateMany(
      { _id: { $in: candidates.map((a) => a._id) } },
      { $addToSet: { permissions: 'platform_health' } }
    );
    granted = result.modifiedCount;
  }

  return {
    applied: apply,
    candidates: candidates.map(({ username, role }) => ({ username, role })),
    granted,
    unmatched,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await import('./loadServerEnv.js');
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const onlyArg = args.find((a) => a.startsWith('--only='));
  const only = onlyArg ? onlyArg.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean) : null;

  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);
  const result = await runGrant({ apply, only });
  console.log(JSON.stringify(result, null, 2));
  if (!apply) console.log('\nDry run — nothing written. Re-run with --apply (optionally --only=user1,user2).');
  else if (result.granted) console.log('\nGranted. Affected admins must log out and back in for it to take effect.');
  await mongoose.disconnect();
}
