// restrofinder-web/lib/schema.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { organizationLd, websiteLd, faqPageLd, howToLd, itemListLd } from "./schema.js";

test("organizationLd has the parent + url", () => {
  const o = organizationLd();
  assert.equal(o["@type"], "Organization");
  assert.equal(o.name, "RestroFinder");
  assert.equal(o.parentOrganization.name, "RestroBomb");
});
test("websiteLd carries a SearchAction", () => {
  const w = websiteLd("https://restrofinder.com");
  assert.equal(w.potentialAction["@type"], "SearchAction");
});
test("faqPageLd maps Q&A to mainEntity", () => {
  const f = faqPageLd([{ q: "Is it free?", a: "Yes." }]);
  assert.equal(f["@type"], "FAQPage");
  assert.equal(f.mainEntity[0].acceptedAnswer.text, "Yes.");
});
test("howToLd maps steps", () => {
  const h = howToLd("Find food", [{ t: "Say it", d: "..." }]);
  assert.equal(h["@type"], "HowTo");
  assert.equal(h.step[0]["@type"], "HowToStep");
});
test("itemListLd maps ranked restaurants", () => {
  const l = itemListLd([{ name: "X", area: "Bandra", rating: 4.6 }]);
  assert.equal(l["@type"], "ItemList");
  assert.equal(l.itemListElement[0].position, 1);
  assert.equal(l.itemListElement[0].item["@type"], "Restaurant");
});
