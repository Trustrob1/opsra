/**
 * frontend/src/modules/hospitality/QuickActions.jsx
 * QUICK-1: one place to start the day's work. Each button opens a screen that already exists (the booking form, or a
 * new order), and each person sees only the buttons their job already allows. No new way of selling.
 */
import { useEffect, useState } from 'react'
import { ArrowRightLeft, BedDouble, CircleDot, PackagePlus, Plus, Shirt, ShoppingBag, UtensilsCrossed } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { useBranch } from './branchStore'
import { card, btnP, btnG, errBox, naira } from '../inventory/stockUi'
import { getOverview, getProperties, getToday, getMenu, getOpenOrders, getStoreRequests, getStoreDeliveries, hospError, toNaira, niceDay, isoToday } from '../../services/hospitality.service'
import { goHosp } from './hospNav'
import { shortStays, leaving, arriving } from './todayLogic'
import { clockText, minutesOver, overText, isHours } from './shortStayLogic'
import { tableOrRoom } from './takeLogic'
import { AskDialog, Chip } from './StoreRequests'     // STOREREQ-2
import { AcceptDialog, IncomingMoves, MoveDialog, SentMoves, useRepMoves } from './RepMove'     // REP-MOVE-1
import { chipOf } from './storeLogic'
import { NewServiceDialog, SetupServices } from './ServiceDesk'     // SERVICES-1
import AddItemDialog from './AddItemDialog'     // ADD-ITEM-1
import StockImport from './StockImport'

const SHOWN = 6
const line = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, borderTop: `1px solid ${ds.border}`, padding: '12px 0' }
const name = { display: 'block', fontWeight: 700, color: ds.dark, fontSize: 14.5 }
const sub = { display: 'block', color: ds.gray, fontSize: 13 }

function Action({ icon, title, hint, main, onClick, phone }) {
  return (
    <button type="button" onClick={onClick}
      style={{ textAlign: 'left', minHeight: phone ? 96 : 128, padding: phone ? 14 : 18, borderRadius: 14, cursor: 'pointer', fontFamily: ds.fontDm, display: 'flex', flexDirection: 'column', gap: 8,
        border: main ? 0 : `1.5px solid ${ds.border}`, background: main ? ds.teal : '#fff', color: main ? '#fff' : ds.dark }}>
      <span aria-hidden="true" style={{ color: main ? '#fff' : ds.teal, display: 'flex' }}>{icon}</span>
      <span style={{ fontSize: phone ? 16 : 19, fontWeight: 800 }}>{title}</span>
      {!phone && <span style={{ fontSize: 13, color: main ? '#fff' : ds.gray }}>{hint}</span>}
    </button>)
}

