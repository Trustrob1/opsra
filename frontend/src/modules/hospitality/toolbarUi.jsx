/**
 * frontend/src/modules/hospitality/toolbarUi.jsx
 * TOOLBAR-1 — the pieces of the one toolbar that sits on top of every Reservations list: the segmented switch, the quiet
 * filter tabs with counts, a drop-down filter, the removable "what is filtered" tag and a radio list.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { BLUE_INK, BLUE_SOFT, outline } from './toolbarStyles'

export function Segmented({ label, items, value, onChange, grow, tabs = false }) {
  return (
    <div role={tabs ? 'tablist' : 'group'} aria-label={label} style={{ display: 'flex', gap: 2, padding: 3, background: '#EEF0F4', borderRadius: 10, flex: grow ? '1 1 100%' : 'none' }}>
      {items.map(([id, text, extra]) => {
        const on = value === id
        return (
          <button key={id} type="button" {...(tabs ? { role: 'tab', 'aria-selected': on } : { 'aria-pressed': on })} onClick={() => onChange(id)}
            style={{ flex: grow ? 1 : 'none', minHeight: grow ? 40 : 36, padding: '0 14px', border: 0, borderRadius: 8, cursor: 'pointer', background: on ? '#fff' : 'transparent', boxShadow: on ? '0 1px 2px rgba(16,24,40,.14)' : 'none', color: on ? ds.dark : ds.gray, fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', whiteSpace: 'nowrap' }}>
            {text}{extra}</button>)
      })}
    </div>)
}

/** Quiet tabs in one row (they scroll sideways when there is no room): [id, label, count?, extra?] */
export function QuietTabs({ label, items, value, onChange, phone }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: 2, flex: '1 0 auto', minWidth: phone ? '100%' : 0, maxWidth: '100%', overflowX: 'auto' }}>
      {items.map(([id, text, n, extra]) => {
        const on = value === id
        return (
          <button key={id} type="button" aria-pressed={on} onClick={() => onChange(id)}
            style={{ flex: 'none', minHeight: phone ? 40 : 34, padding: '0 10px', border: 0, borderRadius: 8, cursor: 'pointer', background: on ? BLUE_SOFT : 'transparent', color: on ? BLUE_INK : ds.gray, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            {text}{n !== undefined && n !== null && <span style={{ fontWeight: 600 }}>{n}</span>}{extra}</button>)
      })}
    </div>)
}

/** A filter button that opens a small panel under it. Closes on a click outside or Escape. */
export function Drop({ label, icon, active, width = 260, children }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  return (
    <div ref={box} style={{ position: 'relative', flex: 'none' }} onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }}>
      <button type="button" style={outline(active)} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{icon}{label}<ChevronDown size={14} aria-hidden="true" /></button>
      {open && (
        <div role="dialog" aria-label={label} style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 20, width, maxHeight: 'min(70vh, 460px)', overflowY: 'auto', background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 12, boxShadow: '0 18px 44px rgba(16,24,40,.18)', padding: '6px 0' }}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>)}
    </div>)
}

export function Radios({ name, items, value, onChange, tall }) {
  return (
    <div role="radiogroup" aria-label={name}>
      {items.map(([id, text, right]) => {
        const on = value === id
        return (
          <button key={id} type="button" role="radio" aria-checked={on} onClick={() => onChange(id)}
            style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: tall ? 42 : 34, padding: '0 14px', border: 0, cursor: 'pointer', background: on ? '#F3F7FE' : 'none', color: ds.dark, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: on ? 700 : 600, textAlign: 'left' }}>
            <span aria-hidden="true" style={{ width: 16, height: 16, flex: 'none', boxSizing: 'border-box', borderRadius: 999, border: on ? `5px solid ${ds.teal}` : '1.5px solid #C3C9D4' }} />
            <span style={{ flex: 1 }}>{text}</span>
            {right && <span style={{ fontSize: 12.5, color: ds.gray, fontWeight: 600 }}>{right}</span>}
          </button>)
      })}
    </div>)
}

export function Tag({ children, onRemove, label }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 28, padding: onRemove ? '0 3px 0 10px' : '0 10px', borderRadius: 999, background: '#EEF0F4', color: ds.dark, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>
      {children}
      {onRemove && <button type="button" aria-label={`Remove filter ${label}`} onClick={onRemove} style={{ width: 26, height: 26, border: 0, borderRadius: 999, background: 'none', color: ds.gray, cursor: 'pointer', padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><X size={13} aria-hidden="true" /></button>}
    </span>)
}
