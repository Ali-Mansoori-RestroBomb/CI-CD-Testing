import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateContentCalendar, currentMonthKey, currentWeekOfMonth } from './marketingSocial.service.js';

const FAKE_POSTS = JSON.stringify(
  Array.from({ length: 12 }, (_, i) => ({
    week: Math.floor(i / 3) + 1,
    dishName: i % 4 === 0 ? '' : `Dish ${i}`,
    caption: `Caption ${i} — aa jao!`,
    shotInstruction: 'Overhead shot near the window, steam visible.',
    hashtags: ['chai', 'mumbaifood', `tag${i}`],
    bestTime: 'Tue 12:30 PM',
  }))
);

describe('marketingSocial.service', () => {
  test('generateContentCalendar parses strict JSON reply', async () => {
    const claude = { messages: { create: async () => ({ content: [{ type: 'text', text: `Here you go:\n${FAKE_POSTS}` }] }) } };
    const posts = await generateContentCalendar(
      { restaurantName: 'MK Cafe', city: 'Mumbai', dishNames: ['Adrak Chai', 'Momos'], persona: 'shayar' },
      { claude }
    );
    assert.equal(posts.length, 12);
    assert.equal(posts[0].week, 1);
    assert.equal(posts[11].week, 4);
    assert.equal(posts[1].dishName, 'Dish 1');
    assert.ok(posts[0].hashtags.length >= 3);
    assert.equal(posts[0].posted, false);
  });

  test('generateContentCalendar throws on garbage', async () => {
    const claude = { messages: { create: async () => ({ content: [{ type: 'text', text: 'sorry no json' }] }) } };
    await assert.rejects(() =>
      generateContentCalendar({ restaurantName: 'X', city: '', dishNames: ['A'], persona: 'standard' }, { claude })
    );
  });

  test('month + week helpers', () => {
    assert.match(currentMonthKey(new Date('2026-07-18T12:00:00+05:30')), /^2026-07$/);
    assert.equal(currentWeekOfMonth(new Date('2026-07-02T12:00:00+05:30')), 1);
    assert.equal(currentWeekOfMonth(new Date('2026-07-30T12:00:00+05:30')), 4);
  });
});
