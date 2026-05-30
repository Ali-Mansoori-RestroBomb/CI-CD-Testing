import { describe, it, expect } from 'vitest'
import { buildCardActions } from './cardActions'

describe('buildCardActions', () => {
  it('builds call/directions/zomato from bookingUrls and hides null fields', () => {
    const acts = buildCardActions({
      tel: 'tel:0123', directions: 'https://maps', zomato_search: 'https://zomato',
    })
    expect(acts.map(a => a.key)).toEqual(['call', 'dir', 'zomato'])
    expect(acts.find(a => a.key === 'zomato').href).toBe('https://zomato')
  })
  it('prefers direct zomato over search, falls back to google_maps for directions', () => {
    const acts = buildCardActions({ google_maps: 'https://gmap', zomato: 'https://z-direct' })
    expect(acts.find(a => a.key === 'dir').href).toBe('https://gmap')
    expect(acts.find(a => a.key === 'zomato').href).toBe('https://z-direct')
  })
  it('returns [] for empty bookingUrls', () => {
    expect(buildCardActions()).toEqual([])
    expect(buildCardActions({})).toEqual([])
  })
})
