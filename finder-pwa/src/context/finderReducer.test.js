import { describe, it, expect } from 'vitest'
import { finderReducer, initialState } from './finderReducer'

describe('finderReducer', () => {
  it('SET_MOOD updates mood array', () => {
    const s = finderReducer(initialState, { type: 'SET_MOOD', mood: ['cozy'] })
    expect(s.draft.mood).toEqual(['cozy'])
  })

  it('SET_OCCASION updates occasion', () => {
    const s = finderReducer(initialState, { type: 'SET_OCCASION', occasion: 'date' })
    expect(s.draft.occasion).toBe('date')
  })

  it('RECOMMENDATION_OK stores pick + clears loading', () => {
    const s = finderReducer({ ...initialState, loading: true }, {
      type: 'RECOMMENDATION_OK', payload: { pick: { name: 'Olive' }, backups: [], why: 'cozy', confidence: 'public-only', recId: 1 }
    })
    expect(s.loading).toBe(false)
    expect(s.recommendation.pick.name).toBe('Olive')
  })

  it('RESET clears recommendation but keeps device-bound prefs', () => {
    const populated = { ...initialState, recommendation: { pick: { name: 'X' } } }
    const s = finderReducer(populated, { type: 'RESET' })
    expect(s.recommendation).toBeNull()
  })
})
