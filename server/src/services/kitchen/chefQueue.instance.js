import { createChefQueue } from './chefQueue.js';
import { createChefQueueStore } from './chefQueueStore.js';
import { onChefPromoted } from './startNotice.js';

/** The one queue wired to Mongo. Built lazily; callers import it dynamically. */
let queue = null;

export function getChefQueue() {
  // K2 (#175): a dish moving up re-times its question and tells the chef.
  if (!queue) queue = createChefQueue({ store: createChefQueueStore(), onPromoted: (e) => onChefPromoted(e) });
  return queue;
}

/** Reset between tests. */
export function __resetChefQueue() { queue = null; }
