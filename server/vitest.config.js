import { defineConfig } from 'vitest/config';
import fs from 'node:fs';

// mongodb-memory-server downloads its own mongod binary. On Apple Silicon (and
// some MDM-managed Macs) that unsigned binary gets killed by Gatekeeper /
// EndpointSecurity (exit 137 / SIGKILL — surfaces as "spawn Unknown system
// error -88"). Prefer the signed Homebrew mongod when present.
if (!process.env.MONGOMS_SYSTEM_BINARY && process.platform === 'darwin') {
  for (const p of ['/opt/homebrew/bin/mongod', '/usr/local/bin/mongod']) {
    if (fs.existsSync(p)) {
      process.env.MONGOMS_SYSTEM_BINARY = p;
      break;
    }
  }
}

// Run sequentially (no parallel file execution) but each test file gets its
// own fork — singleFork would let mongoose's global connection state leak
// between files. With MONGOMS_SYSTEM_BINARY set above, the mongod spawn cost
// is low because we reuse the signed system binary.
export default defineConfig({
  test: {
    globals: true,
    hookTimeout: 30000,
    testTimeout: 15000,
    fileParallelism: false,
    pool: 'forks',
    poolOptions: { forks: { singleFork: false, maxForks: 1, minForks: 1 } },
  },
});
