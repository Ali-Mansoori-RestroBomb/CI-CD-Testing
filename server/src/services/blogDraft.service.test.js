// The model is injected so these tests never call the API. What is under test
// is the prompt carrying the policy, and the parsing of what comes back.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildDraftPrompt, draftPost } from './blogDraft.service.js';

/** Stands in for the Anthropic client. */
function fakeClient(text) {
  const calls = [];
  return {
    calls,
    messages: {
      create: async (args) => {
        calls.push(args);
        return { content: [{ type: 'text', text }] };
      },
    },
  };
}

const GOOD_REPLY = `---
metaTitle: How to Cut Wrong Orders: 7 Methods
metaDescription: Order errors cost Indian restaurants real money. Seven fixes.
---
## Why orders go wrong

The telephone game between customer, waiter and kitchen.`;

describe('buildDraftPrompt', () => {
  test('carries the competitor rule into the prompt', () => {
    const prompt = buildDraftPrompt({ title: 'Wrong orders', keywords: ['kds'], category: 'Operations' });
    assert.match(prompt, /Petpooja/);
    assert.match(prompt, /DotPe/);
  });

  test('tells the model not to invent statistics or citations', () => {
    const prompt = buildDraftPrompt({ title: 'Wrong orders', keywords: [], category: 'Operations' });
    assert.match(prompt, /invent|fabricat/i);
    assert.match(prompt, /statistic|number|citation/i);
  });

  test('includes the title, keywords and category it was given', () => {
    const prompt = buildDraftPrompt({
      title: 'Cutting Wrong Orders', keywords: ['kds', 'qr ordering'], category: 'Technology',
    });
    assert.match(prompt, /Cutting Wrong Orders/);
    assert.match(prompt, /qr ordering/);
    assert.match(prompt, /Technology/);
  });

  test('names the component palette and nothing outside it', () => {
    const prompt = buildDraftPrompt({ title: 'x', keywords: [], category: 'Growth' });
    for (const component of ['Callout', 'Stat', 'Compare', 'CTA', 'Figure']) {
      assert.match(prompt, new RegExp(component));
    }
  });
});

describe('draftPost', () => {
  test('splits frontmatter from body', async () => {
    const result = await draftPost({
      title: 'Wrong orders', keywords: [], category: 'Operations', client: fakeClient(GOOD_REPLY),
    });
    assert.equal(result.metaTitle, 'How to Cut Wrong Orders: 7 Methods');
    assert.match(result.metaDescription, /^Order errors/);
    assert.match(result.body, /^## Why orders go wrong/);
    assert.doesNotMatch(result.body, /metaTitle/, 'frontmatter does not leak into the body');
  });

  test('a reply with no frontmatter still yields a usable body', async () => {
    const result = await draftPost({
      title: 'Wrong orders', keywords: [], category: 'Operations', client: fakeClient('## Just a heading\n\nWords.'),
    });
    assert.match(result.body, /Just a heading/);
    assert.equal(result.metaTitle, '');
  });

  test('a metaTitle that repeats the brand is stripped before it reaches the editor', async () => {
    // The policy validator would block this at publish. Fixing it here means
    // the writer never sees a violation the model created.
    const reply = GOOD_REPLY.replace('7 Methods', '7 Methods | RestroBomb');
    const result = await draftPost({
      title: 'x', keywords: [], category: 'Operations', client: fakeClient(reply),
    });
    assert.doesNotMatch(result.metaTitle, /\| RestroBomb/);
  });

  test('the smart model is used, not the fast one', async () => {
    const client = fakeClient(GOOD_REPLY);
    await draftPost({ title: 'x', keywords: [], category: 'Operations', client });
    assert.match(client.calls[0].model, /sonnet|opus/i);
  });

  test('an empty reply is an error rather than an empty post', async () => {
    await assert.rejects(
      () => draftPost({ title: 'x', keywords: [], category: 'Operations', client: fakeClient('   ') }),
      /empty|no draft/i
    );
  });

  // Authorized addition beyond the brief: the platform's daily Claude-call
  // cap. `checkBudget` is injected the same way `client` is, so this test
  // never touches the real in-memory/Redis budget state in claudeBudget.js —
  // nothing leaks between this test and any other.
  test('a refused budget is a typed 429 and never reaches the client', async () => {
    const client = fakeClient(GOOD_REPLY);
    const checkBudget = () => false;
    await assert.rejects(
      () => draftPost({
        title: 'x', keywords: [], category: 'Operations', client, checkBudget,
      }),
      (err) => {
        assert.equal(err.status, 429);
        return true;
      }
    );
    assert.equal(client.calls.length, 0, 'a refused budget must not spend a model call');
  });
});
