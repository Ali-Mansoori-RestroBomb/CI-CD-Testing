import { useMemo } from 'react'
import { useDeviceId } from './useDeviceId'

const BASE = import.meta.env.VITE_FINDER_API || ''  // empty = same origin (Node proxy)

export function useFinderAPI() {
  const deviceId = useDeviceId()
  return useMemo(() => {
    const baseHeaders = {
      'Content-Type': 'application/json',
      'X-Finder-Device-Id': deviceId
    }
    async function request(method, path, body) {
      const res = await fetch(`${BASE}/finder${path}`, {
        method,
        headers: baseHeaders,
        body: body ? JSON.stringify(body) : undefined
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`)
      return data
    }
    return {
      get: (p) => request('GET', p),
      post: (p, body) => request('POST', p, body)
    }
  }, [deviceId])
}
