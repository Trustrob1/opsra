/**
 * frontend/src/pages/RoomOrderPage.jsx
 * ROOMPIN-1: the six-digit room PIN (not surname + phone) opens the guest's page, and the menu can be browsed with no PIN.
 * HOSP-3k / HOSP-9a / HOSP-9b / GUEST-UI-1 - a guest scans the QR code in their room. The home screen offers food and drinks, any hotel services switched on
 * (laundry, car wash, ...), housekeeping and problem reports. No login: the code names the room, and (ROOM-GATE-1) the surname AND phone number
 * of the guest checked in to it open the page. After check-out the code only shows the hotel, a way to book again and a way to call.
 * Food lives in GuestMenu (shared with the restaurant table page); the other forms live in GuestServices; adding money in RoomTopup.
 */
import { useEffect, useState } from 'react'
import GuestMenu, { OrderTrack, PinBox } from './GuestMenu'
import { ServiceForm, HousekeepingForm, ProblemForm, RequestTrack, ReceptionView, InfoView } from './GuestServices'
import RoomTopup from './RoomTopup'
import { T, sh, Icon, Tile, KIND, Screen, RoomChip, Field, Notice, Foot } from './guestKit'
import { getRoomMenu, placeRoomOrder, enterRoom, roomStayAgain, addRoomMoney, claimRoomTopupPaid, cancelRoomTopup, askNewPin, stayError } from '../services/stay.service'

const { INK, MUTE, LINE, ACC } = T
const naira = (k) => `₦${(Number(k || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`

function ServiceTile({ kind, title, hint, onClick }) {
  const [icon, bg, fg] = KIND[kind] || KIND.other
  return (
    <button type="button" onClick={onClick} style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 20, padding: '16px 14px', minHeight: 124, display: 'flex', flexDirection: 'column', gap: 10, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', color: INK, boxShadow: T.shadow }}>
      <Tile n={icon} bg={bg} color={fg} size={50} />
      <span style={{ fontWeight: 800, fontSize: 15, lineHeight: 1.2 }}>{title}</span>
      {hint && <span style={{ fontSize: 12.5, color: MUTE, marginTop: -6, lineHeight: 1.3 }}>{hint}</span>}
    </button>
  )
}

const hintFor = (s) => (s.pay_to === 'provider' ? 'Agree the price with the driver' : s.price_mode === 'flat' ? naira(s.flat_price_kobo) : s.price_mode === 'per_item' ? `From ${naira(Math.min(...s.items.map((i) => i.price_kobo)))}` : 'Price on request')

const getSession = () => { try { return sessionStorage.getItem('rs_session') || '' } catch { return '' } }
const keep = (session) => { try { sessionStorage.setItem('rs_session', session) } catch { /* private mode */ } }
const forget = () => { try { sessionStorage.removeItem('rs_session') } catch { /* private mode */ } }

