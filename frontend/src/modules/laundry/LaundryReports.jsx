/** LAUNDRY-4: money received, orders, what is still owed and what sells, for a period. */
import { useCallback, useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getLaundryReport, laundryError } from '../../services/laundry.service'
import { naira } from './public/money'
import { orderNo, STATUS } from './orderText'
import { card, ghost, h1, h2, input, label, MUTED, note, page, primary, SOFT, sub, TEAL } from './ui'

const PERIODS = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Choose dates']]
const SPEED = { regular: 'Regular', urgent: 'Urgent', emergency: 'Emergency' }

/** A value that a spreadsheet would read as a formula is kept as text. */
const cell = (v) => {
  const s = String(v ?? '')
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`
}

function download(r) {
  const head = ['Order', 'Placed', 'Customer', 'Status', 'Total', 'Discount', 'Payment', 'Method', 'Paid on']
  const rows = r.rows.map((o) => [orderNo(o.number), String(o.created_at || '').slice(0, 10), o.customer_name, STATUS[o.status], o.total,
    Number(o.discount || 0) + Number(o.staff_discount || 0), o.payment_status, o.payment_method, String(o.paid_at || '').slice(0, 10)])
  const url = URL.createObjectURL(new Blob([`\ufeff${[head, ...rows].map((x) => x.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `laundry-orders-${r.from}-to-${r.to}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

function Bars({ title, hint, rows, empty }) {
  const top = Math.max(1, ...rows.map((x) => x.n))
  return (
    <section style={{ ...card, marginBottom: 0 }}>
      <h2 style={h2}>{title}</h2>
      {hint && <p style={{ ...sub, margin: '0 0 10px' }}>{hint}</p>}
      {!rows.some((x) => x.n) && <p style={{ ...sub, margin: 0 }}>{empty}</p>}
      {rows.some((x) => x.n) && rows.map((x) => (
        <div key={x.name} style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 1fr) 2fr auto', gap: 10, alignItems: 'center', fontSize: 14, padding: '5px 0' }}>
          <span>{x.name}</span>
          <span style={{ height: 10, borderRadius: 999, background: SOFT }}><span style={{ display: 'block', height: 10, borderRadius: 999, width: `${(x.n / top) * 100}%`, background: TEAL }} /></span>
          <strong style={{ textAlign: 'right', minWidth: 44 }}>{x.text}</strong>
        </div>))}
    </section>)
}

export default function LaundryReports() {
  const isMobile = useIsMobile()
  const [period, setPeriod] = useState('month')
  const [dates, setDates] = useState({ from: '', to: '' })
  const [r, setR] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback((params) => {
    getLaundryReport(params).then((d) => { setError(''); setR(d) }).catch((e) => { setR(null); setError(laundryError(e)) })
  }, [])
  useEffect(() => { if (period !== 'custom') load({ period }) }, [period, load])

  const stat = (name, value, hint) => (
    <div style={{ ...card, marginBottom: 0 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: MUTED }}>{name}</div>
      <div style={{ fontSize: 26, fontWeight: 800, margin: '4px 0' }}>{value}</div>
      <div style={{ fontSize: 13, color: MUTED }}>{hint}</div>
    </div>)
  const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 16, marginBottom: 16, alignItems: 'start' })

  return (
    <div style={page(isMobile)}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <h1 style={h1}>Reports</h1>
        {r && <button type="button" style={ghost} onClick={() => download(r)}><Download size={15} />Download CSV</button>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {PERIODS.map(([k, name]) => (
          <button type="button" key={k} aria-pressed={period === k} style={period === k ? { ...primary, minHeight: 40, padding: '0 16px', fontSize: 14 } : ghost}
            onClick={() => { setPeriod(k); setError(''); setR(null) }}>{name}</button>))}
      </div>
      {period === 'custom' && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', marginBottom: 14 }}>
          <label><span style={label}>From</span><input style={input} type="date" value={dates.from} onChange={(e) => setDates({ ...dates, from: e.target.value })} /></label>
          <label><span style={label}>To</span><input style={input} type="date" value={dates.to} onChange={(e) => setDates({ ...dates, to: e.target.value })} /></label>
          <button type="button" style={{ ...primary, minHeight: 40 }} disabled={!dates.from || !dates.to} onClick={() => load({ period: 'custom', ...dates })}>Show</button>
        </div>)}
      {error && <div role="alert" style={note(false)}>{error}</div>}
      {!r && !error && period !== 'custom' && <p style={{ color: MUTED }}>Loading…</p>}
      {r && (
        <>
          <div style={grid(190)}>
            {stat('Money received', naira(r.received), `From ${r.paid_orders} paid ${r.paid_orders === 1 ? 'order' : 'orders'}`)}
            {stat('Orders', r.orders, r.cancelled ? `${r.cancelled} cancelled, not counted` : 'Placed in this period')}
            {stat('Not yet paid', naira(r.unpaid), `On ${r.unpaid_orders} ${r.unpaid_orders === 1 ? 'order' : 'orders'}, all dates`)}
            {stat('Discounts given', naira(r.discounts), `On ${r.discounted_orders} ${r.discounted_orders === 1 ? 'order' : 'orders'}`)}
          </div>
          <div style={grid(320)}>
            <Bars title="How customers paid" hint="Delivery money paid to the rider is not counted." empty="No payments in this period."
              rows={r.methods.map((m) => ({ name: m.name, n: m.amount, text: naira(m.amount) }))} />
            <Bars title="Most ordered" hint="By number of pieces." empty="No orders in this period."
              rows={r.items.map((x) => ({ name: x.name, n: x.qty, text: x.qty }))} />
            <Bars title="Speed chosen" empty="No orders in this period."
              rows={r.speeds.map((x) => ({ name: SPEED[x.key], n: x.count, text: x.count }))} />
            <section style={{ ...card, marginBottom: 0 }}>
              <h2 style={h2}>Waiting for payment</h2>
              {r.waiting.length === 0 && <p style={{ ...sub, margin: 0 }}>Nothing is owed.</p>}
              {r.waiting.map((o) => (
                <div key={o.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '7px 0', borderTop: '1px solid #EDF4F3', fontSize: 14 }}>
                  <span>{orderNo(o.number)} · {o.customer_name}<small style={{ display: 'block', color: MUTED }}>{STATUS[o.status]}</small></span>
                  <strong style={{ whiteSpace: 'nowrap' }}>{naira(o.total)}</strong>
                </div>))}
            </section>
          </div>
        </>)}
    </div>
  )
}
