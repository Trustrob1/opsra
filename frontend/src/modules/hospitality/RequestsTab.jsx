/**
 * frontend/src/modules/hospitality/RequestsTab.jsx
 * ROOM-REQ-1 - Reservations → Requests: guest requests as a board, like Kitchen & bar: New, Accepted, Done today.
 * Filter by kind of request at the top. The tab refreshes itself every 15 seconds.
 */
import { useCallback, useEffect, useState } from 'react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { errBox, btnG } from '../inventory/stockUi'
import { getGuestRequests, getGuestRequestLog, hospError } from '../../services/hospitality.service'
import RequestCard from './RequestCard'
import { TYPE_FILTERS, matchesType } from './requestsFilters'

const tap = { minHeight: 44 }

export function Chips({ items, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {items.map(([k, text, n]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} style={{ ...btnG, ...tap, padding: '0 14px', ...(value === k ? { background: ds.mint, borderColor: ds.teal, fontWeight: 700 } : {}) }}>{text}{n != null ? ` ${n}` : ''}</button>))}
    </div>
  )
}

export default function RequestsTab({ property, canAct = true, refreshKey, onChanged }) {
  const [open, setOpen] = useState(null)
  const [done, setDone] = useState([])
  const [type, setType] = useState('all')
  const [err, setErr] = useState('')
  const load = useCallback(() => {
    Promise.all([getGuestRequests(property.id, 'all'), getGuestRequestLog(property.id, { status: 'done', days: 1, per_page: 30 })])
      .then(([o, d]) => { setOpen(o); setDone(d.rows || []); setErr('') }).catch((e) => { setErr(hospError(e)); setOpen((x) => x || []) })
  }, [property.id])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 15000); return () => clearInterval(t) }, [load, refreshKey])
  if (open === null) return <div style={{ padding: 18, color: ds.gray }}><Loading list /></div>
  const all = [...open, ...done]
  const count = (k) => all.filter((r) => matchesType(r, k)).length
  const keep = (rows) => rows.filter((r) => matchesType(r, type))
  const changed = () => { load(); if (onChanged) onChanged() }
  const cols = [['New', keep(open.filter((r) => r.status === 'waiting'))], ['Accepted', keep(open.filter((r) => r.status === 'confirmed'))], ['Done today', keep(done)]]
  return (
    <div style={{ padding: 14, display: 'grid', gap: 12 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      <Chips label="Kind of request" items={TYPE_FILTERS.map(([k, t]) => [k, t, count(k)])} value={type} onChange={setType} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 12, alignItems: 'start' }}>
        {cols.map(([name, rows]) => (
          <section key={name} aria-label={name} style={{ background: '#F6F8FB', borderRadius: 12, padding: 10, display: 'grid', gap: 8, alignContent: 'start' }}>
            <div style={{ fontWeight: 800, color: ds.dark }}>{name} <span style={{ color: ds.gray, fontWeight: 600 }}>({rows.length})</span></div>
            {rows.length === 0 && <div style={{ color: ds.gray, fontSize: 14, padding: '6px 2px' }}>{name === 'New' ? 'Nothing waiting.' : name === 'Accepted' ? 'Nothing in progress.' : 'Nothing finished yet today.'}</div>}
            {rows.map((r) => <RequestCard key={r.id} r={r} setErr={setErr} onChanged={changed} canAct={canAct} compact={name === 'Done today'} />)}
          </section>))}
      </div>
    </div>
  )
}
