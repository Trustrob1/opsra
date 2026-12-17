/**
 * frontend/src/utils/screenCache.js
 * DASH-SPEED-1 - the last figures a screen showed, so it can draw them at once on refresh while fresh ones load.
 * Always per user, never older than a day, and wiped on sign out (authStore calls clearScreenCache).
 */
import useAuthStore from '../store/authStore'

const PREFIX = 'opsra_screen:'
const MAX_AGE_MS = 24 * 60 * 60 * 1000
// Contact details, ID numbers and notes are never kept in the browser; they arrive with the fresh load.
const PRIVATE = new Set(['guest_id_number', 'guest_id_type', 'guest_phone', 'guest_email', 'customer_phone', 'customer_email', 'customer_address', 'address', 'phone', 'email', 'notes', 'id_number'])
const store = () => (useAuthStore.getState().getKeep() ? localStorage : sessionStorage)
const keyFor = (name) => {
  const u = useAuthStore.getState().user
  return u?.id ? `${PREFIX}${u.org_id || ''}:${u.id}:${name}` : null
}

export function readScreen(name) {
  try {
    const k = keyFor(name)
    const p = k && JSON.parse(store().getItem(k) || 'null')
    return p && Date.now() - p.at < MAX_AGE_MS ? p.data : null
  } catch { return null }
}

export function writeScreen(name, data) {
  try {
    const k = keyFor(name)
    if (!k) return
    const s = store()
    for (const old of Object.keys(s).filter((x) => x.startsWith(PREFIX))) {      // drop what has gone stale
      try { if (!(Date.now() - JSON.parse(s.getItem(old)).at < MAX_AGE_MS)) s.removeItem(old) } catch { s.removeItem(old) }
    }
    s.setItem(k, JSON.stringify({ at: Date.now(), data }, (key, v) => (name !== 'hotel-home' && PRIVATE.has(key) ? undefined : v)))
  } catch { /* storage full or blocked: the screen just loads normally */ }
}

// SCREEN-SPEED-2: for private screens (pay, account balances, customer chats). Kept in memory only, so it is instant when
// switching modules and gone on refresh, on closing the tab and on sign out. Nothing is written to the computer.
const memory = new Map()
useAuthStore.subscribe((s) => { if (!s.token) memory.clear() })
export function readMemory(name) {
  const k = keyFor(name)
  const p = k && memory.get(k)
  return p && Date.now() - p.at < MAX_AGE_MS ? p.data : null
}
export function writeMemory(name, data) {
  const k = keyFor(name)
  if (k) memory.set(k, { at: Date.now(), data })
}
