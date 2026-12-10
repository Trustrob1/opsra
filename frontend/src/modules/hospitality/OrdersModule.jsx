/**
 * frontend/src/modules/hospitality/OrdersModule.jsx
 * HOSP-6b — Restaurant & Bar › Orders and Kitchen.
 *   Orders: open orders (parked until they are paid), take an order from the menu, send it to the kitchen or bar,
 *           take payment or charge it to a checked-in guest's room, print the bill and the slip.
 *   Kitchen: the tickets being worked on, per kitchen or bar, with Start / Ready / Served.
 * Managers, front desk and cashiers take and settle orders; kitchen staff only see tickets and move them on.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { MapPin, Martini, CookingPot, Search, Plus, Send, Banknote, BedDouble, Printer, Check } from 'lucide-react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, naira } from '../inventory/stockUi'
import {
  getOrders, createOrder, getOrder, addOrderLine, setOrderLineQty, voidOrderLine, sendOrder, settleOrder, deliverOrder, voidOrder,
  getKitchen, setLineStatus, getInHouse, getMenu, getTables, getSalesPoints, getPaymentAccounts, hospError, toNaira,
} from '../../services/hospitality.service'
import { printBill, printSlip } from './printBill'
import GuestOrders from './GuestOrders'
import { Badge } from './PendingBadge'

const tap = { minHeight: 44 }
const withIcon = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }
const POINT_KEY = 'opsra.salesPoint'
const remembered = (pid) => { try { return window.localStorage.getItem(`${POINT_KEY}.${pid}`) || '' } catch { return '' } }
const remember = (pid, id) => { try { window.localStorage.setItem(`${POINT_KEY}.${pid}`, id) } catch { /* private window: not remembered */ } }
const money = (k) => naira(toNaira(k))
const OUTLET = { restaurant: 'Restaurant', bar: 'Bar', room_service: 'Room service' }
const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD'], ['other', 'Other']]
const LINE_STYLE = { new: ['#6B7280', '#EEF0F3', 'Not sent'], sent: ['#1D4ED8', '#DBEAFE', 'Sent'], preparing: ['#92400E', '#FEF3C7', 'Preparing'], ready: ['#166534', '#DCFCE7', 'Ready'], served: ['#166534', '#F0FDF4', 'Served'], void: ['#9B2C2C', '#FADADA', 'Voided'] }
const STOCK_STYLE = { low: ['#C47A00', '#FFF3CC'], out: ['#9B2C2C', '#FADADA'] }
const ORDER_STATUS = { open: 'Open', paid: 'Paid', charged: 'Charged to room', void: 'Cancelled' }
const where = (o) => `${o.room_number ? `Room ${o.room_number}` : o.table_name ? `Table ${o.table_name}` : OUTLET[o.outlet] || 'Order'}${o.section_name ? ` · ${o.section_name}` : ''}`
const ago = (iso) => { if (!iso) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min` }
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '')

function Chip({ style: [fg, bg, label], children }) {
  return <span style={{ background: bg, color: fg, fontWeight: 700, fontSize: 12, padding: '2px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>{children || label}</span>
}

/* ------------------------------------------------------------------ orders list */
export function OrdersTab({ property, setErr, counts = {} }) {
  const [list, setList] = useState(null)
  const [tables, setTables] = useState([])
  const [info, setInfo] = useState(null)                 // the sales points this person may use
  const [chosen, setChosen] = useState(() => remembered(property.id))
  const [q, setQ] = useState('')
  const [current, setCurrent] = useState('')
  const [f, setF] = useState({ outlet: 'restaurant', table_id: '', guest_name: '', reservation_id: '' })
  const [guests, setGuests] = useState([])
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { getOrders(property.id, 'open').then(setList).catch((e) => setErr(hospError(e))) }, [property.id, setErr])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000); return () => clearInterval(t) }, [load])
  useEffect(() => { if (f.outlet === 'room_service') getInHouse(property.id).then((g) => { setGuests(g); setF((x) => (x.reservation_id || !g[0] ? x : { ...x, reservation_id: g[0].reservation_id })) }).catch(() => setGuests([])) }, [f.outlet, property.id])
  useEffect(() => {
    getTables(property.id).then(setTables).catch(() => {})
    getSalesPoints(property.id).then(setInfo).catch(() => setInfo({ points: [], restricted: false, chosen: false, rooms: true }))
  }, [property.id])
  if (current) return <OrderScreen key={current} orderId={current} property={property} setErr={setErr} onBack={() => { setCurrent(''); load() }} />
  const points = (info?.points || []).filter((p) => p.is_active !== false)
  // someone chosen for some points always stands in one of them; everyone else may also look at all of them
  const point = points.find((p) => p.id === chosen) || (info?.chosen ? points[0] : undefined)
  const pick = (id) => { setChosen(id); remember(property.id, id); setF((x) => ({ ...x, table_id: '' })) }
  const canRooms = info ? info.rooms : false
  const room = f.outlet === 'room_service' && canRooms
  const taken = new Set((list || []).map((o) => o.table_name))
  const myTables = tables.filter((t) => t.is_active !== false && (point ? t.section_id === point.id : !info?.restricted || !t.section_id || points.some((p) => p.id === t.section_id)))
  const needle = q.trim().toLowerCase()
  const shown = (list || []).filter((o) => (!point || o.section_id === point.id)
    && (!needle || [`#${o.number}`, o.table_name, o.room_number && `room ${o.room_number}`, o.guest_name, o.section_name].filter(Boolean).join(' ').toLowerCase().includes(needle)))
  const needPoint = !!info?.restricted && info?.chosen && !point
  const stop = busy || needPoint || (room && !f.reservation_id)
  const create = async () => {
    setBusy(true); setErr('')
    try {
      const o = await createOrder(property.id, { outlet: room ? 'room_service' : 'restaurant', ...(room ? { reservation_id: f.reservation_id } : { ...(f.table_id ? { table_id: f.table_id } : {}), ...(point ? { section_id: point.id } : {}) }), ...(f.guest_name.trim() ? { guest_name: f.guest_name.trim() } : {}) })
      setF({ ...f, table_id: '', guest_name: '', reservation_id: '' }); setCurrent(o.id)
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const pills = points.length > 1 || (points.length === 1 && !info?.restricted)
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <GuestOrders property={property} setErr={setErr} onChanged={load} signal={counts.guest_orders} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {pills && (
          <div role="group" aria-label="Sales point" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[...(info?.chosen ? [] : [{ id: '', name: 'All' }]), ...points].map((p) => (
              <button key={p.id || 'all'} type="button" aria-pressed={(point?.id || '') === p.id} style={{ ...pill((point?.id || '') === p.id), ...withIcon, minHeight: 40 }} onClick={() => pick(p.id)}>{p.id && <MapPin size={14} aria-hidden="true" />}{p.name}</button>))}
          </div>)}
        {!pills && point && <span style={{ ...withIcon, fontWeight: 700, color: ds.dark }}><MapPin size={16} aria-hidden="true" />{point.name}</span>}
        <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 0 }}>
          <Search size={17} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input aria-label="Find a table, room or guest" placeholder="Find a table, room or guest" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 42, boxSizing: 'border-box', paddingLeft: 38 }} />
        </div>
      </div>
      <div style={{ ...card, padding: 14 }}>
        <div style={{ ...lab, marginBottom: 8 }}>New order{point ? ` · ${point.name}` : ''}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
          {canRooms && <div style={{ minWidth: 150 }}><label style={lab} htmlFor="no-outlet">For</label>
            <select id="no-outlet" style={{ ...inp, ...tap }} value={f.outlet} onChange={(e) => setF({ ...f, outlet: e.target.value })}>
              <option value="restaurant">Table or counter</option><option value="room_service">Room delivery</option></select></div>}
          {room ? (
            <div style={{ minWidth: 190 }}><label style={lab} htmlFor="no-room">Deliver to</label>
              <select id="no-room" style={{ ...inp, ...tap }} value={f.reservation_id} onChange={(e) => setF({ ...f, reservation_id: e.target.value })}>
                {guests.length === 0 && <option value="">No guest is checked in</option>}
                {guests.map((g) => <option key={g.reservation_id} value={g.reservation_id}>Room {g.room} · {g.guest_name}</option>)}</select></div>
          ) : (
            <div style={{ minWidth: 150 }}><label style={lab} htmlFor="no-table">Table</label>
              <select id="no-table" style={{ ...inp, ...tap }} value={f.table_id} onChange={(e) => setF({ ...f, table_id: e.target.value })}>
                <option value="">No table</option>
                {myTables.map((t) => <option key={t.id} value={t.id} disabled={taken.has(t.name)}>{t.name}{!point && t.section_name ? ` (${t.section_name})` : ''}{taken.has(t.name) ? ' · in use' : ''}</option>)}</select></div>)}
          <div style={{ flex: 1, minWidth: 150 }}><label style={lab} htmlFor="no-guest">Guest name (optional)</label>
            <input id="no-guest" style={{ ...inp, ...tap }} maxLength={80} value={f.guest_name} onChange={(e) => setF({ ...f, guest_name: e.target.value })} /></div>
          <button type="button" style={disabled({ ...btnP, ...tap, ...withIcon }, stop)} disabled={stop} onClick={create}><Plus size={16} aria-hidden="true" />Start order</button>
        </div>
      </div>
      {!list ? <div style={{ color: ds.gray }}>Loading…</div> : shown.length === 0
        ? <p style={{ color: ds.gray, margin: 0 }}>{list.length === 0 ? 'No open orders. Start one above. Paid and cancelled orders are in All orders.' : needle ? 'No open order matches that.' : `No open orders at ${point?.name}.`}</p>
        : shown.map((o) => (
          <button key={o.id} type="button" onClick={() => setCurrent(o.id)} style={{ ...card, padding: 14, textAlign: 'left', cursor: 'pointer', width: '100%', font: 'inherit' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <span><strong style={{ color: ds.dark }}>#{o.number} · {where(o)}</strong>{o.guest_name && <span style={{ color: ds.gray }}> · {o.guest_name}</span>}</span>
              <strong style={{ color: ds.dark }}>{money(o.total_kobo)}</strong>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6, alignItems: 'center', color: ds.gray, fontSize: 13.5 }}>
              <span>{o.item_count} item{o.item_count === 1 ? '' : 's'}</span>
              {o.unsent > 0 && <Chip style={LINE_STYLE.new}>{o.unsent} not sent</Chip>}
              {o.in_kitchen > 0 && <Chip style={LINE_STYLE.preparing}>{o.in_kitchen} in the kitchen or bar</Chip>}
              <span>opened {ago(o.opened_at)} ago</span>
            </div>
          </button>))}
    </div>
  )
}

