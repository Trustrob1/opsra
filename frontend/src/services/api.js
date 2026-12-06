/**
 * api.js — Central Axios instance with JWT refresh interceptor
 *
 * SECURITY (Technical Spec §11.1 + 9E-H):
 *   - All API calls must go through this instance.
 *   - On 401: silently renew via POST /api/v1/auth/refresh (stored refresh
 *     token, AUTH-SESSION-1), update Zustand, retry once.
 *   - If refresh fails: clear Zustand auth state → LoginScreen renders.
 *   - Token read from Zustand at call time (Zustand mirrors it to storage).
 *
 * Usage:
 *   import api from './api'
 *   const res = await api.get('/api/v1/leads')
 *   const res = await api.post('/api/v1/leads', payload)
 *
 * Note: The Authorization header is injected per-request by the request
 * interceptor so it always reflects the latest token in Zustand, even after
 * a silent refresh mid-session.
 */
import axios from 'axios'
import { createClient } from '@supabase/supabase-js'

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

// ── Supabase client (auth only — for session refresh) ──────────────────────
// Uses the same env vars as the rest of the app.
export const _supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
)

// ── Axios instance ───────────────────────────────────────────────────────────
const api = axios.create({ baseURL: BASE })

// ── DB-INDEX-2: fewer repeat calls ───────────────────────────────────────────
// Every data call is an HTTPS round trip (~100-400 ms) and a screen opens with many of them, so:
//  1. identical GETs that are already in flight share ONE request (two cards asking for the same thing);
//  2. a short list of read-only, rarely-changing GETs is reused for 20 s (switching tabs/screens no longer re-fetches);
//  3. any successful write (POST/PUT/PATCH/DELETE) empties the reuse list, so people see their own changes at once.
// Polled endpoints (pending, notifications, guest-orders, ...) are never reused: they must show fresh data.
const _REUSE_MS = 20_000
const _REUSABLE = [
  /\/api\/v1\/billing\/plan$/, /\/api\/v1\/onboarding\/checklist$/, /\/api\/v1\/platform\/status$/,
  /\/api\/v1\/admin\/pipeline-stages$/, /\/api\/v1\/webchat\/settings$/, /\/api\/v1\/briefing$/,
  /\/api\/v1\/hospitality\/overview$/, /\/api\/v1\/hospitality\/properties$/,
  /\/api\/v1\/hospitality\/properties\/[^/]+\/(dashboard|board|sections|tables|units|unit-types|settings|media|branding|hotel-info|services)$/,
]
const _reuse = new Map()      // key -> { at, response }
const _inflight = new Map()   // key -> Promise<response>
const _copy = (r) => ({ ...r, data: typeof structuredClone === 'function' && r.data !== undefined ? structuredClone(r.data) : r.data })
const _baseAdapter = axios.getAdapter(api.defaults.adapter)
api.defaults.adapter = async (config) => {
  const method = String(config.method || 'get').toLowerCase()
  if (method !== 'get') {
    const res = await _baseAdapter(config)
    _reuse.clear()
    return res
  }
  const path = String(config.url || '').split('?')[0]
  const key = `${config.baseURL || ''}${config.url}|${JSON.stringify(config.params || {})}|${config.headers?.Authorization ?? config.headers?.get?.('Authorization') ?? ''}`
  const reusable = _REUSABLE.some((re) => re.test(path))
  if (reusable) {
    const hit = _reuse.get(key)
    if (hit && Date.now() - hit.at < _REUSE_MS) return _copy(hit.response)
  }
  if (_inflight.has(key)) return _copy(await _inflight.get(key))
  const p = _baseAdapter(config)
  _inflight.set(key, p)
  try {
    const res = await p
    if (reusable) _reuse.set(key, { at: Date.now(), response: res })
    return _copy(res)
  } finally {
    _inflight.delete(key)
  }
}

// ── Request interceptor — inject current token ───────────────────────────────
api.interceptors.request.use(async (config) => {
  // Lazy import to avoid circular dependency at module load time
  const { default: useAuthStore } = await import('../store/authStore')
  const token = useAuthStore.getState().getToken()
  if (token) {
    config.headers = config.headers ?? {}
    config.headers['Authorization'] = `Bearer ${token}`
  }
  return config
})

// ── Response interceptor — silent JWT refresh on 401 ────────────────────────
let _refreshing = false
let _refreshQueue = [] // requests waiting on refresh

const _processQueue = (error, token = null) => {
  _refreshQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error)
    else resolve(token)
  })
  _refreshQueue = []
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config

    // Only attempt refresh on 401 and only once per request
    if (error?.response?.status !== 401 || original._retried) {
      return Promise.reject(error)
    }

    // This request went out with a token that has since been renewed (a refresh finished while it was in
    // flight). Just resend it with the current token: a second refresh here is what signed people out.
    if (!original._staleRetried) {
      const { default: useAuthStore } = await import('../store/authStore')
      const current = useAuthStore.getState().getToken()
      const sent = String(original.headers?.Authorization ?? original.headers?.get?.('Authorization') ?? '').replace(/^Bearer\s+/i, '')
      if (current && sent && current !== sent) {
        original._staleRetried = true
        original.headers['Authorization'] = `Bearer ${current}`
        return api(original)
      }
    }

    if (_refreshing) {
      // Another refresh is already in progress — queue this request
      return new Promise((resolve, reject) => {
        _refreshQueue.push({ resolve, reject })
      }).then((token) => {
        original.headers['Authorization'] = `Bearer ${token}`
        return api(original)
      }).catch((err) => Promise.reject(err))
    }

    original._retried = true
    _refreshing = true

    try {
      // Lazy import to avoid circular dependency
      const { default: useAuthStore } = await import('../store/authStore')
      const st = useAuthStore.getState()

      // Another tab may already have renewed the session — use its token.
      const before = st.token
      const synced = st.syncFromStorage()
      let newToken = synced
      if (!synced) throw new Error('Signed out in another tab')

      if (synced === before) {
        // AUTH-SESSION-1: renew through the backend with the stored refresh
        // token. Refresh tokens rotate, so save the new one.
        const refresh = st.getRefreshToken()
        if (!refresh) throw new Error('No refresh token')
        const res = await axios.post(`${BASE}/api/v1/auth/refresh`, { refresh_token: refresh })
        const d = res?.data?.data
        if (!res?.data?.success || !d?.access_token) {
          throw new Error('Refresh returned no token')
        }
        newToken = d.access_token
        useAuthStore.getState().setAuth(
          newToken, useAuthStore.getState().user, d.refresh_token ?? refresh,
        )
      }

      _processQueue(null, newToken)
      original.headers['Authorization'] = `Bearer ${newToken}`
      return api(original)

    } catch (refreshErr) {
      _processQueue(refreshErr)

      // Refresh failed — clear auth and force re-login
      const { default: useAuthStore } = await import('../store/authStore')
      useAuthStore.getState().clearAuth()

      return Promise.reject(refreshErr)

    } finally {
      _refreshing = false
    }
  },
)

export default api

/**
 * Convenience header helper for service files that still use axios directly.
 * Keeps the same _h() pattern used across all service files (Pattern 50).
 *
 * Usage (in service files):
 *   import { _h } from './api'
 *   const r = await axios.get(`${BASE}/api/v1/...`, { headers: _h() })
 *
 * Prefer using `api` directly for new code — this is a bridge for existing files.
 */
export function _h() {
  try {
    const { default: useAuthStore } = require('../store/authStore')
    const token = useAuthStore.getState().getToken()
    return token ? { Authorization: `Bearer ${token}` } : {}
  } catch {
    return {}
  }
}

export { BASE }
