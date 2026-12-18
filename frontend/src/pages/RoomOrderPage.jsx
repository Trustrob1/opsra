/**
 * frontend/src/pages/RoomOrderPage.jsx
 * HOSP-3k / HOSP-9a / HOSP-9b - a guest scans the QR code in their room. The home screen offers food and drinks, any hotel services switched on
 * (laundry, car wash, ...), housekeeping and problem reports. No login: the code names the room, and (ROOM-GATE-1) the surname AND phone number
 * of the guest checked in to it open the page. After check-out the code only shows the hotel, a way to book again and a way to call.
 * Food lives in GuestMenu (shared with the restaurant table page); the other forms live in GuestServices.
 */
import { useEffect, useState } from 'react'
import GuestMenu, { OrderTrack, ui } from './GuestMenu'
import { ServiceForm, HousekeepingForm, ProblemForm, RequestTrack, ReceptionView, InfoView } from './GuestServices'
import StayTopup from './StayTopup'
import { getRoomMenu, placeRoomOrder, enterRoom, roomStayAgain, addRoomMoney, claimRoomTopupPaid, cancelRoomTopup, stayError } from '../services/stay.service'

const { NAVY, GREY, LINE, page, shell, card, naira } = ui

const icon = (d) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
const ICONS = {
  food: icon('M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 1-3 4-3 8h3'),
  laundry: icon('M8 3l-5 4 3 3 2-1v11h8V9l2 1 3-3-5-4a4 4 0 0 1-8 0z'),
  car_wash: icon('M5 16l1.5-5.5A2 2 0 0 1 8.4 9h7.2a2 2 0 0 1 1.9 1.5L19 16M3 16h18v3H3zM7 19v1.5M17 19v1.5'),
  other: icon('M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z'),
  ride: icon('M5 16l1.5-5.5A2 2 0 0 1 8.4 9h7.2a2 2 0 0 1 1.9 1.5L19 16M3 16h18v3H3zM8 13h8'),
  housekeeping: icon('M4 20l10-10M14 10l-2-5 3-2 4 4-2 3-5-2z'),
  problem: icon('M12 3l10 18H2zM12 10v5M12 18v.5'),
  reception: icon('M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z'),
  info: icon('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8v.5'),
}
const TINT = { food: ['#E8EEFD', '#1E4FD8'], laundry: ['#E8EEFD', '#1E4FD8'], car_wash: ['#E3F4EE', '#0F8A63'], other: ['#F3E9FB', '#7B3FB5'], ride: ['#E3F4EE', '#0F8A63'], housekeeping: ['#FFF1D6', '#B26A00'], problem: ['#FDE7E7', '#C0392B'], reception: ['#E3F4EE', '#0F8A63'], info: ['#E8EEFD', '#1E4FD8'] }

