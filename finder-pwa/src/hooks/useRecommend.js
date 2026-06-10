// useRecommend — central place to fire /finder/recommend.
// Used by SearchBar submit, QuickPrompts taps, the structured FinderRoute,
// and the shuffle/refine deck. Writes result into FinderSessionContext.

import { useCallback } from 'react'
import { useFinderAPI } from './useFinderAPI'
import { useFinderSession } from '../context/FinderSessionContext'
import { finderStorage } from '../storage/finderStorage'
import { track, trackImpressions } from '../lib/track'

export function useRecommend() {
  const api = useFinderAPI()
  const { state, dispatch } = useFinderSession()

  const recommend = useCallback(
    async (rawQuery, contextOverride) => {
      const q = (rawQuery || '').trim()
      if (!q) return null
      dispatch({ type: 'RECOMMEND_START' })
      dispatch({ type: 'SET_RAW_QUERY', value: q })
      track('search_submitted', { query: q, area: state.draft.area || undefined })
      try {
        const plate = finderStorage.getPlate()
        const data = await api.post('/recommend', {
          rawQuery: q,
          context: contextOverride || { area: state.draft.area || undefined },
          // A3.1 — lets the backend merge follow-up refinements with the
          // previous query in this tab's conversation.
          sessionId: finderStorage.getSessionId(),
          ...(plate?.dietary?.length ? { dietary: plate.dietary } : {}),
          ...(plate?.avoidAllergens?.length ? { avoidAllergens: plate.avoidAllergens } : {}),
        })
        const pick = data?.pick
        track(pick ? 'recommend_shown' : 'no_match', {
          query: q,
          area: pick?.area || state.draft.area || undefined,   // query_struct stripped from response (EXPOSURE-1)
          restaurantId: pick?.slug || undefined,
          cuisines: pick?.cuisines || undefined,
          confidence: data?.confidence,
          relaxed: data?.relaxed?.length || 0,
        })
        if (pick) trackImpressions(data, 'find')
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
