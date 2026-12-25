/**
 * frontend/src/modules/hospitality/HotelReport.jsx
 * HOSP-7c / REPORT-2 - Reports > Hotel performance (managers): the main figures against the period before, room revenue by day,
 * where the money and the bookings came from, top sellers, and stock and cleaning. Download as PDF or email it.
 */
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, disabled, nairaShort, errBox } from '../inventory/stockUi'
import { getHotelReport, emailHotelReport, downloadHotelReport, hospError, toNaira, isoToday, addDays, niceDay } from '../../services/hospitality.service'
import { change, share, channels } from './reportLogic'
import { goHosp } from './hospNav'
import { readScreen, writeScreen } from '../../utils/screenCache'   // DASH-SPEED-1

const money = (k) => nairaShort(toNaira(k))
const brief = (k) => { const n = toNaira(k); return n >= 1000000 ? `₦${Math.round(n / 100000) / 10}m` : n >= 1000 ? `₦${Math.round(n / 1000)}k` : `₦${Math.round(n)}` }
const PRESETS = [['week', '7 days'], ['month', '30 days'], ['custom', 'Choose dates']]
const BLUE = '#2467E3'
const box = { ...card, padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }
const linkBtn = { background: 'none', border: 0, padding: 0, marginTop: 'auto', alignSelf: 'flex-start', minHeight: 32, cursor: 'pointer', color: BLUE, fontWeight: 700, fontSize: 13.5, fontFamily: ds.fontDm }

function Table({ head, rows, right = [] }) {
  if (!rows.length) return <div style={{ color: ds.gray, fontSize: 14 }}>Nothing in this period.</div>
  const cell = (i) => ({ padding: '7px 8px 7px 0', textAlign: right.includes(i) ? 'right' : 'left', borderBottom: `1px solid ${ds.border}`, fontSize: 14, color: ds.dark })
  return (
    <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead><tr>{head.map((h, i) => <th key={h} style={{ ...cell(i), color: ds.gray, fontSize: 12, fontWeight: 700 }}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i} style={cell(i)}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

const Title = ({ children, right }) => <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}><h2 style={{ margin: 0, fontSize: 16, color: ds.dark }}>{children}</h2>{right && <span style={{ color: ds.gray, fontSize: 13 }}>{right}</span>}</div>

function Kpi({ label, value, delta, note }) {
  return (
    <div style={{ ...card, padding: '14px 16px', minWidth: 0 }}>
      <div style={{ color: ds.gray, fontSize: 13 }}>{label}</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 26, color: ds.dark }}>{value}</b>
        {delta && <span style={{ fontSize: 13, fontWeight: 700, color: delta.up === null ? ds.gray : delta.up ? '#136B3A' : '#9B1C1C' }}>{delta.up === null ? '' : delta.up ? '▲ ' : '▼ '}{delta.text}</span>}
      </div>
      <div style={{ color: ds.gray, fontSize: 12.5 }}>{note}</div>
    </div>
  )
}

function Bar({ label, value, extra, width, onClick }) {
  const body = (
    <>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 14, marginBottom: 4 }}><span>{label} <span style={{ color: ds.gray, fontSize: 12.5 }}>{extra}</span></span><b>{value}</b></span>
      <span style={{ display: 'block', height: 8, borderRadius: 9, background: '#E8EBF1' }}><span style={{ display: 'block', height: 8, borderRadius: 9, width: `${width}%`, minWidth: width > 0 ? 4 : 0, background: BLUE }} /></span>
    </>)
  const look = { display: 'block', width: '100%', textAlign: 'left', color: ds.dark }
  return onClick ? <button type="button" onClick={onClick} style={{ ...look, background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: ds.fontDm }}>{body}</button> : <div style={look}>{body}</div>
}

