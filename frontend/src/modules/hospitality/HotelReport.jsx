/**
 * frontend/src/modules/hospitality/HotelReport.jsx
 * HOSP-7c - Hotel & Shortlets > Reports (managers): occupancy, average daily rate, RevPAR, revenue by department and menu section,
 * top dishes, stock value, wastage and cleaning times for a period. Download as PDF or email it to the report recipients.
 */
import { useEffect, useState } from 'react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, nairaShort, errBox } from '../inventory/stockUi'
import { getHotelReport, emailHotelReport, downloadHotelReport, hospError, toNaira, isoToday, addDays, niceDay } from '../../services/hospitality.service'

const money = (k) => nairaShort(toNaira(k))
const PRESETS = [['week', 'Last 7 days'], ['month', 'Last 30 days'], ['custom', 'Choose dates']]

function Table({ head, rows, right = [] }) {
  if (!rows.length) return <div style={{ color: ds.gray, fontSize: 14 }}>Nothing in this period.</div>
  const cell = (i) => ({ padding: '7px 8px', textAlign: right.includes(i) ? 'right' : 'left', borderBottom: `1px solid ${ds.border}`, fontSize: 14, color: ds.dark })
  return (
    <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead><tr>{head.map((h, i) => <th key={h} style={{ ...cell(i), color: ds.gray, fontSize: 12, fontWeight: 700 }}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i} style={cell(i)}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

const Tile = ({ label, value, note }) => <div style={{ ...card, padding: 16, minWidth: 0 }}><div style={{ color: ds.gray, fontSize: 13 }}>{label}</div><div style={{ fontSize: 26, fontWeight: 700, color: ds.dark, marginTop: 4 }}>{value}</div>{note && <div style={{ color: ds.gray, fontSize: 13 }}>{note}</div>}</div>

export default function HotelReport({ property }) {
  const [preset, setPreset] = useState('week')
  const [from, setFrom] = useState(addDays(isoToday(), -6))
  const [to, setTo] = useState(isoToday())
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const start = preset === 'week' ? addDays(isoToday(), -6) : preset === 'month' ? addDays(isoToday(), -29) : from
  const end = preset === 'custom' ? to : isoToday()

  useEffect(() => {
    let live = true
    getHotelReport(property.id, start, end).then((x) => { if (live) { setD(x); setErr('') } }).catch((e) => { if (live) setErr(hospError(e)) })
    return () => { live = false }
  }, [property.id, start, end])

  const run = async (fn, ok) => {
    setBusy(true); setErr(''); setNote('')
    try { const r = await fn(); setNote(ok(r)) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const r = d?.rooms
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        {PRESETS.map(([k, l]) => <button key={k} type="button" aria-pressed={preset === k} style={pill(preset === k)} onClick={() => { setD(null); setPreset(k) }}>{l}</button>)}
        {preset === 'custom' && <>
          <div><label style={lab} htmlFor="hr-f">From</label><input id="hr-f" style={inp} type="date" value={from} max={to} onChange={(e) => { setD(null); setFrom(e.target.value) }} /></div>
          <div><label style={lab} htmlFor="hr-t">To</label><input id="hr-t" style={inp} type="date" value={to} min={from} onChange={(e) => { setD(null); setTo(e.target.value) }} /></div></>}
        <span style={{ flex: 1 }} />
        <button type="button" style={disabled(btnG, busy || !d)} disabled={busy || !d} onClick={() => run(() => downloadHotelReport(property.id, start, end), () => 'The PDF has been downloaded.')}>Download PDF</button>
        <button type="button" style={disabled(btnP, busy || !d)} disabled={busy || !d} onClick={() => run(() => emailHotelReport(property.id, start, end), (x) => `Sent to ${x.sent_to.join(', ')}.`)}>Email me this report</button>
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {note && <div role="status" style={{ color: '#17714A', fontSize: 14 }}>{note}</div>}
      {!d ? (!err && <div style={{ color: ds.gray }}>Loading…</div>) : (
        <>
          <div style={{ color: ds.gray, fontSize: 13.5 }}>{niceDay(d.start)} to {niceDay(d.end)} · {d.rooms.sold_nights} of {d.rooms.available_nights} room nights sold. Room revenue counts guests who checked in. Restaurant and bar figures are before VAT and service charge.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <Tile label="Occupancy" value={`${r.occupancy_pct}%`} note={`${r.units} rooms`} />
            <Tile label="Average daily rate" value={money(r.adr_kobo)} note="room revenue per night sold" />
            <Tile label="RevPAR" value={money(r.revpar_kobo)} note="room revenue per room for sale" />
            <Tile label="Total revenue" value={money(d.revenue.total_kobo)} />
          </div>
          <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start' }}>
            <div style={card}><div style={lab}>Revenue by department</div>
              <Table head={['Department', 'Amount', 'Share']} right={[1, 2]} rows={d.revenue.departments.map((x) => [x.label, money(x.amount_kobo), `${x.pct}%`])} /></div>
            <div style={card}><div style={lab}>Sales by menu section</div>
              <Table head={['Place', 'Section', 'Sold', 'Amount']} right={[2, 3]} rows={d.revenue.sections.map((x) => [x.outlet, x.section, x.quantity, money(x.amount_kobo)])} /></div>
            <div style={card}><div style={lab}>Top dishes and drinks</div>
              <Table head={['Item', 'Place', 'Sold', 'Amount']} right={[2, 3]} rows={d.top_dishes.map((x) => [x.name, x.outlet, x.quantity, money(x.amount_kobo)])} /></div>
            <div style={card}><div style={lab}>Where bookings came from</div>
              <Table head={['Source', 'Room nights', 'Room revenue']} right={[1, 2]} rows={r.by_source.map((x) => [x.label, x.nights, money(x.revenue_kobo)])} /></div>
            <div style={card}><div style={lab}>Stock and wastage</div>
              <div style={{ fontSize: 14, color: ds.dark, lineHeight: 1.7 }}>Stock worth <b>{nairaShort(d.stock.value)}</b> at cost{d.stock.missing_cost ? ` (${d.stock.missing_cost} items have no cost price, so this is too low)` : ''}.<br />
                Wasted or lost in the period: <b>{nairaShort(d.wastage.total)}</b> in {d.wastage.events} event{d.wastage.events === 1 ? '' : 's'}.</div>
              {d.wastage.items.length > 0 && <Table head={['Item', 'Times', 'Value']} right={[1, 2]} rows={d.wastage.items.map((x) => [x.label, x.times, nairaShort(x.value)])} />}</div>
            <div style={card}><div style={lab}>Cleaning</div>
              <div style={{ fontSize: 14, color: ds.dark, lineHeight: 1.7 }}>{d.cleaning.done === 0 ? 'No finished cleaning jobs in this period.' : <>{d.cleaning.done} rooms cleaned. Average <b>{d.cleaning.avg_minutes} min</b>, fastest {d.cleaning.fastest_minutes} min, slowest {d.cleaning.slowest_minutes} min.</>}</div></div>
          </div>
          <div style={card}><div style={lab}>Day by day</div>
            <Table head={['Day', 'Rooms sold', 'Room revenue']} right={[1, 2]} rows={r.by_day.map((x) => [niceDay(x.date), x.sold, money(x.revenue_kobo)])} /></div>
        </>)}
    </div>
  )
}
