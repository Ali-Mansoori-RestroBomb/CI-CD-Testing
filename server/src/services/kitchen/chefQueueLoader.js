// K1 (#174): the one place the chef-queue singleton is lazily imported. A seam so
// tests can make the load fail without mock.module (not available under plain
// `node --test`). Production: always the real dynamic import.
const realLoader = async () => (await import('./chefQueue.instance.js')).getChefQueue();
let loader = realLoader;

export function loadChefQueue() { return loader(); }

/** Test-only: override the loader; call with no argument to restore the real one. */
export function __setChefQueueLoader(fn) { loader = fn || realLoader; }
