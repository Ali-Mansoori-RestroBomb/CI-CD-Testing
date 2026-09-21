// The migration's one promise: no paragraph is lost. Formatting can be
// eyeballed across ten posts; text loss cannot.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { htmlToMdx, plainText, HELD_POSTS } from './migrate-blog-to-cms.mjs';

describe('htmlToMdx', () => {
  test('headings become markdown headings', () => {
    assert.equal(htmlToMdx('<h2 class="text-2xl font-bold">Why orders go wrong</h2>').trim(), '## Why orders go wrong');
  });

  test('paragraphs are separated by a blank line', () => {
    assert.equal(htmlToMdx('<p>One.</p><p>Two.</p>').trim(), 'One.\n\nTwo.');
  });

  test('strong and lists survive', () => {
    assert.match(htmlToMdx('<p><strong>Bold</strong></p>'), /\*\*Bold\*\*/);
    assert.match(htmlToMdx('<ul><li>First</li><li>Second</li></ul>'), /- First\n- Second/);
  });

  test('an internal link keeps its href and drops its classes', () => {
    const mdx = htmlToMdx('<a href="/features/qr-ordering" class="text-orange-600 underline">QR ordering</a>');
    assert.match(mdx, /\[QR ordering\]\(\/features\/qr-ordering\)/);
    assert.doesNotMatch(mdx, /orange/);
  });

  test('the light-theme Tailwind classes do not survive into the MDX', () => {
    // These are what .rb-legacy exists to remap. Clean markdown needs none.
    const mdx = htmlToMdx('<p class="text-gray-700 leading-relaxed">Words.</p>');
    assert.doesNotMatch(mdx, /text-gray-700|leading-relaxed/);
  });

  test('HTML entities become real characters', () => {
    assert.match(htmlToMdx('<p>&#8377;350 and doesn&rsquo;t</p>'), /₹350 and doesn’t/);
  });

  test('tables survive as markdown tables', () => {
    const mdx = htmlToMdx('<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>');
    assert.match(mdx, /\| A \| B \|/);
  });
});

describe('plainText', () => {
  test('strips markup and normalizes whitespace so two renders can be compared', () => {
    assert.equal(plainText('<p>One.</p>\n  <p>Two   words.</p>'), 'one. two words.');
  });

  test('markdown and the HTML it came from reduce to the same text', () => {
    const html = '<h2 class="x">Heading</h2><p>Some <strong>bold</strong> words.</p>';
    assert.equal(plainText(html), plainText(htmlToMdx(html)));
  });
});

describe('HELD_POSTS', () => {
  test('names the three posts that must not publish, with reasons', () => {
    assert.deepEqual(Object.keys(HELD_POSTS).sort(), [
      'best-restaurant-billing-software-india',
      'mumbai-cafe-technology',
      'petpooja-vs-restrobomb',
    ]);
    for (const reason of Object.values(HELD_POSTS)) {
      assert.ok(reason.length > 20, 'a held post carries a reason someone can read');
    }
  });
});
