// useScore — fetch the current score from /finder/score, cache locally,
// refetch on demand (after a tag/share writes).

import { useState, useEffect, useCallback } from 'react'
import { useFinderAPI } from './useFinderAPI'
import { finderStorage } from '../storage/finderStorage'

const empty = { score: 0, tagCount: 0, shareCount: 0, returnCount: 0 }

export function useScore() {
  const api = useFinderAPI()
  const [state, setState] = useState(() => ({ ...empty, score: finderStorage.getScore() }))

  const refresh = useCallback(async () => {
    try {
      const data = await api.get('/score')
      setState(data)
      if (typeof data.score === 'number') finderStorage.setScore(data.score)
    } catch {
      // silent — keep cached value
    }
  }, [api])

  useEffect(() => { refresh() }, [refresh])

  return { ...state, refresh, setLocal: setState }
}
