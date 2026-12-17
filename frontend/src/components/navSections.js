import { useEffect, useRef, useSyncExternalStore } from 'react'

// NAV-3: a screen tells the main sidebar what its sections are, and the sidebar shows them under that module.
//   <NavSections groups={[{ label, items: [{ key, label, icon, n, show, locked }] }]} value={tab} onChange={setTab} />
const stack = new Map()
const listeners = new Set()
let current = null
const emit = () => {
  current = null
  for (const v of stack.values()) current = v
  listeners.forEach((l) => l())
}
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l) }

export function NavSections({ groups, value, onChange }) {
  const owner = useRef(null)
  if (!owner.current) owner.current = {}
  const cb = useRef(onChange)
  useEffect(() => { cb.current = onChange })
  const shown = groups
    .map((g) => ({ label: g.label || '', items: g.items.filter((i) => i && i.show !== false) }))
    .filter((g) => g.items.length)
  const sig = JSON.stringify([value, shown.map((g) => [g.label, g.items.map((i) => [i.key, i.label, i.n || 0, !!i.locked])])])
  const latest = useRef(shown)
  useEffect(() => { latest.current = shown })
  useEffect(() => {
    stack.set(owner.current, { groups: latest.current, value, pick: (k) => cb.current(k) })
    emit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  useEffect(() => {
    const id = owner.current
    return () => { stack.delete(id); emit() }
  }, [])
  return null
}

export function useNavSections() {
  return useSyncExternalStore(subscribe, () => current)
}
