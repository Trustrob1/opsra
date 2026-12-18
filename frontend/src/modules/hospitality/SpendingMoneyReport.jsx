/**
 * frontend/src/modules/hospitality/SpendingMoneyReport.jsx
 * TOPUP-PANEL-1 - the spending-money part of Reports > Hotel performance, laid out like the Accounts reports (REPORTS-4a):
 * four cards that jump to a section, then one sheet of collapsible sections with a title, totals and lines.
 */
import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnG } from '../inventory/stockUi'
import { spendingSheet, longRange } from './spendingSheet'

const OWED = '#C0392B'
const LINE = '1px solid #EEF0F4'
const num = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
const tool = { ...btnG, minHeight: 34, padding: '0 14px', color: ds.dark, fontSize: 13.5, fontWeight: 700 }

function Section({ s, isMobile, open, onToggle }) {
  const grid = isMobile ? '18px minmax(0,1fr) auto' : '20px minmax(0,1fr) 170px 150px'
  const Chevron = open ? ChevronDown : ChevronRight
  const colour = s.tone === 'owed' ? OWED : ds.dark
  return (
    <section id={`report-${s.id}`} aria-label={s.title} style={{ scrollMarginTop: 8 }}>
      <button type="button" aria-expanded={open} onClick={onToggle}
        style={{ width: '100%', display: 'grid', gridTemplateColumns: grid, gap: isMobile ? 8 : 14, alignItems: 'center', padding: isMobile ? '0 12px' : '0 20px', minHeight: 46, background: ds.light, border: 0, borderTop: `1px solid ${ds.border}`, borderBottom: `1px solid ${ds.border}`, textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, fontWeight: 800, color: ds.dark }}>
        <Chevron size={15} /><span>{s.title}</span>
        {!isMobile && <span style={num}>{s.total_mid}</span>}
        <span style={{ ...num, color: colour }}>{s.total}</span>
      </button>
      {open && !isMobile && s.rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: grid, gap: 14, padding: '6px 20px 4px', fontSize: 11.5, fontWeight: 700, color: ds.gray, borderBottom: `1px solid ${ds.border}` }}>
          <span /><span /><span style={num}>{s.cols[0]}</span><span style={num}>{s.cols[1]}</span>
        </div>)}
      {open && s.rows.length === 0 && <div style={{ padding: '12px 20px', fontSize: 14, color: ds.gray }}>{s.empty}</div>}
      {open && s.rows.map((r) => {
        const sub = [isMobile && r.mid ? `${s.cols[0]}: ${r.mid}` : '', r.note].filter(Boolean).join(' · ')
        return (
          <div key={`${s.id}:${r.id}`} style={{ display: 'grid', gridTemplateColumns: grid, gap: isMobile ? 8 : 14, alignItems: 'center', padding: isMobile ? '7px 12px' : '0 20px', minHeight: isMobile ? 44 : 36, background: '#fff', borderBottom: LINE, fontSize: 14, color: ds.dark }}>
            <span />
            <span style={{ minWidth: 0 }}>{r.label}
              {sub && (isMobile ? <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{sub}</span> : <span style={{ marginLeft: 6, fontSize: 13, color: ds.gray }}>{sub}</span>)}
            </span>
            {!isMobile && <span style={{ ...num, color: ds.gray }}>{r.mid}</span>}
            <span style={{ ...num, fontWeight: 700, whiteSpace: 'nowrap', color: r.tone === 'owed' ? OWED : ds.dark }}>{r.value}</span>
          </div>)
      })}
    </section>)
}

export default function SpendingMoneyReport({ sp, business, start, end, isMobile }) {
  const sheet = spendingSheet(sp)
  const [shut, setShut] = useState(null)                         // null: the first section only on a phone, all open on a computer
  const closed = shut || new Set(isMobile ? sheet.sections.slice(1).map((s) => s.id) : [])
  const toggle = (id) => { const next = new Set(closed); if (next.has(id)) next.delete(id); else next.add(id); setShut(next) }
  const jump = (id) => { const next = new Set(closed); next.delete(id); setShut(next); setTimeout(() => document.getElementById(`report-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30) }
  const allOpen = closed.size === 0
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, minmax(0,1fr))', gap: isMobile ? 8 : 12 }}>
        {sheet.cards.map((c) => (
          <button key={c.label} type="button" onClick={() => jump(c.section)}
            style={{ ...card, padding: isMobile ? '10px 12px' : '12px 16px', textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, minWidth: 0, alignContent: 'start', display: 'grid' }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 13, color: ds.gray, fontWeight: 700 }}>{c.label}{!isMobile && <span style={{ color: ds.teal, whiteSpace: 'nowrap' }}>View ↓</span>}</span>
            <span style={{ fontSize: isMobile ? 19 : 25, fontWeight: 800, overflowWrap: 'anywhere' }}>{c.value}</span>
            <span style={{ fontSize: 12.5, color: ds.gray }}>{c.sub}</span>
          </button>))}
      </div>
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: isMobile ? '12px' : '14px 20px' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 700 }}>{business}</div>
            <h2 style={{ margin: 0, fontSize: 19 }}>Spending money, {longRange(start, end)}</h2>
          </div>
          <button type="button" style={tool} onClick={() => setShut(allOpen ? new Set(sheet.sections.map((s) => s.id)) : new Set())}>{allOpen ? 'Close all' : 'Open all'}</button>
        </div>
        <div style={{ background: ds.mint, padding: isMobile ? '9px 12px' : '9px 20px', fontSize: 13.5, color: ds.dark }}>{sp.note}</div>
        {sheet.sections.map((s) => <Section key={s.id} s={s} isMobile={isMobile} open={!closed.has(s.id)} onToggle={() => toggle(s.id)} />)}
      </div>
    </div>)
}
