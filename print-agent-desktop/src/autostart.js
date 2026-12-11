import { execFile } from 'node:child_process';

const TASK_NAME = 'RestroBombPrintAgent';

/** `schtasks /Create` arguments. Split out so the quoting is testable without running anything. */
export function buildRegisterArgs(exePath) {
  return [
    '/Create',
    '/TN', TASK_NAME,
    // Quoted: the default install path contains a space, and schtasks otherwise
    // registers only "C:\Program" and the task silently never runs.
    '/TR', `"${exePath}"`,
    '/SC', 'ONLOGON',
    '/RL', 'HIGHEST',
    // Overwrite: without /F an upgrade leaves the previous task pointing at the old
    // binary, and the machine quietly starts the wrong version after a reboot.
    '/F',
  ];
}

const defaultRun = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

/**
 * Make sure the agent comes back on its own after a reboot.
 *
 * A printer bridge that waits for someone to double-click it is an inconvenience.
 * A HUB that does is useless: the power cut and the internet outage are usually the
 * same event, so the one moment the shop needs its local server is the moment nobody
 * has logged into the counter PC yet.
 *
 * Fails OPEN. A locked-down machine that refuses the task registration still gets a
 * working agent for this session — it just will not come back by itself, which is
 * exactly today's behaviour and no worse.
 */
export async function ensureAutostart({ platform = process.platform, exePath = process.execPath, run = defaultRun } = {}) {
  if (platform !== 'win32') return { ok: true, skipped: 'not-windows' };
  try {
    await run('schtasks', buildRegisterArgs(exePath));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
