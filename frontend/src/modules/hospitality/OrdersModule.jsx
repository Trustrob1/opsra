/**
 * frontend/src/modules/hospitality/OrdersModule.jsx
 * HOSP-6b — Restaurant & Bar › Orders and Kitchen.
 *   Orders: open orders (parked until they are paid), take an order from the menu, send it to the kitchen or bar,
 *           take payment or charge it to a checked-in guest's room, print the bill and the slip.
 *   Kitchen: the tickets being worked on, per kitchen or bar, with Start / Ready / Served.
 * Managers, front desk and cashiers take and settle orders; kitchen staff only see tickets and move them on.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MapPin, Martini, CookingPot, Search, Plus, Send, Banknote, Gift, BedDouble, Printer, Check, ChevronDown, ChevronLeft, Ban, X, Trash2 } from 'lucide-react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, errBox, naira } from '../inventory/stockUi'
import { useIsMobile } from '../../hooks/useIsMobile'
import { QuietTabs, Segmented } from './toolbarUi'
import { HAIR } from './toolbarStyles'
import { Dialog } from './BookingScreenParts'
import { Dot, Pager, ListFrame, RowMenu } from './listUi'
import TablePicker from './TablePicker'
import { NOTE_CHIPS, hasChip, toggleChip, sendLabel, rememberedPoint, rememberPoint } from './takeLogic'
import { clip } from './listStyles'
import {
  getOpenOrders, getOrder, addOrderLine, setOrderLineQty, voidOrderLine, sendOrder, settleOrder, deliverOrder, voidOrder, deleteOrder,
  getOrderComp, setOrderLineNote, getKitchen, setLineStatus, getInHouse, getMenu, getSalesPoints, getPaymentAccounts, hospError, toNaira,
} from '../../services/hospitality.service'
import { printBill, printSlip } from './printBill'
import GuestOrders from './GuestOrders'
import { OrderComp, CompApprovals } from './Complimentary'
import { Badge } from './PendingBadge'

const tap = { minHeight: 44 }
const withIcon = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }
const money = (k) => naira(toNaira(k))
const OUTLET = { restaurant: 'Restaurant', bar: 'Bar', room_service: 'Room service' }
const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD'], ['other', 'Other']]
const STOCK_STYLE = { low: ['#C47A00', '#FFF3CC'], out: ['#9B2C2C', '#FADADA'] }
const ago = (iso) => { if (!iso) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min` }
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '')

function Chip({ style: [fg, bg, label], children }) {
  return <span style={{ background: bg, color: fg, fontWeight: 700, fontSize: 12, padding: '2px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>{children || label}</span>
}

/* ------------------------------------------------------------------ orders list (POS-2: list on the left, the order beside it) */
const PAGE = 20
const CHIPS = [['all', 'All'], ['ready', 'Ready'], ['new', 'Not sent'], ['pay', 'To pay']]

function NewOrder({ property, info, point, phone, onClose, onOpen }) {
  return (
    <Dialog title={`New order${point ? ` · ${point.name}` : ''}`} onClose={onClose} phone={phone} width={720}>
      <TablePicker property={property} info={info} point={point} phone={phone} onOpen={onOpen} />
    </Dialog>)
}

