/**
 * frontend/src/modules/hospitality/OrderHistory.jsx
 * HOSP-9d - Restaurant & Bar > Order history (was All orders). POS-2: a table, a page at a time, grouped by day, with the count and total of
 * everything that matches the filters, and a download of the same. Tap an order to open it beside the list.
 * HISTORY-FIND-1: a receipt column, search by receipt or item with how many were sold, and your own dates.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Search, Download, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, naira } from '../inventory/stockUi'
import { QuietTabs, Drop, Radios } from './toolbarUi'
import { outline } from './toolbarStyles'
import { Dot, Pager, ListFrame } from './listUi'
import { headRow, bodyRow, clip } from './listStyles'
import { toCsv } from './bookingsLogic'
import { getOrderHistory, getSalesPoints, hospError, toNaira } from '../../services/hospitality.service'
import { OrderScreen } from './OrdersModule'
import PointSummary from './PointSummary'   // TRAIL-2
import HistoryDates from './HistoryDates'   // HISTORY-FIND-1
import { periodParams, pieces } from './historyDates'

const money = (k) => naira(toNaira(k))
const OUTLET = { restaurant: 'Counter', bar: 'Bar', room_service: 'Room service' }
const FILTERS = [['all', 'All'], ['open', 'Open'], ['paid', 'Paid'], ['room', 'On room bill'], ['cancelled', 'Cancelled']]
const SIZES = [25, 50, 100]
const WORD = { open: 'open', paid: 'paid', charged: 'on the room bill', void: 'cancelled' }
const GRID = '52px 48px 84px minmax(120px,180px) minmax(150px,1fr) 100px 112px 90px'
const at = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '')
const dayName = (d) => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
  const text = new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: d.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' })
  return d === today ? `Today, ${new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : text
}
const place = (o) => `${o.room_number ? `Room ${o.room_number}` : o.table_name ? `Table ${o.table_name}` : OUTLET[o.outlet] || 'Order'}${o.section_name ? ` · ${o.section_name}` : ''}`
const dotKey = (o) => (o.status === 'open' ? o.state : o.status)
const takenBy = (o) => (o.taken_by ? `${o.taken_by}${o.rung_up_from ? ` (${o.rung_up_from})` : ''}` : '')   // TRAIL-2
const itemsText = (o) => `${o.items.join(', ')}${o.line_count > o.items.length ? '…' : ''}`
const marked = (text, needle) => pieces(text, needle).map(([part, hit], i) => (hit ? <mark key={i} style={{ background: '#FFEAA6', color: 'inherit', borderRadius: 3 }}>{part}</mark> : part))

export default function OrderHistory({ property, setErr }) {
  const phone = useIsMobile()
  const [status, setStatus] = useState('all')
  const [period, setPeriod] = useState({ key: '7' })
  const [point, setPoint] = useState('')
  const [via, setVia] = useState(false)              // TRAIL-2: only orders rung up from another point
  const [points, setPoints] = useState([])
  const [q, setQ] = useState('')
  const [find, setFind] = useState('')                  // what is actually searched: q, a moment after typing stops
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(25)
  const [data, setData] = useState(null)
  const [current, setCurrent] = useState('')
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const asked = useRef(0)
  useEffect(() => { getSalesPoints(property.id).then((d) => setPoints(d?.points || [])).catch(() => setPoints([])) }, [property.id])
  useEffect(() => { const t = setTimeout(() => { setFind(q.trim()); setPage(1) }, 350); return () => clearTimeout(t) }, [q])
  const params = useCallback((extra) => ({ status, ...periodParams(period), ...(point ? { point_id: point } : {}), ...(via ? { via: 'elsewhere' } : {}), ...(find ? { q: find } : {}), ...extra }), [status, period, point, via, find])
  const load = useCallback(() => {
    const mine = ++asked.current                        // an older answer arriving late is ignored
    return getOrderHistory(property.id, params({ page, page_size: size })).then((d) => { if (mine === asked.current) setData(d) }).catch((e) => setErr(hospError(e)))
  }, [property.id, params, page, size, setErr])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60000); return () => clearInterval(t) }, [load])
  const change = (fn) => (v) => { fn(v); setPage(1) }
  const close = () => { setCurrent(''); setAdding(false); load() }
  const download = async () => {
    setSaving(true); setErr('')
    try {
      const all = await getOrderHistory(property.id, params({ export: true }))
      const csv = toCsv(['No.', 'Receipt', 'Date', 'Time', 'Where', 'Guest', 'Items', 'Taken by', 'Closed by', 'Status', 'Total (naira)', 'Reason'],
        all.items.map((o) => [o.number, o.receipt_number, o.day, at(o.opened_at), place(o), o.guest_name, o.items.join(', '), o.taken_by, o.closed_by, WORD[o.status] || o.status, toNaira(o.total_kobo), o.void_reason]))
      const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url; a.download = `Orders ${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })}.csv`
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setErr(hospError(e)) } finally { setSaving(false) }
  }
  const items = data?.items || []
  const groups = []
  for (const o of items) {
    if (!groups.length || groups[groups.length - 1].day !== o.day) groups.push({ day: o.day, rows: [] })
    groups[groups.length - 1].rows.push(o)
  }
  const dayHead = (d) => {
    const sum = data.days[d]
    return (
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: phone ? '0 12px' : '0 16px', minHeight: 30, alignItems: 'center', background: '#F8F9FB', borderBottom: `1px solid ${ds.border}`, fontSize: 12, fontWeight: 700, color: ds.gray, position: 'sticky', top: 0, zIndex: 1 }}>
        <span>{dayName(d)}</span><span>{sum ? `${sum.count.toLocaleString('en-NG')} order${sum.count === 1 ? '' : 's'} · ${money(sum.total_kobo)}` : ''}</span>
      </div>)
  }
  const row = (o) => {
    const open = () => setCurrent(o.id)
    const total = o.status === 'void' ? '—' : money(o.total_kobo)
    if (phone) {
      return (
        <button key={o.id} type="button" onClick={open} style={{ display: 'flex', gap: 10, width: '100%', textAlign: 'left', background: '#fff', border: 0, borderBottom: `1px solid ${ds.border}`, padding: '10px 12px', cursor: 'pointer', font: 'inherit' }}>
          <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, fontSize: 14, color: ds.dark }}>{place(o)}</span>
            <span style={{ ...clip, display: 'block', fontSize: 12.5, color: ds.gray }}>#{o.number} · {at(o.opened_at)}{o.receipt_number ? <> · <strong style={{ color: ds.teal }}>{marked(o.receipt_number, find)}</strong></> : null}{o.taken_by ? ` · ${takenBy(o)}` : ''}</span>
            <span style={{ ...clip, display: 'block', fontSize: 12.5, color: ds.gray }}>{marked(itemsText(o), find)}</span></span>
          <span style={{ textAlign: 'right', flex: 'none' }}><span style={{ display: 'block', fontWeight: 700, fontSize: 14, color: ds.dark }}>{total}</span><Dot k={dotKey(o)} /></span>
        </button>)
    }
    return (
      <div key={o.id} role="button" tabIndex={0} aria-label={`Order ${o.number}, ${place(o)}`} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } }}
        style={{ ...bodyRow(GRID), cursor: 'pointer', background: current === o.id ? '#EEF4FE' : '#fff' }}>
        <span style={{ ...clip, color: ds.gray }}>#{o.number}</span>
        <span style={{ color: ds.gray }}>{at(o.opened_at)}</span>
        <span style={{ ...clip, fontWeight: 700, color: o.receipt_number ? ds.teal : ds.gray }}>{o.receipt_number ? marked(o.receipt_number, find) : '—'}</span>
        <span style={{ ...clip, fontWeight: 700 }} title={[place(o), o.guest_name].filter(Boolean).join(' · ')}>{place(o)}</span>
        <span style={clip} title={o.void_reason ? `Cancelled: ${o.void_reason}` : itemsText(o)}>{marked(itemsText(o), find)}</span>
        <span style={{ ...clip, color: ds.gray }} title={o.closed_by ? `Closed by ${o.closed_by}` : undefined}>{takenBy(o) || '—'}</span>
        <span><Dot k={dotKey(o)} /></span>
        <span style={{ textAlign: 'right', fontWeight: 700 }}>{total}</span>
      </div>)
  }
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: phone ? '1 1 100%' : 'none', maxWidth: '100%' }}><QuietTabs label="Show" items={FILTERS} value={status} onChange={change(setStatus)} phone={phone} /></div>
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 0 }}>
          <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input aria-label="Search orders" placeholder="Receipt, order no., item, room, guest or staff" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 38, boxSizing: 'border-box', paddingLeft: 36 }} />
        </div>
        <HistoryDates period={period} onChange={change(setPeriod)} phone={phone} />
        {points.length > 0 && (
          <Drop label={points.find((p) => p.id === point)?.name || 'All points'} active={!!point}>
            {(done) => <Radios name="Sales point" value={point} items={[['', 'All points'], ...points.map((p) => [p.id, p.name])]} onChange={(v) => { change(setPoint)(v); done() }} />}
          </Drop>)}
        <button type="button" style={{ ...outline(false), opacity: saving || !data?.total ? 0.5 : 1 }} disabled={saving || !data?.total} onClick={download}><Download size={14} aria-hidden="true" />{saving ? 'Preparing…' : 'Download'}</button>
      </div>
      {data && <PointSummary cards={data.by_point} point={point} via={via} onPoint={(id) => { setPoint(id); setVia(false); setPage(1) }} onVia={(id) => { setPoint(id); setVia(true); setPage(1) }} />}
      {via && <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13.5, color: ds.dark, background: '#FFF8E6', border: '1px solid #F0D79B', borderRadius: 10, padding: '8px 12px' }}>
        Showing only orders rung up from another sales point.
        <button type="button" onClick={() => { setVia(false); setPage(1) }} style={{ ...outline(false), minHeight: 30, marginLeft: 'auto' }}>Show all</button></div>}
      {data?.sold?.length > 0 && (
        <div role="status" style={{ background: '#EEF4FE', border: '1px solid #CFE0F8', borderRadius: 12, padding: '10px 14px', fontSize: 14, color: ds.dark, display: 'grid', gap: 2 }}>
          {data.sold.map((x) => <span key={x.name}><strong>{x.name}</strong>: {x.quantity.toLocaleString('en-NG')} sold in these orders, <strong>{money(x.amount_kobo)}</strong>.</span>)}
        </div>)}
      {!data ? <div style={{ color: ds.gray }}><Loading list /></div> : (
        <ListFrame height={phone ? null : 'fill'}>
          {!phone && <div style={headRow(GRID)}><span>No.</span><span>Time</span><span>Receipt</span><span>Where</span><span>Items</span><span>Taken by</span><span>Status</span><span style={{ textAlign: 'right' }}>Total</span></div>}
          <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
            {items.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>{find || status !== 'all' || point ? 'No order matches these filters.' : 'No orders in this period.'}</p>}
            {groups.map((g) => <div key={g.day}>{dayHead(g.day)}{g.rows.map(row)}</div>)}
          </div>
          <Pager page={data.page} size={data.page_size} total={data.total} noun={data.total === 1 ? 'order' : 'orders'} onPage={setPage} numbers={!phone}>
            <span style={{ marginRight: 12 }}>Total for these filters <strong style={{ color: ds.dark }}>{money(data.total_kobo)}</strong></span>
            {data.total > SIZES[0] && (
              <select aria-label="Orders per page" value={size} onChange={(e) => change(setSize)(Number(e.target.value))} style={{ border: 0, background: 'none', color: ds.gray, fontSize: 13, fontFamily: ds.fontDm, marginRight: 8 }}>
                {SIZES.map((n) => <option key={n} value={n}>{n} per page</option>)}</select>)}
          </Pager>
        </ListFrame>)}
      {current && (
        <>
          <div onClick={close} style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal, background: 'rgba(15,27,45,.35)' }} />
          <div role="dialog" aria-modal="true" aria-label="Order" onKeyDown={(e) => { if (e.key === 'Escape') close() }}
            style={{ position: 'fixed', top: 0, right: 0, bottom: 0, zIndex: ds.z.modal + 1, width: phone ? '100%' : adding ? 'min(1040px, 94vw)' : 'min(620px, 94vw)', background: '#F6F8FB', boxShadow: '-18px 0 44px rgba(16,24,40,.18)', overflowY: 'auto', padding: 12, boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
              <button type="button" autoFocus aria-label="Close" onClick={close} style={{ ...outline(false), minWidth: 40, justifyContent: 'center' }}><X size={16} aria-hidden="true" /></button>
            </div>
            <OrderScreen key={current} orderId={current} property={property} setErr={setErr} onMode={setAdding} onDeleted={close} inPanel />
          </div>
        </>)}
    </div>
  )
}
