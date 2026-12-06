/**
 * frontend/src/pages/RoomOrderPage.jsx
 * HOSP-3k / HOSP-9a / HOSP-9b - a guest scans the QR code in their room. The home screen offers food and drinks, any hotel services switched on
 * (laundry, car wash, ...), housekeeping and problem reports. No login: the code names the room, the surname proves the guest.
 * Food lives in GuestMenu (shared with the restaurant table page); the other forms live in GuestServices.
 */
import { useEffect, useState } from 'react'
import GuestMenu, { OrderTrack, ui } from './GuestMenu'
import { ServiceForm, HousekeepingForm, ProblemForm, RequestTrack, ReceptionView, InfoView } from './GuestServices'
import { getRoomMenu, placeRoomOrder, stayError } from '../services/stay.service'

const { NAVY, GREY, LINE, page, shell, card, naira } = ui

const icon = (d) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
const ICONS = {
  food: icon('M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 1-3 4-3 8h3'),
  laundry: icon('M8 3l-5 4 3 3 2-1v11h8V9l2 1 3-3-5-4a4 4 0 0 1-8 0z'),
  car_wash: icon('M5 16l1.5-5.5A2 2 0 0 1 8.4 9h7.2a2 2 0 0 1 1.9 1.5L19 16M3 16h18v3H3zM7 19v1.5M17 19v1.5'),
  other: icon('M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z'),
  housekeeping: icon('M4 20l10-10M14 10l-2-5 3-2 4 4-2 3-5-2z'),
  problem: icon('M12 3l10 18H2zM12 10v5M12 18v.5'),
  reception: icon('M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z'),
  info: icon('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8v.5'),
}
const TINT = { food: ['#E8EEFD', '#1E4FD8'], laundry: ['#E8EEFD', '#1E4FD8'], car_wash: ['#E3F4EE', '#0F8A63'], other: ['#F3E9FB', '#7B3FB5'], housekeeping: ['#FFF1D6', '#B26A00'], problem: ['#FDE7E7', '#C0392B'], reception: ['#E3F4EE', '#0F8A63'], info: ['#E8EEFD', '#1E4FD8'] }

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

const hintFor = (s) => (s.price_mode === 'flat' ? naira(s.flat_price_kobo) : s.price_mode === 'per_item' ? `From ${naira(Math.min(...s.items.map((i) => i.price_kobo)))}` : 'Price on request')

export default function RoomOrderPage({ code, orderToken, requestToken }) {
  const [menu, setMenu] = useState(null)
  const [fatal, setFatal] = useState('')
  const [view, setView] = useState('home')
  useEffect(() => { document.title = 'Your room' }, [])
  useEffect(() => { if (code) getRoomMenu(code).then(setMenu).catch((e) => setFatal(stayError(e, 'This code is not working. Please ask reception for help.'))) }, [code])
  if (requestToken) return <RequestTrack token={requestToken} />
  if (orderToken) return <div style={page}><div style={shell}><OrderTrack orderToken={orderToken} /></div></div>
  if (fatal) return <div style={page}><div style={shell}><div style={card} role="alert">{fatal}</div></div></div>
  if (!menu) return <div style={page}><div style={shell}>Loading…</div></div>
  const home = () => setView('home')
  const hasFood = (menu.items || []).length > 0
  if (view === 'food') return <GuestMenu mode="room" menu={menu} onPlace={(body) => placeRoomOrder(code, body)} onHome={home} />
  if (view === 'hk') return <HousekeepingForm code={code} menu={menu} onBack={home} />
  if (view === 'problem') return <ProblemForm code={code} menu={menu} onBack={home} />
  if (view === 'reception') return <ReceptionView code={code} menu={menu} onBack={home} />
  if (view === 'info') return <InfoView menu={menu} onBack={home} />
  const svc = (menu.services || []).find((s) => `svc:${s.id}` === view)
  if (svc) return <ServiceForm code={code} service={svc} onBack={home} />
  return (
    <div style={page}><div style={shell}>
      <div style={{ fontSize: 13, color: GREY }}>{menu.property}</div>
      <div style={{ fontSize: 30, lineHeight: 1.05, margin: '6px 0 4px' }}><span style={{ fontWeight: 300 }}>Welcome</span><br /><span style={{ fontWeight: 800 }}>to your room</span></div>
      <p style={{ color: GREY, margin: '0 0 16px' }}>What can we bring or do for you?</p>
      {hasFood && (
        <button type="button" onClick={() => setView('food')} style={{ width: '100%', background: NAVY, color: '#fff', border: 0, borderRadius: 18, padding: 16, display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', marginBottom: 12 }}>
          <span style={{ width: 44, height: 44, borderRadius: 14, background: 'rgba(255,255,255,.14)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{ICONS.food}</span>
          <span style={{ flex: 1 }}><span style={{ display: 'block', fontWeight: 800, fontSize: 17 }}>Food &amp; drinks</span><span style={{ fontSize: 13, opacity: 0.8 }}>Menu with photos</span></span>
          <span aria-hidden="true" style={{ fontSize: 22 }}>›</span>
        </button>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {(menu.services || []).map((s) => <Tile key={s.id} kind={s.kind} title={s.name} hint={hintFor(s)} onClick={() => setView(`svc:${s.id}`)} />)}
        <Tile kind="housekeeping" title="Housekeeping" hint="Towels, a clean room" onClick={() => setView('hk')} />
        <Tile kind="problem" title="Report a problem" hint="AC, TV, water..." onClick={() => setView('problem')} />
        <Tile kind="reception" title="Call reception" hint={menu.info?.reception_phone ? 'Call or leave a message' : 'Ask them to get in touch'} onClick={() => setView('reception')} />
        {menu.info && Object.keys(menu.info).length > 0 && <Tile kind="info" title="Hotel info" hint="Wifi, check-out, more" onClick={() => setView('info')} />}
      </div>
      <p style={{ color: GREY, fontSize: 12, textAlign: 'center', marginTop: 18 }}>The team confirms every request. You will only ever be asked for your surname.</p>
    </div></div>
  )
}
