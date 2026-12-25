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

function Attention({ items }) {
  if (items.length === 0) return null
  return (
    <section aria-label="Needs your attention" style={{ ...card, borderColor: '#E5C27A', background: '#FFFBF2', display: 'grid', gap: 2 }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 16, color: '#5E3C00' }}>Needs your attention</h2>
      {items.map((x) => (
        <div key={x.key} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid #F0DFB4', ...(x.debt ? { background: '#FBE4E4', borderRadius: 8, padding: '8px 10px' } : { padding: '8px 0' }) }}>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            <div style={{ fontSize: 14.5, fontWeight: 600, color: x.debt ? '#9B1C1C' : ds.dark }}>{x.text}</div>
            {x.sub && <div style={{ fontSize: 13, color: ds.gray }}>{x.sub}</div>}
          </div>
          <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => goHosp(x.go, x.params)}>{x.action}</button>
        </div>))}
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
      {d && <Attention items={attention(d, money, niceDay)} />}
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
