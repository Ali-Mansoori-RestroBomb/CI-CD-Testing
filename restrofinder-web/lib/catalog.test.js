import test from "node:test";
import assert from "node:assert/strict";

import { topPicks } from "./catalog.js";

test("skip-catalog build mode does not require MongoDB", async () => {
  const previous = process.env.RESTROFINDER_SKIP_CATALOG;
  process.env.RESTROFINDER_SKIP_CATALOG = "1";

  try {
    assert.deepEqual(await topPicks("North Indian", "Bandra West"), []);
  } finally {
    if (previous === undefined) delete process.env.RESTROFINDER_SKIP_CATALOG;
    else process.env.RESTROFINDER_SKIP_CATALOG = previous;
  }
});
