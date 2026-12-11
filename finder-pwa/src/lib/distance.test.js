import { describe, it, expect } from 'vitest'
import { formatDistance } from './distance'

describe('formatDistance', () => {
  it('returns null for missing / invalid input', () => {
    expect(formatDistance(null)).toBeNull()
    expect(formatDistance(undefined)).toBeNull()
    expect(formatDistance(NaN)).toBeNull()
    expect(formatDistance(Infinity)).toBeNull()
    expect(formatDistance(-1)).toBeNull()
    expect(formatDistance('1.2')).toBeNull()
  })

  it('collapses sub-50m to "right nearby"', () => {
    expect(formatDistance(0)).toBe('right nearby')
    expect(formatDistance(0.04)).toBe('right nearby')
  })

  it('shows metres + a walk estimate under 1 km', () => {
    expect(formatDistance(0.35)).toBe('350 m away · ~4 min walk')
    // Walk estimate floors at 1 min so it never reads "~0 min walk".
    expect(formatDistance(0.06)).toBe('60 m away · ~1 min walk')
  })

  it('shows km + a walk estimate from 1 to 1.5 km', () => {
    expect(formatDistance(1.2)).toBe('1.2 km away · ~14 min walk')
    expect(formatDistance(1.5)).toBe('1.5 km away · ~18 min walk')
  })

  it('drops the walk estimate beyond 1.5 km', () => {
    expect(formatDistance(2.4)).toBe('2.4 km away')
    expect(formatDistance(8)).toBe('8.0 km away')
  })
})
