import { useMemo } from 'react'
import { useDeviceId } from './useDeviceId'
import { supabase, isSupabaseConfigured } from '../lib/supabase'

const BASE = import.meta.env.VITE_FINDER_API || ''  // empty = same origin (Node proxy)

export function useFinderAPI() {
  const deviceId = useDeviceId()
  return useMemo(() => {
    async function request(method, path, body) {
      const headers = {
        'Content-Type': 'application/json',
        'X-Finder-Device-Id': deviceId,
      }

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