export function OrdersTab({ property, setErr, counts = {}, canManage }) {
  const phone = useIsMobile()
  const [data, setData] = useState(null)
  const [info, setInfo] = useState(null)                 // the sales points this person may use
  const [chosen, setChosen] = useState(() => rememberedPoint(property.id))
  const [state, setState] = useState('all')
  const [q, setQ] = useState('')
  const [find, setFind] = useState('')                   // what is actually searched: q, a moment after typing stops
  const [page, setPage] = useState(1)
  const [current, setCurrent] = useState('')             // the order shown beside the list (on a phone: full screen)
  const [fresh, setFresh] = useState('')                 // an order just started: it opens on the menu
  const [adding, setAdding] = useState(false)
  const [creating, setCreating] = useState(false)
  const asked = useRef(0)
  const points = (info?.points || []).filter((p) => p.is_active !== false)
  // someone chosen for some points always stands in one of them; everyone else may also look at all of them
  const point = points.find((p) => p.id === chosen) || (info?.chosen ? points[0] : undefined)
  const pointId = String(point?.id || '')
  const ready = !!info
  const load = useCallback(() => {
    if (!ready) return
    const mine = ++asked.current                         // an older answer arriving late is ignored
    getOpenOrders(property.id, { page, page_size: PAGE, state, ...(pointId ? { point_id: pointId } : {}), ...(find ? { q: find } : {}) })
      .then((d) => { if (mine !== asked.current) return; setData(d); if (!phone) setCurrent((c) => c || d.items[0]?.id || '') })
      .catch((e) => setErr(hospError(e)))
  }, [property.id, ready, page, state, pointId, find, phone, setErr])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000); return () => clearInterval(t) }, [load, counts.kitchen, counts.bar])
  useEffect(() => { const t = setTimeout(() => { setFind(q.trim()); setPage(1) }, 350); return () => clearTimeout(t) }, [q])
  useEffect(() => {
    getSalesPoints(property.id).then(setInfo).catch(() => setInfo({ points: [], restricted: false, chosen: false, rooms: true }))
  }, [property.id])
  const pick = (id) => { setChosen(id); rememberPoint(property.id, id); setPage(1); setCurrent('') }
  const onMade = (id, isNew) => { setCreating(false); setFresh(isNew ? id : ''); setState('all'); setCurrent(id); load() }
  const back = () => { setCurrent(''); setAdding(false); load() }
  const pills = points.length > 1 || (points.length === 1 && !info?.restricted)
  const items = data?.items || []
  const detail = current && (
    <OrderScreen key={current} orderId={current} property={property} onMode={setAdding} onChanged={load} onDeleted={back} tick={data} startAdding={fresh === current} {...(phone ? { onBack: back } : {})} />)
  if (phone && current) return detail
  const list = (
    <ListFrame height={phone ? null : '100%'}>
      <div style={{ display: 'flex', padding: 8, borderBottom: `1px solid ${ds.border}`, flex: 'none' }}>
        <QuietTabs label="Show" items={CHIPS.map(([id, text]) => [id, text, data?.counts?.[id]])} value={state} onChange={(v) => { setState(v); setPage(1); setCurrent('') }} />
      </div>
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
        {!data ? <div style={{ color: ds.gray, padding: 14 }}>Loading…</div> : items.length === 0 && (
          <p style={{ color: ds.gray, margin: 0, padding: 14 }}>{find ? 'No open order matches that.' : state !== 'all' ? 'None right now.' : `No open orders${point ? ` at ${point.name}` : ''}. Paid and cancelled orders are in All orders.`}</p>)}
        {items.map((o) => {
          const on = !phone && current === o.id
          return (
            <button key={o.id} type="button" aria-current={on || undefined} onClick={() => { setFresh(''); setCurrent(o.id) }}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 52, padding: '6px 14px', border: 0, borderBottom: `1px solid ${HAIR}`, background: on ? '#EEF4FE' : '#fff', boxShadow: on ? `inset 3px 0 0 ${ds.teal}` : 'none', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ ...clip, display: 'block', fontSize: 14, fontWeight: 800, color: ds.dark }}>{shortWhere(o)}</span>
                <span style={{ ...clip, display: 'block', fontSize: 12, color: ds.gray }}>{[o.room_number ? 'Room delivery' : o.section_name, `#${o.number}`, ago(o.opened_at)].filter(Boolean).join(' · ')}</span>
              </span>
              <span style={{ textAlign: 'right', flex: 'none' }}><span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: ds.dark }}>{money(o.total_kobo)}</span><Dot k={o.state} /></span>
            </button>)
        })}
      </div>
      <Pager page={data?.page || 1} size={PAGE} total={data?.total || 0} numbers={false} onPage={(p) => { setPage(p); setCurrent('') }} />
    </ListFrame>)
  const full = adding && !phone
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {!full && <GuestOrders property={property} setErr={setErr} onChanged={load} signal={counts.guest_orders} />}
      {!full && canManage && <CompApprovals property={property} signal={data} kind="order" onChanged={load} />}
      {!full && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {pills && (
            <div style={{ flex: phone ? '1 1 100%' : 'none', maxWidth: '100%' }}>
              <QuietTabs label="Sales point" phone={phone} items={[...(info?.chosen ? [] : [['', 'All points']]), ...points.map((p) => [p.id, p.name])]} value={pointId} onChange={pick} />
            </div>)}
          {!pills && point && <span style={{ ...withIcon, fontWeight: 700, color: ds.dark }}><MapPin size={16} aria-hidden="true" />{point.name}</span>}
          <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}>
            <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
            <input aria-label="Find a table, room or guest" placeholder="Find a table, room or guest" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 38, boxSizing: 'border-box', paddingLeft: 36 }} />
          </div>
          <button type="button" style={{ ...btnP, ...withIcon, minHeight: 36 }} disabled={!info} onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" />New order</button>
        </div>)}
      {phone ? list : (
        <div style={{ display: 'grid', gridTemplateColumns: full ? 'minmax(0,1fr)' : 'minmax(260px, 390px) minmax(0,1fr)', gap: 12, ...(full ? {} : { height: 'max(520px, calc(100dvh - 230px))' }) }}>
          <div style={{ display: full ? 'none' : 'block', minHeight: 0, minWidth: 0 }}>{list}</div>
          <div style={{ minWidth: 0, minHeight: 0 }}>{detail || <ListFrame height="100%"><p style={{ color: ds.gray, margin: 'auto', padding: 20 }}>{items.length ? 'Pick an order to see it here.' : 'Nothing is open.'}</p></ListFrame>}</div>
        </div>)}
      {creating && <NewOrder property={property} info={info} point={point} phone={phone} onClose={() => setCreating(false)} onOpen={onMade} />}
    </div>
  )
}

