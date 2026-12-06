/**
 * frontend/src/modules/hospitality/OrderHistory.jsx
 * HOSP-9d - Restaurant & Bar > Order history: every order of the last few days in one list (open, fulfilled, cancelled), with where it came from
 * (table or room, guest QR or staff), its stage, its dates, and who took it, closed it and served it. Tap an order to open it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { card, inp, naira } from '../inventory/stockUi'
import { getOrderHistory, hospError, toNaira } from '../../services/hospitality.service'
import { OrderScreen } from './OrdersModule'

const money = (k) => naira(toNaira(k))
const OUTLET = { restaurant: 'Restaurant', bar: 'Bar', room_service: 'Room service' }
const RANGES = [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days']]
const FILTERS = [['all', 'All', () => true], ['open', 'Open', (o) => o.status === 'open'], ['fulfilled', 'Fulfilled', (o) => o.fulfilled], ['cancelled', 'Cancelled', (o) => o.status === 'void']]
const STAGE = {
  not_sent: ['#6B7280', '#EEF0F3', 'Not sent yet'], partly_sent: ['#6B7280', '#EEF0F3', 'Partly sent'], in_kitchen: ['#1D4ED8', '#DBEAFE', 'In the kitchen or bar'],
  preparing: ['#92400E', '#FEF3C7', 'Being prepared'], ready: ['#166534', '#DCFCE7', 'Ready to serve'], served: ['#166534', '#F0FDF4', 'Served'], empty: ['#6B7280', '#EEF0F3', 'Empty'], cancelled: ['#9B2C2C', '#FADADA', 'Cancelled'],
}
const CLOSED = { paid: ['#166534', '#DCFCE7', 'Paid'], charged: ['#1D4ED8', '#DBEAFE', 'Charged to room'] }
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')
const place = (o) => `${o.room_number ? `Room ${o.room_number}` : o.table_name ? `Table ${o.table_name}` : OUTLET[o.outlet] || 'Order'}${o.section_name ? ` · ${o.section_name}` : ''}`

function Chip({ c }) { return <span style={{ background: c[1], color: c[0], fontWeight: 700, fontSize: 12, padding: '2px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>{c[2]}</span> }

export default function OrderHistory({ property, setErr }) {
  const [days, setDays] = useState(7)
  const [f, setF] = useState('all')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState(null)
  const [current, setCurrent] = useState('')
  const load = useCallback(() => { getOrderHistory(property.id, { days, status: 'all' }).then(setRows).catch((e) => setErr(hospError(e))) }, [property.id, days, setErr])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60000); return () => clearInterval(t) }, [load])
  const shown = useMemo(() => {
    const fn = FILTERS.find(([k]) => k === f)[2]
    const needle = q.trim().toLowerCase()
    return (rows || []).filter(fn).filter((o) => !needle || `${o.number} ${place(o)} ${o.guest_name || ''} ${o.taken_by || ''} ${o.closed_by || ''} ${o.served_by || ''}`.toLowerCase().includes(needle))
  }, [rows, f, q])
  if (current) return <OrderScreen key={current} orderId={current} property={property} setErr={setErr} onBack={() => { setCurrent(''); load() }} />
  const count = (fn) => (rows || []).filter(fn).length
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {FILTERS.map(([k, l, fn]) => <button key={k} type="button" aria-pressed={f === k} style={{ ...pill(f === k) }} onClick={() => setF(k)}>{l} · {count(fn)}</button>)}
        <select aria-label="Period" style={{ ...inp, minHeight: 40, width: 'auto' }} value={days} onChange={(e) => { setRows(null); setDays(Number(e.target.value)) }}>
          {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input aria-label="Search orders" style={{ ...inp, minHeight: 40, flex: 1, minWidth: 180 }} placeholder="Search order number, table, room, guest or staff" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!rows ? <div style={{ color: ds.gray }}>Loading…</div> : shown.length === 0
        ? <p style={{ color: ds.gray, margin: 0 }}>{rows.length === 0 ? 'No orders in this period.' : 'No order matches.'}</p>
        : shown.map((o) => {
          const people = [o.taken_by ? `Taken by ${o.taken_by}` : o.via_qr ? 'Guest QR order' : '', o.closed_by ? `${o.status === 'void' ? 'Cancelled' : 'Closed'} by ${o.closed_by}` : '', o.served_by ? `Served by ${o.served_by}` : ''].filter(Boolean)
          const viaQr = o.via_qr && o.taken_by ? 'Guest QR order, confirmed by staff' : ''
          return (
            <button key={o.id} type="button" onClick={() => setCurrent(o.id)} style={{ ...card, padding: 14, textAlign: 'left', cursor: 'pointer', width: '100%', font: 'inherit' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <span><strong style={{ color: ds.dark }}>#{o.number} · {place(o)}</strong>{o.guest_name && <span style={{ color: ds.gray }}> · {o.guest_name}</span>}</span>
                <strong style={{ color: ds.dark }}>{o.status === 'void' ? '' : money(o.total_kobo)}</strong>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6, alignItems: 'center' }}>
                <Chip c={CLOSED[o.status] || STAGE[o.stage] || STAGE.empty} />
                {o.status === 'open' && <Chip c={['#92400E', '#FEF3C7', 'Not paid yet']} />}
                {o.status !== 'open' && o.status !== 'void' && o.stage === 'served' && <Chip c={STAGE.served} />}
                {viaQr && <span style={{ color: ds.gray, fontSize: 13 }}>{viaQr}</span>}
              </div>
              {o.items.length > 0 && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 6 }}>{o.items.join(', ')}{o.item_count > o.items.length ? '…' : ''}</div>}
              <div style={{ color: ds.gray, fontSize: 13, marginTop: 6 }}>
                Opened {when(o.opened_at)}{o.served_at ? ` · served ${when(o.served_at)}` : ''}{o.delivered_at ? ` · delivered ${when(o.delivered_at)}` : ''}{o.settled_at ? ` · ${o.status === 'void' ? 'cancelled' : 'closed'} ${when(o.settled_at)}` : ''}
              </div>
              {(people.length > 0 || o.void_reason) && <div style={{ color: ds.gray, fontSize: 13, marginTop: 2 }}>{[...people, o.void_reason ? `Reason: ${o.void_reason}` : ''].filter(Boolean).join(' · ')}</div>}
            </button>)
        })}
    </div>
  )
}