function Panel({ title, note, children }) {
  return (
    <section style={{ ...card, padding: 18, flex: '1 1 340px', minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>{title}</h2>
        <span style={{ fontSize: 13.5, color: ds.gray }}>{note}</span>
      </div>
      {children}
    </section>)
}

/** The guests who may need something now: short stays, then who is leaving, then who is arriving. */
function guestRows(board) {
  const stays = shortStays(board).map((r) => {
    const over = minutesOver(r)
    return { r, text: over > 0 ? overText(over) : `Short stay · ends ${clockText(r.end_at)}`, late: over > 0, label: 'Open', mode: '' }
  })
  const out = leaving(board)
  const outRows = [...out.needs, ...out.rest].map((r) => ({ r, late: r.check_out < board.date, label: 'Open', mode: '',
    text: `${r.check_out < board.date ? 'Late to leave' : 'Leaving today'}${Number(r.balance_kobo) > 0 ? ` · owes ${naira(toNaira(r.balance_kobo))}` : ''}` }))
  const coming = arriving(board)
  const inRows = [...coming.needs, ...coming.groups.flatMap((g) => g.members), ...coming.rest].map((r) => {
    const ready = r.status === 'confirmed' && r.room_state !== 'occupied' && r.room_state !== 'out_of_service'
    return { r, late: false, label: ready ? 'Check in' : 'Open', mode: ready ? 'checkin' : '',
      text: isHours(r) ? `Short stay from ${clockText(r.start_at)}` : r.check_in < board.date ? `Was due ${niceDay(r.check_in)}` : 'Arriving today' }
  })
  return [...stays, ...outRows, ...inRows]
}

export default function QuickActions() {
  const phone = useIsMobile()
  const pad = { padding: phone ? 16 : 28, fontFamily: ds.fontDm }
  const [overview, setOverview] = useState(null)
  const [properties, setProperties] = useState([])
  const propertyId = useBranch(properties)
  const [menu, setMenu] = useState([])
  const [board, setBoard] = useState(null)
  const [orders, setOrders] = useState(null)
  const [err, setErr] = useState('')
  const [asked, setAsked] = useState(null)
  const [asking, setAsking] = useState(false)
  const [coming, setComing] = useState([])     // STORE-RECEIVE-1: sent by the store, not counted yet
  const [sent, setSent] = useState('')
  const [serving, setServing] = useState('')     // SERVICES-1: '', 'new' or 'setup'
  const has = (k) => useAuthStore.getState().hasPermission(k)
  const canManage = !!overview?.can_manage
  const canBook = canManage || has('front_desk')
  const canMoney = canManage || has('front_desk') || has('pos_cashier')
  const taker = !canMoney && has('order_taker')
  const canSell = canMoney || taker
  const canAsk = !!overview && (canManage || (!has('storekeeper') && (has('front_desk') || has('pos_cashier'))))     // managers see everyone's requests, staff their own
  const canReceive = !!overview && (has('front_desk') || has('pos_cashier'))
  const property = properties.find((p) => p.id === propertyId)
  const canMove = !!overview && (canManage || has('front_desk') || has('pos_cashier'))     // REP-MOVE-1
  const [repMoves, loadRepMoves] = useRepMoves(property?.id, canMove)
  const [moving, setMoving] = useState(false)
  const [accepting, setAccepting] = useState(null)
  const [adding, setAdding] = useState('')     // ADD-ITEM-1: '', 'item' or 'import'
  const canAddStock = canManage || has('storekeeper')
  const ready = !!overview && !!property

  useEffect(() => { Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p) }).catch((e) => setErr(hospError(e))) }, [])
  useEffect(() => {
    if (!ready) return undefined
    const load = () => {
      if (canSell) getMenu(property.id).then(setMenu).catch(() => {})
      if (canBook) getToday(property.id).then(setBoard).catch((e) => setErr(hospError(e)))
      if (canMoney) getOpenOrders(property.id, { page: 1, page_size: SHOWN, state: 'all' }).then(setOrders).catch((e) => setErr(hospError(e)))
      if (canReceive) getStoreDeliveries(property.id).then((d) => setComing(d.items)).catch(() => {})
      if (canAsk) getStoreRequests(property.id, canManage ? 'open' : 'mine').then(setAsked).catch((e) => setErr(hospError(e)))
    }
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000)
    return () => clearInterval(t)
  }, [ready, property?.id, canSell, canBook, canMoney, canAsk, canReceive, sent])

  if (!overview) return <div style={{ ...pad, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : <Loading icon="hotel" text="Opening Quick Sale…" />}</div>
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>

  const sell = (cat) => goHosp('hosp-rb', { sell: { cat }, taker })
  const coins = menu.filter((m) => m.outlet === 'games')
  const hasShop = menu.some((m) => m.is_shop)
  const rows = board ? guestRows(board) : []
  const openGuest = (x) => goHosp('hosp-res', { open: x.r.id, mode: x.mode })

  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '4px 12px', flexWrap: 'wrap', marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 24, color: ds.dark }}>Quick Sale</h1>
        <span style={{ color: ds.gray, fontSize: 14 }}>{niceDay(isoToday())} · {property.name}</span>
        {canAddStock && <button type="button" style={{ ...btnP, minHeight: 44, marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setSent(''); setAdding('item') }}><Plus size={16} aria-hidden="true" />{canManage ? 'Add new item' : 'Add stock'}</button>}
      </div>
      {err && <div style={{ ...errBox, marginBottom: 12 }} role="alert">{err}</div>}
      {coming.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#FFF6E5', border: '1px solid #E9C46A', borderRadius: 14, padding: 14, marginBottom: 14 }}>
          <span style={{ flex: 1, minWidth: 0 }}><span style={name}>{coming.length} {coming.length === 1 ? 'item' : 'items'} on the way</span><span style={sub}>Count {coming.length === 1 ? 'it' : 'them'} before you sell.</span></span>
          <button type="button" style={{ ...btnP, minHeight: 44, flex: 'none' }} onClick={() => goHosp('hosp-store')}>Count</button>
        </div>)}
      <IncomingMoves cards={repMoves.incoming} onPick={(c) => { setSent(''); setAccepting(c) }} />
      <div style={{ display: 'grid', gridTemplateColumns: phone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(190px, 1fr))', gap: phone ? 10 : 14, marginBottom: 16 }}>
        {canBook && <Action phone={phone} main icon={<BedDouble size={28} />} title="Book a room" hint="Night or short stay" onClick={() => goHosp('hosp-res', { tab: 'new' })} />}
        {canBook && <Action phone={phone} icon={<Shirt size={28} />} title="Laundry and services" hint="For a checked-in guest" onClick={() => { setSent(''); setServing('new') }} />}
        {canSell && <Action phone={phone} icon={<UtensilsCrossed size={28} />} title="Food and drinks" hint="Table, room or counter" onClick={() => sell('')} />}
        {canSell && hasShop && <Action phone={phone} icon={<ShoppingBag size={28} />} title="Shop items" hint="Toiletries and other goods" onClick={() => sell('Shop items')} />}
        {canSell && coins.length > 0 && <Action phone={phone} icon={<CircleDot size={28} />} title="Game coins" hint={coins.length === 1 ? `${coins[0].name} · ${naira(toNaira(coins[0].price_kobo))}` : `${coins.length} games`} onClick={() => sell('Games')} />}
        {canAsk && <Action phone={phone} icon={<PackagePlus size={28} />} title="Ask the store" hint="Request more stock" onClick={() => { setSent(''); setAsking(true) }} />}
        {canMove && <Action phone={phone} icon={<ArrowRightLeft size={28} />} title="Move stock" hint="To another front desk" onClick={() => { setSent(''); setMoving(true) }} />}
      </div>
      {sent && <div role="status" style={{ color: ds.tealDark, fontSize: 14, marginBottom: 12 }}>{sent}</div>}
      <SentMoves property={property} cards={repMoves.sent} onChanged={loadRepMoves} />
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {canBook && (
          <Panel title="Rooms now" note={board ? `${Math.max(0, board.units - board.in_house)} vacant of ${board.units}` : ''}>
            {!board ? <div style={{ color: ds.gray }}><Loading list /></div> : rows.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>Nobody is due in or out right now.</p> : rows.slice(0, SHOWN).map((x) => (
              <div key={x.r.id} style={line}>
                <span style={{ minWidth: 0 }}><span style={name}>Room {x.r.unit_number} · {x.r.guest_name}</span><span style={{ ...sub, ...(x.late ? { color: '#9B1C1C', fontWeight: 700 } : {}) }}>{x.text}</span></span>
                <button type="button" style={{ ...btnG, minHeight: 44, flex: 'none' }} onClick={() => openGuest(x)}>{x.label}</button>
              </div>))}
            {rows.length > SHOWN && <button type="button" style={{ ...btnG, minHeight: 40, marginTop: 8 }} onClick={() => goHosp('hosp-res')}>See all {rows.length}</button>}
          </Panel>)}
        {canMoney && (
          <Panel title="Unpaid orders" note={orders ? `${orders.total} open` : ''}>
            {!orders ? <div style={{ color: ds.gray }}><Loading list /></div> : orders.items.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>No open orders.</p> : orders.items.map((o) => (
              <div key={o.id} style={line}>
                <span style={{ minWidth: 0 }}><span style={name}>{tableOrRoom(o)} · {naira(toNaira(o.total_kobo))}</span><span style={sub}>{[`#${o.number}`, o.guest_name, o.section_name].filter(Boolean).join(' · ')}</span></span>
                <button type="button" style={{ ...btnP, minHeight: 44, flex: 'none' }} onClick={() => goHosp('hosp-rb', { order: o.id })}>Open</button>
              </div>))}
            {orders && orders.total > orders.items.length && <button type="button" style={{ ...btnG, minHeight: 40, marginTop: 8 }} onClick={() => goHosp('hosp-rb')}>See all {orders.total}</button>}
          </Panel>)}
        {canAsk && (
          <Panel title={canManage ? 'Stock requests' : 'My stock requests'} note={asked?.waiting ? `${asked.waiting} waiting` : ''}>
            {!asked ? <div style={{ color: ds.gray }}><Loading list /></div> : asked.items.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>{canManage ? 'Nothing is waiting for the store.' : 'You have not asked for anything yet.'}</p> : asked.items.slice(0, SHOWN).map((l) => (
              <div key={l.line_id} style={line}>
                <span style={{ minWidth: 0 }}><span style={name}>{l.label}</span><span style={sub}>{`Asked ${l.asked_label}${canManage && l.asked_by ? ` by ${l.asked_by}` : ''}${l.status === 'part' ? ` · got ${l.given_label}` : ''}${l.status === 'declined' && l.reason ? ` · ${l.reason}` : ''}`}</span></span>
                <Chip status={chipOf(l)} />
              </div>))}
            {asked && asked.items.length > 0 && <button type="button" style={{ ...btnG, minHeight: 40, marginTop: 8 }} onClick={() => goHosp('hosp-store')}>See all</button>}
          </Panel>)}
      </div>
      {moving && <MoveDialog property={property} onClose={() => setMoving(false)} onDone={(t) => { setMoving(false); setSent(t); loadRepMoves() }} />}
      {accepting && <AcceptDialog property={property} move={accepting} onClose={() => { setAccepting(null); loadRepMoves() }} onDone={(t) => { setAccepting(null); setSent(t); loadRepMoves() }} />}
      {serving === 'new' && <NewServiceDialog property={property} canManage={canManage} onClose={() => setServing('')} onSetup={() => setServing('setup')} onDone={(t) => { setServing(''); setSent(t) }} />}
      {serving === 'setup' && <SetupServices property={property} properties={properties} onClose={() => setServing('')} onDone={() => setServing('new')} />}
      {adding === 'item' && <AddItemDialog property={property} onClose={() => setAdding('')} onDone={(t) => { setAdding(''); setSent(t) }}
        onUpload={() => setAdding('import')} onService={() => { setAdding(''); setServing('setup') }}
        onChange={(out) => { setAdding(''); (out.product_id && !out.price_kobo ? goHosp('hosp-stock') : goHosp('hosp-rb', { tab: 'menu' })) }} />}
      {adding === 'import' && <StockImport property={property} phone={phone} onClose={() => setAdding('')} onDone={(t) => setSent(t)} />}
      {asking && <AskDialog property={property} place={!canManage && has('kitchen') ? 'kitchen' : 'bar'} canBoth={canManage || has('kitchen')} onClose={() => setAsking(false)} onDone={(t) => { setAsking(false); setErr(''); setSent(t) }} />}
    </div>)
}
