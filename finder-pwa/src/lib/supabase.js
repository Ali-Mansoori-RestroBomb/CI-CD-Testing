// Singleton Supabase client for finder-pwa.
// Auth (Google + Apple OAuth) is handled via Supabase Auth — Phase 6.
// See docs/finder/PHASE_6_OAUTH_SETUP.md for the operator runbook.
//
// The client is null when env vars are not set so the app stays usable in
// dev without credentials. Every auth call-site must check isSupabaseConfigured
// before using the client.

import { createClient } from '@supabase/supabase-js'

const url  = import.meta.env.VITE_SUPABASE_URL
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isSupabaseConfigured = Boolean(url && anon)

export const supabase = isSupabaseConfigured
  ? createClient(url, anon, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null

if (!isSupabaseConfigured && import.meta.env.DEV) {
  // eslint-disable-next-line no-console
  console.warn('[supabase] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set — auth disabled. See docs/finder/PHASE_6_OAUTH_SETUP.md')
}
