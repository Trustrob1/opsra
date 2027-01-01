/** LAUNDRY-3: the orders board. A list with tabs; opening an order shows it for counting, pricing, moving on and payment. */
import { useCallback, useEffect, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getLaundryOrders, laundryError } from '../../services/laundry.service'
import LaundryNewOrder from './LaundryNewOrder'
import LaundryOrder from './LaundryOrder'
import { dayName, naira } from './public/money'
import { STATUS, orderNo, speedPill, pill, stepLabel } from './orderText'
import { card, ghost, h1, MUTED, note, page, primary, sub } from './ui'

const TABS = [['all', 'All'], ['new', 'New'], ['picked_up', 'Picked up'], ['washing', 'Washing'], ['ready', 'Ready'], ['out', 'Out'], ['visits', 'Visits'], ['unpaid', 'To be paid'], ['done', 'Done']]
const inTab = (o, t) => (t === 'all' || t === 'done' ? true : t === 'visits' ? o.visit_only : t === 'unpaid' ? o.payment_status === 'unpaid' && o.status === 'delivered' : o.status === t)

export default function LaundryOrders() {
  const isMobile = useIsMobile()
  const [tab, setTab] = useState('all')
  const [orders, setOrders] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const [adding, setAdding] = useState(false)
  const view = tab === 'done' ? 'done' : 'open'

  const load = useCallback(() => getLaundryOrders(view).then((d) => { setOrders(d.orders); setError('') })
    .catch((e) => setError(laundryError(e))), [view])
  useEffect(() => {
    if (open || adding) return undefined
    load()
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60000)   // new bookings appear by themselves
    return () => clearInterval(timer)
  }, [load, open, adding])

  if (adding) return <LaundryNewOrder onBack={() => setAdding(false)} onSaved={(id) => { setAdding(false); setOpen(id) }} />
  if (open) return <LaundryOrder id={open} onBack={() => setOpen(null)} />
  const rows = (orders || []).filter((o) => inTab(o, tab))
  const count = (t) => (view === 'open' && t !== 'done' && orders ? ` ${orders.filter((o) => inTab(o, t)).length}` : '')
  const when = (o) => (o.visit_only ? `Visit ${dayName(o.visit_date)}` : `Pickup ${dayName(o.pickup_date)}`)
  const next = (o) => <button type="button" style={{ ...(o.status === 'delivered' || o.status === 'cancelled' ? ghost : primary), minHeight: 40, padding: '0 16px', fontSize: 13.5, whiteSpace: 'nowrap' }} onClick={() => setOpen(o.id)}>{stepLabel(o)}</button>
  const total = (o) => (o.pieces ? `${naira(o.total)}${o.has_quote ? ' + quote' : ''}` : 'Not counted')
  const via = (o) => (o.source === 'phone' ? ' · Phone' : o.source === 'whatsapp' ? ' · WhatsApp' : '')
  const cols = { display: 'grid', gridTemplateColumns: '76px minmax(0,1.4fr) 108px 44px 110px 120px 150px', gap: 10, alignItems: 'center', padding: '0 16px' }

  return (
    <div style={{ ...page(isMobile), maxWidth: 1100 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'start' }}>
        <div><h1 style={h1}>Orders</h1><p style={sub}>Emergency and Urgent orders are listed first.</p></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button type="button" style={{ ...primary, minHeight: 40, padding: '0 16px', fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setAdding(true)}><Plus size={15} />New order</button>
          <button type="button" style={ghost} onClick={load}><RefreshCw size={15} />Refresh</button>
        </div>
      </div>
      {error && <div role="alert" style={note(false)}>{error}</div>}
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8, marginBottom: 8 }}>
        {TABS.map(([key, text]) => (
          <button type="button" key={key} aria-pressed={tab === key} onClick={() => { setTab(key); if ((key === 'done') !== (tab === 'done')) setOrders(null) }}
            style={{ ...(tab === key ? primary : ghost), minHeight: 40, padding: '0 16px', fontSize: 13.5, whiteSpace: 'nowrap', flex: 'none' }}>{text}{count(key)}</button>))}
      </div>
      {!orders ? (!error && <p style={{ color: MUTED }}>Loading…</p>) : !rows.length ? (
        <div style={{ ...card, color: MUTED }}>{tab === 'all' ? 'No open orders. New bookings from your QR code appear here.' : 'No orders here.'}</div>
      ) : isMobile ? rows.map((o) => (
        <div key={o.id} style={{ ...card, marginBottom: 10, padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong>{orderNo(o.number)}</strong><span style={speedPill(o.speed)}>{o.speed[0].toUpperCase() + o.speed.slice(1)}</span></div>
          <div style={{ marginTop: 6, fontSize: 14 }}>{o.customer_name}{o.area_name ? ` · ${o.area_name}` : ''}</div>
          <div style={{ fontSize: 13, color: MUTED }}>{when(o)} · {o.pieces} pcs · {STATUS[o.status]}{o.payment_status === 'paid' ? ' · Paid' : ''}{via(o)}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10 }}><strong>{total(o)}</strong>{next(o)}</div>
        </div>
      )) : (
        <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
          <div style={{ ...cols, height: 44, fontSize: 12.5, fontWeight: 700, color: MUTED }}><span>Order</span><span>Customer</span><span>Speed</span><span>Pcs</span><span>Total</span><span>Status</span><span>Next step</span></div>
          {rows.map((o) => (
            <div key={o.id} style={{ ...cols, minHeight: 66, borderTop: '1px solid #EDF4F3', fontSize: 14 }}>
              <button type="button" onClick={() => setOpen(o.id)} style={{ border: 0, background: 'none', padding: 0, font: 'inherit', fontWeight: 700, color: 'inherit', cursor: 'pointer', textAlign: 'left', textDecoration: 'underline' }}>{orderNo(o.number)}</button>
              <span style={{ minWidth: 0 }}>{o.customer_name}{o.area_name ? ` · ${o.area_name}` : ''}<br /><small style={{ color: MUTED }}>{when(o)}{via(o)}</small></span>
              <span><span style={speedPill(o.speed)}>{o.speed[0].toUpperCase() + o.speed.slice(1)}</span></span>
              <span>{o.pieces}</span>
              <strong>{total(o)}</strong>
              <span>{STATUS[o.status]}<br />{o.payment_status === 'paid' && <span style={pill}>Paid</span>}</span>
              {next(o)}
            </div>))}
        </div>)}
    </div>
  )
}
