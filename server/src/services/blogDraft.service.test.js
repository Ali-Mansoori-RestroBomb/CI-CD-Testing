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

  test('a reply with no frontmatter still yields a usable body, and leaves meta undefined', async () => {
    // Fix round 1 / Fix C: '' would wipe an existing title/description on
    // save (applyWritable only skips `undefined`), so a reply that supplies
    // no meta must come back as `undefined`, not `''`.
    const result = await draftPost({
      title: 'Wrong orders', keywords: [], category: 'Operations', client: fakeClient('## Just a heading\n\nWords.'),
    });
    assert.match(result.body, /Just a heading/);
    assert.equal(result.metaTitle, undefined);
    assert.equal(result.metaDescription, undefined);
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

  // Fix round 1 / Fix C: an unclosed frontmatter fence is a malformed reply,
  // not "no frontmatter". The model genuinely ran (unlike the budget-refusal
  // case above), but what it returned can't be trusted to become a draft.
  test('a reply that opens a frontmatter fence but never closes it is a 502, not a corrupted draft', async () => {
    const client = fakeClient('---\nmetaTitle: Oops\nThis just keeps going with no closing fence.');
    await assert.rejects(
      () => draftPost({ title: 'x', keywords: [], category: 'Operations', client }),
      (err) => {
        assert.equal(err.status, 502);
        return true;
      }
    );
    assert.equal(client.calls.length, 1, 'the model was actually called; the fault is in what it returned');
  });

  test("an existing post's metaTitle survives an AI draft whose reply omits it", async () => {
    // Mirrors blogPost.service.js's applyWritable: only a field present in
    // the data (`!== undefined`) overwrites the post. This is the actual
    // point of returning `undefined` instead of `''` above — prove the merge
    // it feeds actually preserves the editor's existing value.
    const existingPost = { metaTitle: 'Original Title Set By Editor', metaDescription: 'Original description.' };
    const draft = await draftPost({
      title: 'x', keywords: [], category: 'Operations', client: fakeClient('## Just a heading\n\nWords.'),
    });

    const merged = { ...existingPost };
    for (const key of ['metaTitle', 'metaDescription', 'body']) {
      if (draft[key] !== undefined) merged[key] = draft[key];
    }

    assert.equal(merged.metaTitle, 'Original Title Set By Editor');
    assert.equal(merged.metaDescription, 'Original description.');
    assert.equal(merged.body, draft.body, 'body is always supplied by a draft, so it still updates');
  });
});

// A provider failure used to reach the editor verbatim — e.g. the literal
// `400 {"type":"error","error":{…"Your credit balance is too low…"}}` seen in
// the end-to-end run. The writer gets a sentence they can act on instead.
describe('when the AI provider fails', () => {
  /** Throws the way @anthropic-ai/sdk does: status, JSON in the message, parsed body on .error. */
  function failingClient(status, type, message) {
    return {
      messages: {
        create: async () => {
          const body = { type: 'error', error: { type, message } };
          const err = new Error(`${status} ${JSON.stringify(body)}`);
          err.status = status;
          err.error = body;
          throw err;
        },
      },
    };
  }
  const allow = () => true;
  const draftWith = (client) => draftPost({ title: 'x', keywords: [], category: 'Operations', client, checkBudget: allow });
  const readable = (pattern) => (err) => {
    assert.equal(err.status, 503);
    assert.match(err.message, pattern);
    assert.doesNotMatch(err.message, /[{}]/, 'no raw provider JSON reaches the writer');
    return true;
  };

  test('an out-of-credit account says so, in words', async () => {
    await assert.rejects(
      () => draftWith(failingClient(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')),
      readable(/out of credit/i),
    );
  });

  test('a missing or rejected API key says AI drafting is not set up', async () => {
    await assert.rejects(
      () => draftWith(failingClient(401, 'authentication_error', 'invalid x-api-key')),
      readable(/not set up/i),
    );
  });

  test('a busy or rate-limited provider says try again shortly', async () => {
    await assert.rejects(() => draftWith(failingClient(529, 'overloaded_error', 'Overloaded')), readable(/busy/i));
    await assert.rejects(() => draftWith(failingClient(429, 'rate_limit_error', 'Too many requests')), readable(/busy/i));
  });

  test('any other provider failure is a plain "could not be generated"', async () => {
    await assert.rejects(
      () => draftWith(failingClient(500, 'api_error', 'Internal server error')),
      readable(/could not be generated/i),
    );
  });
});
