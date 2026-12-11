import { test } from "node:test";
import assert from "node:assert/strict";
import { validateWaitlist } from "./waitlist.js";

test("accepts a valid email + city", () => {
  assert.deepEqual(validateWaitlist({ email: "a@b.com", city: "Pune" }), { ok: true });
});
test("rejects a bad email", () => {
  assert.equal(validateWaitlist({ email: "nope", city: "Pune" }).ok, false);
});
test("rejects a missing city", () => {
  assert.equal(validateWaitlist({ email: "a@b.com", city: "" }).ok, false);
});
test("rejects email with spaces", () => {
  assert.equal(validateWaitlist({ email: "a b@c.com", city: "Pune" }).ok, false);
});
test("rejects whitespace-only city", () => {
  assert.equal(validateWaitlist({ email: "a@b.com", city: "   " }).ok, false);
});