/* ------------------------------------------------------------------ one order */
export function OrderScreen({ orderId, property, setErr, onBack }) {
  const [order, setOrder] = useState(null)
  const [menu, setMenu] = useState([])
  const [cat, setCat] = useState('')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState('')            // '' | pay | room | cancel
  const [voidId, setVoidId] = useState('')
  const [reason, setReason] = useState('')
  const [pay, setPay] = useState({ method: 'cash', account: '', reference: '' })
  const [accounts, setAccounts] = useState([])
  const [guests, setGuests] = useState(null)
  const [guest, setGuest] = useState('')
  const reload = useCallback(() => getOrder(orderId).then(setOrder).catch((e) => setErr(hospError(e))), [orderId, setErr])
  const sectionId = order ? order.section_id || '' : null
  useEffect(() => { if (sectionId !== null) getMenu(property.id, false, sectionId || null).then(setMenu).catch(() => {}) }, [property.id, sectionId])
  useEffect(() => { reload(); getPaymentAccounts(property.id, true).then(setAccounts).catch(() => setAccounts([])) }, [reload, property.id])
  const act = async (fn, after) => {
    setBusy(true); setErr('')
    try { const r = await fn(); if (r?.lines) setOrder(r); else await reload(); if (after) after(r) } catch (e) { setErr(hospError(e)); reload() } finally { setBusy(false) }
  }
  const cats = useMemo(() => [...new Set(menu.map((m) => m.category || 'Other'))], [menu])
  if (!order) return <div style={{ color: ds.gray }}>Loading…</div>
  const open = order.status === 'open'
  const needle = q.trim().toLowerCase()
  const shown = menu.filter((m) => (!cat || (m.category || 'Other') === cat) && (!needle || String(m.name).toLowerCase().includes(needle)))
  const live = order.lines.filter((l) => l.status !== 'void')
  const wantKind = { bank_transfer: 'bank', pos: 'pos' }[pay.method]
  const options = wantKind ? accounts.filter((a) => a.kind === wantKind) : []
  const openRoom = async () => { setPanel('room'); if (!guests) getInHouse(property.id).then((g) => { setGuests(g); if (g[0]) setGuest(g[0].reservation_id) }).catch((e) => setErr(hospError(e))) }
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={onBack}>‹ Orders</button>
        <div><strong style={{ color: ds.dark, fontSize: 18 }}>Order #{order.number} · {where(order)}</strong>{order.guest_name && <span style={{ color: ds.gray }}> · {order.guest_name}</span>} <Chip style={['#374151', '#EEF0F3']}>{ORDER_STATUS[order.status]}</Chip></div>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {open && (
          <div style={{ ...card, padding: 14, flex: '1 1 520px', minWidth: 0 }}>
            <label htmlFor="menu-search" style={lab}>Search the menu</label>
            <input id="menu-search" style={{ ...inp, ...tap, marginBottom: 10 }} value={q} maxLength={60} placeholder="Type a dish or drink" onChange={(e) => setQ(e.target.value)} />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              {['', ...cats].map((c) => <button key={c || 'all'} type="button" aria-pressed={cat === c} style={{ ...pill(cat === c), padding: '0 12px', fontSize: 13 }} onClick={() => setCat(c)}>{c || 'All'}</button>)}
            </div>
            {shown.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>{menu.length === 0 ? 'No menu items yet. Add them on the Menu tab.' : 'Nothing matches that. Clear the search or pick All.'}</p>}
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
              {shown.map((m) => {
                const out = m.stock_status === 'out'
                return (
                  <button key={m.id} type="button" disabled={busy || out} onClick={() => act(() => addOrderLine(order.id, { menu_item_id: m.id, quantity: 1 }))} title={out ? `Out: ${m.limited_by || 'stock'} has run out` : undefined}
                    aria-label={`Add ${m.name}, ${money(m.price_kobo)}`}
                    style={{ textAlign: 'left', background: out ? '#F6F6F7' : '#fff', border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: 0, overflow: 'hidden', cursor: out ? 'not-allowed' : 'pointer', opacity: out ? 0.6 : 1, font: 'inherit', display: 'flex', flexDirection: 'column' }}>
                    {m.photo
                      ? <img src={m.photo} alt="" loading="lazy" style={{ width: '100%', height: 96, objectFit: 'cover', display: 'block' }} />
                      : <div aria-hidden="true" style={{ height: 96, background: '#EEF1F6', color: '#5B6270', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, fontWeight: 700 }}>{String(m.name).charAt(0).toUpperCase()}</div>}
                    <div style={{ padding: '10px 12px 12px', display: 'grid', gap: 4 }}>
                      <div style={{ color: ds.dark, fontWeight: 600, fontSize: 14.5 }}>{m.name}</div>
                      <div style={{ color: ds.dark, fontWeight: 700, fontSize: 15 }}>{money(m.price_kobo)}</div>
                      {STOCK_STYLE[m.stock_status] && <div><Chip style={STOCK_STYLE[m.stock_status]}>{out ? `Out: ${m.limited_by || 'stock'}` : `${m.portions} left`}</Chip></div>}
                    </div>
                  </button>)
              })}
            </div>
          </div>)}
        <div style={{ ...card, padding: 14, flex: '1 1 340px', minWidth: 0, ...(open ? { maxWidth: 440, position: 'sticky', top: 12 } : {}) }}>
          {live.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>{open ? 'Tap a dish to add it.' : 'No items.'}</p> : live.map((l) => (
            <div key={l.id} style={{ padding: '8px 0', borderBottom: `1px solid ${ds.border}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span style={{ color: ds.dark }}>{l.quantity} × {l.name} <Chip style={LINE_STYLE[l.status] || LINE_STYLE.new} /></span>
                <strong style={{ color: ds.dark }}>{money(l.amount_kobo)}</strong>
              </div>
              {l.note && <div style={{ color: ds.gray, fontSize: 13 }}>{l.note}</div>}
              {open && l.status === 'new' && (
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <button type="button" aria-label={`One less ${l.name}`} style={{ ...btnG, minHeight: 36, width: 40 }} disabled={busy || l.quantity <= 1} onClick={() => act(() => setOrderLineQty(l.id, l.quantity - 1))}>−</button>
                  <button type="button" aria-label={`One more ${l.name}`} style={{ ...btnG, minHeight: 36, width: 40 }} disabled={busy} onClick={() => act(() => setOrderLineQty(l.id, l.quantity + 1))}>+</button>
                  <button type="button" style={{ ...btnG, minHeight: 36 }} disabled={busy} onClick={() => act(() => voidOrderLine(l.id))}>Remove</button>
                </div>)}
              {open && ['sent', 'preparing', 'ready', 'served'].includes(l.status) && (voidId === l.id ? (
                <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  <input aria-label="Why is it voided" style={{ ...inp, ...tap, flex: '1 1 180px' }} maxLength={200} placeholder="Why? (recorded as wastage)" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <button type="button" style={disabled({ ...btnDanger, ...tap }, busy || reason.trim().length < 3)} disabled={busy || reason.trim().length < 3} onClick={() => act(() => voidOrderLine(l.id, reason.trim()), () => { setVoidId(''); setReason('') })}>Void</button>
                  <button type="button" style={{ ...btnG, ...tap }} onClick={() => { setVoidId(''); setReason('') }}>Keep</button>
                </div>) : <div style={{ marginTop: 6 }}><button type="button" style={{ ...btnG, minHeight: 36 }} onClick={() => { setVoidId(l.id); setReason('') }}>Void</button></div>)}
            </div>))}
          <div style={{ marginTop: 10, display: 'grid', gap: 3 }}>
            {order.charges.length > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', color: ds.gray, fontSize: 14 }}><span>Subtotal</span><span>{money(order.subtotal_kobo)}</span></div>}
            {order.charges.map((c) => <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', color: ds.gray, fontSize: 14 }}><span>{c.name} {c.percent}%{c.inclusive ? ' (included)' : ''}</span><span>{money(c.amount_kobo)}</span></div>)}
            <div style={{ display: 'flex', justifyContent: 'space-between', color: ds.dark, fontSize: 18, fontWeight: 700 }}><span>Total</span><span>{money(order.total_kobo)}</span></div>
          </div>
          {order.status === 'paid' && <div style={{ color: ds.tealDark, marginTop: 8, fontSize: 14 }}>Paid{order.method ? ` by ${String(order.method).replace('_', ' ')}` : ''}{order.receipt_number ? ` · Receipt ${order.receipt_number}` : ''}</div>}
          {order.status === 'charged' && <div style={{ color: ds.tealDark, marginTop: 8, fontSize: 14 }}>Charged to the guest's room bill.</div>}
          {order.status === 'void' && order.void_reason && <div style={{ color: ds.gray, marginTop: 8, fontSize: 14 }}>Cancelled: {order.void_reason}</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            {open && order.unsent > 0 && <button type="button" style={disabled({ ...btnP, ...tap, ...withIcon }, busy)} disabled={busy} onClick={() => act(() => sendOrder(order.id))}><Send size={16} aria-hidden="true" />Send to kitchen / bar ({order.unsent})</button>}
            {open && live.length > 0 && <button type="button" style={{ ...btnG, ...tap, ...withIcon }} onClick={() => setPanel(panel === 'pay' ? '' : 'pay')}><Banknote size={16} aria-hidden="true" />Take payment</button>}
            {open && order.outlet === 'room_service' && order.unsent === 0 && live.length > 0 && live.every((l) => l.status === 'ready' || l.status === 'served') && (
              <button type="button" style={disabled({ ...btnP, ...tap, ...withIcon }, busy)} disabled={busy} onClick={() => act(() => deliverOrder(order.id))}><Check size={16} aria-hidden="true" />Delivered to room {order.room_number}: charge the bill</button>)}
            {open && order.outlet !== 'room_service' && live.length > 0 && <button type="button" style={{ ...btnG, ...tap, ...withIcon }} onClick={() => (panel === 'room' ? setPanel('') : openRoom())}><BedDouble size={16} aria-hidden="true" />Charge to room</button>}
            {live.length > 0 && <button type="button" style={{ ...btnG, ...tap, ...withIcon }} onClick={() => printBill(order)}><Printer size={16} aria-hidden="true" />Print bill</button>}
            {order.in_kitchen > 0 && <button type="button" style={{ ...btnG, ...tap }} onClick={() => printSlip(order)}>Print slip</button>}
            {open && <button type="button" style={{ ...btnG, ...tap }} onClick={() => setPanel(panel === 'cancel' ? '' : 'cancel')}>Cancel order</button>}
          </div>
          {open && panel === 'pay' && (
            <div style={{ marginTop: 12, borderTop: `1px solid ${ds.border}`, paddingTop: 12, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {METHODS.map(([v, l]) => <button key={v} type="button" aria-pressed={pay.method === v} style={{ ...pill(pay.method === v) }} onClick={() => setPay({ method: v, account: '', reference: pay.reference })}>{l}</button>)}
              </div>
              {options.length > 0 && <div><label style={lab} htmlFor="pay-acct">{wantKind === 'bank' ? 'Which bank account' : 'Which POS terminal'}</label>
                <select id="pay-acct" style={{ ...inp, ...tap }} value={pay.account} onChange={(e) => setPay({ ...pay, account: e.target.value })}><option value="">Choose…</option>{options.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>}
              <div><label style={lab} htmlFor="pay-ref">Reference (optional)</label><input id="pay-ref" style={{ ...inp, ...tap }} maxLength={200} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></div>
              <div><button type="button" style={disabled({ ...btnP, ...tap }, busy || (options.length > 0 && !pay.account))} disabled={busy || (options.length > 0 && !pay.account)}
                onClick={() => act(() => settleOrder(order.id, { mode: 'pay', method: pay.method, ...(pay.account ? { payment_account_id: pay.account } : {}), ...(pay.reference.trim() ? { reference: pay.reference.trim() } : {}) }), () => setPanel(''))}>Take {money(order.total_kobo)}</button></div>
            </div>)}
          {open && panel === 'room' && (
            <div style={{ marginTop: 12, borderTop: `1px solid ${ds.border}`, paddingTop: 12, display: 'grid', gap: 8 }}>
              {guests === null ? <div style={{ color: ds.gray }}>Loading guests…</div> : guests.length === 0
                ? <div style={{ color: ds.gray }}>No guest is checked in right now, so nothing can be charged to a room.</div>
                : <>
                  <div><label style={lab} htmlFor="room-guest">Guest</label>
                    <select id="room-guest" style={{ ...inp, ...tap }} value={guest} onChange={(e) => setGuest(e.target.value)}>{guests.map((g) => <option key={g.reservation_id} value={g.reservation_id}>Room {g.room} · {g.guest_name}</option>)}</select></div>
                  <div><button type="button" style={disabled({ ...btnP, ...tap }, busy || !guest)} disabled={busy || !guest} onClick={() => act(() => settleOrder(order.id, { mode: 'room', reservation_id: guest }), () => setPanel(''))}>Charge {money(order.total_kobo)} to the room</button></div>
                </>}
            </div>)}
          {open && panel === 'cancel' && (
            <div style={{ marginTop: 12, borderTop: `1px solid ${ds.border}`, paddingTop: 12, display: 'grid', gap: 8 }}>
              <div style={{ color: ds.dark, fontSize: 14 }}>{order.in_kitchen > 0 || order.lines.some((l) => ['served'].includes(l.status)) ? 'Some of this was already sent. Say why it is cancelled; it is recorded as wastage.' : 'Nothing has been sent, so stock is not affected.'}</div>
              <input aria-label="Reason" style={{ ...inp, ...tap }} maxLength={200} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" style={disabled({ ...btnDanger, ...tap }, busy)} disabled={busy} onClick={() => act(() => voidOrder(order.id, reason.trim()), () => { setPanel(''); setReason('') })}>Cancel the order</button>
                <button type="button" style={{ ...btnG, ...tap }} onClick={() => setPanel('')}>Keep it</button>
              </div>
            </div>)}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ kitchen and bar tickets */
const NEXT = { sent: ['preparing', 'Start'], preparing: ['ready', 'Ready'], ready: ['served', 'Served'] }

const MAIN = [{ place: 'kitchen', point_id: null, name: 'Main kitchen' }, { place: 'bar', point_id: null, name: 'Main bar' }]
const keyOf = (s) => `${s.place}:${s.point_id || ''}`

export function KitchenTab({ property, setErr, counts = {} }) {
  const [stations, setStations] = useState(null)
  const [at, setAt] = useState('')
  const [all, setAll] = useState(null)                   // { station key: tickets }
  const [busy, setBusy] = useState(false)
  useEffect(() => { getSalesPoints(property.id).then((d) => setStations(d?.stations?.length ? d.stations : MAIN)).catch(() => setStations(MAIN)) }, [property.id])
  const load = useCallback(() => {
    if (!stations) return Promise.resolve()
    return Promise.all(stations.map((s) => getKitchen(property.id, s.place, s.point_id).then((t) => [keyOf(s), t])))
      .then((rows) => setAll(Object.fromEntries(rows))).catch((e) => setErr(hospError(e)))
  }, [property.id, stations, setErr])
  useEffect(() => { load() }, [load, counts.kitchen, counts.bar])
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000); return () => clearInterval(t) }, [load])
  const move = async (lid, status) => { setBusy(true); setErr(''); try { await setLineStatus(lid, status); await load() } catch (e) { setErr(hospError(e)); load() } finally { setBusy(false) } }
  const current = stations?.find((s) => keyOf(s) === at) || stations?.[0]
  const tickets = current && all ? all[keyOf(current)] || [] : null
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        {(stations || []).map((s) => {
          const on = current && keyOf(s) === keyOf(current)
          const Icon = s.place === 'bar' ? Martini : CookingPot
          return <button key={keyOf(s)} type="button" aria-pressed={on} style={{ ...pill(on), ...withIcon, minHeight: 40 }} onClick={() => setAt(keyOf(s))}><Icon size={15} aria-hidden="true" />{s.name}<Badge n={all?.[keyOf(s)]?.length} /></button>
        })}
        <span style={{ color: ds.gray, fontSize: 13.5 }}>Updates by itself when something new arrives.</span>
      </div>
      {!tickets ? <div style={{ color: ds.gray }}>Loading…</div> : tickets.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>Nothing waiting.</p> : (
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', alignItems: 'start' }}>
          {tickets.map((t) => {
            const late = t.sent_at && Date.now() - new Date(t.sent_at).getTime() > 15 * 60000
            const from = t.section_name || (t.room_number ? 'Room delivery' : '')
            return (
              <div key={t.order_id} style={{ ...card, padding: 12, ...(late ? { borderColor: '#E4A11B' } : {}) }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  {from ? <span style={{ ...withIcon, gap: 4, background: '#E8EFFD', color: '#1B43B8', borderRadius: 999, padding: '2px 9px', fontSize: 12, fontWeight: 700 }}><MapPin size={12} aria-hidden="true" />{from}</span> : <span />}
                  <span style={{ color: late ? '#9A4B00' : ds.gray, fontSize: 13, fontWeight: late ? 700 : 400 }}>{clock(t.sent_at)} · {ago(t.sent_at)}</span>
                </div>
                <div style={{ color: ds.dark, fontSize: 18, fontWeight: 700, marginTop: 4 }}>{t.room_number ? `Room ${t.room_number}` : t.table_name ? `Table ${t.table_name}` : OUTLET[t.outlet] || 'Order'}</div>
                <div style={{ color: ds.gray, fontSize: 13 }}>{[`#${t.number}`, t.taken_by && `taken by ${t.taken_by}`, t.guest_name].filter(Boolean).join(' · ')}</div>
                {t.note && <div style={{ color: '#7A5300', background: '#FFF1D6', borderRadius: 6, padding: '3px 8px', fontSize: 13, fontWeight: 700, marginTop: 4 }}>{t.note}</div>}
                {t.lines.map((l) => (
                  <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '6px 0', borderTop: `1px solid ${ds.border}`, marginTop: 6 }}>
                    <span style={{ color: ds.dark, fontWeight: 600 }}>{l.quantity} × {l.name}{l.note && <span style={{ display: 'block', color: '#7A5300', fontWeight: 700, fontSize: 13 }}>{l.note}</span>}</span>
                    <button type="button" style={disabled({ ...(l.status === 'preparing' ? btnP : btnG), ...withIcon, minHeight: 40 }, busy)} disabled={busy} onClick={() => move(l.id, NEXT[l.status][0])}>{l.status === 'ready' && <Check size={15} aria-hidden="true" />}{NEXT[l.status][1]}</button>
                  </div>))}
              </div>)
          })}
        </div>)}
    </div>
  )
}
