import cluster from 'cluster';
import os from 'os';

const numWorkers = process.env.CLUSTER_WORKERS
  ? parseInt(process.env.CLUSTER_WORKERS, 10)
  : os.cpus().length;

if (cluster.isPrimary) {
  // server.js gates crons + the WhatsApp Baileys boot on IS_CRON_WORKER, not on
  // cluster.worker.id === 1 — cluster.js assigns ids incrementally and never
  // reuses one, so the moment the original id-1 worker ever crashes, its
  // replacement gets a new id and every cron/WhatsApp job goes permanently
  // orphaned (no worker would ever hold id 1 again) until a full `pm2
  // restart`. Tracking ownership by id here and reforking the SAME
  // designation when that worker dies keeps it pinned to "whichever worker is
  // responsible", not to an id that may never recur.
  let cronWorkerId = null;
  const forkWorker = (isCronOwner) => {
    const worker = cluster.fork({ IS_CRON_WORKER: isCronOwner ? '1' : '' });
    if (isCronOwner) cronWorkerId = worker.id;
    return worker;
  };

  for (let i = 0; i < numWorkers; i++) {
    forkWorker(i === 0);
  }
  cluster.on('exit', (worker, code, signal) => {
    console.error(`Worker ${worker.process.pid} exited (${code || signal}). Restarting.`);
    forkWorker(worker.id === cronWorkerId);
  });
} else {
  await import('./server.js');
}
