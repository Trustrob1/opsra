/**
 * HISTORY-FIND-1 - the period button on Order history: ready-made periods, or pick a From and To day on a calendar.
 * On a phone it opens as a sheet from the bottom. HISTORY-FIND-2: also used by the stock sheet and item history, which pass
 * the periods they offer, and align='left' when the button sits on the left.
 */
import { useEffect, useRef, useState } from 'react'
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { ds } from '../../utils/ds'
import { BLUE_INK, BLUE_SOFT, outline } from './toolbarStyles'
import { PERIODS, lagosDay, periodLabel, monthCells, moveMonth, tapDay } from './historyDates'

const dayText = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) : 'Tap a day')
const arrow = { width: 36, height: 36, border: `1px solid ${ds.border}`, borderRadius: 9, background: '#fff', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0 }

export default function HistoryDates({ period, onChange, phone, periods, align = 'right' }) {
  const today = lagosDay()
  const [open, setOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const [range, setRange] = useState({ from: null, to: null })
  const [month, setMonth] = useState(today.slice(0, 7))
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  const toggle = () => {
    if (!open) {
      const picked = period.key === 'pick'
      setPicking(picked); setRange(picked ? { from: period.from, to: period.to } : { from: null, to: null }); setMonth((picked ? period.to : today).slice(0, 7))
    }
    setOpen(!open)
  }
  const choose = (key) => {
    if (key === 'pick') { setPicking(true); return }
    onChange({ key }); setOpen(false)
  }
  const show = () => { onChange({ key: 'pick', from: range.from, to: range.to || range.from }); setOpen(false) }
  const current = picking ? 'pick' : period.key
  const field = (label, value) => (
    <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 11.5, color: ds.gray, marginBottom: 3 }}>{label}</div>
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 8, padding: '7px 10px', fontSize: 13.5, whiteSpace: 'nowrap', color: value ? ds.dark : ds.gray }}>{dayText(value)}</div></div>)
  const panel = phone
    ? { position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: ds.z.modal, maxHeight: '85vh', overflowY: 'auto', borderRadius: '16px 16px 0 0', boxShadow: '0 -12px 44px rgba(16,24,40,.3)' }
    : { position: 'absolute', [align]: 0, top: 'calc(100% + 6px)', zIndex: 20, width: picking ? 450 : 170, display: 'flex', borderRadius: 14, boxShadow: '0 18px 44px rgba(16,24,40,.18)', overflow: 'hidden' }
  return (
    <div ref={box} style={{ position: 'relative', flex: 'none' }} onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }}>
      <button type="button" style={outline(period.key === 'pick')} aria-expanded={open} onClick={toggle}><Calendar size={15} aria-hidden="true" />{periodLabel(period)}<ChevronDown size={14} aria-hidden="true" /></button>
      {open && (
        <div role="dialog" aria-label="Period" style={{ ...panel, background: '#fff', border: `1px solid ${ds.border}` }}>
          <div style={{ display: 'flex', flexDirection: phone ? 'row' : 'column', flexWrap: phone ? 'wrap' : 'nowrap', gap: 2, padding: 10, flex: 'none', width: phone ? 'auto' : picking ? 130 : '100%', boxSizing: 'border-box', borderRight: !phone && picking ? `1px solid ${ds.border}` : 0 }}>
            {PERIODS.filter(([key]) => !periods || periods.includes(key)).map(([key, text]) => (
              <button key={key} type="button" aria-pressed={current === key} onClick={() => choose(key)}
                style={{ minHeight: phone ? 40 : 34, padding: '0 10px', border: 0, borderRadius: 8, cursor: 'pointer', textAlign: 'left', background: current === key ? BLUE_SOFT : 'none', color: current === key ? BLUE_INK : ds.dark, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: current === key ? 700 : 600 }}>{text}</button>))}
          </div>
          {picking && (
            <div style={{ padding: 14, flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', gap: 8 }}>{field('From', range.from)}{field('To', range.to)}</div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '12px 0 6px' }}>
                <button type="button" aria-label="Month before" style={arrow} onClick={() => setMonth(moveMonth(month, -1))}><ChevronLeft size={16} aria-hidden="true" /></button>
                <strong style={{ fontSize: 14 }}>{new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })}</strong>
                <button type="button" aria-label="Month after" style={{ ...arrow, opacity: month >= today.slice(0, 7) ? 0.35 : 1 }} disabled={month >= today.slice(0, 7)} onClick={() => setMonth(moveMonth(month, 1))}><ChevronRight size={16} aria-hidden="true" /></button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 2 }}>
                {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d} style={{ textAlign: 'center', fontSize: 11, color: ds.gray, fontWeight: 700 }}>{d}</span>)}
                {monthCells(month).map((d, i) => {
                  if (!d) return <span key={`blank-${i}`} />
                  const end = d === range.from || d === range.to
                  const inside = range.from && range.to && d > range.from && d < range.to
                  return (
                    <button key={d} type="button" disabled={d > today} aria-label={dayText(d)} aria-pressed={end} onClick={() => setRange((r) => tapDay(r, d))}
                      style={{ minHeight: phone ? 40 : 30, border: 0, borderRadius: 8, padding: 0, cursor: d > today ? 'default' : 'pointer', fontFamily: ds.fontDm, fontSize: 13, fontWeight: end ? 700 : 500, background: end ? ds.teal : inside ? BLUE_SOFT : 'none', color: end ? '#fff' : d > today ? '#B9BFCA' : ds.dark }}>{Number(d.slice(8))}</button>)
                })}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                <button type="button" disabled={!range.from} onClick={show} style={{ border: 0, borderRadius: 999, background: '#14213D', color: '#fff', minHeight: 38, padding: '0 18px', fontFamily: ds.fontDm, fontWeight: 700, fontSize: 13.5, cursor: range.from ? 'pointer' : 'default', opacity: range.from ? 1 : 0.5 }}>Show these dates</button>
              </div>
            </div>)}
        </div>)}
    </div>)
}
