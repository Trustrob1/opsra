/**
 * frontend/src/modules/hospitality/HospitalityDashboard.jsx
 * HOSP-7b - the hotel's Overview tab: arrivals and departures, occupancy, rooms right now, revenue by department (managers only),
 * stock alerts and "Needs a decision". Refreshes every minute.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, nairaShort } from '../inventory/stockUi'
import { getDashboard, hospError, toNaira } from '../../services/hospitality.service'
import { sourceLabel } from './sources'

const NAVY = '#0F1B2D'
const money = (k) => nairaShort(toNaira(k))
const PAY = { paid: ['#17714A', '#E3F5EC', 'Paid'], deposit: ['#8A5A00', '#FFF4DD', 'Deposit'], unpaid: ['#9B2A1E', '#FDE8E6', 'Unpaid'] }
const ROOM_ROWS = [['occupied', 'Occupied', '#2467E3'], ['vacant_clean', 'Vacant and clean', '#1E8E5A'], ['dirty', 'Dirty, waiting for cleaning', '#D97706'], ['cleaning', 'Being cleaned or inspected', '#8B5CF6'], ['out_of_service', 'Out of service', '#C0392B']]
const HINT = { owing: 'Reservations › Rooms › Owing money', stock: 'Restaurant & Bar › Stock reports › Reconciliation', no_recipe: 'Restaurant & Bar › Menu', minibar: 'Housekeeping › Mini-bar' }

function Tile({ label, value, note, go }) {
  const body = <div style={{ ...card, padding: 16, minWidth: 0, textAlign: 'left' }}><div style={{ color: ds.gray, fontSize: 13, fontWeight: 500 }}>{label}</div><div style={{ fontSize: 28, fontWeight: 700, color: ds.dark, marginTop: 4 }}>{value}</div>{note && <div style={{ color: ds.gray, fontSize: 13, marginTop: 2 }}>{note}</div>}</div>
  return go ? <button type="button" onClick={go} style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', fontFamily: ds.fontDm, display: 'block', width: '100%' }}>{body}</button> : body
}

function Forecast({ days }) {
  if (!days || days.length === 0) return null
  const max = Math.max(40, ...days.map((x) => x.pct))
  const short = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' })
  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}><div style={lab}>Occupancy, next {days.length} days</div><span style={{ color: ds.gray, fontSize: 13 }}>Held, confirmed and checked-in bookings</span></div>
      <div role="img" aria-label={`Occupancy for the next ${days.length} days: ${days.map((x) => `${short(x.date)} ${x.pct}%`).join(', ')}`} style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 150, marginTop: 10, borderBottom: `1px solid ${ds.border}` }}>
        {days.map((x, i) => (
          <div key={x.date} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%', gap: 3 }}>
            <span style={{ fontSize: 11, color: ds.gray }}>{x.pct}%</span>
            <span style={{ width: '100%', height: `${Math.max(3, Math.round(105 * x.pct / max))}px`, borderRadius: '6px 6px 0 0', background: i === 0 ? '#2467E3' : '#A9BEF2' }} />
          </div>))}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>{days.map((x) => <span key={x.date} style={{ flex: 1, textAlign: 'center', fontSize: 11, color: ds.gray }}>{short(x.date)}</span>)}</div>
    </div>
  )
}

const TILE = { occupied: '#2467E3', leaving: '#2467E3', arriving: '#0E9F8E', vacant: '#1E8E5A', dirty: '#D97706', cleaning: '#8B5CF6', out_of_service: '#C0392B' }

export function HospitalityDashboard({ property, onGo }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => { getDashboard(property.id).then((x) => { setD(x); setErr('') }).catch((e) => setErr(hospError(e))) }, [property.id])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  if (!d) return <div style={{ color: ds.gray }}>{err || 'Loading…'}</div>
  const rev = d.revenue
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {err && <div role="alert" style={{ color: '#9B2C2C', fontSize: 14 }}>{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <Tile label="Occupancy" value={`${d.occupancy_pct}%`} note={`${d.rooms.occupied} of ${d.units} rooms now${d.forecast?.length ? ` · ${d.forecast[0].pct}% tonight` : ''}`} go={onGo && (() => onGo('occupied'))} />
        {rev && <Tile label="Revenue today" value={money(rev.total_kobo)} note="Before VAT and service charge" />}
        <Tile label="In-house guests" value={d.in_house} note={`${d.arrivals_count} arriving · ${d.departures_count} leaving today`} go={onGo && (() => onGo('all'))} />
        <Tile label="Stock alerts" value={d.stock.expiring + d.stock.out} note={`${d.stock.out} out of stock · ${d.stock.expiring} expiring this week`} />
      </div>
      <Forecast days={d.forecast} />
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', alignItems: 'start' }}>
        {rev && (
          <div style={card}>
            <div style={lab}>Revenue by department, today</div>
            {rev.total_kobo === 0 ? <div style={{ color: ds.gray, fontSize: 14 }}>Nothing charged yet today.</div> : rev.departments.filter((r) => r.amount_kobo > 0).map((r) => (
              <div key={r.key} style={{ marginTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, color: ds.dark }}><span>{r.label}</span><span>{money(r.amount_kobo)}</span></div>
                <div style={{ height: 8, borderRadius: 6, background: '#EAF1FD', marginTop: 4 }}><div style={{ height: 8, borderRadius: 6, background: '#2467E3', width: `${r.pct}%` }} /></div>
              </div>))}
          </div>)}
        <div style={card}>
          <div style={lab}>Rooms right now</div>
          {d.room_tiles && d.room_tiles.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0 10px' }}>
              {d.room_tiles.map((t) => <button key={t.unit_id} type="button" title={t.guest_name ? `${t.number}: ${t.guest_name}` : `${t.number}: ${t.status.replace('_', ' ')}`} aria-label={`Room ${t.number}${t.guest_name ? `, ${t.guest_name}` : ''}`}
                onClick={() => onGo && onGo('all', t.unit_id)} style={{ minWidth: 44, minHeight: 36, borderRadius: 8, border: 0, background: TILE[t.status] || '#8A94A6', color: '#fff', fontWeight: 700, fontSize: 13, cursor: onGo ? 'pointer' : 'default', fontFamily: ds.fontDm }}>{t.number}</button>)}
            </div>)}
          {ROOM_ROWS.map(([k, l, c]) => <div key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 0', fontSize: 14, color: ds.dark }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span style={{ width: 12, height: 12, borderRadius: 4, background: c }} />{l}</span><b>{d.rooms[k]}</b></div>)}
        </div>
        <div style={card}>
          <div style={lab}>Arrivals today</div>
          {d.arrivals.length === 0 ? <div style={{ color: ds.gray, fontSize: 14 }}>No arrivals today.</div> : d.arrivals.map((a) => {
            const [fg, bg, t] = PAY[a.payment] || PAY.unpaid
            return (
              <div key={a.reservation_id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '8px 0', borderTop: `1px solid ${ds.border}` }}>
                <div style={{ minWidth: 0 }}><div style={{ color: ds.dark, fontWeight: 600, fontSize: 14 }}>{a.guest_name}</div>
                  <div style={{ color: ds.gray, fontSize: 12.5 }}>{[a.room ? `Room ${a.room}` : a.unit_type, `${a.nights} night${a.nights === 1 ? '' : 's'}`, a.source && sourceLabel(a.source)].filter(Boolean).join(' · ')}</div></div>
                <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: bg, color: fg, whiteSpace: 'nowrap' }}>{t}</span>
              </div>)
          })}
        </div>
        {d.leaving && (
          <div style={card}>
            <div style={lab}>Leaving today</div>
            {d.leaving.length === 0 ? <div style={{ color: ds.gray, fontSize: 14 }}>Nobody is due to leave today.</div> : d.leaving.map((a) => (
              <div key={a.reservation_id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '8px 0', borderTop: `1px solid ${ds.border}` }}>
                <div style={{ minWidth: 0 }}><div style={{ color: ds.dark, fontWeight: 600, fontSize: 14 }}>{a.guest_name}</div><div style={{ color: ds.gray, fontSize: 12.5 }}>Room {a.room}</div></div>
                <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: a.owes ? '#FDE8E6' : '#E3F5EC', color: a.owes ? '#9B2A1E' : '#17714A', whiteSpace: 'nowrap' }}>{a.owes ? (a.balance_kobo !== null ? `Owes ${money(a.balance_kobo)}` : 'Owes money') : 'Settled'}</span>
              </div>))}
          </div>)}
        <div style={{ background: NAVY, color: '#fff', borderRadius: ds.radius.xl, padding: '18px 20px' }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>Needs a decision</div>
          {d.needs_decision.length === 0 ? <div style={{ color: '#9AA7B8', fontSize: 14, marginTop: 10 }}>Nothing needs your attention. Stock and sales agree.</div> : (
            <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
              {d.needs_decision.map((n, i) => (
                <div key={i} style={{ background: '#17263B', borderRadius: 12, padding: 12, fontSize: 14, lineHeight: 1.45 }}>{n.text}
                  {n.kind === 'owing' && onGo
                    ? <button type="button" onClick={() => onGo('owing')} style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', color: '#8FB4FF', fontWeight: 600, marginTop: 4, fontSize: 13, fontFamily: ds.fontDm, textAlign: 'left' }}>{n.action} · {HINT[n.kind]}</button>
                    : <div style={{ color: '#8FB4FF', fontWeight: 600, marginTop: 4, fontSize: 13 }}>{n.action} · {HINT[n.kind]}</div>}</div>))}
            </div>)}
        </div>
      </div>
      {d.stock.items.length > 0 && (
        <div style={card}><div style={lab}>Low stock and expiry</div>
          {d.stock.items.map((s, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderTop: i ? `1px solid ${ds.border}` : 'none', fontSize: 14, color: ds.dark }}>
            <span>{s.label}</span><span style={{ color: s.what === 'out' || (s.days_left !== null && s.days_left < 0) ? '#9B2A1E' : '#8A5A00', fontWeight: 600 }}>
              {s.what === 'out' ? 'Out of stock' : s.days_left < 0 ? 'Expired' : s.days_left === 0 ? 'Expires today' : `Expires in ${s.days_left} day${s.days_left === 1 ? '' : 's'}`}</span></div>)}
        </div>)}
    </div>
  )
}
