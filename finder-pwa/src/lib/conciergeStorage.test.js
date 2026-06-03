import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { loadConversation, saveConversation, clearConversation } from './conciergeStorage.js'

beforeEach(() => { localStorage.clear() })
afterEach(() => { vi.restoreAllMocks() })

describe('conciergeStorage', () => {
  it('save → load round-trips messages (text + card turns)', () => {
    const msgs = [
      { role: 'assistant', content: 'Hey — what are you in the mood for?' },
      { role: 'user', content: 'best biryani' },
      { role: 'assistant', card: { recId: 1, pick: { slug: 'rasile', name: 'Rasile' } } },
      { role: 'assistant', content: 'Rasile is your spot.' },
    ]
    saveConversation(msgs)
    expect(loadConversation()).toEqual(msgs)
  })

  it('returns null when nothing is saved', () => {
    expect(loadConversation()).toBe(null)
  })

  it('clearConversation empties the saved conversation', () => {
    saveConversation([{ role: 'user', content: 'hi' }])
    expect(loadConversation()).not.toBe(null)
    clearConversation()
    expect(loadConversation()).toBe(null)
  })

  it('caps to the last ~20 turns (drops oldest)', () => {
    // 30 user turns; only the last 20 should survive.
    const msgs = Array.from({ length: 30 }, (_, i) => ({ role: 'user', content: `q${i}` }))
    saveConversation(msgs)
    const out = loadConversation()
    expect(out).toHaveLength(20)
    expect(out[0].content).toBe('q10')          // oldest 10 dropped
    expect(out[19].content).toBe('q29')         // newest kept
  })

  it('drops oldest entries (cards first) when over the size budget', () => {
    // A huge card rec blob forces the byte-budget path; the bulky card should be
    // evicted before the small text turns.
    const huge = 'x'.repeat(60 * 1024)
    const msgs = [
      { role: 'assistant', card: { recId: 1, pick: { slug: 'big', name: 'Big', blob: huge } } },
      { role: 'user', content: 'still here' },
      { role: 'assistant', content: 'kept' },
    ]
    saveConversation(msgs)
    const out = loadConversation()
    expect(out).not.toBe(null)
    // The oversized card is gone; the small text turns remain.
    expect(out.some(m => m.card)).toBe(false)
    expect(out.some(m => m.content === 'still here')).toBe(true)
  })

  it('does not crash when localStorage.setItem throws (quota / private mode)', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(() => saveConversation([{ role: 'user', content: 'hi' }])).not.toThrow()
    spy.mockRestore()
  })

  it('returns null for malformed / non-array stored JSON', () => {
    localStorage.setItem('finder_concierge_chat', '{"not":"an array"}')
    expect(loadConversation()).toBe(null)
    localStorage.setItem('finder_concierge_chat', 'not json at all')
    expect(loadConversation()).toBe(null)
  })

  it('saving an empty conversation clears storage', () => {
    saveConversation([{ role: 'user', content: 'hi' }])
    saveConversation([])
    expect(loadConversation()).toBe(null)
  })
})
