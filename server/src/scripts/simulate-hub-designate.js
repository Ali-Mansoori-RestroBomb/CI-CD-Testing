/**
 * Point a restaurant's offline-hub designation at a LOCALLY RUNNING simulated hub
 * (simulate-hub.mjs), so a real device can exercise the REAL cloud->hub failover
 * (connectionStore -> switchToHub) instead of just visiting the hub's URL directly.
 *
 * Adds one clearly-labeled printAgents[] entry (does not touch any real paired
 * device), sets restaurant.hub to point at it, and turns on flags.offlineHub +
 * the offlineMode plan feature if they aren't already on. All reversible.
 *
 *   node src/scripts/simulate-hub-designate.js "Sip & Ku" 192.168.0.118          # dry run
 *   node src/scripts/simulate-hub-designate.js "Sip & Ku" 192.168.0.118 --apply
 *
 * After --apply: log in on the test device (same Wi-Fi as the Mac running
 * simulate-hub.mjs), wait ~10s for hub discovery to cache the URL (or just
 * reload once), then actually go offline from the CLOUD specifically — e.g. on
 * a phone, put it in airplane mode and turn Wi-Fi back on (keeps LAN, drops the
 * cloud's own connectivity check the same way a router losing its WAN line
 * would) — and watch it jump to the simulated hub.
 *
 * Rollback:
 *   node src/scripts/simulate-hub-designate.js --rollback=<snapshot.json> --apply
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const SIM_AGENT_ID = 'local-hub-simulation';
const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const rollbackArg = argv.find((a) => a.startsWith('--rollback='));
const portArg = argv.find((a) => a.startsWith('--port='))?.split('=')[1];
const positional = argv.filter((a) => !a.startsWith('--'));
const [restaurantName, lanIp] = positional;
const port = Number(portArg || 7180);
const SNAPSHOT_DIR = process.env.RB_SNAPSHOT_DIR || '/tmp';

function fail(msg) { console.error(msg); process.exit(1); }

async function rollback(file) {
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Rollback from ${file} — ${snap.restaurantName} (${snap._id}), taken ${snap.takenAt}`);
  if (!apply) { console.log('\nDry run. Re-run with --apply to restore.'); return; }
  const restaurant = await Restaurant.findById(snap._id);
  if (!restaurant) fail('Restaurant no longer exists.');
  restaurant.printAgents = restaurant.printAgents.filter((a) => a.agentId !== SIM_AGENT_ID);
  restaurant.hub = snap.previousHub;
  restaurant.flags.offlineHub = snap.previousOfflineHubFlag;
  if (snap.previousOfflineModeFeature === undefined) {
    if (restaurant.plan?.featureOverrides) delete restaurant.plan.featureOverrides.offlineMode;
  } else {
    restaurant.plan.featureOverrides.offlineMode = snap.previousOfflineModeFeature;
  }
  restaurant.markModified('printAgents');
  restaurant.markModified('hub');
  restaurant.markModified('flags');
  restaurant.markModified('plan');
  await restaurant.save();
  console.log('Restored — simulated designation removed, real settings back to what they were.');
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`db: ${mongoose.connection.db.databaseName}\n`);

  if (rollbackArg) { await rollback(rollbackArg.split('=')[1]); return; }
  if (!restaurantName || !lanIp) fail('Usage: node simulate-hub-designate.js "<restaurant name>" <lan-ip> [--port=7180] [--apply]');
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(lanIp)) fail(`"${lanIp}" doesn't look like an IPv4 address.`);

  const restaurant = await Restaurant.findOne({
    name: new RegExp(restaurantName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
  });
  if (!restaurant) fail(`No restaurant matched: ${restaurantName}`);
  console.log(`restaurant: ${restaurant.name} (${restaurant._id})\n`);

  const snapshot = {
    takenAt: new Date().toISOString(),
    _id: String(restaurant._id),
    restaurantName: restaurant.name,
    previousHub: restaurant.hub ? restaurant.hub.toObject() : null,
    previousOfflineHubFlag: !!restaurant.flags?.offlineHub,
    previousOfflineModeFeature: restaurant.plan?.featureOverrides?.offlineMode,
  };

  console.log(`flags.offlineHub: ${snapshot.previousOfflineHubFlag} -> true`);
  console.log(`plan.featureOverrides.offlineMode: ${snapshot.previousOfflineModeFeature} -> true`);
  console.log(`hub: ${JSON.stringify(snapshot.previousHub)} -> { agentId: '${SIM_AGENT_ID}', port: ${port} }`);
  console.log(`printAgents: + { agentId: '${SIM_AGENT_ID}', lanAddresses: ['${lanIp}'] } (existing agents untouched)`);

  if (!apply) { console.log('\nDry run — nothing written. Re-run with --apply.'); return; }

  const file = path.join(SNAPSHOT_DIR, `simulate-hub-designate-${restaurant._id}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(snapshot, null, 2));
  console.log(`\nRollback snapshot: ${file}`);

  restaurant.flags = restaurant.flags || {};
  restaurant.flags.offlineHub = true;
  restaurant.plan.featureOverrides = restaurant.plan.featureOverrides || {};
  restaurant.plan.featureOverrides.offlineMode = true;

  restaurant.printAgents = (restaurant.printAgents || []).filter((a) => a.agentId !== SIM_AGENT_ID);
  restaurant.printAgents.push({
    token: 'sim-token-not-a-real-device',
    agentId: SIM_AGENT_ID,
    deviceLabel: 'Local Hub Simulation (dev only, not a real device)',
    platform: 'windows',
    version: 'sim',
    lastSeenAt: new Date(),
    printerKeys: [],
    lanAddresses: [lanIp],
  });
  restaurant.hub = {
    agentId: SIM_AGENT_ID,
    port,
    designatedAt: new Date(),
    previousAgentId: snapshot.previousHub?.agentId || null,
    demotedAt: null,
  };

  restaurant.markModified('printAgents');
  restaurant.markModified('hub');
  restaurant.markModified('flags');
  restaurant.markModified('plan');
  await restaurant.save();
  console.log('Applied.');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
