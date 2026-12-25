/**
 * frontend/src/modules/hospitality/listUi.jsx
 * POS-2: the quiet pieces shared by the Restaurant & Bar lists: a dot-and-word status, the page footer, the card that holds a
 * long list, and a small "⋯" menu.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card } from '../inventory/stockUi'
import { useFill } from './useFill'
import { STATE, pageList } from './listLogic'

export function Dot({ k, text }) {
  const [color, label, strong] = STATE[k] || STATE.empty
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: strong ? 800 : 600, color: strong || ds.gray, whiteSpace: 'nowrap' }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 99, background: color, flex: 'none' }} />{text || label}</span>)
}

const pageBtn = (on, off) => ({ minWidth: 32, height: 32, padding: '0 8px', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8, border: `1px solid ${on ? ds.border : 'transparent'}`, background: on ? '#fff' : 'transparent', color: off ? '#C0C6D0' : ds.dark, fontFamily: ds.fontDm, fontSize: 13, fontWeight: on ? 800 : 600, cursor: off ? 'default' : 'pointer' })

/** "1–25 of 1,284 orders" on the left, anything extra and the page numbers on the right. numbers={false} shows only the arrows. */
export function Pager({ page, size, total, noun = '', onPage, numbers = true, children }) {
  const last = Math.max(1, Math.ceil(total / size))
  const from = total === 0 ? 0 : (page - 1) * size + 1
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '6px 12px', minHeight: 46, boxSizing: 'border-box', flex: 'none', borderTop: `1px solid ${ds.border}`, fontSize: 13, color: ds.gray }}>
      <span>{from.toLocaleString('en-NG')}–{Math.min(page * size, total).toLocaleString('en-NG')} of {total.toLocaleString('en-NG')}{noun ? ` ${noun}` : ''}</span>
      <span style={{ flex: 1 }} />
      {children}
      {last > 1 && (
        <nav aria-label="Pages" style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <button type="button" aria-label="Previous page" disabled={page <= 1} style={pageBtn(false, page <= 1)} onClick={() => onPage(page - 1)}><ChevronLeft size={15} aria-hidden="true" /></button>
          {numbers && pageList(page, last).map((n, i) => (n === null
            ? <span key={`gap${i}`} style={{ padding: '0 4px' }}>…</span>
            : <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === page ? 'page' : undefined} style={pageBtn(n === page)} onClick={() => onPage(n)}>{n}</button>))}
          <button type="button" aria-label="Next page" disabled={page >= last} style={pageBtn(false, page >= last)} onClick={() => onPage(page + 1)}><ChevronRight size={15} aria-hidden="true" /></button>
        </nav>)}
    </div>)
}

/** A white card whose rows scroll inside it while its header and page footer stay put. */
export function ListFrame({ height, style, children }) {
  const fill = height === 'fill'                       // LAPTOP-FIT-1: reach the bottom of the screen, whatever sits above
  const [ref, measured] = useFill(fill)
  const tall = fill ? measured || 'max(400px, calc(100dvh - 300px))' : height
  return <div ref={ref} style={{ ...card, padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0, ...(tall ? { height: tall } : {}), ...style }}>{children}</div>
}

/** A small menu that opens from a button. items: [{ key, label, icon, run, danger }] */
export function RowMenu({ label, items, button, buttonStyle, up }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  if (!items.length) return null
  return (
    <span ref={box} style={{ position: 'relative', display: 'inline-flex' }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }}>
      <button type="button" aria-label={label} aria-expanded={open} style={buttonStyle} onClick={() => setOpen((v) => !v)}>{button || <MoreHorizontal size={17} aria-hidden="true" />}</button>
      {open && (
        <div role="menu" style={{ position: 'absolute', right: 0, ...(up ? { bottom: 'calc(100% + 6px)' } : { top: 'calc(100% + 4px)' }), zIndex: 30, minWidth: 220, background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 12, boxShadow: '0 14px 34px rgba(16,24,40,.18)', padding: 6, textAlign: 'left' }}>
          {items.map((x) => (
            <button key={x.key} type="button" role="menuitem" onClick={() => { setOpen(false); x.run() }}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 40, padding: '0 10px', border: 0, borderRadius: 8, background: 'none', cursor: 'pointer', color: x.danger ? '#B42318' : ds.dark, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 600, textAlign: 'left', whiteSpace: 'nowrap' }}>
              {x.icon}{x.label}</button>))}
        </div>)}
    </span>)
}
