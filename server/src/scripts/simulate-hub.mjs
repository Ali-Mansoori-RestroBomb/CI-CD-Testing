/**
 * Run the REAL offline-hub server locally, backed by a real restaurant's
 * snapshot, reachable from any device on the same Wi-Fi (a phone, e.g.) —
 * so hub behavior (login, ordering, printer routing, the op-log replay) can
 * be tested end to end without any real hardware, router, or physical
 * outage. Read-only against the restaurant — nothing here writes to prod.
 *
 * Defaults to Sip & Kush, the platform's designated test store.
 *
 *   node src/scripts/simulate-hub.mjs                        # Sip & Kush, port 7180
 *   node src/scripts/simulate-hub.mjs "Sip & Ku" --port=7180
 *
 * Needs a built client bundle first:
 *   cd client && npm run build
 *
 * On your phone, connect to the same Wi-Fi as this Mac and open the printed
 * "From your phone" URL. Log in with any active staff member's real
 * email/phone + password — the snapshot carries their actual bcrypt hash,
 * so a password that works on the cloud works here too.
 */
import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import { buildSnapshot } from '../controllers/hubSnapshot.controller.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../');

const argv = process.argv.slice(2);
const port = Number(argv.find((a) => a.startsWith('--port='))?.split('=')[1] || 7180);
const restaurantName = argv.find((a) => !a.startsWith('--')) || 'Sip & Ku';

function lanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findOne({
    name: new RegExp(restaurantName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
  }).select('_id name').lean();
  if (!restaurant) {
    console.error(`No restaurant matched: ${restaurantName}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Building a snapshot for ${restaurant.name} (${restaurant._id}) — read-only, nothing written.\n`);
  const snapshot = await buildSnapshot(restaurant._id);
  await mongoose.disconnect();

  const clientDist = path.join(REPO_ROOT, 'client', 'dist');
  if (!fs.existsSync(path.join(clientDist, 'index.html'))) {
    console.error(`No built client bundle at ${clientDist} — run "cd client && npm run build" first.`);
    process.exitCode = 1;
    return;
  }

  const simDir = path.join(os.tmpdir(), 'rb-hub-sim');
  const filesDir = path.join(simDir, 'files');
  fs.rmSync(simDir, { recursive: true, force: true });
  fs.mkdirSync(filesDir, { recursive: true });
  fs.cpSync(clientDist, filesDir, { recursive: true });
  fs.writeFileSync(path.join(simDir, 'snapshot.json'), JSON.stringify(snapshot));
  fs.writeFileSync(path.join(simDir, 'VERSION'), 'sim');

  // Imported by relative path across packages, deliberately — this reuses the exact
  // hub server code the Windows/Android agent ships, not a reimplementation of it.
  // Node resolves this file's OWN dependencies (express, socket.io, bcryptjs, ...)
  // from print-agent-desktop's own node_modules, regardless of who imported it.
  const hubServerPath = path.join(REPO_ROOT, 'print-agent-desktop', 'src', 'hub', 'server.js');
  const { startHubServer } = await import(hubServerPath);
  const hub = await startHubServer({ port, bundleDir: simDir, snapshotDir: simDir, info: () => ({}) });

  const ip = lanIp();
  console.log('Hub running.\n');
  console.log(`  On this Mac:      http://127.0.0.1:${hub.port}/`);
  console.log(ip
    ? `  From your phone:  http://${ip}:${hub.port}/   (same Wi-Fi as this Mac)\n`
    : '  Could not detect a LAN IP — check this Mac\'s Wi-Fi/network settings.\n');
  console.log('Log in with any active staff member\'s real email/phone + password.');
  console.log('Ctrl+C to stop.\n');

  process.on('SIGINT', async () => {
    console.log('\nStopping hub...');
    await hub.close();
    process.exit(0);
  });
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
