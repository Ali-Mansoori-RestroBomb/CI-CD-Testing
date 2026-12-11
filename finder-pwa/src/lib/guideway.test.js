import { describe, it, expect, beforeEach } from 'vitest'
import { nextTip, seenAll, resetTips, TIPS } from './guideway'

describe('guideway — one-time contextual tips', () => {
  beforeEach(() => resetTips())

  it('returns each tip exactly once', () => {
    expect(nextTip('first_rail')).toBe(TIPS.first_rail)
    expect(nextTip('first_rail')).toBeNull()
  })

  it('unknown key returns null without persisting anything', () => {
    expect(nextTip('nope')).toBeNull()
  })

  it('seenAll flips only after every tip fired', () => {
    expect(seenAll()).toBe(false)
    Object.keys(TIPS).forEach((k) => nextTip(k))
    expect(seenAll()).toBe(true)
  })
})
