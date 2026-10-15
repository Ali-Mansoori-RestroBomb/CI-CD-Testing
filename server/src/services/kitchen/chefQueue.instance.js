import { createChefQueue } from './chefQueue.js';
import { createChefQueueStore } from './chefQueueStore.js';

/** The one queue wired to Mongo. Built lazily; callers import it dynamically. */
let queue = null;

export function getChefQueue() {
  if (!queue) queue = createChefQueue({ store: createChefQueueStore() });
  return queue;
}

/** Reset between tests. */
export function __resetChefQueue() { queue = null; }
