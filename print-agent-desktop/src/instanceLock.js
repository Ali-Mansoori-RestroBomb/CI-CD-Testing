import net from 'node:net';

/**
 * Loopback port held for the lifetime of the process, purely as a mutex.
 * Not a server anyone talks to — nothing is ever read from or written to it.
 */
export const INSTANCE_LOCK_PORT = 19101;

/**
 * Refuse to start a second copy of the agent on one machine.
 *
 * Every running copy opens its own socket to the server, joins the same
 * printer-key rooms and prints every job it is handed — so N copies means N
 * slips out of the printer. Live at Jalaram on 2026-08-30: five copies on the
 * counter PC printed every KOT and every bill five times. Nothing server-side
 * revealed it, because the print acknowledgement is a conditional update on a
 * pending job: the first copy to ack wins and the rest are silent no-ops, so
 * the job still reads "printed once".
 *
 * A loopback listener rather than a lock file: Windows releases the port
 * however the process dies — crash, kill, power cut — so there is no stale lock
 * to strand the agent and no PID-liveness dance to get wrong.
 *
 * Fails OPEN. If the port cannot be bound for any reason other than "already
 * taken" (a hardened host, an odd firewall rule), the agent starts anyway: a
 * duplicate slip is a nuisance, a till that cannot print is a stopped kitchen.
 *
 * @param {(lock: import('node:net').Server | null) => void} onResult
 *        called with the held server, or null when another copy already runs.
 */
export function acquireInstanceLock(onResult, { port = INSTANCE_LOCK_PORT } = {}) {
  const lock = net.createServer();
  lock.once('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      onResult(null);
      return;
    }
    console.warn(`[lock] instance lock unavailable (${err.code}) — starting anyway`);
    onResult(lock);
  });
  lock.once('listening', () => {
    // The lock must never be the thing keeping a dead agent alive.
    lock.unref();
    onResult(lock);
  });
  lock.listen(port, '127.0.0.1');
}