/* ------------------------------------------------------------------ one order */
const shortWhere = (o) => (o.room_number ? `Room ${o.room_number}` : o.table_name ? `Table ${o.table_name}` : o.outlet === 'restaurant' ? 'Counter' : OUTLET[o.outlet] || 'Order')
const orderState = (order) => {
  if (order.status !== 'open') return order.status
  const live = order.lines.filter((l) => l.status !== 'void').map((l) => l.status)
  if (!live.length) return 'empty'
  if (live.includes('ready')) return 'ready'
  if (live.includes('new')) return 'new'
  return live.every((s) => s === 'served') ? 'pay' : 'kitchen'
}
const sum = { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, color: ds.gray }

export function OrderScreen({ orderId, property, onBack, inPanel, onMode, onChanged, onDeleted, tick, startAdding, taker }) {
  const phone = useIsMobile()
  const [order, setOrder] = useState(null)
  const [menu, setMenu] = useState([])
  const [cat, setCat] = useState('')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const [adding, setAdding] = useState(!!startAdding)
  const [voiding, setVoiding] = useState(false)         // show the Void buttons on sent lines
  const [panel, setPanel] = useState('')            // '' | pay | room | cancel | delete
  const [voidId, setVoidId] = useState('')
  const [reason, setReason] = useState('')
  const [pay, setPay] = useState({ method: 'cash', account: '', reference: '' })
  const [accounts, setAccounts] = useState([])
  const [guests, setGuests] = useState(null)
  const [guest, setGuest] = useState('')
  const [noteId, setNoteId] = useState('')              // the unsent dish whose note is being written
  const [note, setNote] = useState('')
  const [side, setSide] = useState('menu')              // on a phone, while adding: the menu or the order
  const [comp, setComp] = useState({ waiting: [], manager: false })
  const [freeing, setFreeing] = useState(false)         // the "Make complimentary" window
  const reload = useCallback(() => getOrder(orderId).then(setOrder).catch((e) => setFail(hospError(e))), [orderId])
  const sectionId = order ? order.section_id || '' : null
  useEffect(() => { if (sectionId !== null && adding) getMenu(property.id, false, sectionId || null).then(setMenu).catch(() => {}) }, [property.id, sectionId, adding])
  useEffect(() => { reload() }, [reload, tick])
  const isOpen = order?.status === 'open'
  useEffect(() => { if (isOpen) getOrderComp(orderId).then(setComp).catch(() => {}) }, [orderId, isOpen, tick, order?.total_kobo])
  useEffect(() => { getPaymentAccounts(property.id, true).then(setAccounts).catch(() => setAccounts([])) }, [property.id])
  const isAdding = adding && (!order || order.status === 'open')
  useEffect(() => { onMode?.(isAdding) }, [isAdding, onMode])
  useEffect(() => () => onMode?.(false), [onMode])
  const act = async (fn, after) => {
    setBusy(true); setFail('')
    try { const r = await fn(); if (r?.lines) setOrder((o) => ({ ...o, ...r })); else await reload(); if (after) after(r); onChanged?.() } catch (e) { setFail(hospError(e)); reload() } finally { setBusy(false) }
  }
  const cats = useMemo(() => [...new Set(menu.map((m) => m.category || 'Other'))], [menu])
  if (!order) return fail ? <div style={errBox} role="alert">{fail}</div> : <div style={{ color: ds.gray }}>Loading…</div>
  const open = order.status === 'open'
  const needle = q.trim().toLowerCase()
  const shown = menu.filter((m) => (!cat || (m.category || 'Other') === cat) && (!needle || String(m.name).toLowerCase().includes(needle)))
  const live = order.lines.filter((l) => l.status !== 'void')
  const readyLines = live.filter((l) => l.status === 'ready')
  const wantKind = { bank_transfer: 'bank', pos: 'pos' }[pay.method]
  const options = wantKind ? accounts.filter((a) => a.kind === wantKind) : []
  const openRoom = async () => { setPanel('room'); if (!guests) getInHouse(property.id).then((g) => { setGuests(g); if (g[0]) setGuest(g[0].reservation_id) }).catch((e) => setFail(hospError(e))) }
  const canDeliver = open && order.outlet === 'room_service' && order.unsent === 0 && live.length > 0 && live.every((l) => l.status === 'ready' || l.status === 'served')
  const serveAll = () => act(async () => { for (const l of readyLines) await setLineStatus(l.id, 'served') })
  // one blue button: the next thing to do with this order
  const next = !open ? null : order.unsent > 0 ? 'send' : canDeliver ? 'deliver' : readyLines.length > 0 ? 'serve' : live.length > 0 && !taker ? 'pay' : 'add'
  const allFree = live.length > 0 && live.every((l) => l.comp)
  const canFree = open && live.some((l) => !l.comp && Number(l.price_kobo) > 0)
  const closeFree = () => act(() => settleOrder(order.id, { mode: 'pay', method: 'cash' }))
  const saveNote = (lid, text) => act(() => setOrderLineNote(lid, text))
  const voidable = live.some((l) => ['sent', 'preparing', 'ready', 'served'].includes(l.status))
  const togglePay = () => setPanel(panel === 'pay' ? '' : 'pay')
  // nothing was ever put on it (anything sent stays on as a line, even voided), so it can simply be removed
  const empty = order.lines.length === 0 && (open || order.status === 'void')
  const remove = async () => {
    setBusy(true); setFail('')
    try { await deleteOrder(order.id); onDeleted?.() } catch (e) { setFail(hospError(e)); setBusy(false); reload() }
  }
  const more = [
    ...(live.length > 0 ? [{ key: 'bill', label: 'Print bill', icon: <Printer size={15} />, run: () => printBill(order) }] : []),
    ...(order.in_kitchen > 0 ? [{ key: 'slip', label: 'Print slip', icon: <Printer size={15} />, run: () => printSlip(order) }] : []),
    ...(canFree ? [{ key: 'free', label: 'Make complimentary', icon: <Gift size={15} />, run: () => setFreeing(true) }] : []),
    ...(!taker && open && order.outlet !== 'room_service' && live.length > 0 && !allFree ? [{ key: 'room', label: 'Charge to room', icon: <BedDouble size={15} />, run: openRoom }] : []),
    ...(!taker && open && voidable ? [{ key: 'void', label: voiding ? 'Stop voiding items' : 'Void an item', icon: <Ban size={15} />, run: () => { setVoiding((v) => !v); setVoidId('') } }] : []),
    ...(!taker && open && !empty ? [{ key: 'cancel', label: 'Cancel order', icon: <X size={15} />, danger: true, run: () => setPanel('cancel') }] : []),
  ]
  const outlineBtn = { ...btnG, ...withIcon, minHeight: 42 }
  const primary = disabled({ ...btnP, ...withIcon, minHeight: 42, padding: '0 22px' }, busy)

  const lineRows = live.length === 0
    ? <p style={{ color: ds.gray, margin: 0, padding: '14px 0' }}>{open ? (isAdding ? 'Tap a dish to add it.' : 'Nothing on this order yet.') : 'No items.'}</p>
    : live.map((l) => {
      const narrow = phone || inPanel || isAdding
      return (
        <div key={l.id} style={{ padding: '10px 0', borderBottom: `1px solid ${HAIR}` }}>
          <div style={{ display: 'grid', gridTemplateColumns: narrow ? '34px minmax(0,1fr) auto' : '34px minmax(0,1fr) 90px 100px 100px', gap: 10, alignItems: 'center', fontSize: 14, color: ds.dark }}>
            <span style={{ color: ds.gray }}>{l.quantity} ×</span>
            <span style={{ minWidth: 0 }}><strong>{l.name}</strong>
              {l.note && noteId !== l.id && <span style={{ display: 'block', color: '#7A5300', fontSize: 13, fontWeight: 700 }}>{l.note}</span>}
              {open && l.status === 'new' && <span style={{ display: 'block', color: ds.gray, fontSize: 12.5 }}>to {l.made_at}</span>}
              {l.comp && <span style={{ display: 'block', color: '#136B3A', fontSize: 12.5, fontWeight: 700 }}>Complimentary · worth {money(l.price_kobo * l.quantity)}</span>}
              {open && !l.comp && comp.waiting.includes(l.id) && <span style={{ display: 'block', color: '#7A5300', fontSize: 12.5, fontWeight: 700 }}>Complimentary: waiting for a manager</span>}
              {narrow && <span style={{ display: 'block' }}><Dot k={l.status} /></span>}</span>
            {!narrow && <><span style={{ color: ds.gray, fontSize: 13 }}>{l.outlet === 'bar' ? 'Bar' : 'Kitchen'}</span><span><Dot k={l.status} /></span></>}
            <span style={{ textAlign: 'right' }}>{money(l.amount_kobo)}</span>
          </div>
          {open && l.status === 'new' && (
            <div style={{ display: 'flex', gap: 6, marginTop: 6, paddingLeft: 44 }}>
              <button type="button" aria-label={`One less ${l.name}`} style={{ ...btnG, minHeight: 34, width: 38 }} disabled={busy || l.quantity <= 1} onClick={() => act(() => setOrderLineQty(l.id, l.quantity - 1))}>−</button>
              <button type="button" aria-label={`One more ${l.name}`} style={{ ...btnG, minHeight: 34, width: 38 }} disabled={busy} onClick={() => act(() => setOrderLineQty(l.id, l.quantity + 1))}>+</button>
              <button type="button" style={{ ...btnG, minHeight: 34 }} disabled={busy} onClick={() => act(() => voidOrderLine(l.id))}>Remove</button>
              <span style={{ flex: 1 }} />
              <button type="button" aria-expanded={noteId === l.id} style={{ border: 0, background: 'none', cursor: 'pointer', color: ds.teal, fontWeight: 700, fontSize: 13, fontFamily: ds.fontDm, minHeight: 34, whiteSpace: 'nowrap' }}
                onClick={() => { if (noteId === l.id) { setNoteId(''); if (note !== (l.note || '')) saveNote(l.id, note) } else { setNoteId(l.id); setNote(l.note || '') } }}>{noteId === l.id ? 'Done' : l.note ? 'Change note' : 'Add note'}</button>
            </div>)}
          {open && l.status === 'new' && noteId === l.id && (
            <div style={{ display: 'grid', gap: 6, marginTop: 8, paddingLeft: 44 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {NOTE_CHIPS.map((c) => <button key={c} type="button" aria-pressed={hasChip(note, c)} style={{ ...pill(hasChip(note, c)), padding: '0 12px', fontSize: 13, minHeight: 34 }} disabled={busy}
                  onClick={() => { const next = toggleChip(note, c); setNote(next); saveNote(l.id, next) }}>{c}</button>)}
              </div>
              <input aria-label={`Note for ${l.name}`} placeholder="Or type a note" maxLength={200} style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} value={note} onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { setNoteId(''); saveNote(l.id, note) } }} />
            </div>)}
          {open && voiding && ['sent', 'preparing', 'ready', 'served'].includes(l.status) && (voidId === l.id ? (
            <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap', paddingLeft: 44 }}>
              <input aria-label="Why is it voided" style={{ ...inp, ...tap, flex: '1 1 180px' }} maxLength={200} placeholder="Why? (recorded as wastage)" value={reason} onChange={(e) => setReason(e.target.value)} />
              <button type="button" style={disabled({ ...btnDanger, ...tap }, busy || reason.trim().length < 3)} disabled={busy || reason.trim().length < 3} onClick={() => act(() => voidOrderLine(l.id, reason.trim()), () => { setVoidId(''); setReason(''); setVoiding(false) })}>Void</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => { setVoidId(''); setReason('') }}>Keep</button>
            </div>) : <div style={{ marginTop: 6, paddingLeft: 44 }}><button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => { setVoidId(l.id); setReason('') }}>Void</button></div>)}
        </div>)
    })

  const totals = (
    <div style={{ marginTop: 12, marginLeft: 'auto', maxWidth: 280, display: 'grid', gap: 4 }}>
      {order.charges.length > 0 && order.charges.some((c) => !c.inclusive) && <div style={sum}><span>Subtotal</span><span>{money(order.subtotal_kobo)}</span></div>}
      {order.charges.map((c) => <div key={c.name} style={sum}><span>{c.name} {c.percent}%{c.inclusive ? ' (included)' : ''}</span><span>{money(c.amount_kobo)}</span></div>)}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, color: ds.dark, fontSize: 20, fontWeight: 800 }}><span>Total</span><span>{money(order.total_kobo)}</span></div>
    </div>)

  const notes = (
    <>
      {order.status === 'paid' && <div style={{ color: ds.tealDark, marginTop: 10, fontSize: 14 }}>Paid{order.method ? ` by ${String(order.method).replace('_', ' ')}` : ''}{order.receipt_number ? ` · Receipt ${order.receipt_number}` : ''}</div>}
      {order.status === 'charged' && <div style={{ color: ds.tealDark, marginTop: 10, fontSize: 14 }}>Charged to the guest's room bill.</div>}
      {order.status === 'void' && order.void_reason && <div style={{ color: ds.gray, marginTop: 10, fontSize: 14 }}>Cancelled: {order.void_reason}</div>}
    </>)

  const section = { marginTop: 14, borderTop: `1px solid ${ds.border}`, paddingTop: 12, display: 'grid', gap: 8 }
  const forms = (
    <>
      {open && panel === 'pay' && (
        <div style={section}>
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
        <div style={section}>
          {guests === null ? <div style={{ color: ds.gray }}>Loading guests…</div> : guests.length === 0
            ? <div style={{ color: ds.gray }}>No guest is checked in right now, so nothing can be charged to a room.</div>
            : <>
              <div><label style={lab} htmlFor="room-guest">Guest</label>
                <select id="room-guest" style={{ ...inp, ...tap }} value={guest} onChange={(e) => setGuest(e.target.value)}>{guests.map((g) => <option key={g.reservation_id} value={g.reservation_id}>Room {g.room} · {g.guest_name}</option>)}</select></div>
              <div><button type="button" style={disabled({ ...btnP, ...tap }, busy || !guest)} disabled={busy || !guest} onClick={() => act(() => settleOrder(order.id, { mode: 'room', reservation_id: guest }), () => setPanel(''))}>Charge {money(order.total_kobo)} to the room</button></div>
            </>}
        </div>)}
      {empty && panel === 'delete' && (
        <div style={section}>
          <div style={{ color: ds.dark, fontSize: 14 }}>Delete order #{order.number}? It has nothing on it.</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={disabled({ ...btnDanger, ...tap }, busy)} disabled={busy} onClick={remove}>Delete</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => setPanel('')}>Keep it</button>
          </div>
        </div>)}
      {open && panel === 'cancel' && (
        <div style={section}>
          <div style={{ color: ds.dark, fontSize: 14 }}>{order.in_kitchen > 0 || order.lines.some((l) => l.status === 'served') ? 'Some of this was already sent. Say why it is cancelled; it is recorded as wastage.' : 'Nothing has been sent, so stock is not affected.'}</div>
          <input aria-label="Reason" style={{ ...inp, ...tap }} maxLength={200} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={disabled({ ...btnDanger, ...tap }, busy)} disabled={busy} onClick={() => act(() => voidOrder(order.id, reason.trim()), () => { setPanel(''); setReason('') })}>Cancel the order</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => setPanel('')}>Keep it</button>
          </div>
        </div>)}
    </>)

  const actions = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '12px 18px', borderTop: `1px solid ${ds.border}`, flex: 'none' }}>
      {next === 'send' && <button type="button" style={primary} disabled={busy} onClick={() => act(() => sendOrder(order.id))}><Send size={16} aria-hidden="true" />{sendLabel(live)}</button>}
      {next === 'deliver' && <button type="button" style={primary} disabled={busy} onClick={() => act(() => deliverOrder(order.id))}><Check size={16} aria-hidden="true" />Delivered to room {order.room_number}: charge the bill</button>}
      {next === 'serve' && <button type="button" style={primary} disabled={busy} onClick={serveAll}><Check size={16} aria-hidden="true" />Mark served</button>}
      {next === 'pay' && !allFree && <button type="button" style={primary} disabled={busy} onClick={togglePay}><Banknote size={16} aria-hidden="true" />Take payment</button>}
      {next === 'pay' && allFree && <button type="button" style={primary} disabled={busy} onClick={closeFree}><Check size={16} aria-hidden="true" />Close order (complimentary)</button>}
      {open && !isAdding && <button type="button" style={next === 'add' ? primary : outlineBtn} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" />Add items</button>}
      {!taker && open && live.length > 0 && next !== 'pay' && !allFree && <button type="button" style={outlineBtn} onClick={togglePay}><Banknote size={16} aria-hidden="true" />Take payment</button>}
      {!open && live.length > 0 && <button type="button" style={outlineBtn} onClick={() => printBill(order)}><Printer size={16} aria-hidden="true" />Print bill</button>}
      {taker && open && live.length > 0 && order.unsent === 0 && !canDeliver && <span style={{ color: ds.gray, fontSize: 13 }}>A cashier takes the payment.</span>}
      <span style={{ flex: 1 }} />
      {empty && <button type="button" style={{ ...outlineBtn, color: '#B42318' }} onClick={() => setPanel(panel === 'delete' ? '' : 'delete')}><Trash2 size={16} aria-hidden="true" />Delete order</button>}
      {open && <RowMenu label="More actions" up items={more} buttonStyle={outlineBtn} button={<>More <ChevronDown size={14} aria-hidden="true" /></>} />}
    </div>)

  const head = (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}><strong style={{ color: ds.dark, fontSize: 21 }}>{shortWhere(order)}</strong><Dot k={orderState(order)} /></div>
      <div style={{ fontSize: 13.5, color: ds.gray, marginTop: 3 }}>{[order.section_name, `#${order.number}`, order.guest_name, order.taken_by ? `taken by ${order.taken_by} at ${clock(order.opened_at)}` : `opened ${clock(order.opened_at)}`].filter(Boolean).join(' · ')}</div>
    </div>)

  const bill = (
    <ListFrame height={!phone && !inPanel && !isAdding ? '100%' : null} style={isAdding && !phone ? { position: 'sticky', top: 12, maxHeight: 'calc(100dvh - 24px)' } : { overflow: 'visible' }}>
      {!isAdding && <div style={{ padding: '18px 20px 0' }}>{head}</div>}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 20px 18px' }}>
        {fail && <div style={errBox} role="alert">{fail}</div>}
        <div style={{ borderTop: `1px solid ${ds.border}` }}>{lineRows}</div>
        {live.length > 0 && totals}
        {notes}
        {forms}
        {freeing && <OrderComp order={order} waiting={comp.waiting} manager={comp.manager} phone={phone} onClose={() => setFreeing(false)}
          onDone={(r) => { setFreeing(false); if (r?.order) setOrder((o) => ({ ...o, ...r.order })); getOrderComp(order.id).then(setComp).catch(() => {}); onChanged?.() }} />}
      </div>
      {actions}
    </ListFrame>)

  return (
    <div style={{ display: 'grid', gap: 10, ...(!phone && !inPanel && !isAdding ? { height: '100%', gridTemplateRows: onBack ? 'auto minmax(0,1fr)' : 'minmax(0,1fr)' } : {}) }}>
      {(onBack || isAdding) && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          {isAdding
            ? <button type="button" style={{ ...btnG, ...withIcon, minHeight: 40 }} onClick={() => { setAdding(false); setCat(''); setQ('') }}><ChevronLeft size={15} aria-hidden="true" />Done adding</button>
            : <button type="button" style={{ ...btnG, ...withIcon, minHeight: 40 }} onClick={onBack}><ChevronLeft size={15} aria-hidden="true" />{taker ? 'Back' : 'Orders'}</button>}
          {isAdding && head}
        </div>)}
      {!isAdding ? bill : (
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {phone && <Segmented tabs grow label="Menu or order" items={[['menu', 'Menu'], ['order', `Order (${live.reduce((n, l) => n + l.quantity, 0)})`]]} value={side} onChange={setSide} />}
          <div style={{ ...card, padding: 14, flex: '1 1 480px', minWidth: 0, ...(phone && side !== 'menu' ? { display: 'none' } : {}) }}>
            {fail && phone && <div style={errBox} role="alert">{fail}</div>}
            <input aria-label="Search the menu" style={{ ...inp, ...tap, marginBottom: 10, width: '100%', boxSizing: 'border-box' }} value={q} maxLength={60} placeholder="Search the menu" onChange={(e) => setQ(e.target.value)} />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              {['', ...cats].map((c) => <button key={c || 'all'} type="button" aria-pressed={cat === c} style={{ ...pill(cat === c), padding: '0 12px', fontSize: 13 }} onClick={() => setCat(c)}>{c || 'All'}</button>)}
            </div>
            {shown.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>{menu.length === 0 ? 'No menu items yet. Add them on the Menu tab.' : 'Nothing matches that. Clear the search or pick All.'}</p>}
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: `repeat(auto-fill, minmax(${phone ? 132 : 150}px, 1fr))` }}>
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
          </div>
          <div style={{ flex: '1 1 320px', maxWidth: phone ? 'none' : 400, minWidth: 0, alignSelf: 'stretch', ...(phone && side !== 'order' ? { display: 'none' } : {}) }}>{bill}</div>
          {phone && side === 'menu' && live.length > 0 && (
            <button type="button" style={{ ...btnP, ...withIcon, position: 'sticky', bottom: 'calc(88px + env(safe-area-inset-bottom))', width: '100%', minHeight: 50, boxShadow: '0 8px 20px rgba(16,24,40,.25)' }} onClick={() => setSide('order')}>
              View order · {live.reduce((n, l) => n + l.quantity, 0)} items · {money(order.total_kobo)}</button>)}
        </div>)}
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
