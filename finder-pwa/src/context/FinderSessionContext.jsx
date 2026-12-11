import { createContext, useContext, useReducer } from 'react'
import { finderReducer, initialState } from './finderReducer'

const Ctx = createContext(null)

export function FinderSessionProvider({ children }) {
  const [state, dispatch] = useReducer(finderReducer, initialState)
  return <Ctx.Provider value={{ state, dispatch }}>{children}</Ctx.Provider>
}

export function useFinderSession() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useFinderSession must be inside FinderSessionProvider')
  return v
}
