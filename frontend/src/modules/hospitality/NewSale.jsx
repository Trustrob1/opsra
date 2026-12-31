/**
 * frontend/src/modules/hospitality/NewSale.jsx
 * ORDER-1: a new order starts on the menu. Items are collected first, then "who is it for": walk-in (the usual), a
 * checked-in guest's room, or a table where this sales point has tables. Nothing is saved until Send or Take payment,
 * so no empty orders are left behind.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Search, Send, Banknote, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { QuietTabs, Segmented } from './toolbarUi'
import DiscountBox from './DiscountBox'
import { discountKobo } from './discountLogic'
import { NOTE_CHIPS, hasChip, toggleChip, menuGroup, maxOf, cartTotal, nothingToMake } from './takeLogic'
import { getMenu, getFloor, createOrder, addOrderLine, sendOrder, deleteOrder, setOrderDiscount, settleOrder, hospError, toNaira } from '../../services/hospitality.service'
import CoinAskDialog from './CoinAsk'     // COINS-1
import OwedCoins from './OwedCoins'       // COINS-2

const money = (kobo) => naira(toNaira(kobo))
const centre = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, boxSizing: 'border-box' }
const choice = (on) => ({ minHeight: 44, borderRadius: 12, border: `1px solid ${on ? ds.teal : ds.border}`, background: on ? '#E8EFFD' : '#fff', color: ds.dark, font: 'inherit', fontWeight: 700, cursor: 'pointer', padding: '6px 10px' })

export default function NewSale({ property, info, point, points = [], onPoint, phone, inline, taker, preferRooms, startCat = '', onClose, onDone }) {
  const [loaded, setLoaded] = useState(null)            // { at: sales point, items }
  const [floor, setFloor] = useState(null)
  const [cat, setCat] = useState(startCat)
  const [q, setQ] = useState('')
  const [cart, setCart] = useState([])                    // [{ id, qty, note }]
  const [who, setWho] = useState(preferRooms && info?.rooms ? 'room' : 'walk')
  const [name, setName] = useState('')
  const [tableId, setTableId] = useState('')
  const [stay, setStay] = useState('')
  const [choosing, setChoosing] = useState(!!(preferRooms && info?.rooms))
  const [noteId, setNoteId] = useState('')
  const [review, setReview] = useState(false)             // phone: the order is shown over the menu
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const [discount, setDiscount] = useState(null)          // { percent | amount_kobo, reason, ask }
  const [discounting, setDiscounting] = useState(false)
  const [askCoins, setAskCoins] = useState(false)          // COINS-1: sold out, ask the store
  const [coinMsg, setCoinMsg] = useState('')
  const pointId = String(point?.id || '')

  useEffect(() => {
    let on = true
    getMenu(property.id, false, pointId || null).then((m) => { if (on) setLoaded({ at: pointId, items: m }) })
      .catch((e) => { if (on) { setLoaded({ at: pointId, items: [] }); setFail(hospError(e)) } })
    return () => { on = false }
  }, [property.id, pointId])
  const loadFloor = useCallback(() => getFloor(property.id).then(setFloor).catch(() => setFloor({ tables: [], rooms: [] })), [property.id])
  useEffect(() => { loadFloor() }, [loadFloor])

  const menu = loaded?.at === pointId ? loaded.items : null
  const items = menu || []
  const byId = new Map(items.map((m) => [String(m.id), m]))
  const lines = cart.map((c) => ({ ...c, item: byId.get(c.id) })).filter((l) => l.item)
  const count = lines.reduce((n, l) => n + l.qty, 0)
  const total = cartTotal(lines)
  const tables = (floor?.tables || []).filter((t) => !point || t.section_id === point.id)
  const rooms = info?.rooms ? floor?.rooms || [] : []
  const kinds = [['walk', 'Walk-in'], ...(info?.rooms ? [['room', 'Room']] : []), ...(tables.length ? [['table', 'Table']] : [])]
  const kind = kinds.some(([k]) => k === who) ? who : 'walk'
  const table = kind === 'table' ? tables.find((t) => t.id === tableId) : null
  const guest = kind === 'room' ? rooms.find((g) => g.reservation_id === stay) : null
  const existing = table?.order || guest?.order || null
  const missing = kind === 'table' && !table ? 'Choose the table' : kind === 'room' && !guest ? 'Choose the room' : ''
  const forWords = table ? table.name : guest ? `Room ${guest.room} · ${guest.guest_name}` : kind === 'walk' ? (name.trim() ? `Walk-in · ${name.trim()}` : 'Walk-in') : missing
  const noScreen = info?.kitchen_screen === false        // ORDER-DISC-1: this branch has no kitchen screen
  const counter = !taker && (noScreen || nothingToMake(lines))   // nothing to send: just take the money
  const off$ = discount && !discount.ask ? discountKobo(discount, total) : 0

  const setQty = (id, qty) => setCart((c) => {
    if (qty <= 0) return c.filter((x) => x.id !== id)
    const n = Math.min(qty, maxOf(byId.get(id)))
    return c.some((x) => x.id === id) ? c.map((x) => (x.id === id ? { ...x, qty: n } : x)) : [...c, { id, qty: n, note: '' }]
  })
  const setNote = (id, note) => setCart((c) => c.map((x) => (x.id === id ? { ...x, note } : x)))
  const qtyOf = (id) => cart.find((x) => x.id === id)?.qty || 0

  /** Save the order, then either send it or open it on payment. */
  const commit = async (then) => {
    if (missing) { setChoosing(true); setReview(true); return }
    setBusy(true); setFail('')
    let orderId = existing?.id || ''
    let made = false
    let added = 0
    try {
      if (!orderId) {
        const body = guest ? { outlet: 'room_service', reservation_id: guest.reservation_id }
          : table ? { outlet: 'restaurant', table_id: table.id }
            : { outlet: 'restaurant', ...(point ? { section_id: point.id } : {}), ...(name.trim() ? { guest_name: name.trim() } : {}) }
        orderId = (await createOrder(property.id, body)).id
        made = true
      }
      for (const l of lines) {
        await addOrderLine(orderId, { menu_item_id: l.item.id, quantity: l.qty, ...(l.note.trim() ? { note: l.note.trim() } : {}) })
        added += 1
      }
      if (then === 'send' || then === 'send-pay' || then === 'later') await sendOrder(orderId)
      let waiting = false
      if (discount && then !== 'comp') {
        const { ask: _ask, ...body } = discount
        waiting = (await setOrderDiscount(orderId, body)).status === 'requested'
      }
      if (then === 'later' && guest && !waiting && !taker) await settleOrder(orderId, { mode: 'room' })
      onDone(orderId, { pay: (then === 'pay' || then === 'send-pay') && !waiting, comp: then === 'comp' })
    } catch (e) {
      const why = hospError(e)
      if (added > 0) {                                     // part of it is saved: show the order, never add it twice
        onDone(orderId, { error: added < lines.length ? `${why} Not added: ${lines.slice(added).map((l) => l.item.name).join(', ')}.` : why })
        return
      }
      if (made) await deleteOrder(orderId).catch(() => {})
      setFail(why); setBusy(false); loadFloor()
    }
  }

  const needle = q.trim().toLowerCase()
  const cats = [...new Set(items.map(menuGroup))]
  const shown = items.filter((m) => (!cat || menuGroup(m) === cat) && (!needle || String(m.name).toLowerCase().includes(needle)))

  const whoBox = (
    <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 10, display: 'grid', gap: 8, background: '#F7F8FB' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={{ minWidth: 0 }}><span style={{ display: 'block', fontSize: 13, color: ds.gray }}>For</span><strong style={{ color: missing ? '#B42318' : ds.dark }}>{forWords}</strong></span>
        <button type="button" aria-expanded={choosing} style={{ ...btnG, minHeight: 44 }} onClick={() => setChoosing((v) => !v)}>{choosing ? 'Done' : 'Change'}</button>
      </div>
      {existing && <button type="button" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', font: 'inherit', fontSize: 13, color: ds.teal, fontWeight: 700, cursor: 'pointer', minHeight: 32 }} onClick={() => onDone(existing.id, {})}>Has an open order: these items are added to it. Open it</button>}
      {choosing && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${kinds.length}, minmax(0, 1fr))`, gap: 6 }}>
            {kinds.map(([k, text]) => <button key={k} type="button" aria-pressed={kind === k} style={choice(kind === k)} onClick={() => setWho(k)}>{text}</button>)}
          </div>
          {kind === 'walk' && <input aria-label="Name or where they are sitting (optional)" placeholder="Name or where they are sitting (optional)" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} style={{ ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box' }} />}
          {kind === 'room' && (rooms.length === 0
            ? <p style={{ margin: 0, color: ds.gray, fontSize: 13.5 }}>{floor ? 'No guest is checked in right now.' : 'Loading rooms…'}</p>
            : <div style={{ display: 'grid', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
              {rooms.map((g) => (
                <button key={g.reservation_id} type="button" aria-pressed={stay === g.reservation_id} onClick={() => { setStay(g.reservation_id); setChoosing(false) }} style={{ ...choice(stay === g.reservation_id), display: 'flex', gap: 12, textAlign: 'left', alignItems: 'center' }}>
                  <strong style={{ minWidth: 40 }}>{g.room}</strong><span style={{ flex: 1, fontWeight: 600 }}>{g.guest_name}</span>{g.order && <span style={{ fontSize: 12, color: ds.gray }}>order open</span>}
                </button>))}
            </div>)}
          {kind === 'table' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
              {tables.map((t) => (
                <button key={t.id} type="button" aria-pressed={tableId === t.id} onClick={() => { setTableId(t.id); setChoosing(false) }} style={{ ...choice(tableId === t.id), minHeight: 56 }}>
                  {t.name}{t.order && <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: ds.gray }}>order open</span>}
                </button>))}
            </div>)}
        </>)}
    </div>)

  const cartList = (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      {lines.length === 0 && <p style={{ margin: 0, color: ds.gray }}>Tap an item to add it.</p>}
      {lines.map((l) => (
        <div key={l.id} style={{ borderBottom: `1px solid ${ds.border}`, padding: '8px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: ds.dark }}>
            <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 14.5 }}>{l.item.name}</span>
            <button type="button" aria-label={`One less ${l.item.name}`} style={{ ...btnG, width: 40, minHeight: 40, padding: 0 }} disabled={busy} onClick={() => setQty(l.id, l.qty - 1)}>−</button>
            <strong style={{ minWidth: 20, textAlign: 'center' }}>{l.qty}</strong>
            <button type="button" aria-label={`One more ${l.item.name}`} style={{ ...btnG, width: 40, minHeight: 40, padding: 0 }} disabled={busy || l.qty >= maxOf(l.item)} onClick={() => setQty(l.id, l.qty + 1)}>+</button>
            <span style={{ minWidth: 68, textAlign: 'right' }}>{money(l.item.price_kobo * l.qty)}</span>
          </div>
          {l.item.outlet !== 'games' && !l.item.is_shop && (noteId === l.id ? (
            <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {NOTE_CHIPS.map((c) => <button key={c} type="button" aria-pressed={hasChip(l.note, c)} style={{ ...choice(hasChip(l.note, c)), minHeight: 36, fontSize: 13 }} onClick={() => setNote(l.id, toggleChip(l.note, c))}>{c}</button>)}
              </div>
              <input aria-label={`Note for ${l.item.name}`} placeholder="Or type a note" maxLength={200} value={l.note} onChange={(e) => setNote(l.id, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setNoteId('') }} style={{ ...inp, width: '100%', minHeight: 40, boxSizing: 'border-box' }} />
              <button type="button" style={{ ...btnG, minHeight: 36, justifySelf: 'start' }} onClick={() => setNoteId('')}>Done</button>
            </div>)
            : <button type="button" style={{ border: 0, background: 'none', padding: 0, font: 'inherit', fontSize: 13, fontWeight: 700, color: l.note ? '#7A5300' : ds.teal, cursor: 'pointer', minHeight: 32 }} onClick={() => setNoteId(l.id)}>{l.note || 'Add note'}</button>)}
        </div>))}
    </div>)

  // COINS-2: what the server will add, so the desk knows how many coins to hand over
  const freeNotes = lines.filter((l) => l.item.coin?.free_every && l.qty >= l.item.coin.free_every).map((l) => {
    const due = Math.floor(l.qty / l.item.coin.free_every) * l.item.coin.free_count
    const now = Math.max(0, Math.min(due, (l.item.portions ?? l.qty + due) - l.qty))
    return (
      <div key={l.id} role="status" style={{ background: now < due ? '#FFF4DF' : '#E7F5EC', color: now < due ? '#7A4E00' : '#136B3A', borderRadius: 10, padding: '8px 10px', fontSize: 14, fontWeight: 700 }}>
        {now > 0 && `${now} free ${now === 1 ? 'coin' : 'coins'} added. Give the guest ${l.qty + now}.`}
        {now < due && ` ${due - now} free ${due - now === 1 ? 'coin is' : 'coins are'} owed to the guest: none left at this desk.`}
      </div>)
  })
  const off = busy || lines.length === 0
  const later = noScreen && !taker
  const primary = (
    <button type="button" style={disabled({ ...btnP, ...centre, minHeight: 50, width: '100%', fontSize: 16 }, off)} disabled={off} onClick={() => commit(counter ? 'pay' : noScreen ? 'later' : 'send')}>
      {counter ? <Banknote size={17} aria-hidden="true" /> : <Send size={17} aria-hidden="true" />}{busy ? 'Saving…' : lines.length && missing ? missing : counter ? 'Take payment' : noScreen ? 'Save order' : 'Send order'}</button>)
  const second = later ? (
    <button type="button" style={disabled({ ...btnG, ...centre, minHeight: 46, width: '100%' }, off)} disabled={off} onClick={() => commit('later')}>{guest ? 'Put on room bill' : 'Pay later'}</button>)
    : !taker && !counter && (
      <button type="button" style={disabled({ ...btnG, ...centre, minHeight: 46, width: '100%' }, off)} disabled={off} onClick={() => commit('send-pay')}><Banknote size={16} aria-hidden="true" />Send and take payment</button>)
  const small = { ...btnG, ...centre, minHeight: 42, borderStyle: 'dashed' }
  const reductions = lines.length > 0 && (discounting
    ? <DiscountBox subtotal={total} limitPct={info?.discount_limit_pct || 0} manager={!!info?.manager} busy={busy} onClose={() => setDiscounting(false)}
        onApply={(body, state) => { setDiscount({ ...body, ask: state === 'ask' }); setDiscounting(false) }} />
    : (
      <>
        {discount && (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 14, color: discount.ask ? '#7A4E00' : '#1E6B3A' }}>
            <span>{discount.percent ? `Discount ${discount.percent}%` : 'Discount'} · {discount.reason}{discount.ask ? ' (needs a manager)' : ''}</span>
            <span>−{money(discountKobo(discount, total))}</span>
          </div>)}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button type="button" style={small} disabled={busy} onClick={() => (discount ? setDiscount(null) : setDiscounting(true))}>{discount ? 'Remove discount' : '+ Add discount'}</button>
          <button type="button" style={small} disabled={off || total <= 0 || !!missing} onClick={() => commit('comp')}>Complimentary</button>
        </div>
      </>))

  const orderPanel = (
    <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, padding: 14, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 17, color: ds.dark }}>This order</strong>
        {phone && <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setReview(false)}>Back to menu</button>}
      </div>
      {cartList}
      {freeNotes}
      {reductions}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 19, fontWeight: 800, color: ds.dark }}><span>Total</span><span>{money(total - off$)}</span></div>
      {whoBox}
      {primary}
      {second}
    </div>)

  const menuPanel = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, minHeight: 0 }}>
      {points.length > 1 && <QuietTabs label="Sales point" phone={phone} items={points.map((p) => [p.id, p.name])} value={point?.id || ''} onChange={(id) => { setCart([]); setTableId(''); onPoint?.(id) }} />}
      <div style={{ position: 'relative' }}>
        <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
        <input aria-label="Search the menu" placeholder="Search food and drinks" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 46, boxSizing: 'border-box', paddingLeft: 36 }} />
      </div>
      {cats.length > 1 && <div style={{ maxWidth: '100%' }}><Segmented label="Category" grow={false} items={[['', 'All'], ...cats.map((c) => [c, c])]} value={cat} onChange={setCat} /></div>}
      <div style={inline || phone ? {} : { flex: 1, overflowY: 'auto', minHeight: 0 }}>
        {menu === null ? <div style={{ color: ds.gray }}><Loading list /></div> : shown.length === 0
          ? <p style={{ color: ds.gray, margin: 0 }}>{items.length === 0 ? 'No menu items yet. Add them on the Menu tab.' : 'Nothing matches that. Clear the search or pick All.'}</p>
          : <div style={{ display: 'grid', gap: 8, gridTemplateColumns: `repeat(auto-fill, minmax(${phone ? 140 : 170}px, 1fr))` }}>
            {shown.map((m) => {
              const out = m.stock_status === 'out'
              const id = String(m.id)
              const n = qtyOf(id)
              return (
                <button key={id} type="button" disabled={busy || out} onClick={() => setQty(id, n + 1)} aria-label={`Add ${m.name}, ${money(m.price_kobo)}`}
                  style={{ textAlign: 'left', font: 'inherit', minHeight: 92, borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 6, cursor: out ? 'not-allowed' : 'pointer', opacity: out ? 0.6 : 1, border: `1px solid ${n ? ds.teal : ds.border}`, background: out ? '#F6F6F7' : n ? '#F5F8FF' : '#fff', color: ds.dark }}>
                  <span style={{ fontWeight: 700, fontSize: 14.5 }}>{m.name}</span>
                  <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: ds.gray }}>{money(m.price_kobo)}{m.coin ? (out ? ' · None left' : ` · ${m.portions} left`) : out ? ' · Out' : m.stock_status === 'low' ? ` · ${m.portions} left` : ''}</span>
                    {n > 0 && <strong style={{ color: ds.teal }}>× {n}</strong>}
                  </span>
                </button>)
            })}
          </div>}
        {shown.filter((m) => m.coin && m.stock_status === 'out').slice(0, 1).map((m) => (
          <div key="coins" style={{ marginTop: 10, background: '#EAF1FD', borderRadius: 12, padding: 12, display: 'grid', gap: 8, color: ds.dark }}>
            <span>The game coins are finished. Send the used coins to the main store to get {m.coin.batch} more.</span>
            <button type="button" style={{ ...btnP, ...centre, minHeight: 46 }} onClick={() => { setCoinMsg(''); setAskCoins(true) }}>Ask for {m.coin.batch} more</button>
          </div>))}
        {items.some((m) => m.coin?.free_every) && cat === 'Games' && <div style={{ marginTop: 10 }}><OwedCoins property={property} /></div>}
        {coinMsg && <div role="status" style={{ marginTop: 10, color: ds.tealDark, fontSize: 14 }}>{coinMsg}</div>}
      </div>
    </div>)

  const phoneBar = (
    <div style={{ position: 'sticky', marginTop: 'auto', bottom: inline ? 'calc(88px + env(safe-area-inset-bottom))' : 0, background: '#fff', borderTop: `1px solid ${ds.border}`, padding: 10, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, color: ds.dark }}>
        <span style={{ minWidth: 0 }}><strong style={{ fontSize: 16 }}>{count} {count === 1 ? 'item' : 'items'} · {money(total)}</strong><span style={{ display: 'block', fontSize: 13, color: ds.gray }}>For: {forWords}</span></span>
        <button type="button" style={{ ...btnG, minHeight: 44, flex: 'none' }} onClick={() => setReview(true)}>View order</button>
      </div>
      {primary}
    </div>)

  const body = (
    <>
      {askCoins && <CoinAskDialog property={property} onClose={() => setAskCoins(false)} onDone={(t) => { setAskCoins(false); setCoinMsg(t) }} />}
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {phone ? (review ? orderPanel : <>{menuPanel}{phoneBar}</>)
        : <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(300px, 390px)', gap: 14, ...(inline ? { alignItems: 'start' } : { flex: 1, minHeight: 0, gridTemplateRows: 'minmax(0, 1fr)' }) }}>
          {menuPanel}
          <div style={inline ? { position: 'sticky', top: 12, maxHeight: 'calc(100dvh - 24px)', display: 'flex', flexDirection: 'column' } : { display: 'flex', flexDirection: 'column', minHeight: 0 }}>{orderPanel}</div>
        </div>}
    </>)

  if (inline) return <div style={{ display: 'grid', gap: 10 }}>{body}</div>
  const title = `New order${point ? ` · ${point.name}` : ''}`
  return (
    <div role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
      style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 1, background: '#F6F7FB', display: 'flex', flexDirection: 'column', gap: 10, padding: phone ? 10 : 18, boxSizing: 'border-box', overflowY: phone ? 'auto' : 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flex: 'none' }}>
        <h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{title}</h2>
        <button type="button" style={{ ...btnG, ...centre, minHeight: 44 }} onClick={onClose}><X size={16} aria-hidden="true" />Close</button>
      </div>
      {body}
    </div>)
}
