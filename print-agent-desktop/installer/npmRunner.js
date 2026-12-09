/**
 * How to invoke npm as a child process, per platform.
 *
 * On Windows `npm` is `npm.cmd` — a batch script, not an executable — so
 * execFile/spawn cannot resolve it and dies with ENOENT. Naming `npm.cmd`
 * directly is not the fix either: since the CVE-2024-27980 hardening, Node
 * refuses to spawn .cmd/.bat files without a shell and throws EINVAL instead.
 * A shell is the only thing left that works.
 *
 * It is safe here because every argument is a fixed literal — no path, version,
 * or environment value reaches the command line. That is also why the Inno Setup
 * call in build.js must NOT be shelled: its path is `C:\Program Files (x86)\…`,
 * and a shell would split it on the spaces.
 *
 * @param {string} [platform] defaults to the running platform
 * @returns {{ file: string, shell: boolean }}
 */
export function npmRunner(platform = process.platform) {
  return { file: 'npm', shell: platform === 'win32' };
}
