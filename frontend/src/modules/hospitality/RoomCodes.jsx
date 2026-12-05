/**
 * frontend/src/modules/hospitality/RoomCodes.jsx
 * HOSP-3k - one QR code per room. A guest scans it to order room service. Print the sheet and put each code in its room;
 * "New code" retires the old one if a room's code should stop working.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnG, btnP, disabled } from '../inventory/stockUi'
import { getRoomCodes, newRoomCode, getRoomCodeQr, hospError } from '../../services/hospitality.service'

const tap = { minHeight: 44 }

export default function RoomCodes({ property, setErr }) {
  const [rooms, setRooms] = useState(null)
  const [svgs, setSvgs] = useState({})
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return undefined
    let live = true
    getRoomCodes(property.id).then(async (r) => {
      if (!live) return
      setRooms(r)
      const got = {}
      for (const x of r) { try { got[x.unit_id] = await getRoomCodeQr(property.id, x.unit_id) } catch { got[x.unit_id] = '' } }
      if (live) setSvgs(got)
    }).catch((e) => { setRooms([]); setErr(hospError(e)) })
    return () => { live = false }
  }, [open, property.id, setErr])
  const renew = async (r) => {
    if (!window.confirm(`Make a new code for room ${r.number}? The printed code in that room will stop working.`)) return
    setBusy(r.unit_id); setErr('')
    try {
      const n = await newRoomCode(r.unit_id)
      setRooms((l) => l.map((x) => (x.unit_id === r.unit_id ? n : x)))
      setSvgs((s) => ({ ...s, [r.unit_id]: '' }))
      setSvgs((s) => ({ ...s }))
      getRoomCodeQr(property.id, r.unit_id).then((v) => setSvgs((s) => ({ ...s, [r.unit_id]: v })))
    } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  const print = () => {
    const w = window.open('', '_blank')
    if (!w) { setErr('Allow pop-ups to print the room codes.'); return }
    const cells = (rooms || []).map((r) => `<div class="c"><div class="q">${svgs[r.unit_id] || ''}</div><h2>Room ${String(r.number).replace(/</g, '')}</h2><p>Scan to order room service</p></div>`).join('')
    w.document.write(`<!doctype html><title>Room codes</title><style>body{font-family:system-ui,sans-serif;margin:0}.g{display:grid;grid-template-columns:repeat(2,1fr);gap:0}.c{border:1px dashed #bbb;padding:28px;text-align:center;page-break-inside:avoid}.q svg{width:220px;height:220px}h2{margin:10px 0 2px}p{margin:0;color:#555}</style><div class="g">${cells}</div>`)
    w.document.close()
    w.focus()
    setTimeout(() => w.print(), 400)
  }
  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div><div style={{ fontWeight: 800 }}>Room service QR codes</div>
          <div style={{ color: ds.gray, fontSize: 14 }}>Put one in each room. Guests scan it, enter their surname and order. You confirm every order.</div></div>
        <button type="button" style={{ ...btnG, ...tap }} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Hide codes' : 'Show codes'}</button>
      </div>
      {open && (rooms === null ? <div style={{ marginTop: 10 }}>Loading…</div> : (
        <>
          <div style={{ margin: '10px 0' }}><button type="button" style={disabled({ ...btnP, ...tap }, !rooms.length)} disabled={!rooms.length} onClick={print}>Print all codes</button></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 10 }}>
            {rooms.map((r) => (
              <div key={r.unit_id} style={{ border: `1px solid ${ds.border}`, borderRadius: 10, padding: 10, textAlign: 'center' }}>
                <div style={{ width: 120, height: 120, margin: '0 auto' }} dangerouslySetInnerHTML={{ __html: (svgs[r.unit_id] || '').replace(/ width="\d+" height="\d+"/, '').replace('<svg', '<svg width="120" height="120"') }} />
                <div style={{ fontWeight: 700 }}>Room {r.number}</div>
                <button type="button" style={{ ...btnG, ...tap, marginTop: 6 }} disabled={busy === r.unit_id} onClick={() => renew(r)}>New code</button>
              </div>
            ))}
          </div>
        </>
      ))}
    </div>
  )
}
