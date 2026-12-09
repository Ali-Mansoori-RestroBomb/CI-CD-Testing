import { describe, it, expect } from 'vitest'
import { fallbackChips, isClarifyingQuestion, normalizeChip } from './chatChips.js'

describe('fallbackChips', () => {
  it('returns area chips for an area/location question', () => {
    const c = fallbackChips('Which area are you in?')
    expect(c.map((x) => x.value)).toContain('Bandra')
    // "near me" sends the clean value; label is also clean (no emoji).
    const nearMe = c.find((x) => x.value === 'near me')
    expect(nearMe).toBeTruthy()
    expect(nearMe.label).toContain('near me')
  })

  it('returns area chips for "where" / neighbourhood phrasings', () => {
    expect(fallbackChips('Where would you like to eat?').map((x) => x.value)).toContain('Bandra')
    expect(fallbackChips('Which neighbourhood?').map((x) => x.value)).toContain('Andheri')
  })

  it('returns food chips for a kind-of-food narrowing question', () => {
    const c = fallbackChips('Are you craving something savory or sweet?')
    const vals = c.map((x) => x.value)
    expect(vals).toContain('pizza')
    expect(vals).toContain('dessert')
    // Labels are clean strings; values are the same.
    expect(c.find((x) => x.value === 'pizza').label).toContain('pizza')
  })

  it('returns food chips for "what kind" questions', () => {
    expect(fallbackChips('What kind of food are you in the mood for?').map((x) => x.value)).toContain('pasta')
  })

  it('returns generic chips for any other question', () => {
    const c = fallbackChips('Should I lock that in?')
    expect(c.map((x) => x.value)).toContain('surprise me')
    expect(c.map((x) => x.value)).toContain('show me options')
  })

  it('returns nothing for empty text', () => {
    expect(fallbackChips('')).toEqual([])
    expect(fallbackChips(null)).toEqual([])
  })
})

describe('isClarifyingQuestion', () => {
  it('is true when text ends with a question mark and not streaming', () => {
    expect(isClarifyingQuestion('Which area?')).toBe(true)
    expect(isClarifyingQuestion('  Which area?  ')).toBe(true)
  })
  it('is false while streaming (turn not finished)', () => {
    expect(isClarifyingQuestion('Which area?', { streaming: true })).toBe(false)
  })
  it('is false for a statement', () => {
    expect(isClarifyingQuestion('Here is a great spot.')).toBe(false)
    expect(isClarifyingQuestion('')).toBe(false)
  })
})

describe('normalizeChip', () => {
  it('passes through a {label,value} object', () => {
    expect(normalizeChip({ label: 'pizza', value: 'pizza' })).toEqual({ label: 'pizza', value: 'pizza' })
  })
  it('wraps a plain string into label=value', () => {
    expect(normalizeChip('cheaper')).toEqual({ label: 'cheaper', value: 'cheaper' })
  })
})
