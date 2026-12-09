// Five pages passed {q, a} to a builder that read {question, answer}, so
// their FAQPage JSON-LD shipped with no question or answer text at all.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faqPageSchema } from './seo/schema.js';

test('{q, a} items produce question and answer text', () => {
  const [entity] = faqPageSchema([{ q: 'How long?', a: 'A day.' }]).mainEntity;
  assert.equal(entity.name, 'How long?');
  assert.equal(entity.acceptedAnswer.text, 'A day.');
});

test('{question, answer} items still work', () => {
  const [entity] = faqPageSchema([{ question: 'Q?', answer: 'A.' }]).mainEntity;
  assert.equal(entity.name, 'Q?');
  assert.equal(entity.acceptedAnswer.text, 'A.');
});
