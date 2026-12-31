/**
 * frontend/src/modules/hospitality/OrdersModule.jsx
 * HOSP-6b — Restaurant & Bar › Orders and Kitchen.
 *   Orders: open orders (parked until they are paid), take an order from the menu, send it to the kitchen or bar,
 *           take payment or charge it to a checked-in guest's room, print the bill and the slip.
 *   Kitchen: the tickets being worked on, per kitchen or bar, with Start / Ready / Served.
 * Managers, front desk and cashiers take and settle orders; kitchen staff only see tickets and move them on.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MapPin, Martini, CookingPot, Search, Plus, Send, Banknote, Gift, BedDouble, Printer, Check, ChevronLeft, X, Trash2, Route, Percent } from 'lucide-react'
import { pill } from './tabPill'
import { takeLabel } from './payLogic'
import { useFill } from './useFill'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, errBox, naira } from '../inventory/stockUi'
import { useIsMobile } from '../../hooks/useIsMobile'
import { QuietTabs, Segmented } from './toolbarUi'
import { HAIR } from './toolbarStyles'
import { Dialog } from './BookingScreenParts'
import { Dot, Pager, ListFrame } from './listUi'
import NewSale from './NewSale'
import { NOTE_CHIPS, hasChip, toggleChip, sendLabel, rememberedPoint, rememberPoint, menuGroup, tableLabel } from './takeLogic'
import { clip } from './listStyles'
import {
  getOpenOrders, getOrder, addOrderLine, setOrderLineQty, voidOrderLine, sendOrder, settleOrder, deliverOrder, voidOrder, deleteOrder,
  getOrderComp, setOrderDiscount, removeOrderDiscount, setOrderLineNote, setLineStatus, getInHouse, getMenu, getSalesPoints, getPaymentAccounts, hospError, toNaira,
} from '../../services/hospitality.service'
import { printBill, printSlip } from './printBill'
import { autoPrint, printSlip as printReceipt } from '../invoices/printSlip'   // PRINT-AUTO-1
import AutoPrintSwitch from '../invoices/AutoPrintSwitch'
import GuestOrders from './GuestOrders'
import { OrderComp, CompApprovals } from './Complimentary'
import DiscountApprovals from './DiscountApprovals'
import DiscountBox from './DiscountBox'
import CorrectOrder from './CorrectOrder'
import { moneyLines, stockLines } from './correctionLogic'
import { Badge } from './PendingBadge'
import OrderTrail from './OrderTrail'   // TRAIL-1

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

export function OrdersTab({ property, setErr, counts = {}, canManage, start, openId }) {
  const phone = useIsMobile()
  const [data, setData] = useState(null)
  const [info, setInfo] = useState(null)                 // the sales points this person may use
  const [chosen, setChosen] = useState(() => rememberedPoint(property.id))
  const [state, setState] = useState('all')
  const [q, setQ] = useState('')
  const [find, setFind] = useState('')                   // what is actually searched: q, a moment after typing stops
  const [page, setPage] = useState(1)
  const [current, setCurrent] = useState(openId || '')   // the order shown beside the list (on a phone: full screen)
  const [opening, setOpening] = useState({ n: 0 })       // ORDER-1: how a just-saved order opens (on payment, or with what went wrong)
  const [adding, setAdding] = useState(false)
  const [creating, setCreating] = useState(!!start)     // QUICK-1: a sale started from Quick actions
  const [startCat, setStartCat] = useState(start?.cat || '')
  const asked = useRef(0)
  const [fillRef, fillTall] = useFill(!phone && !adding)   // LAPTOP-FIT-1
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
  const onMade = (id, how) => { setCreating(false); setOpening((o) => ({ ...how, id, n: o.n + 1 })); setState('all'); setCurrent(id); load() }
  const back = () => { setCurrent(''); setAdding(false); load() }
  const pills = points.length > 1 || (points.length === 1 && !info?.restricted)
  const items = data?.items || []
  const detail = current && (
    <OrderScreen key={opening.id === current ? `${current}-${opening.n}` : current} orderId={current} property={property} onMode={setAdding} onChanged={load} onDeleted={back} tick={data} startComp={opening.id === current && opening.comp} startFail={opening.id === current ? opening.error : ''} {...(phone ? { onBack: back } : {})} />)
  if (phone && current) return detail
  const list = (
    <ListFrame height={phone ? null : '100%'}>
      <div style={{ display: 'flex', padding: 8, borderBottom: `1px solid ${ds.border}`, flex: 'none' }}>
        <QuietTabs label="Show" items={CHIPS.map(([id, text]) => [id, text, data?.counts?.[id]])} value={state} onChange={(v) => { setState(v); setPage(1); setCurrent('') }} />
      </div>
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
        {!data ? <div style={{ color: ds.gray, padding: 14 }}><Loading list /></div> : items.length === 0 && (
          <p style={{ color: ds.gray, margin: 0, padding: 14 }}>{find ? 'No open order matches that.' : state !== 'all' ? 'None right now.' : `No open orders${point ? ` at ${point.name}` : ''}. Paid and cancelled orders are in Order history.`}</p>)}
        {items.map((o) => {
          const on = !phone && current === o.id
          return (
            <button key={o.id} type="button" aria-current={on || undefined} onClick={() => { setOpening((v) => ({ n: v.n })); setCurrent(o.id) }}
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
      {!full && canManage && <DiscountApprovals property={property} signal={data} onChanged={load} />}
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
          <button type="button" style={{ ...btnP, ...withIcon, minHeight: 36 }} disabled={!info} onClick={() => { setStartCat(''); setCreating(true) }}><Plus size={16} aria-hidden="true" />New order</button>
        </div>)}
      {phone ? list : (
        <div style={{ display: 'grid', gridTemplateColumns: full ? 'minmax(0,1fr)' : 'minmax(260px, 390px) minmax(0,1fr)', gap: 12, ...(full ? {} : { height: fillTall || 'max(400px, calc(100dvh - 300px))' }) }} ref={fillRef}>
          <div style={{ display: full ? 'none' : 'block', minHeight: 0, minWidth: 0 }}>{list}</div>
          <div style={{ minWidth: 0, minHeight: 0 }}>{detail || <ListFrame height="100%"><p style={{ color: ds.gray, margin: 'auto', padding: 20 }}>{items.length ? 'Pick an order to see it here.' : 'Nothing is open.'}</p></ListFrame>}</div>
        </div>)}
      {creating && info && <NewSale property={property} info={info} point={point || points[0]} points={points} onPoint={pick} phone={phone} startCat={startCat} onClose={() => setCreating(false)} onDone={onMade} />}
    </div>
  )
}

/* ------------------------------------------------------------------ one order */
const shortWhere = (o) => (o.room_number ? `Room ${o.room_number}` : o.table_name ? tableLabel(o.table_name) : o.outlet === 'restaurant' ? o.guest_name || 'Walk-in' : OUTLET[o.outlet] || 'Order')
const orderState = (order) => {
  if (order.status !== 'open') return order.status
  const live = order.lines.filter((l) => l.status !== 'void').map((l) => l.status)
  if (!live.length) return 'empty'
  if (live.includes('ready')) return 'ready'
  if (live.includes('new')) return 'new'
  return live.every((s) => s === 'served') ? 'pay' : 'kitchen'
}
const sum = { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, color: ds.gray }

