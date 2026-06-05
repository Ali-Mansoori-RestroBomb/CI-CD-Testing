import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBestSlug, makeBestSlug } from "./slug.js";

test("parses cuisine-in-area", () => {
  assert.deepEqual(parseBestSlug("biryani-in-bandra"), { cuisine: "biryani", area: "bandra" });
});

test("handles multi-word area", () => {
  assert.deepEqual(parseBestSlug("cafe-in-bandra-west"), { cuisine: "cafe", area: "bandra west" });
});

test("handles multi-word cuisine", () => {
  assert.deepEqual(parseBestSlug("north-indian-in-bandra-west"), { cuisine: "north indian", area: "bandra west" });
});

test("returns null for a malformed slug", () => {
  assert.equal(parseBestSlug("nonsense"), null);
});

test("returns null for empty string", () => {
  assert.equal(parseBestSlug(""), null);
});

test("makeBestSlug round-trips", () => {
  assert.equal(makeBestSlug("Biryani", "Bandra West"), "biryani-in-bandra-west");
});

test("makeBestSlug handles multi-word cuisine", () => {
  assert.equal(makeBestSlug("North Indian", "Bandra West"), "north-indian-in-bandra-west");
});

test("makeBestSlug lowercases and trims", () => {
  assert.equal(makeBestSlug("  South Indian  ", "  Matunga  "), "south-indian-in-matunga");
});
