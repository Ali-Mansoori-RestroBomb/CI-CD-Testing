export const initialState = {
  draft: {
    mood: [],
    occasion: null,
    budget: 'mid',
    area: null,
    rawQuery: ''
  },
  loading: false,
  error: null,
  recommendation: null,
  score: 0
}

export function finderReducer(s, action) {
  switch (action.type) {
    case 'SET_MOOD':       return { ...s, draft: { ...s.draft, mood: action.mood } }
    case 'SET_OCCASION':   return { ...s, draft: { ...s.draft, occasion: action.occasion } }
    case 'SET_BUDGET':     return { ...s, draft: { ...s.draft, budget: action.budget } }
    case 'SET_AREA':       return { ...s, draft: { ...s.draft, area: action.area } }
    case 'SET_RAW_QUERY':  return { ...s, draft: { ...s.draft, rawQuery: action.value } }
    case 'RECOMMEND_START':return { ...s, loading: true, error: null }
    case 'RECOMMENDATION_OK': return { ...s, loading: false, recommendation: action.payload }
    case 'RECOMMENDATION_ERR': return { ...s, loading: false, error: action.error }
    case 'SET_SCORE':      return { ...s, score: action.value }
    case 'RESET':          return { ...initialState, score: s.score }
    default:               return s
  }
}