export function OrderScreen({ orderId, property, onBack, inPanel, onMode, onChanged, onDeleted, tick, startAdding, startCat = '', startFail = '', startComp, taker }) {
  const phone = useIsMobile()
  const [order, setOrder] = useState(null)
  const [menu, setMenu] = useState([])
  const [cat, setCat] = useState(startCat)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState(startFail || '')
  const [adding, setAdding] = useState(!!startAdding)
  const reveal = useCallback((el) => el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), [])   // brings a form opened from the top into view
  const [panel, setPanel] = useState('')                // '' | room | cancel | delete
  const [reason, setReason] = useState('')
  const [pay, setPay] = useState({ method: '', account: '', reference: '' })   // PAY-CHOICE-1: nothing pre-selected
  const [box, setBox] = useState(null)                  // the bill's body, measured so payment can sit beside it
  const [wide, setWide] = useState(false)
  const [accounts, setAccounts] = useState([])
  const [guests, setGuests] = useState(null)
  const [guest, setGuest] = useState('')
  const [noteId, setNoteId] = useState('')              // the unsent dish whose note is being written
  const [note, setNote] = useState('')
  const [side, setSide] = useState('menu')              // on a phone, while adding: the menu or the order
  const [comp, setComp] = useState({ waiting: [], manager: false })
  const [freeing, setFreeing] = useState(!!startComp)   // the "Make complimentary" window
  const [discounting, setDiscounting] = useState(false)  // ORDER-DISC-1
  const [correcting, setCorrecting] = useState(null)     // ORDER-CORR-1: {mode, lineId} | null
  const [trail, setTrail] = useState(false)             // TRAIL-1: the "Where it went" panel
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
  useEffect(() => {
    if (!box || typeof ResizeObserver === 'undefined') return undefined
    const watch = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 560))
    watch.observe(box)
    return () => watch.disconnect()
  }, [box])
  const cats = useMemo(() => [...new Set(menu.map(menuGroup))], [menu])
  if (!order) return fail ? <div style={errBox} role="alert">{fail}</div> : <div style={{ color: ds.gray }}><Loading icon="sales" text="Getting this order…" /></div>
  const open = order.status === 'open'
  const needle = q.trim().toLowerCase()
  const shown = menu.filter((m) => (!cat || menuGroup(m) === cat) && (!needle || String(m.name).toLowerCase().includes(needle)))
  const live = order.lines.filter((l) => l.status !== 'void')
  const readyLines = live.filter((l) => l.status === 'ready')
  const wantKind = { bank_transfer: 'bank', pos: 'pos' }[pay.method]
  const options = wantKind ? accounts.filter((a) => a.kind === wantKind) : []
  const openRoom = async () => { setPanel('room'); if (!guests) getInHouse(property.id).then((g) => { setGuests(g); if (g[0]) setGuest(g[0].reservation_id) }).catch((e) => setFail(hospError(e))) }
  const canDeliver = open && order.outlet === 'room_service' && order.unsent === 0 && live.length > 0 && live.every((l) => l.status === 'ready' || l.status === 'served')
  const serveAll = () => act(async () => { for (const l of readyLines) await setLineStatus(l.id, 'served') })
  // one blue button: the next thing to do with this order
  const noScreen = order.kitchen_screen === false
  const changeWaiting = order.correction?.waiting || null          // ORDER-CORR-1
  const sentAny = live.some((l) => l.status !== 'new')
  const next = !open || changeWaiting ? null : order.unsent > 0 && (!noScreen || taker) ? 'send' : canDeliver ? 'deliver' : readyLines.length > 0 ? 'serve' : live.length > 0 && !taker ? 'pay' : 'add'
  const allFree = live.length > 0 && live.every((l) => l.comp)
  const discounted = order.discount_kobo > 0 || !!order.discount_waiting_kobo
  const canFree = open && live.some((l) => !l.comp && Number(l.price_kobo) > 0)
  const closeFree = () => act(() => settleOrder(order.id, { mode: 'pay', method: 'cash' }))
  const saveNote = (lid, text) => act(() => setOrderLineNote(lid, text))
  // PAY-CHOICE-1: an order that can be paid shows the payment choices all the time, with one button to take the money
  const canPay = open && !taker && live.length > 0 && !allFree && !changeWaiting
  const payPane = canPay && !isAdding
  const beside = payPane && wide
  // nothing was ever put on it (anything sent stays on as a line, even voided), so it can simply be removed
  const empty = order.lines.length === 0 && (open || order.status === 'void')
  const remove = async () => {
    setBusy(true); setFail('')
    try { await deleteOrder(order.id); onDeleted?.() } catch (e) { setFail(hospError(e)); setBusy(false); reload() }
  }
  const outlineBtn = { ...btnG, ...withIcon, minHeight: 42 }
  const primary = disabled({ ...btnP, ...withIcon, minHeight: 42, padding: '0 22px' }, busy)

  const lineRows = live.length === 0
    ? <p style={{ color: ds.gray, margin: 0, padding: '14px 0' }}>{open ? (isAdding ? 'Tap a dish to add it.' : 'Nothing on this order yet.') : 'No items.'}</p>
    : live.map((l) => {
      const narrow = phone || inPanel || isAdding || payPane
      const unsent = open && l.status === 'new'
      const cancellable = open && !taker && !changeWaiting && ['sent', 'preparing', 'ready', 'served'].includes(l.status)
      return (
        <div key={l.id} style={{ padding: '10px 0', borderBottom: `1px solid ${HAIR}` }}>
          <div style={{ display: 'grid', gridTemplateColumns: narrow ? `34px minmax(0,1fr) ${open ? '44px ' : ''}auto` : `34px minmax(0,1fr) 90px 100px ${open ? '44px ' : ''}100px`, gap: 10, alignItems: 'center', fontSize: 14, color: ds.dark }}>
            <span style={{ color: ds.gray }}>{l.quantity} ×</span>
            <span style={{ minWidth: 0 }}><strong>{l.name}</strong>
              {l.note && noteId !== l.id && !l.note.startsWith('Free coin offer') && <span style={{ display: 'block', color: '#7A5300', fontSize: 13, fontWeight: 700 }}>{l.note}</span>}
              {open && l.status === 'new' && l.outlet !== 'games' && <span style={{ display: 'block', color: ds.gray, fontSize: 12.5 }}>to {l.made_at}</span>}
              {l.comp && <span style={{ display: 'block', color: '#136B3A', fontSize: 12.5, fontWeight: 700 }}>{l.note?.startsWith('Free coin offer') ? 'Free coin offer' : 'Complimentary'} · worth {money(l.price_kobo * l.quantity)}</span>}
              {open && !l.comp && comp.waiting.includes(l.id) && <span style={{ display: 'block', color: '#7A5300', fontSize: 12.5, fontWeight: 700 }}>Complimentary: waiting for a manager</span>}
              {narrow && <span style={{ display: 'block' }}><Dot k={l.status} /></span>}</span>
            {!narrow && <><span style={{ color: ds.gray, fontSize: 13 }}>{l.outlet === 'games' ? 'Games' : l.outlet === 'bar' ? 'Bar' : 'Kitchen'}</span><span><Dot k={l.status} /></span></>}
            {open && ((unsent || cancellable) && !l.note?.startsWith('Free coin offer')
              ? <button type="button" aria-label={`${unsent ? 'Remove' : 'Cancel'} ${l.name}`} title={unsent ? 'Remove' : 'Cancel item'} disabled={busy} style={{ ...btnG, ...withIcon, width: 44, height: 44, padding: 0, color: '#B42318' }}
                onClick={() => (unsent ? act(() => voidOrderLine(l.id)) : setCorrecting({ mode: 'correct', lineId: l.id }))}><Trash2 size={17} aria-hidden="true" /></button>
              : <span />)}
            <span style={{ textAlign: 'right' }}>{money(l.amount_kobo)}</span>
          </div>
          {open && l.status === 'new' && !l.note?.startsWith('Free coin offer') && (
            <div style={{ display: 'flex', gap: 6, marginTop: 6, paddingLeft: 44 }}>
              <button type="button" aria-label={`One less ${l.name}`} style={{ ...btnG, minHeight: 34, width: 38 }} disabled={busy || l.quantity <= 1} onClick={() => act(() => setOrderLineQty(l.id, l.quantity - 1))}>−</button>
              <button type="button" aria-label={`One more ${l.name}`} style={{ ...btnG, minHeight: 34, width: 38 }} disabled={busy} onClick={() => act(() => setOrderLineQty(l.id, l.quantity + 1))}>+</button>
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
        </div>)
    })

  const totals = (
    <div style={{ marginTop: 12, marginLeft: 'auto', maxWidth: 280, display: 'grid', gap: 4 }}>
      {(discounted || (order.charges.length > 0 && order.charges.some((c) => !c.inclusive))) && <div style={sum}><span>Subtotal</span><span>{money(order.subtotal_kobo)}</span></div>}
      {order.discount_kobo > 0 && <div style={{ ...sum, color: '#1E6B3A' }}><span>Discount{order.discount_percent ? ` ${order.discount_percent}%` : ''}{order.discount_reason ? ` · ${order.discount_reason}` : ''}</span><span>−{money(order.discount_kobo)}</span></div>}
      {order.discount_waiting_kobo > 0 && <div style={{ ...sum, color: '#7A4E00', fontWeight: 700 }}><span>Discount waiting for a manager</span><span>{money(order.discount_waiting_kobo)}</span></div>}
      {open && discounted && <button type="button" style={{ border: 0, background: 'none', padding: 0, justifySelf: 'end', font: 'inherit', fontSize: 13, fontWeight: 700, color: ds.teal, cursor: 'pointer', minHeight: 30 }} disabled={busy} onClick={() => act(() => removeOrderDiscount(order.id).then((r) => r.order))}>{order.discount_waiting_kobo ? 'Cancel the request' : 'Remove discount'}</button>}
      {order.charges.map((c) => <div key={c.name} style={sum}><span>{c.name} {c.percent}%{c.inclusive ? ' (included)' : ''}</span><span>{money(c.amount_kobo)}</span></div>)}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, color: ds.dark, fontSize: 20, fontWeight: 800 }}><span>Total</span><span>{money(order.total_kobo)}</span></div>
    </div>)

  const notes = (
    <>
      {order.free_coins_owed > 0 && <div role="status" style={{ background: '#FFF4DF', color: '#7A4E00', borderRadius: 10, padding: '8px 10px', marginTop: 10, fontSize: 14, fontWeight: 700 }}>{order.free_coins_owed} free game {order.free_coins_owed === 1 ? 'coin is' : 'coins are'} owed to this guest.</div>}
      {order.status === 'paid' && <div style={{ color: ds.tealDark, marginTop: 10, fontSize: 14 }}>Paid{order.method ? ` by ${String(order.method).replace('_', ' ')}` : ''}{order.receipt_number ? ` · Receipt ${order.receipt_number}` : ''}</div>}
      {order.status === 'paid' && order.receipt_id && <div style={{ marginTop: 4 }}><AutoPrintSwitch /></div>}
      {order.status === 'charged' && <div style={{ color: ds.tealDark, marginTop: 10, fontSize: 14 }}>Charged to the guest's room bill.</div>}
      {order.status === 'void' && order.void_reason && <div style={{ color: ds.gray, marginTop: 10, fontSize: 14 }}>Cancelled: {order.void_reason}</div>}
      {changeWaiting && <div role="status" style={{ marginTop: 10, background: '#FDF3E1', color: '#7A4E00', borderRadius: 10, padding: '8px 10px', fontSize: 13.5, fontWeight: 700 }}>Waiting for a manager to approve: {changeWaiting.reason}. Nothing has changed yet.</div>}
      {order.correction?.declined && <div style={{ color: '#B42318', marginTop: 10, fontSize: 14 }}>A manager declined the change{order.correction.declined.decision_note ? `: ${order.correction.declined.decision_note}` : ''}.</div>}
      {(order.correction?.done || []).map((c) => (
        <div key={c.id} style={{ marginTop: 10, borderTop: `1px solid ${ds.border}`, paddingTop: 8, fontSize: 13.5, color: ds.gray, display: 'grid', gap: 3 }}>
          <strong style={{ color: ds.dark }}>{c.summary.kind === 'cancel' ? 'Cancelled after it was made' : 'Corrected'}: {c.reason}</strong>
          <span>Asked by {c.requested_by_name || 'staff'}, approved by {c.decided_by_name || 'a manager'}. Total {money(c.summary.total_before_kobo)} → {money(c.summary.total_after_kobo)}.</span>
          {stockLines(c.summary.stock).map((w) => <span key={w}>{w}</span>)}
          {moneyLines(c.summary.money, money).map((w) => <span key={w} style={{ color: '#7A4E00', fontWeight: 700 }}>{w}</span>)}
          {c.summary.closed_day && <span>That day was already closed, so the items above show the original order.</span>}
        </div>))}
    </>)

  const section = { marginTop: 14, borderTop: `1px solid ${ds.border}`, paddingTop: 12, display: 'grid', gap: 8 }
  const roomForm = open && panel === 'room' && (
        <div style={section}>
          {guests === null ? <div style={{ color: ds.gray }}><Loading list /></div> : guests.length === 0
            ? <div style={{ color: ds.gray }}>No guest is checked in right now, so nothing can be charged to a room.</div>
            : <>
              <div><label style={lab} htmlFor="room-guest">Guest</label>
                <select id="room-guest" style={{ ...inp, ...tap }} value={guest} onChange={(e) => setGuest(e.target.value)}>{guests.map((g) => <option key={g.reservation_id} value={g.reservation_id}>Room {g.room} · {g.guest_name}</option>)}</select></div>
              <div><button type="button" style={disabled({ ...btnP, ...tap }, busy || !guest)} disabled={busy || !guest} onClick={() => act(() => settleOrder(order.id, { mode: 'room', reservation_id: guest }), () => setPanel(''))}>Charge {money(order.total_kobo)} to the room</button></div>
            </>}
        </div>)
  const needAccount = options.length > 0 && !pay.account
  const payBlocked = busy || !pay.method || needAccount
  const payForm = payPane && (panel === 'room'
    ? <div>{roomForm}<button type="button" style={{ ...btnG, ...tap, marginTop: 10 }} onClick={() => setPanel('')}>Back to payment</button></div>
    : (
      <div role="group" aria-label="Payment" style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, ...(beside ? { flex: 1, minHeight: 0, overflowY: 'auto' } : {}) }}>
        <strong style={{ color: ds.dark, fontSize: 16 }}>How is the guest paying?</strong>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
          {METHODS.map(([v, l]) => <button key={v} type="button" aria-pressed={pay.method === v} style={{ ...pill(pay.method === v), minHeight: 42, borderRadius: 12 }} onClick={() => setPay({ method: v, account: '', reference: pay.reference })}>{l}</button>)}
          {order.outlet !== 'room_service' && <button type="button" style={{ ...pill(false), ...withIcon, minHeight: 42, borderRadius: 12, color: ds.teal, borderColor: ds.teal }} onClick={openRoom}><BedDouble size={16} aria-hidden="true" style={{ flex: 'none' }} />Charge to room</button>}
        </div>
        {options.length > 0 && <div><label style={lab} htmlFor="pay-acct">{wantKind === 'bank' ? 'Which bank account' : 'Which POS terminal'}</label>
          <select id="pay-acct" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} value={pay.account} onChange={(e) => setPay({ ...pay, account: e.target.value })}><option value="">Choose…</option>{options.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>}
        <div><label style={lab} htmlFor="pay-ref">Reference (optional)</label><input id="pay-ref" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} maxLength={200} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></div>
        </div>
        <button type="button" disabled={payBlocked}
          style={{ ...btnP, ...tap, ...withIcon, justifyContent: 'center', flex: 'none', minHeight: 52, padding: '6px 10px', fontSize: 16, fontWeight: 800, marginTop: 'auto', ...(!pay.method || needAccount ? { background: '#EEF0F4', color: '#5B6270', border: '1px dashed #B9C2D3', cursor: 'not-allowed' } : busy ? { opacity: 0.6 } : {}) }}
          onClick={() => act(() => settleOrder(order.id, { mode: 'pay', method: pay.method, ...(pay.account ? { payment_account_id: pay.account } : {}), ...(pay.reference.trim() ? { reference: pay.reference.trim() } : {}) }), (r) => { setPanel(''); autoPrint(r?.receipt_id) })}>
          <Banknote size={18} aria-hidden="true" />{takeLabel(money(order.total_kobo), pay.method, needAccount)}</button>
      </div>))

  const forms = (
    <>
      {!payPane && roomForm}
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

  const printButtons = open && live.length > 0 && (<>
    <button type="button" style={outlineBtn} onClick={() => printBill(order)}><Printer size={16} aria-hidden="true" />Print bill</button>
    {order.in_kitchen > 0 && <button type="button" style={outlineBtn} onClick={() => printSlip(order)}><Printer size={16} aria-hidden="true" />Print slip</button>}
  </>)

  const actions = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '12px 18px', borderTop: `1px solid ${ds.border}`, flex: 'none' }}>
      {next === 'send' && <button type="button" style={primary} disabled={busy} onClick={() => act(() => sendOrder(order.id))}><Send size={16} aria-hidden="true" />{sendLabel(live)}</button>}
      {next === 'deliver' && <button type="button" style={primary} disabled={busy} onClick={() => act(() => deliverOrder(order.id))}><Check size={16} aria-hidden="true" />Delivered to room {order.room_number}: charge the bill</button>}
      {next === 'serve' && <button type="button" style={primary} disabled={busy} onClick={serveAll}><Check size={16} aria-hidden="true" />Mark served</button>}
      {next === 'pay' && allFree && <button type="button" style={primary} disabled={busy} onClick={closeFree}><Check size={16} aria-hidden="true" />Close order (complimentary)</button>}
      {isAdding && printButtons}
      {!taker && (order.status === 'paid' || order.status === 'charged') && !changeWaiting && !correcting && <button type="button" style={outlineBtn} onClick={() => setCorrecting({ mode: 'correct' })}>Correct order</button>}
      {isAdding && canPay && <button type="button" style={outlineBtn} onClick={() => { setAdding(false); setCat(''); setQ('') }}><Banknote size={16} aria-hidden="true" />Done, take payment</button>}
      {order.status === 'paid' && order.receipt_id && <button type="button" style={outlineBtn} onClick={() => printReceipt(order.receipt_id, true).catch(() => printBill(order))}><Printer size={16} aria-hidden="true" />Print receipt</button>}
      {!open && live.length > 0 && !(order.status === 'paid' && order.receipt_id) && <button type="button" style={outlineBtn} onClick={() => printBill(order)}><Printer size={16} aria-hidden="true" />Print bill</button>}
      {!taker && <button type="button" style={outlineBtn} aria-pressed={trail} onClick={() => setTrail((v) => !v)}><Route size={16} aria-hidden="true" />{trail ? 'Hide where it went' : 'Where it went'}</button>}
      {taker && open && live.length > 0 && order.unsent === 0 && !canDeliver && <span style={{ color: ds.gray, fontSize: 13 }}>A cashier takes the payment.</span>}
      <span style={{ flex: 1 }} />
      {empty && <button type="button" style={{ ...outlineBtn, color: '#B42318' }} onClick={() => setPanel(panel === 'delete' ? '' : 'delete')}><Trash2 size={16} aria-hidden="true" />Delete order</button>}
      {!taker && open && !empty && !changeWaiting && <button type="button" style={{ ...outlineBtn, color: '#B42318', borderColor: '#F0C4C0' }} onClick={() => (sentAny ? setCorrecting({ mode: 'cancel' }) : setPanel('cancel'))}><X size={16} aria-hidden="true" />Cancel order</button>}
    </div>)

  const barNeeded = !taker || !open || empty || isAdding || ['send', 'deliver', 'serve'].includes(next) || (next === 'pay' && allFree) || (live.length > 0 && order.unsent === 0 && !canDeliver)

  const head = (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}><strong style={{ color: ds.dark, fontSize: 21 }}>{shortWhere(order)}</strong><Dot k={orderState(order)} />{order.rung_up_from && order.section_name && <span style={{ background: '#FFF1D6', color: '#7A4B00', fontSize: 12, fontWeight: 800, borderRadius: 999, padding: '2px 10px' }}>{order.section_name} order</span>}</div>
      <div style={{ fontSize: 13.5, color: ds.gray, marginTop: 3 }}>{[order.section_name, `#${order.number}`, order.guest_name, order.taken_by ? `taken by ${order.taken_by}${order.rung_up_from ? ` (${order.rung_up_from})` : ''} at ${clock(order.opened_at)}` : `opened ${clock(order.opened_at)}`].filter(Boolean).join(' · ')}</div>
    </div>)

  const bill = (
    <ListFrame height={!phone && !inPanel && !isAdding ? '100%' : null} style={isAdding && !phone ? { position: 'sticky', top: 12, maxHeight: 'calc(100dvh - 24px)' } : { overflow: 'visible' }}>
      {!isAdding && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', padding: beside ? '16px 20px 14px' : '18px 20px 0', ...(beside ? { borderBottom: `1px solid ${ds.border}` } : {}) }}>
          <div style={{ flex: '1 1 230px', minWidth: 0 }}>{head}</div>
          {open && <button type="button" style={next === 'add' ? primary : outlineBtn} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" />Add items</button>}
          {printButtons}
        </div>)}
      <div ref={setBox} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: beside ? 'row' : 'column', ...(payPane && !beside ? { overflowY: 'auto' } : {}) }}>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, flex: payPane && !beside ? 'none' : 1 }}>
      <div style={{ flex: 1, minHeight: 0, overflowY: beside || !payPane ? 'auto' : 'visible', padding: '10px 20px 18px' }}>
        {fail && <div style={errBox} role="alert">{fail}</div>}
        <div style={{ borderTop: `1px solid ${ds.border}` }}>{lineRows}</div>
        {live.length > 0 && (
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12, flex: 1 }}>
              {open && !allFree && !discounted && <button type="button" style={outlineBtn} disabled={busy} onClick={() => setDiscounting(true)}><Percent size={16} aria-hidden="true" />Add discount</button>}
              {canFree && <button type="button" style={outlineBtn} disabled={busy} onClick={() => setFreeing(true)}><Gift size={16} aria-hidden="true" />Make complimentary</button>}
            </div>
            {totals}
          </div>)}
        {notes}
        <div ref={panel === 'cancel' || panel === 'delete' ? reveal : undefined}>{forms}</div>
        {correcting && <div ref={reveal}><CorrectOrder order={order} property={property} accounts={accounts} mode={correcting.mode} lineId={correcting.lineId} onClose={() => setCorrecting(null)}
          onDone={(r) => { setCorrecting(null); if (r?.order) setOrder((o) => ({ ...o, ...r.order })); reload(); onChanged?.() }} /></div>}
        {trail && !taker && <OrderTrail orderId={order.id} />}
        {open && discounting && <div style={{ marginTop: 12 }}><DiscountBox subtotal={order.subtotal_kobo} limitPct={order.discount_limit_pct || 0} manager={comp.manager} busy={busy} onClose={() => setDiscounting(false)}
          onApply={(body) => act(() => setOrderDiscount(order.id, body).then((r) => r.order), () => setDiscounting(false))} /></div>}
        {freeing && <OrderComp order={order} waiting={comp.waiting} manager={comp.manager} phone={phone} onClose={() => setFreeing(false)}
          onDone={(r) => { setFreeing(false); if (r?.order) setOrder((o) => ({ ...o, ...r.order })); getOrderComp(order.id).then(setComp).catch(() => {}); onChanged?.() }} />}
      </div>
          {barNeeded && actions}
        </div>
        {payPane && <div style={{ display: 'flex', flexDirection: 'column', flex: 'none', boxSizing: 'border-box', padding: '16px 18px', background: '#F6F8FC', ...(beside ? { width: 'clamp(260px, 42%, 320px)', minHeight: 0, overflow: 'hidden', borderLeft: `1px solid ${ds.border}` } : { borderTop: `1px solid ${ds.border}` }) }}>{payForm}</div>}
      </div>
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
