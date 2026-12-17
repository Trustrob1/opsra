/**
 * frontend/src/utils/screenCache.js
 * DASH-SPEED-1 - the last figures a screen showed, so it can draw them at once on refresh while fresh ones load.
 * Always per user, never older than a day, and wiped on sign out (authStore calls clearScreenCache).
 */
import useAuthStore from '../store/authStore'

const PREFIX = 'opsra_screen:'
const MAX_AGE_MS = 24 * 60 * 60 * 1000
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
    if (k) store().setItem(k, JSON.stringify({ at: Date.now(), data }))
  } catch { /* storage full or blocked: the screen just loads normally */ }
}
