import { useMemo } from 'react'
import { useDeviceId } from './useDeviceId'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { aiConsentGranted } from '../lib/consent'

const BASE = import.meta.env.VITE_FINDER_API || ''  // empty = same origin (Node proxy)

export function useFinderAPI() {
  const deviceId = useDeviceId()
  return useMemo(() => {
    async function request(method, path, body) {
      const headers = {
        'Content-Type': 'application/json',
        'X-Finder-Device-Id': deviceId,
      }
      // DPDP §6 — signal the brain to skip LLM parsing when the user has not
      // granted ai consent. The brain can honour X-Finder-No-LLM: 1 to use the
      // deterministic rules-only parser instead of Haiku. Brain-side wiring is a
      // noted follow-up; the header is sent now so it is forward-compatible.
      if (!aiConsentGranted()) headers['X-Finder-No-LLM'] = '1'

      // Attach the Supabase access token when a session exists.
      // Anonymous calls simply omit the Authorization header.
      if (isSupabaseConfigured) {
        const { data } = await supabase.auth.getSession()
        const token = data?.session?.access_token
        if (token) headers['Authorization'] = `Bearer ${token}`
      }

      const res = await fetch(`${BASE}/finder${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`)
      return data
    }
    return {
      get: (p) => request('GET', p),
      post: (p, body) => request('POST', p, body),
    }
  }, [deviceId])
}
