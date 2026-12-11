import { describe, it, expect, beforeEach } from 'vitest'
import { finderStorage } from './finderStorage'
describe('viewerId', () => {
  beforeEach(() => localStorage.clear())
  it('persists within the window and is stable across calls', () => {
    const a = finderStorage.getViewerId()
    expect(a).toBeTruthy()
    expect(finderStorage.getViewerId()).toBe(a)
  })
  it('rotates when the stored id is older than 30 days', () => {
    finderStorage.getViewerId()
    const raw = JSON.parse(localStorage.getItem('finder_viewer_id'))
    raw.at = Date.now() - 31 * 864e5
    localStorage.setItem('finder_viewer_id', JSON.stringify(raw))
    const b = finderStorage.getViewerId()
    expect(b).not.toBe(raw.id)
  })
})
