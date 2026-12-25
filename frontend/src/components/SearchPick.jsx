/**
 * PICK-1 - a dropdown you can type in. The list sits under the box (not floating), so windows never cut it off.
 * options: [{ value, label }]. onChange(value) - '' when the choice is cleared.
 */
import { useState } from 'react'
import { ds } from '../utils/ds'
import { matchOptions } from '../utils/pickLogic'

export default function SearchPick({ options, value, onChange, placeholder = 'Type to search', ariaLabel, id, disabled = false, style, wrapStyle }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const chosen = options.find((o) => o.value === value)
  const hits = open ? matchOptions(options, q) : []
  const start = () => { if (!disabled) { setQ(''); setAt(0); setOpen(true) } }
  const pick = (v) => { setOpen(false); setQ(''); onChange(v) }
  const key = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return start()
      setAt((n) => Math.max(0, Math.min(hits.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && hits[at]) pick(hits[at].value)
    } else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false) }
    return undefined
  }
  return (
    <div style={{ minWidth: 0, ...wrapStyle }}>
      <input id={id} role="combobox" aria-expanded={open} aria-label={ariaLabel} autoComplete="off" disabled={disabled}
        style={{ ...style, width: '100%', boxSizing: 'border-box' }} placeholder={open && chosen ? chosen.label : placeholder}
        value={open ? q : chosen?.label || ''} onFocus={start} onClick={() => { if (!open) start() }} onBlur={() => setOpen(false)}
        onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true) }} onKeyDown={key} />
      {open && (
        <div role="listbox" style={{ marginTop: 4, border: `1px solid ${ds.border}`, borderRadius: 10, background: '#fff', maxHeight: 220, overflowY: 'auto' }}>
          {hits.length === 0 && <div style={{ padding: '10px 12px', color: ds.gray, fontSize: 14 }}>Nothing matches.</div>}
          {hits.map((o, n) => (
            <div key={o.value} role="option" aria-selected={o.value === value} ref={n === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.value)}
              style={{ padding: '10px 12px', minHeight: 24, cursor: 'pointer', fontSize: 14.5, color: ds.dark, background: n === at ? '#EAF1FD' : 'transparent' }}>{o.label}</div>))}
        </div>)}
    </div>)
}
