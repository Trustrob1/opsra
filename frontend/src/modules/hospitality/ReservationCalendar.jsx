/**
 * frontend/src/modules/hospitality/ReservationCalendar.jsx
 * HOSP-2a — the room chart: rooms down the side, days across, one bar per booking. 7, 14 or 30 days.
 * Click a bar to open the booking; click an empty day to start a booking from that day.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnG, errBox } from '../inventory/stockUi'
import { getCalendar, hospError, isoToday, addDays } from '../../services/hospitality.service'
import { timeRange } from './shortStayLogic'

const COLORS = { confirmed: '#DCE8FF', held: '#FFF3CC', checked_in: '#CDEFD8' }
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })
const HK = { clean: '#2F9E5B', dirty: '#C47A00', cleaning: '#C47A00', inspect: '#2467E3', out_of_service: '#9B2C2C' }

export default function ReservationCalendar({ property, refreshKey, onOpen, onBookFrom }) {
  const [start, setStart] = useState(isoToday())
  const [days, setDays] = useState(14)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')

  const load = useCallback(() => {
    getCalendar(property.id, start, days).then((d) => { setData(d); setErr('') }).catch((e) => setErr(hospError(e)))
  }, [property.id, start, days])
  useEffect(() => { load() }, [load, refreshKey])

  if (err) return <div style={errBox} role="alert">{err}</div>
  if (!data) return <div style={{ color: ds.gray }}><Loading list /></div>

  const today = isoToday()
  const end = addDays(start, days)
  const cells = (unit) => {
    const out = []
    let i = 0
    while (i < data.days.length) {
      const day = data.days[i]
      const res = data.reservations.find((r) => r.unit_id === unit.id && r.kind !== 'hours' && r.check_in <= day && day < r.check_out)
      const blk = !res && data.blocks.find((b) => b.unit_id === unit.id && b.start_date <= day && day < b.end_date)
      const item = res || blk
      if (!item) {
        const short = data.reservations.filter((r) => r.unit_id === unit.id && r.kind === 'hours' && r.check_in === day)     // SHORT-STAY-2
        out.push(<td key={day} onClick={() => onBookFrom(day, unit)} title="Start a booking" style={{ border: `1px solid ${ds.border}`, height: 38, cursor: 'pointer', background: day === today ? '#F4F8FF' : '#fff', textAlign: 'center', padding: 0 }}>
          {short.length > 0 && <button type="button" title={short.map((r) => `${r.guest_name} · ${timeRange(r)}`).join('\n')} aria-label={`${short.length} short stay${short.length === 1 ? '' : 's'}`}
            onClick={(e) => { e.stopPropagation(); onOpen(short[0].id) }} style={{ border: 0, borderRadius: 6, background: '#C7D6F8', color: ds.dark, fontSize: 12, fontWeight: 700, padding: '4px 6px', cursor: 'pointer' }}>{short.length} hr</button>}
        </td>); i += 1; continue }
      const endDay = res ? res.check_out : blk.end_date
      const span = Math.min(data.days.length - i, Math.round((new Date(`${endDay}T00:00:00`) - new Date(`${day}T00:00:00`)) / 86400000))
      out.push(
        <td key={`${day}-${item.id}`} colSpan={span} style={{ border: `1px solid ${ds.border}`, padding: 0 }}>
          <button type="button" onClick={() => res && onOpen(res.id)} disabled={!res}
            title={res ? `${res.guest_name} · ${res.check_in} to ${res.check_out} · ${res.status.replace('_', ' ')}` : `Blocked: ${blk.reason}`}
            style={{ width: '100%', height: 36, border: 'none', cursor: res ? 'pointer' : 'default', fontSize: 12.5, fontWeight: 600, textAlign: 'left', padding: '0 8px', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
              color: ds.dark, background: res ? COLORS[res.status] || '#eee' : 'repeating-linear-gradient(45deg,#EEE,#EEE 6px,#F7F7F7 6px,#F7F7F7 12px)' }}>
            {res ? res.guest_name : `Blocked · ${String(blk.reason).replace('_', ' ')}`}
          </button>
        </td>)
      i += span
    }
    return out
  }

  return (
    <div style={card}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <button type="button" style={btnG} aria-label="Earlier" onClick={() => setStart(addDays(start, -days))}><ChevronLeft size={16} /></button>
        <button type="button" style={btnG} onClick={() => setStart(today)}>Today</button>
        <button type="button" style={btnG} aria-label="Later" onClick={() => setStart(end)}><ChevronRight size={16} /></button>
        <span style={{ color: ds.dark, fontWeight: 600 }}>{dayLabel(start)} to {dayLabel(addDays(end, -1))}</span>
        <select aria-label="Days shown" value={days} onChange={(e) => setDays(Number(e.target.value))}
          style={{ minHeight: 42, borderRadius: 10, border: `1.5px solid ${ds.border}`, padding: '0 10px', marginLeft: 'auto' }}>
          <option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option></select>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: days * 52 + 210, tableLayout: 'fixed' }}>
          <thead>
            <tr>
              <th style={{ width: 210, textAlign: 'left', fontSize: 12, color: ds.gray, padding: '4px 6px' }}>Room</th>
              {data.days.map((d) => <th key={d} style={{ fontSize: 11.5, fontWeight: d === today ? 700 : 500, color: d === today ? ds.dark : ds.gray, padding: '4px 2px', borderBottom: `1px solid ${ds.border}` }}>{dayLabel(d)}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.units.length === 0 && <tr><td colSpan={days + 1} style={{ padding: 16, color: ds.gray }}>No rooms yet.</td></tr>}
            {data.units.map((u) => (
              <tr key={u.id}>
                <th scope="row" style={{ textAlign: 'left', fontSize: 13, color: ds.dark, padding: '0 6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  <span aria-hidden="true" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: HK[u.hk_status] || '#999', marginRight: 6 }} title={u.hk_status} />
                  {u.number} <span style={{ color: ds.gray, fontWeight: 400, fontSize: 12 }}>{u.type_name}</span>
                </th>
                {cells(u)}
              </tr>))}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 10, fontSize: 12.5, color: ds.gray }}>
        <span><i style={{ background: COLORS.confirmed, padding: '0 8px', border: `1px solid ${ds.border}` }} /> Booked</span>
        <span><i style={{ background: COLORS.checked_in, padding: '0 8px', border: `1px solid ${ds.border}` }} /> In house</span>
        <span>Dot by the room: green clean, amber being cleaned, blue to inspect, red out of service</span>
      </div>
    </div>
  )
}
