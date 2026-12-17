/**
 * frontend/src/modules/deliveries/DeliveryReport.jsx
 * DELIVERY-3 — the delivery report: on time / late, couldn't deliver, by driver and by location,
 * delivery costs against sales, and deliveries whose money is still to collect. CSV download.
 */
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnG, errBox, units, nairaShort, th, td } from '../inventory/stockUi'
import { niceDate } from '../invoices/invoiceUi'
import { getDeliveryReport, downloadDeliveryReport, stockError } from '../../services/inventory.service'

const ymd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
const pct = (a, b) => (b ? `${Math.round((a * 100) / b)}%` : '–')

export default function DeliveryReport({ locationId, isMobile }) {
  const [range, setRange] = useState(() => { const e = new Date(); const s = new Date(); s.setDate(e.getDate() - 29); return { start: ymd(s), end: ymd(e) } })
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const params = { start: range.start, end: range.end, ...(locationId ? { location_id: locationId } : {}) }
  const key = JSON.stringify(params)

  useEffect(() => {
    let live = true
    getDeliveryReport(JSON.parse(key))
      .then((r) => { if (live) { setData(r); setErr('') } })
      .catch((e) => { if (live) setErr(stockError(e, 'Could not load the report. Please refresh.')) })
    return () => { live = false }
  }, [key])

  const download = async () => {
    setBusy(true)
    try { await downloadDeliveryReport(params) } catch (e) { setErr(stockError(e, 'The download did not work. Please try again.')) }
    setBusy(false)
  }

  const tile = (label, value, sub, tone) => (
    <div style={{ ...card, padding: '14px 16px', flex: '1 1 150px' }}>
      <div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: tone || ds.dark, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 2 }}>{sub}</div>}
    </div>
  )
  const table = (title, first, rows) => (
    <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
      <h2 style={{ fontSize: 15, margin: 0, padding: '14px 16px 6px', color: ds.dark }}>{title}</h2>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
        <thead><tr style={{ background: '#F4F6F8', color: ds.gray, textAlign: 'left' }}>
          <th style={th}>{first}</th><th style={th}>Trips</th><th style={th}>Delivered</th><th style={th}>On time</th>
          <th style={th}>Late</th><th style={th}>Tries that failed</th><th style={th}>Not delivered yet</th><th style={th}>Delivery cost</th><th style={th}>Cost / sales</th>
        </tr></thead>
        <tbody>{rows.map((g) => (
          <tr key={g.name} style={{ borderTop: `1px solid ${ds.border}` }}>
            <td style={{ ...td, fontWeight: 600 }}>{g.name}</td><td style={td}>{units(g.trips)}</td><td style={td}>{units(g.delivered)}</td>
            <td style={td}>{units(g.on_time)} <span style={{ color: ds.gray }}>({pct(g.on_time, g.delivered)})</span></td>
            <td style={{ ...td, color: g.late ? '#9B2C2C' : undefined }}>{units(g.late)}</td>
            <td style={{ ...td, color: g.tries_failed ? '#9B2C2C' : undefined }}>{units(g.tries_failed)}</td>
            <td style={td}>{units(g.not_yet)}</td><td style={td}>{nairaShort(g.fees)}</td>
            <td style={td}>{g.fee_share == null ? '–' : `${g.fee_share}%`}</td>
          </tr>))}</tbody>
      </table>
    </div>
  )

  const t = data?.totals
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="date" aria-label="From" style={{ ...inp, width: 'auto' }} value={range.start} max={range.end} onChange={(e) => e.target.value && setRange((x) => ({ ...x, start: e.target.value }))} />
        <input type="date" aria-label="To" style={{ ...inp, width: 'auto' }} value={range.end} min={range.start} onChange={(e) => e.target.value && setRange((x) => ({ ...x, end: e.target.value }))} />
        <button type="button" style={{ ...btnG, marginLeft: isMobile ? 0 : 'auto' }} disabled={busy || !data} onClick={download}><Download size={16} />{busy ? 'Downloading…' : 'Download (CSV)'}</button>
      </div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {!data && !err && <p style={{ color: ds.gray }}><Loading icon="reports" text="Putting your report together…" /></p>}
      {t && <>
        <p style={{ margin: 0, color: ds.gray, fontSize: 13.5 }}>{niceDate(data.start)} to {niceDate(data.end)}. A delivered trip counts on the day it was delivered; the others on the day they were booked for.</p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {tile('Delivered', units(t.delivered), `of ${units(t.trips)} trips`)}
          {tile('On time', pct(t.on_time, t.delivered), `${units(t.late)} late`, t.late ? '#C05A00' : undefined)}
          {tile("Tries that failed", units(t.tries_failed), `${units(t.not_yet)} not delivered yet`, t.tries_failed ? '#9B2C2C' : undefined)}
          {tile('Days from sale to delivery', t.avg_days == null ? '–' : t.avg_days, 'average, from the invoice date')}
          {tile('Delivery cost', nairaShort(t.fees), t.fee_share == null ? 'no delivered sales' : `${t.fee_share}% of ${nairaShort(t.sales)} delivered`)}
          {tile('Money to collect', nairaShort(t.to_collect), `${units(t.to_collect_count)} delivered, not paid yet`, t.to_collect ? '#8A4B00' : undefined)}
        </div>
        {t.trips === 0 ? (
          <div style={{ ...card, textAlign: 'center', color: ds.gray }}>No deliveries in these dates.</div>
        ) : <>
          {table('By driver', 'Driver', data.drivers)}
          {data.locations.length > 1 && table('By location', 'Location', data.locations)}
        </>}
        {data.collect.length > 0 && (
          <div style={{ ...card, display: 'grid', gap: 8 }}>
            <h2 style={{ fontSize: 15, margin: 0, color: ds.dark }}>Delivered, money still to collect</h2>
            {data.collect.map((c) => (
              <div key={`${c.number}-${c.delivered}`} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 14, borderTop: `1px solid ${ds.border}`, paddingTop: 8 }}>
                <b style={{ flex: 1, minWidth: 180 }}>{c.number} · {c.customer || 'Customer'}</b>
                <span>{nairaShort(c.owed)}</span>
                <span style={{ color: ds.gray }}>Driver: {c.driver}</span>
                <span style={{ color: c.days > 2 ? '#9B2C2C' : ds.gray }}>{c.days === 0 ? 'delivered today' : `${c.days} day${c.days === 1 ? '' : 's'} ago`}</span>
              </div>
            ))}
            <p style={{ margin: 0, color: ds.gray, fontSize: 13 }}>Record the payment on each invoice once the money is in.</p>
          </div>
        )}
      </>}
    </div>
  )
}