function Chart({ days }) {
  const max = Math.max(1, ...days.map((x) => x.revenue_kobo))
  const every = Math.ceil(days.length / 10)
  const few = days.length <= 10
  const short = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', few ? { weekday: 'short', day: 'numeric' } : { day: 'numeric', month: 'short' })
  return (
    <div role="img" aria-label={`Room revenue by day: ${days.map((x) => `${niceDay(x.date)} ${money(x.revenue_kobo)}`).join(', ')}`}
      style={{ display: 'flex', gap: few ? 8 : 2, height: 210, marginTop: 'auto' }}>
      {days.map((x, i) => (
        <div key={x.date} title={`${niceDay(x.date)}: ${money(x.revenue_kobo)}, ${x.sold} room${x.sold === 1 ? '' : 's'}`} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }}>
          {few && <span style={{ fontSize: 12.5, fontWeight: 700, color: ds.dark, whiteSpace: 'nowrap' }}>{brief(x.revenue_kobo)}</span>}
          <span style={{ width: few ? '60%' : '100%', maxWidth: 64, height: Math.max(3, Math.round(150 * x.revenue_kobo / max)), borderRadius: '6px 6px 0 0', background: x.revenue_kobo ? BLUE : '#C9D1DC' }} />
          <span style={{ height: 17, fontSize: 12, color: ds.gray, whiteSpace: 'nowrap', overflow: 'visible' }}>{few || i % every === 0 ? short(x.date) : ''}</span>
        </div>))}
    </div>
  )
}

