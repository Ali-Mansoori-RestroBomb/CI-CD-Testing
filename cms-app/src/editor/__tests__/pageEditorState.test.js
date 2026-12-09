import { describe, test, expect } from 'vitest';
import { previewState, flattenContent, contentChanges } from '../pageEditorState.js';

const at = (iso) => new Date(iso).toISOString();

describe('previewState', () => {
  const draft = (over = {}) => ({ draftStatus: 'draft', draftSavedAt: at('2026-09-11T10:00:00Z'), ...over });

  test('no draft, nothing to preview', () => {
    expect(previewState({ draftStatus: 'none' }, null)).toBe('none');
  });
  test('a draft with no build yet', () => {
    expect(previewState(draft(), null)).toBe('missing');
  });
  test('pending and running builds are building', () => {
    expect(previewState(draft(), { status: 'pending' })).toBe('building');
    expect(previewState(draft(), { status: 'running', startedAt: at('2026-09-11T10:01:00Z') })).toBe('building');
  });
  test('a failed build', () => {
    expect(previewState(draft(), { status: 'failed' })).toBe('failed');
  });
  test('a build that started after the last save is ready', () => {
    expect(previewState(draft(), { status: 'succeeded', startedAt: at('2026-09-11T10:01:00Z') })).toBe('ready');
  });
  test('a save after the build started makes it stale', () => {
    expect(previewState(draft(), { status: 'succeeded', startedAt: at('2026-09-11T09:59:00Z') })).toBe('stale');
  });
  test('no save time recorded is not stale', () => {
    expect(previewState(draft({ draftSavedAt: null }), { status: 'succeeded', startedAt: at('2026-09-11T09:59:00Z') })).toBe('ready');
  });
});

describe('contentChanges', () => {
  const live = { hero: { title: 'Questions' }, faqs: [{ q: 'A?', a: 'Yes.' }, { q: 'B?', a: 'No.' }] };

  test('flattens to leaf paths', () => {
    expect(flattenContent(live)).toEqual({ 'hero.title': 'Questions', 'faqs[0].q': 'A?', 'faqs[0].a': 'Yes.', 'faqs[1].q': 'B?', 'faqs[1].a': 'No.' });
    expect(flattenContent({ list: [] })).toEqual({ list: '(empty list)' });
  });
  test('nothing changed, nothing listed', () => {
    expect(contentChanges(live, JSON.parse(JSON.stringify(live)))).toEqual([]);
  });
  test('a changed leaf, a removed item and an added one are each listed', () => {
    const draft = { hero: { title: 'Answers' }, faqs: [{ q: 'A?', a: 'Yes.' }] };
    expect(contentChanges(live, draft)).toEqual([
      { path: 'hero.title', live: 'Questions', proposed: 'Answers' },
      { path: 'faqs[1].q', live: 'B?', proposed: undefined },
      { path: 'faqs[1].a', live: 'No.', proposed: undefined },
    ]);
    expect(contentChanges({ faqs: [] }, { faqs: [{ q: 'New?' }] })).toEqual([
      { path: 'faqs', live: '(empty list)', proposed: undefined },
      { path: 'faqs[0].q', live: undefined, proposed: 'New?' },
    ]);
  });
});
