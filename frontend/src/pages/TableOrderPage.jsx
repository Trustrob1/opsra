/**
 * frontend/src/pages/TableOrderPage.jsx
 * HOSP-9a - anyone sitting in the restaurant scans the QR code on their table and orders. No login, no welcome name: the code names the table.
 * Pay at the table, at the counter, or to a room (room number and surname).
 */
import { useEffect, useState } from 'react'
import GuestMenu from './GuestMenu'
import { getTableMenu, placeTableOrder, stayError } from '../services/stay.service'

const wrap = { minHeight: '100vh', background: 'linear-gradient(160deg,#F4F1EE 0%,#EAEDF0 60%)', fontFamily: "Inter, system-ui, sans-serif", color: '#14213D' }
const box = { maxWidth: 460, margin: '0 auto', padding: '16px 18px 40px' }
const card = { background: '#fff', border: '1px solid #E3E6EC', borderRadius: 16, padding: 14 }

export default function TableOrderPage({ code }) {
  const [menu, setMenu] = useState(null)
  const [fatal, setFatal] = useState('')
  useEffect(() => { document.title = 'Order from your table'; try { sessionStorage.setItem('rs_table', code) } catch { /* private mode */ } }, [code])
  useEffect(() => { getTableMenu(code).then(setMenu).catch((e) => setFatal(stayError(e, 'This code is not working. Please ask a waiter for help.'))) }, [code])
  if (fatal) return <div style={wrap}><div style={box}><div style={card} role="alert">{fatal}</div></div></div>
  if (!menu) return <div style={wrap}><div style={box}>Loading…</div></div>
  return <GuestMenu mode="table" code={code} menu={menu} onPlace={(body) => placeTableOrder(code, body)} />
}