function Tile({ kind, title, hint, onClick }) {
  const [bg, fg] = TINT[kind] || TINT.other
  return (
    <button type="button" onClick={onClick} style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 18, padding: 14, minHeight: 112, display: 'flex', flexDirection: 'column', gap: 10, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', color: NAVY }}>
      <span style={{ width: 40, height: 40, borderRadius: 12, background: bg, color: fg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{ICONS[kind] || ICONS.other}</span>
      <span style={{ fontWeight: 700, fontSize: 15 }}>{title}</span>
      {hint && <span style={{ fontSize: 12, color: GREY, marginTop: -6 }}>{hint}</span>}
    </button>
  )
}

const hintFor = (s) => (s.pay_to === 'provider' ? 'Agree the price with the driver' : s.price_mode === 'flat' ? naira(s.flat_price_kobo) : s.price_mode === 'per_item' ? `From ${naira(Math.min(...s.items.map((i) => i.price_kobo)))}` : 'Price on request')

const getSession = () => { try { return sessionStorage.getItem('rs_session') || '' } catch { return '' } }
const keep = (session, surname) => { try { sessionStorage.setItem('rs_session', session); if (surname) sessionStorage.setItem('rs_surname', surname) } catch { /* private mode */ } }
const forget = () => { try { sessionStorage.removeItem('rs_session') } catch { /* private mode */ } }
const field = { width: '100%', boxSizing: 'border-box', height: 48, border: `1.5px solid ${LINE}`, borderRadius: 12, padding: '0 12px', fontSize: 16, fontFamily: 'inherit', color: NAVY, background: '#fff' }
const solidBtn = (off) => ({ width: '100%', minHeight: 50, borderRadius: 14, border: 0, background: off ? '#A9B8D6' : '#1E4FD8', color: '#fff', fontWeight: 800, fontSize: 16, cursor: off ? 'not-allowed' : 'pointer', fontFamily: 'inherit' })

/** The door: what anyone can see, and where a guest types their surname and phone number. */
function Gate({ front, onEnter, ended }) {
  const p = front.property || {}
  const [surname, setSurname] = useState('')
  const [phone, setPhone] = useState('')
  const [website, setWebsite] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = !busy && surname.trim().length >= 2 && phone.replace(/\D/g, '').length >= 7
  const go = async () => {
    setBusy(true); setErr('')
    try { await onEnter({ surname: surname.trim(), phone: phone.trim(), website }) } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  return (
    <div style={page}><div style={shell}>
      <div style={{ fontSize: 13, color: GREY }}>{p.name}</div>
      <div style={{ fontSize: 30, lineHeight: 1.05, margin: '6px 0 4px' }}><span style={{ fontWeight: 300 }}>Welcome to</span><br /><span style={{ fontWeight: 800 }}>your room</span></div>
      <p style={{ color: GREY, margin: '0 0 14px' }}>{ended ? 'Your stay session has ended.' : 'Enter the surname and phone number on your booking to order food, ask for services or add money to your stay.'}</p>
      <div style={card}>
        <label htmlFor="rg-sur" style={{ fontWeight: 700, display: 'block' }}>Surname</label>
        <input id="rg-sur" style={field} autoComplete="family-name" value={surname} onChange={(e) => setSurname(e.target.value)} />
        <label htmlFor="rg-ph" style={{ fontWeight: 700, display: 'block', marginTop: 12 }}>Phone number on your booking</label>
        <input id="rg-ph" style={field} autoComplete="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <input tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
        {err && <div role="alert" style={{ color: '#B42318', marginTop: 10 }}>{err}</div>}
        <div style={{ marginTop: 14 }}><button type="button" disabled={!ready} style={solidBtn(!ready)} onClick={go}>{busy ? 'One moment…' : 'Open my room page'}</button></div>
      </div>
      <div style={{ ...card, marginTop: 12 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Not staying with us now?</div>
        <div style={{ display: 'grid', gap: 8 }}>
          {p.book_url && <a href={p.book_url} style={{ ...solidBtn(false), display: 'flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}>Book another stay</a>}
          {p.phone && <a href={`tel:${String(p.phone).replace(/[^\d+]/g, '')}`} style={{ minHeight: 46, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1.5px solid ${LINE}`, borderRadius: 14, color: NAVY, fontWeight: 700, textDecoration: 'none' }}>Call {p.phone}</a>}
          {p.address && <div style={{ color: GREY, fontSize: 14 }}>{p.name}, {p.address}</div>}
        </div>
      </div>
    </div></div>
  )
}

export default function RoomOrderPage({ code, orderToken, requestToken }) {
  const [front, setFront] = useState(null)
  const [menu, setMenu] = useState(null)          // set once the guest has entered: the menu, the services and `stay` (name, room, bill, spending money)
  const [fatal, setFatal] = useState('')
  const [ended, setEnded] = useState(false)
  const [view, setView] = useState('home')
  useEffect(() => { document.title = 'Your room' }, [])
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
  if (orderToken) return <div style={page}><div style={shell}><OrderTrack orderToken={orderToken} /></div></div>
  if (fatal) return <div style={page}><div style={shell}><div style={card} role="alert">{fatal}</div></div></div>
  if (!front) return <div style={page}><div style={shell}>Loading…</div></div>
  if (!menu) return <Gate front={front} ended={ended} onEnter={async (body) => { const m = await enterRoom(code, body); keep(m.stay.session, body.surname); setEnded(false); setMenu(m) }} />
  const ses = menu.stay.session
  const home = () => setView('home')
  const hasFood = (menu.items || []).length > 0
  const stay = menu.stay
  const topupApi = { add: (body) => addRoomMoney(code, ses, body), claim: (ref, file) => claimRoomTopupPaid(code, ses, ref, file), cancel: (ref) => cancelRoomTopup(code, ses, ref) }
  const refreshed = (x) => { if (x && x.stay) setMenu((m) => ({ ...m, stay: x.stay })) }
  if (view === 'food') return <GuestMenu mode="room" menu={menu} onPlace={(body) => placeRoomOrder(code, { ...body, session: ses })} onHome={home} />
  if (view === 'hk') return <HousekeepingForm code={code} menu={menu} onBack={home} />
  if (view === 'problem') return <ProblemForm code={code} menu={menu} onBack={home} />
  if (view === 'reception') return <ReceptionView code={code} menu={menu} onBack={home} />
  if (view === 'info') return <InfoView menu={menu} onBack={home} />
  const svc = (menu.services || []).find((s) => `svc:${s.id}` === view)
  if (svc) return <ServiceForm code={code} service={svc} onBack={home} ways={menu.pay_online || {}} />
  return (
    <div style={page}><div style={shell}>
      <div style={{ fontSize: 13, color: GREY }}>{menu.property}</div>
      <div style={{ fontSize: 30, lineHeight: 1.05, margin: '6px 0 4px' }}><span style={{ fontWeight: 300 }}>Room {stay.room}</span><br /><span style={{ fontWeight: 800 }}>{stay.guest_name}</span></div>
      <p style={{ color: GREY, margin: '0 0 12px' }}>What can we bring or do for you?</p>
      <div style={{ ...card, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div><div style={{ fontSize: 12, color: GREY, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>Your bill so far</div><div style={{ fontWeight: 800, fontSize: 18 }}>{naira(stay.bill.charges_kobo)}</div></div>
        <div><div style={{ fontSize: 12, color: GREY, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{stay.bill.balance_kobo > 0 ? 'Still to pay' : 'Spending balance'}</div><div style={{ fontWeight: 800, fontSize: 18 }}>{naira(stay.bill.balance_kobo > 0 ? stay.bill.balance_kobo : stay.bill.credit_kobo)}</div></div>
      </div>
      <StayTopup token={code} topup={stay.topup} onBooking={refreshed} api={topupApi} />
      {hasFood && (
        <button type="button" onClick={() => setView('food')} style={{ width: '100%', background: NAVY, color: '#fff', border: 0, borderRadius: 18, padding: 16, display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', marginBottom: 12 }}>
          <span style={{ width: 44, height: 44, borderRadius: 14, background: 'rgba(255,255,255,.14)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{ICONS.food}</span>
          <span style={{ flex: 1 }}><span style={{ display: 'block', fontWeight: 800, fontSize: 17 }}>Food &amp; drinks</span><span style={{ fontSize: 13, opacity: 0.8 }}>Menu with photos</span></span>
          <span aria-hidden="true" style={{ fontSize: 22 }}>›</span>
        </button>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {(menu.services || []).map((s) => <Tile key={s.id} kind={['airport_pickup', 'shuttle', 'taxi'].includes(s.kind) ? 'ride' : s.kind} title={s.name} hint={hintFor(s)} onClick={() => setView(`svc:${s.id}`)} />)}
        <Tile kind="housekeeping" title="Housekeeping" hint="Towels, a clean room" onClick={() => setView('hk')} />
        <Tile kind="problem" title="Report a problem" hint="AC, TV, water..." onClick={() => setView('problem')} />
        <Tile kind="reception" title="Call reception" hint={menu.info?.reception_phone ? 'Call or leave a message' : 'Ask them to get in touch'} onClick={() => setView('reception')} />
        {menu.info && Object.keys(menu.info).length > 0 && <Tile kind="info" title="Hotel info" hint="Wifi, check-out, more" onClick={() => setView('info')} />}
      </div>
      <p style={{ color: GREY, fontSize: 12, textAlign: 'center', marginTop: 18 }}>The team confirms every request. This page works while you are checked in.</p>
    </div></div>
  )
}
