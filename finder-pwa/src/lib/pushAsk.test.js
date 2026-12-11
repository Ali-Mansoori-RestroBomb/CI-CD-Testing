import { describe, it, expect, beforeEach } from 'vitest'
import {
  shouldShowPushAsk,
  recordPushAskSnoozed,
  recordPushAskNever,
  recordPushAskResolved,
  readPushAsk,
  __test,
} from './pushAsk'

const OK = { supported: true, permission: 'default', subscribed: false }

beforeEach(() => localStorage.clear())

describe('shouldShowPushAsk', () => {
  it('shows for a fresh, supported, untouched-permission client', () => {
    expect(shouldShowPushAsk(OK)).toBe(true)
  })

  it('never shows when push is unsupported', () => {
    expect(shouldShowPushAsk({ supported: false, permission: 'unsupported', subscribed: false })).toBe(false)
  })

  it('never shows once permission is decided (granted or denied — denial is permanent)', () => {
    expect(shouldShowPushAsk({ ...OK, permission: 'granted' })).toBe(false)
    expect(shouldShowPushAsk({ ...OK, permission: 'denied' })).toBe(false)
  })

  it('never shows when already subscribed', () => {
    expect(shouldShowPushAsk({ ...OK, subscribed: true })).toBe(false)
  })

  it('snooze suppresses for ~a day, then re-asks (no cap — keeps asking)', () => {
    const t0 = 1_000_000_000_000
    recordPushAskSnoozed(t0)
    expect(shouldShowPushAsk(OK, t0 + 1000)).toBe(false)                     // just snoozed
    expect(shouldShowPushAsk(OK, t0 + __test.COOLDOWN_MS - 1)).toBe(false)   // still cooling
    expect(shouldShowPushAsk(OK, t0 + __test.COOLDOWN_MS + 1)).toBe(true)    // ask again next day
    // and again the day after — no MAX cap
    recordPushAskSnoozed(t0 + __test.COOLDOWN_MS + 1)
    expect(shouldShowPushAsk(OK, t0 + 2 * __test.COOLDOWN_MS + 5)).toBe(true)
  })

  it('"don\'t ask again" stops it permanently', () => {
    recordPushAskNever()
    expect(readPushAsk().neverAgain).toBe(true)
    expect(shouldShowPushAsk(OK, 9_999_999_999_999)).toBe(false)
  })

  it('never shows again once resolved (push enabled)', () => {
    recordPushAskResolved()
    expect(readPushAsk().resolved).toBe(true)
    expect(shouldShowPushAsk(OK, 9_999_999_999_999)).toBe(false)
  })

  it('tolerates corrupt storage', () => {
    localStorage.setItem(__test.KEY, '{not json')
    expect(readPushAsk()).toEqual({ snoozedAt: 0 })
    expect(shouldShowPushAsk(OK)).toBe(true)
  })
})
