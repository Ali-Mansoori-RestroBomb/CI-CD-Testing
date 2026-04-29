/**
 * Minimal in-process FIFO queue with exponential backoff for outbound Dyno calls.
 *
 * - Retries 5xx / network errors / thrown handler errors per backoffMs[]
 * - 4xx errors short-circuit to onFailure (bad token/resId — retrying won't help)
 * - Exposes drain() for tests and graceful shutdown
 *
 * In-process only. A restart drops pending + in-flight jobs. Callers must persist
 * the state change (e.g. order.status) before enqueuing so a periodic sweep can
 * reconcile. See Task 19 (cron reconciliation) for the recovery side.
 */

const DEFAULT_BACKOFF = [1000, 5000, 30000];

export function createQueue({ handler, backoffMs = DEFAULT_BACKOFF, onFailure = () => {}, onSuccess = () => {} } = {}) {
  const pending = [];
  let running = false;

  async function runOne(job) {
    for (let attempt = 0; attempt < backoffMs.length; attempt++) {
      let res;
      try {
        res = await handler(job);
      } catch (err) {
        res = { ok: false, status: 0, error: err?.message || String(err) };
      }
      if (res?.ok) {
        onSuccess(job, res);
        return;
      }
      const status = res?.status || 0;
      if (status >= 400 && status < 500) {
        onFailure(job, { reason: 'client_error', status, body: res?.body });
        return;
      }
      if (attempt === backoffMs.length - 1) {
        onFailure(job, { reason: 'max_retries', status, body: res?.body, error: res?.error });
        return;
      }
      await new Promise((r) => setTimeout(r, backoffMs[attempt]));
    }
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      while (pending.length > 0) {
        const job = pending.shift();
        await runOne(job);
      }
    } finally {
      running = false;
    }
  }

  async function enqueue(job) {
    pending.push(job);
    tick();
  }

  async function drain() {
    while (running || pending.length > 0) {
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  return { enqueue, drain, _pending: pending };
}

export default createQueue;
