import { describe, it, expect } from 'vitest'
import { vibeOf, wrapLines, VIBE_GRADIENTS, render, toBlob } from './storyCard'

describe('storyCard helpers', () => {
  it('maps a tag to one of 5 vibes (default friends)', () => {
    expect(vibeOf('date night ✨')).toBe('date')
    expect(vibeOf('romantic dinner')).toBe('date')
    expect(vibeOf('family lunch')).toBe('family')
    expect(vibeOf('birthday celebration 🎉')).toBe('celebration')
    expect(vibeOf('solo coffee')).toBe('solo')
    expect(vibeOf('whatever else')).toBe('friends')
    expect(Object.keys(VIBE_GRADIENTS).sort()).toEqual(['celebration', 'date', 'family', 'friends', 'solo'])
  })

  it('wraps to <=2 lines', () => {
    expect(wrapLines('Bastian', 18).length).toBe(1)
    expect(wrapLines('A Very Long Restaurant Name That Keeps Going', 18).length).toBeLessThanOrEqual(2)
  })

  it('exports render and toBlob as functions', () => {
    expect(typeof render).toBe('function')
    expect(typeof toBlob).toBe('function')
  })
})
