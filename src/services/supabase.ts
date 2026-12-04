// @ts-nocheck
// ============================================================================
// SUPABASE CLIENT — the ONLY client in the app (one auth session, one source)
// ----------------------------------------------------------------------------
// LIVE  = VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are set → real database.
//         Any failed read or write is shown to the user. Nothing is ever
//         "saved" into browser memory instead.
// DEMO  = VITE_DEMO_MODE=true, or opened as a local file → sample data in
//         memory, for training and previews only.
// If neither is true the app shows a "not configured" screen.
// ============================================================================
import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL || ''
const key = import.meta.env.VITE_SUPABASE_ANON_KEY || ''

export const isSupabaseConfigured = !!(url && key)
export const LIVE = isSupabaseConfigured
export const DEMO = !LIVE && (import.meta.env.VITE_DEMO_MODE === 'true' || (typeof window !== 'undefined' && window.location?.protocol === 'file:'))
export const NOT_CONFIGURED = !LIVE && !DEMO

// Remember the last error message the database returned, so the screen can
// show the real reason ("Price is below the owner floor…") not "failed".
let lastDbError = ''
export function takeLastDbError() { const m = lastDbError; lastDbError = ''; return m }

async function trackingFetch(input, init) {
  try {
    const res = await fetch(input, init)
    if (!res.ok) {
      try {
        const j = await res.clone().json()
        lastDbError = j.message || j.msg || j.error_description || j.error || res.statusText
      } catch { lastDbError = res.statusText || `HTTP ${res.status}` }
    }
    return res
  } catch (e) {
    lastDbError = 'No internet connection — nothing was saved. Try again when you are back online.'
    throw e
  }
}

export const supabase = LIVE
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }, global: { fetch: trackingFetch } })
  : null

// Turn database wording into plain words for staff
export function friendlyError(msg = '') {
  const m = String(msg || '')
  if (/row-level security|permission denied|42501/i.test(m)) return 'You do not have permission to do this. Ask the owner if you need access.'
  if (/JWT expired|invalid JWT|refresh token/i.test(m)) return 'Your session has expired. Please sign in again.'
  if (/Failed to fetch|NetworkError|No internet/i.test(m)) return 'No internet connection — nothing was saved. Try again when you are back online.'
  if (/duplicate key/i.test(m)) return 'This record already exists.'
  if (/multiple \(or no\) rows|contains 0 rows/i.test(m)) return 'You do not have permission to change this record, or it no longer exists.'
  return m.replace(/^ERROR:\s*/, '')
}

// Throw a readable error for a failed live write
export function failLive(label = 'record') {
  const raw = takeLastDbError()
  throw new Error(friendlyError(raw) || `Could not save the ${label}. Please try again.`)
}

// Report a failed live read without crashing the screen
export function reportReadError(label, err) {
  const msg = friendlyError(err?.message || takeLastDbError() || 'Could not load data')
  console.warn(`[db] ${label}:`, msg)
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('db-error', { detail: `Could not load ${label.replace(/^get/, '').toLowerCase()}: ${msg}` }))
}
