import cluster from 'cluster';
import os from 'os';

const numWorkers = process.env.CLUSTER_WORKERS
  ? parseInt(process.env.CLUSTER_WORKERS, 10)
  : os.cpus().length;

if (cluster.isPrimary) {
  for (let i = 0; i < numWorkers; i++) {
    cluster.fork();
  }
  cluster.on('exit', (worker, code, signal) => {
    console.error(`Worker ${worker.process.pid} exited (${code || signal}). Restarting.`);
    cluster.fork();
  });
} else {
  await import('./server.js');
}