export default function HotelReport({ property }) {
  const isMobile = useIsMobile(1000)
  const [preset, setPreset] = useState('week')
  const [from, setFrom] = useState(addDays(isoToday(), -6))
  const [to, setTo] = useState(isoToday())
  const [got, setGot] = useState(null)     // { key, now, before }
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [allSales, setAllSales] = useState(false)
  const [byDay, setByDay] = useState(false)
  const start = preset === 'week' ? addDays(isoToday(), -6) : preset === 'month' ? addDays(isoToday(), -29) : from
  const end = preset === 'custom' ? to : isoToday()
  const key = `${start}:${end}`

  useEffect(() => {
    let live = true
    const length = Math.round((new Date(`${end}T12:00:00`) - new Date(`${start}T12:00:00`)) / 86400000) + 1
    // DASH-SPEED-1: the last figures at once, then this period, and the period before (only for the comparison) last
    const k = `${start}:${end}`
    const name = `hotel-report:${property.id}:${k}`
    const last = readScreen(name)
    if (last?.now) setGot({ key: k, now: last.now, before: last.before ?? null })
    getHotelReport(property.id, start, end).then((now) => {
      if (!live) return null
      setGot((g) => ({ key: k, now, before: g?.key === k ? g.before : null })); setErr('')
      return getHotelReport(property.id, addDays(start, -length), addDays(start, -1)).catch(() => null).then((before) => {
        if (!live) return
        setGot({ key: k, now, before })
        writeScreen(name, { now, before })
      })
    }).catch((e) => { if (live) setErr(hospError(e)) })
    return () => { live = false }
  }, [property.id, start, end])

  const run = async (fn, ok) => {
    setBusy(true); setErr(''); setNote('')
    try { const r = await fn(); setNote(ok(r)) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const d = got && got.key === key ? got.now : null
  const p = got && got.key === key ? got.before : null
  const r = d?.rooms
  const open = (source) => goHosp('hosp-res', { tab: 'bookings', show: 'stayed', source, from: start, to: end })
  const days = d ? Math.max(1, d.days || d.rooms.by_day.length) : 1
  const vs = `against the ${days} day${days === 1 ? '' : 's'} before`
  const sold = d ? d.revenue.departments.filter((x) => x.amount_kobo > 0) : []   // short stays come as their own line
  const sp = d ? d.spending : null   // GUEST-BAL-1: only tells the reader where the figures are now
  const unsold = d ? d.revenue.departments.filter((x) => !x.amount_kobo).map((x) => x.label.toLowerCase()) : []
  const cols = (n) => ({ display: 'grid', gap: 12, gridTemplateColumns: isMobile ? '1fr' : n })

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 2, padding: 2, border: `1.5px solid ${ds.border}`, borderRadius: 12, background: '#fff' }}>
          {PRESETS.map(([k, l]) => <button key={k} type="button" aria-pressed={preset === k} onClick={() => setPreset(k)}
            style={{ border: 0, borderRadius: 9, minHeight: 36, padding: '0 14px', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, background: preset === k ? BLUE : 'transparent', color: preset === k ? '#fff' : ds.gray }}>{l}</button>)}
        </div>
        {preset === 'custom' && <>
          <div><label style={lab} htmlFor="hr-f">From</label><input id="hr-f" style={inp} type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></div>
          <div><label style={lab} htmlFor="hr-t">To</label><input id="hr-t" style={inp} type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></div></>}
        <span style={{ color: ds.gray, fontSize: 13.5 }}>{niceDay(start)} to {niceDay(end)}</span>
        <span style={{ flex: 1 }} />
        <button type="button" style={disabled(btnG, busy || !d)} disabled={busy || !d} onClick={() => run(() => downloadHotelReport(property.id, start, end), () => 'The PDF has been downloaded.')}>Download PDF</button>
        <button type="button" style={disabled(btnP, busy || !d)} disabled={busy || !d} onClick={() => run(() => emailHotelReport(property.id, start, end), (x) => `Sent to ${x.sent_to.join(', ')}.`)}>Email me this report</button>
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {note && <div role="status" style={{ color: '#17714A', fontSize: 14 }}>{note}</div>}
      {!d ? (!err && <div style={{ color: ds.gray }}><Loading icon="reports" text="Putting your report together…" /></div>) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${isMobile ? 150 : 210}px, 1fr))`, gap: 12 }}>
            <Kpi label="Total revenue" value={money(d.revenue.total_kobo)} delta={p && change(d.revenue.total_kobo, p.revenue.total_kobo)} note={vs} />
            <Kpi label="Occupancy" value={`${r.occupancy_pct}%`} delta={p && change(r.occupancy_pct, p.rooms.occupancy_pct, true)} note={`${r.sold_nights} of ${r.available_nights} room nights`} />
            <Kpi label="Average daily rate" value={money(r.adr_kobo)} delta={p && change(r.adr_kobo, p.rooms.adr_kobo)} note="per night sold" />
            <Kpi label="RevPAR" value={money(r.revpar_kobo)} delta={p && change(r.revpar_kobo, p.rooms.revpar_kobo)} note="per room for sale" />
          </div>

          <div style={cols('minmax(0, 2fr) minmax(0, 1fr)')}>
            <div style={box}>
              <Title right={<button type="button" style={{ ...linkBtn, marginTop: 0, minHeight: 24 }} aria-expanded={byDay} onClick={() => setByDay((v) => !v)}>{byDay ? 'Hide figures' : 'Show figures'}</button>}>Room revenue by day</Title>
              <Chart days={r.by_day} />
              {byDay && <Table head={['Day', 'Rooms sold', 'Room revenue']} right={[1, 2]} rows={r.by_day.map((x) => [niceDay(x.date), x.sold, money(x.revenue_kobo)])} />}
            </div>
            <div style={box}>
              <Title>Where the money came from</Title>
              {sold.length === 0 && <div style={{ color: ds.gray, fontSize: 14 }}>Nothing in this period.</div>}
              {sold.map((x) => <Bar key={x.key} label={x.label} extra={share(x.amount_kobo, d.revenue.total_kobo)} value={money(x.amount_kobo)} width={Math.round(100 * x.amount_kobo / d.revenue.total_kobo)} />)}
              {sold.length > 0 && unsold.length > 0 && <div style={{ color: ds.gray, fontSize: 13 }}>No {unsold.join(' or ')} sales.</div>}
            </div>
          </div>

          <div style={cols('repeat(3, minmax(0, 1fr))')}>
            <div style={box}>
              <Title>Bookings by channel</Title>
              {channels(r.by_source).map((c) => <Bar key={c.key} label={c.label} extra={`${c.nights} night${c.nights === 1 ? '' : 's'}`} value={money(c.revenue_kobo)} width={c.width} onClick={() => open(c.key)} />)}
              <button type="button" style={linkBtn} onClick={() => open('all')}>See these bookings →</button>
            </div>
            <div style={box}>
              <Title>Top sellers</Title>
              <Table head={['Item', 'Sold', 'Amount']} right={[1, 2]} rows={(allSales ? d.top_dishes : d.top_dishes.slice(0, 5)).map((x) => [x.name, x.quantity, money(x.amount_kobo)])} />
              {allSales && d.revenue.sections.length > 0 && <><div style={lab}>By menu section</div>
                <Table head={['Section', 'Sold', 'Amount']} right={[1, 2]} rows={d.revenue.sections.map((x) => [`${x.section} (${x.outlet})`, x.quantity, money(x.amount_kobo)])} /></>}
              {d.top_dishes.length > 0 && <button type="button" style={linkBtn} aria-expanded={allSales} onClick={() => setAllSales((v) => !v)}>{allSales ? 'Show less' : 'All dishes and drinks →'}</button>}
            </div>
            <div style={box}>
              <Title>Stock and cleaning</Title>
              <div style={{ fontSize: 14, color: ds.dark }}>Stock worth <b>{nairaShort(d.stock.value)}</b> · wasted <b>{nairaShort(d.wastage.total)}</b></div>
              {d.wastage.items.length > 0 && <Table head={['Wasted item', 'Times', 'Value']} right={[1, 2]} rows={d.wastage.items.map((x) => [x.label, x.times, nairaShort(x.value)])} />}
              {d.stock.missing_cost > 0 && <Fix title={`${d.stock.missing_cost} item${d.stock.missing_cost === 1 ? ' has' : 's have'} no cost price`} sub="Stock value is too low" action="Add cost" onClick={() => goHosp('hosp-stock')} />}
              {d.cleaning.done === 0
                ? <Fix title="No rooms cleaned" sub="No finished cleaning jobs in this period" action="Open" onClick={() => goHosp('hosp-hk')} />
                : <div style={{ fontSize: 14, color: ds.dark, borderTop: `1px solid ${ds.border}`, paddingTop: 9 }}><b>{d.cleaning.done}</b> rooms cleaned, average <b>{d.cleaning.avg_minutes} min</b> (fastest {d.cleaning.fastest_minutes}, slowest {d.cleaning.slowest_minutes})</div>}
            </div>
          </div>
          {sp && <div style={{ color: ds.gray, fontSize: 13.5 }}>Guest balances are in <button type="button" style={{ ...linkBtn, marginTop: 0, minHeight: 0, display: 'inline' }} onClick={() => goHosp('accounts', { tab: 'reports', kind: 'guest-balances' })}>Accounts › Reports</button>.</div>}
          <div style={{ color: ds.gray, fontSize: 12.5 }}>Room revenue counts guests who checked in. Short stays are in revenue on the day they start, but not in room nights or the daily rate. Restaurant and bar figures are before VAT and service charge.</div>
        </>)}
    </div>
  )
}

function Fix({ title, sub, action, onClick }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', borderTop: `1px solid ${ds.border}`, paddingTop: 9 }}>
      <div style={{ flex: 1 }}><div style={{ fontSize: 14, fontWeight: 700, color: ds.dark }}>{title}</div><div style={{ color: ds.gray, fontSize: 12.5 }}>{sub}</div></div>
      <button type="button" style={{ ...btnG, minHeight: 38 }} onClick={onClick}>{action}</button>
    </div>
  )
}
