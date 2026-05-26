// useRecommend — central place to fire /finder/recommend.
// Used by SearchBar submit, QuickPrompts taps, the structured FinderRoute,
// and the shuffle/refine deck. Writes result into FinderSessionContext.

import { useCallback } from 'react'
import { useFinderAPI } from './useFinderAPI'
import { useFinderSession } from '../context/FinderSessionContext'

export function useRecommend() {
  const api = useFinderAPI()
  const { state, dispatch } = useFinderSession()

  const recommend = useCallback(
    async (rawQuery, contextOverride) => {
      const q = (rawQuery || '').trim()
      if (!q) return null
      dispatch({ type: 'RECOMMEND_START' })
      dispatch({ type: 'SET_RAW_QUERY', value: q })
      try {
        const data = await api.post('/recommend', {
          rawQuery: q,
          context: contextOverride || { area: state.draft.area || undefined },
        })
        dispatch({ type: 'RECOMMENDATION_OK', payload: data })
        return data
      } catch (e) {
        dispatch({ type: 'RECOMMENDATION_ERR', error: e.message })
        return null
      }
    },
    [api, dispatch, state.draft.area]
  )

  return { recommend, loading: state.loading, error: state.error, recommendation: state.recommendation }
}
