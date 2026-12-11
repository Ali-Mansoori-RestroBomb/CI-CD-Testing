// useFinderAuth — thin wrapper around Supabase Auth for finder-pwa.
//
// Returns:
//   user     — { id, email, name, avatarUrl } or null when not signed in
//   loading  — true until the first getSession() check resolves
//   signInWithGoogle / signInWithApple — trigger OAuth redirect
//   signOut  — clears the session
//
// When Supabase is not configured (dev without .env) all methods are no-ops
// and user stays null.

import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabase'

function userFromSession(session) {
  if (!session?.user) return null
  const meta = session.user.user_metadata || {}
  return {
    id:        session.user.id,
    email:     session.user.email,
    name:      meta.full_name || meta.name || null,
    avatarUrl: meta.picture   || meta.avatar_url || null,
  }
}

function redirectTo() {
  return `${window.location.origin}/auth/callback`
}

export function useFinderAuth() {
  const [user,    setUser]    = useState(null)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true

    if (!isSupabaseConfigured) {
      setLoading(false)
      return
    }

    // Seed from the current session once.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!mounted.current) return
      setUser(userFromSession(session))
      setLoading(false)
    })

    // Keep in sync with any tab-level auth changes.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted.current) return
      setUser(userFromSession(session))
    })

    return () => {
      mounted.current = false
      subscription.unsubscribe()
    }
  }, [])

  const signInWithGoogle = useMemo(() => async () => {
    if (!isSupabaseConfigured) return
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options:  { redirectTo: redirectTo() },
    })
  }, [])

  const signInWithApple = useMemo(() => async () => {
    if (!isSupabaseConfigured) return
    await supabase.auth.signInWithOAuth({
      provider: 'apple',
      options:  { redirectTo: redirectTo() },
    })
  }, [])

  const signOut = useMemo(() => async () => {
    if (!isSupabaseConfigured) return
    await supabase.auth.signOut()
  }, [])

  return useMemo(
    () => ({ user, loading, signInWithGoogle, signInWithApple, signOut }),
    [user, loading, signInWithGoogle, signInWithApple, signOut],
  )
}
