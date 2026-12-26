/**
 * frontend/src/modules/hospitality/HospitalityDashboard.jsx
 * HOSP-7b / DASH-2 - Home for owners and managers: what needs attention, today in one line, hotel performance, and how full the
 * next 7 days are. The front desk's lists live under Reservations. Today's figures refresh every minute.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, btnG, nairaShort } from '../inventory/stockUi'
import { getDashboard, hospError, isoToday, toNaira, niceDay } from '../../services/hospitality.service'
import { readScreen, writeScreen } from '../../utils/screenCache'   // DASH-SPEED-1
import HotelReport from './HotelReport'
import { goHosp } from './hospNav'
import { attention } from './attention'
import { view, hide } from './alertsLogic'
import useAuthStore from '../../store/authStore'

const money = (k) => nairaShort(toNaira(k))

function Forecast({ days }) {
  if (!days || days.length === 0) return null
  const max = Math.max(40, ...days.map((x) => x.pct))
  const short = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' })
  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}><h2 style={{ margin: 0, fontSize: 16, color: ds.dark }}>How full the next {days.length} days are</h2><span style={{ color: ds.gray, fontSize: 13 }}>Held, confirmed and checked-in bookings</span></div>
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

const DOT = { approvals: '#C0332A', rooms: '#C0332A', money: '#C0332A', stock: '#C77A00' }
const chip = (on) => ({ minHeight: 34, padding: '0 14px', borderRadius: 999, border: `1px solid ${on ? '#2467E3' : '#E5D3A4'}`, background: on ? '#E2ECFD' : '#fff', fontWeight: 700, fontSize: 13, color: ds.dark, cursor: 'pointer', fontFamily: 'inherit' })
const link = { border: 0, background: 'none', color: '#1A4FB5', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit', minHeight: 34 }

function Attention({ items, storeKey }) {
  const [hidden, setHidden] = useState(() => { try { return JSON.parse(localStorage.getItem(storeKey)) || {} } catch { return {} } })
  const [group, setGroup] = useState('all')
  const [expanded, setExpanded] = useState(false)
  if (items.length === 0) return null
  const today = isoToday()
  const v = view(items, hidden, today, group, expanded)
  const save = (next) => { setHidden(next); try { localStorage.setItem(storeKey, JSON.stringify(next)) } catch { /* private window */ } }
  return (
    <section aria-label="Needs your attention" style={{ ...card, borderColor: '#E5C27A', background: '#FFFBF2', display: 'grid', gap: 2 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
        <h2 style={{ margin: '0 8px 0 0', fontSize: 16, color: '#5E3C00' }}>Needs your attention ({v.total})</h2>
        {v.total > 4 && v.chips.length > 1 && [{ id: 'all', label: 'All', count: v.total }, ...v.chips].map((c) => (
          <button key={c.id} type="button" aria-pressed={v.group === c.id} style={chip(v.group === c.id)} onClick={() => setGroup(c.id)}>{c.label} {c.count}</button>))}
        <span style={{ flex: 1 }} />
        {v.hidden > 0 && <button type="button" style={link} onClick={() => save({})}>{v.hidden} hidden until tomorrow · Show</button>}
      </div>
      {v.shown.map((x) => (
        <div key={x.key} style={{ display: 'flex', gap: 10, alignItems: 'center', borderTop: '1px solid #F0DFB4', padding: '8px 0' }}>
          <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 9, flex: 'none', background: x.key === 'stock-alerts' ? '#8A93A6' : DOT[x.group] }} />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ fontSize: 14.5, fontWeight: 600, color: x.debt ? '#9B1C1C' : ds.dark }}>{x.text}</div>
              {x.sub && <div style={{ fontSize: 13, color: ds.gray }}>{x.sub}</div>}
            </div>
            <button type="button" style={{ ...btnG, minHeight: 40, minWidth: 130 }} onClick={() => goHosp(x.go, x.params)}>{x.action}</button>
          </div>
          {x.sticky ? <span style={{ width: 40, flex: 'none' }} /> : <button type="button" title="Hide until tomorrow" aria-label={`Hide until tomorrow: ${x.text}`} onClick={() => save(hide(hidden, x, today))}
            style={{ width: 40, height: 40, flex: 'none', border: 0, borderRadius: 10, background: 'transparent', color: '#7A6A44', fontSize: 18, cursor: 'pointer' }}>✕</button>}
        </div>))}
      {(v.more > 0 || expanded) && (
        <div style={{ borderTop: '1px solid #F0DFB4', textAlign: 'center' }}>
          <button type="button" style={link} onClick={() => setExpanded(!expanded)}>{v.more > 0 ? `Show ${v.more} more ▾` : 'Show fewer ▴'}</button>
        </div>)}
    </section>
  )
}

function Fact({ label, value, note }) {
  return (
    <div style={{ minWidth: 130, flex: '1 1 130px' }}>
      <div style={{ color: ds.gray, fontSize: 12.5 }}>{label}</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}><b style={{ fontSize: 22, color: ds.dark }}>{value}</b>{note && <span style={{ color: ds.gray, fontSize: 13 }}>{note}</span>}</div>
    </div>
  )
}

export function HospitalityDashboard({ property }) {
  const [d, setD] = useState(() => readScreen(`hotel-today:${property.id}:${isoToday()}`))   // DASH-SPEED-1: last figures first
  const [err, setErr] = useState('')
  const load = useCallback(() => {
    getDashboard(property.id).then((x) => { setD(x); setErr(''); writeScreen(`hotel-today:${property.id}:${isoToday()}`, x) }).catch((e) => setErr(hospError(e)))
  }, [property.id])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  const tonight = d?.forecast?.[0]?.pct
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {err && <div role="alert" style={{ color: '#9B2C2C', fontSize: 14 }}>{err}</div>}
      {!d && !err && <div style={{ color: ds.gray }}><Loading icon="hotel" text="Getting today’s numbers…" /></div>}
      {d && <Attention key={property.id} storeKey={`opsra.hidden-alerts:${useAuthStore.getState().user?.id || ''}:${property.id}`} items={attention(d, money, niceDay)} />}
      {d && (
        <section aria-label="Today" style={{ ...card, padding: '12px 18px', display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ ...lab, marginBottom: 0, flex: '0 0 auto' }}>Today</div>
          {d.revenue && <Fact label="Revenue" value={money(d.revenue.total_kobo)} note="before VAT" />}
          <Fact label="Occupancy now" value={`${d.occupancy_pct}%`} note={tonight === undefined ? `${d.rooms.occupied} of ${d.units - d.rooms.out_of_service} rooms` : `${tonight}% tonight`} />
          <Fact label="Arrivals" value={d.arrivals_count} />
          <Fact label="Departures" value={d.departures_count} />
        </section>)}
      <h2 style={{ margin: '6px 0 0', fontSize: 18, color: ds.dark }}>Hotel performance</h2>
      <HotelReport property={property} />
      {d && <Forecast days={(d.forecast || []).slice(0, 7)} />}
    </div>
  )
}
