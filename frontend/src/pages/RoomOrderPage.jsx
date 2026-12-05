/**
 * frontend/src/pages/RoomOrderPage.jsx
 * HOSP-3k / HOSP-9a - a guest scans the QR code in their room and orders room service. No login: the code names the room, the surname proves the guest.
 * The menu, the "view order" step and the order tracking live in GuestMenu (shared with the restaurant table page).
 */
import { useEffect, useState } from 'react'
import GuestMenu, { OrderTrack } from './GuestMenu'
import { getRoomMenu, placeRoomOrder, stayError } from '../services/stay.service'

const wrap = { minHeight: '100vh', background: 'linear-gradient(160deg,#F4F1EE 0%,#EAEDF0 60%)', fontFamily: "Inter, system-ui, sans-serif", color: '#14213D' }
const box = { maxWidth: 460, margin: '0 auto', padding: '16px 18px 40px' }
const card = { background: '#fff', border: '1px solid #E3E6EC', borderRadius: 16, padding: 14 }

export default function RoomOrderPage({ code, orderToken }) {
  const [menu, setMenu] = useState(null)
  const [fatal, setFatal] = useState('')
  useEffect(() => { document.title = 'Room service' }, [])
  useEffect(() => { if (code) getRoomMenu(code).then(setMenu).catch((e) => setFatal(stayError(e, 'This code is not working. Please ask reception for help.'))) }, [code])
  if (orderToken) return <div style={wrap}><div style={box}><OrderTrack orderToken={orderToken} /></div></div>
  if (fatal) return <div style={wrap}><div style={box}><div style={card} role="alert">{fatal}</div></div></div>
  if (!menu) return <div style={wrap}><div style={box}>Loading…</div></div>
  return <GuestMenu mode="room" menu={menu} onPlace={(body) => placeRoomOrder(code, body)} />
}