/** The door: what anyone can see, where a guest types the six-digit room PIN, "I forgot my PIN", and the menu (no PIN needed to look). */
function Gate({ front, onEnter, ended, onBrowse, onForgot }) {
  const p = front.property || {}
  const [pin, setPin] = useState('')
  const [website, setWebsite] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState('')
  const digits = pin.replace(/\D/g, '')
  const ready = !busy && digits.length === 6
  const go = async () => {
    setBusy(true); setErr('')
    try { await onEnter({ pin: digits, website }) } catch (e) { setErr(stayError(e)); setPin('') } finally { setBusy(false) }
  }
  const forgot = async () => {
    setBusy(true); setErr('')
    try { await onForgot(); setAsked('We told reception. They will check it is you and send a new PIN to the email on your booking.') } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  const call = p.phone ? `tel:${String(p.phone).replace(/[^\d+]/g, '')}` : ''
  if (ended) {
    return (
      <Screen>
        <div style={{ padding: '70px 10px 0', textAlign: 'center' }}>
          <span style={{ width: 84, height: 84, borderRadius: '50%', background: T.GOODS, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Icon n="check" size={40} color={T.GOOD} w={2.2} /></span>
          <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-.02em', marginTop: 22, lineHeight: 1.15 }}>Your session has ended</div>
          <div style={{ fontSize: 15.5, color: MUTE, marginTop: 10, lineHeight: 1.5 }}>If you are still staying with us, enter your room PIN again below. If your stay is over, thank you for choosing {p.name || 'us'}.</div>
        </div>
        <div style={{ display: 'grid', gap: 12, marginTop: 26 }}>
          {p.book_url && <a href={p.book_url} style={sh.primary}>Book your next stay</a>}
          {call && <a href={call} style={sh.ghost}><Icon n="phone" size={20} /> Call the hotel</a>}
          <button type="button" style={sh.link} onClick={() => window.location.reload()}>I am still staying here</button>
        </div>
      </Screen>
    )
  }
  return (
    <Screen>
      <div style={{ padding: '44px 6px 0' }}>
        <div style={{ width: 64, height: 64, borderRadius: 20, background: INK, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 28, fontWeight: 800 }}>{String(p.name || 'H').charAt(0).toUpperCase()}</div>
        <div style={{ fontSize: 14, color: MUTE, fontWeight: 600, marginTop: 22 }}>{p.name}</div>
        <div style={{ fontSize: 32, fontWeight: 800, letterSpacing: '-.02em', lineHeight: 1.1, marginTop: 4 }}>Welcome to<br />your room</div>
        <div style={{ fontSize: 15, color: MUTE, marginTop: 10, lineHeight: 1.45 }}>Enter your room PIN to see your bill and ask for services. It was in your booking email.</div>
      </div>
      <div style={{ ...sh.card, marginTop: 24, padding: 18 }}>
        <PinBox id="rg-pin" value={pin} onChange={setPin} err={!!err} />
        <input tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
        {err && <Notice kind="err">{err}</Notice>}
        {asked && <Notice kind="ok">{asked}</Notice>}
        <button type="button" disabled={!ready} style={{ ...sh.primary, opacity: ready ? 1 : 0.45, cursor: ready ? 'pointer' : 'not-allowed' }} onClick={go}>{busy ? 'One moment…' : 'Open my room page'}</button>
        {!asked && <button type="button" disabled={busy} style={{ ...sh.link, width: '100%', marginTop: 6 }} onClick={forgot}>I forgot my PIN</button>}
      </div>
      <div style={{ display: 'grid', gap: 10, marginTop: 6 }}>
        {(front.items || []).length > 0 && <button type="button" style={sh.ghost} onClick={onBrowse}><Icon n="food" size={20} /> Browse the food and drinks menu</button>}
        {call && <a href={call} style={{ ...sh.link, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, textDecoration: 'none' }}><Icon n="phone" size={18} color={ACC} /> Call reception for help</a>}
        {p.book_url && <a href={p.book_url} style={{ ...sh.link, textAlign: 'center', textDecoration: 'none', color: MUTE }}>Not staying with us now? Book a stay</a>}
      </div>
      <Foot>You can look at the menu without a PIN. The PIN is only asked when you add something to your room bill.</Foot>
    </Screen>
  )
}

export default function RoomOrderPage({ code, orderToken, requestToken }) {
  const [front, setFront] = useState(null)
  const [menu, setMenu] = useState(null)          // set once the guest has entered: the menu, the services and `stay` (name, room, bill, spending money)
  const [fatal, setFatal] = useState('')
  const [ended, setEnded] = useState(false)
  const [view, setView] = useState('home')
  useEffect(() => { document.title = 'Your room' }, [])
  // GUEST-UI-1: phone back / swipe-back goes one screen back (home when there is nothing left), instead of leaving the page.
  const go = (v) => { setView(v); try { window.history.pushState({ rv: v }, '') } catch { /* old browser */ } }
  useEffect(() => {
    const onPop = (e) => { const s = e.state; if (s && s.gm) return; setView((s && s.rv) || 'home') }       // the food menu looks after its own inner steps
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => {
    if (!code) return
    let live = true
    const returning = new URLSearchParams(window.location.search).get('topup') === '1'
    getRoomMenu(code).then(async (f) => {
      if (!live) return
      setFront(f)
      const ses = getSession()
      if (!ses) return
      try {
        if (returning) await roomStayAgain(code, ses)         // back from Paystack: check the card top-up first
        const m = await enterRoom(code, { session: ses })
        if (live) { keep(m.stay.session); setMenu(m) }
      } catch { forget(); if (live) setEnded(true) }
    }).catch((e) => { if (live) setFatal(stayError(e, 'This code is not working. Please ask reception for help.')) })
    return () => { live = false }
  }, [code])
  if (requestToken) return <RequestTrack token={requestToken} />
  if (orderToken) return <Screen><OrderTrack orderToken={orderToken} /></Screen>
  if (fatal) return <Screen><div style={{ ...sh.card, marginTop: 40 }} role="alert">{fatal}</div></Screen>
  if (!front) return <Screen><div style={{ padding: '60px 6px', color: MUTE }}>Loading…</div></Screen>
  if (!menu && view === 'browse') {
    // Looking at the menu with no PIN. The PIN is asked only when the guest bills the order to the room; a good one hands back a session, kept for the stay.
    const open = { property: front.property?.name, items: front.items || [], can_pay_online: front.can_pay_online }
    return <GuestMenu mode="room" menu={open} onHome={() => { try { window.history.back() } catch { setView('home') } }} onPlace={async (body) => { const r = await placeRoomOrder(code, body); if (r.session) keep(r.session); return r }} />
  }
  if (!menu) return <Gate front={front} ended={ended} onBrowse={() => go('browse')} onForgot={() => askNewPin(code)} onEnter={async (body) => { const m = await enterRoom(code, body); keep(m.stay.session); setEnded(false); setMenu(m) }} />
  const ses = menu.stay.session
  const home = () => { if (view === 'home') return; try { window.history.back() } catch { setView('home') } }
  const hasFood = (menu.items || []).length > 0
  const stay = menu.stay
  const topupApi = { add: (body) => addRoomMoney(code, ses, body), claim: (ref, file) => claimRoomTopupPaid(code, ses, ref, file), cancel: (ref) => cancelRoomTopup(code, ses, ref) }
  const refreshed = (x) => { if (x && x.stay) setMenu((m) => ({ ...m, stay: x.stay })) }
  if (view === 'food') return <GuestMenu mode="room" menu={menu} onPlace={(body) => placeRoomOrder(code, { ...body, session: ses })} onHome={home} />
  if (view === 'hk') return <HousekeepingForm code={code} menu={menu} onBack={home} />
  if (view === 'problem') return <ProblemForm code={code} menu={menu} onBack={home} />
  if (view === 'reception') return <ReceptionView code={code} menu={menu} onBack={home} />
  if (view === 'info') return <InfoView menu={menu} onBack={home} />
  if (view === 'money') return <RoomTopup topup={stay.topup} api={topupApi} onBooking={refreshed} onBack={home} />
  const svc = (menu.services || []).find((s) => `svc:${s.id}` === view)
  if (svc) return <ServiceForm code={code} service={svc} onBack={home} ways={menu.pay_online || {}} />
  const canAdd = !!(stay.topup && stay.topup.enabled && stay.topup.can)
  const first = String(stay.guest_name || '').trim().split(/\s+/)[0] || 'guest'
  const owing = stay.bill.balance_kobo > 0
  return (
    <Screen>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '22px 2px 14px' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, color: MUTE, fontWeight: 600 }}>{menu.property}</div>
          <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: '-.02em', lineHeight: 1.1, marginTop: 2, wordBreak: 'break-word' }}>Hello, {first}</div>
        </div>
        <RoomChip>Room {stay.room}</RoomChip>
      </div>
      <div style={{ ...sh.card, padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <div><div style={{ fontSize: 13, color: MUTE, fontWeight: 700 }}>Your bill so far</div><div style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-.02em' }}>{naira(stay.bill.charges_kobo)}</div></div>
          <div style={{ textAlign: 'right' }}><div style={{ fontSize: 13, color: MUTE, fontWeight: 700 }}>Spending money</div><div style={{ fontSize: 22, fontWeight: 800, color: stay.bill.credit_kobo > 0 ? T.GOOD : INK }}>{naira(stay.bill.credit_kobo)}</div></div>
        </div>
        {owing && <div style={{ fontSize: 13, color: MUTE, marginTop: 6 }}>Still to pay: <b style={{ color: INK }}>{naira(stay.bill.balance_kobo)}</b></div>}
        {canAdd && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, borderTop: `1px solid ${LINE}`, marginTop: 14, paddingTop: 14 }}>
            <div style={{ flex: 1, fontSize: 13.5, color: MUTE, lineHeight: 1.4 }}>Add money now and pay for services from your phone.</div>
            <button type="button" onClick={() => go('money')} style={{ ...sh.primary, width: 'auto', minHeight: 46, padding: '0 18px', fontSize: 15 }}><Icon n="plus" size={18} color="#fff" w={2.2} /> Add money</button>
          </div>
        )}
      </div>
      {hasFood && (
        <button type="button" onClick={() => go('food')} style={{ width: '100%', background: INK, color: '#fff', border: 0, borderRadius: 22, padding: 16, display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', marginBottom: 12 }}>
          <Tile n="food" bg="rgba(255,255,255,.18)" color="#fff" size={54} />
          <span style={{ flex: 1 }}><span style={{ display: 'block', fontWeight: 800, fontSize: 18 }}>Food and drinks</span><span style={{ fontSize: 13.5, opacity: 0.8 }}>Menu with photos, to your door</span></span>
          <Icon n="chev" size={20} color="#fff" />
        </button>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {(menu.services || []).map((s) => <ServiceTile key={s.id} kind={['airport_pickup', 'shuttle', 'taxi'].includes(s.kind) ? s.kind : s.kind || 'other'} title={s.name} hint={hintFor(s)} onClick={() => go(`svc:${s.id}`)} />)}
        <ServiceTile kind="housekeeping" title="Housekeeping" hint="Towels, a clean room" onClick={() => go('hk')} />
        <ServiceTile kind="problem" title="Report a problem" hint="AC, TV, water" onClick={() => go('problem')} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
        <button type="button" onClick={() => go('reception')} style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 18, padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontFamily: 'inherit', color: INK, textAlign: 'left' }}><Tile n="phone" bg="#D6F0DE" color={T.GOOD} size={36} /><b style={{ fontSize: 14.5 }}>Call reception</b></button>
        {menu.info && Object.keys(menu.info).length > 0 && <button type="button" onClick={() => go('info')} style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 18, padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontFamily: 'inherit', color: INK, textAlign: 'left' }}><Tile n="info" bg="#DCE7FD" color={ACC} size={36} /><b style={{ fontSize: 14.5 }}>Hotel info</b></button>}
      </div>
      <Foot>The team confirms every request. This page works while you are checked in.</Foot>
    </Screen>
  )
}
