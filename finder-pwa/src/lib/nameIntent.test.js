import { describe, it, expect } from 'vitest'
import { isLikelyNameLookup } from './nameIntent'
const sug = { name: 'Bastian', slug: 'bastian-bandra' }
describe('isLikelyNameLookup', () => {
  it('routes a bare name with a strong match', () => {
    expect(isLikelyNameLookup('bastian', sug)).toBe(true)
    expect(isLikelyNameLookup('Bastian', sug)).toBe(true)
    expect(isLikelyNameLookup('  bastian  ', sug)).toBe(true)
  })
  it('does NOT hijack discovery queries', () => {
    expect(isLikelyNameLookup('best romantic place in bandra', sug)).toBe(false)
    expect(isLikelyNameLookup('cheap dinner near me', { name: 'Cheap Eats', slug: 'x' })).toBe(false)
    expect(isLikelyNameLookup('where should i eat tonight', sug)).toBe(false)
    expect(isLikelyNameLookup('good biryani in andheri', { name: 'Biryani House', slug: 'y' })).toBe(false)
  })
  it('needs a strong top match', () => {
    expect(isLikelyNameLookup('bastian', null)).toBe(false)
    expect(isLikelyNameLookup('totally different text', sug)).toBe(false)
  })
  it('rejects long/wordy queries even without intent words', () => {
    expect(isLikelyNameLookup('the very long restaurant name that goes on', sug)).toBe(false)
  })
})
