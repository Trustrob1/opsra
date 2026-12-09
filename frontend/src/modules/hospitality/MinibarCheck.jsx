/**
 * frontend/src/modules/hospitality/MinibarCheck.jsx
 * HK-FIX-1 - counting the mini-bar BEFORE check-out, because the charge can only go on an open bill.
 * Front desk asks (booking panel or the Today list), housekeeping counts (card on Housekeeping), the missing items
 * go on the guest's bill. Nothing blocks the check-out.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Wine } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, naira } from '../inventory/stockUi'
import { getMinibarCheck, askMinibarCheck, getMinibarAsked, checkMinibar, hospError, toNaira } from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const money = (k) => naira(toNaira(k))
const digits = (v) => String(v).replace(/[^0-9]/g, '').slice(0, 3)
const ago = (iso) => { if (!iso) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago` }
const result = (s) => (s.total_kobo ? `${s.lines.map((l) => `${l.quantity} × ${l.label}`).join(', ')} · ${money(s.total_kobo)}${s.billed ? ' added to the bill' : ' not billed'}` : 'nothing used')
const every = (fn, ms) => setInterval(() => { if (document.visibilityState === 'visible') fn() }, ms)

/** The front desk's line for one stay: ask, waiting, or what was found. onAnswered fires when the count comes in. */
export function MinibarAsk({ reservationId, initial, onAnswered }) {
  const [s, setS] = useState(initial || null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (initial) setS(initial) }, [initial])
  useEffect(() => { if (!initial) getMinibarCheck(reservationId).then(setS).catch(() => setS(null)) }, [reservationId, initial])
  const waiting = s?.state === 'asked'
  const answered = useRef(onAnswered)
  useEffect(() => { answered.current = onAnswered })
  useEffect(() => {
    if (!waiting) return undefined
    const t = every(() => getMinibarCheck(reservationId).then((x) => { setS(x); if (x.state === 'checked' && answered.current) answered.current() }).catch(() => {}), 10000)
    return () => clearInterval(t)
  }, [waiting, reservationId])
  if (!s?.state) return null
  const ask = async () => {
    setBusy(true); setErr('')
    try { setS(await askMinibarCheck(reservationId)) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 14, color: ds.dark }} aria-live="polite">
      {s.state === 'checked' && <span>Mini-bar checked: {result(s)}</span>}
      {waiting && <span style={{ background: '#FFF1D6', color: '#8A5A00', borderRadius: 8, padding: '6px 10px' }}>Mini-bar check asked {ago(s.asked_at)}. You can still check out without waiting.</span>}
      {!waiting && (
        <button type="button" style={disabled({ ...btnG, minHeight: 40, display: 'inline-flex', alignItems: 'center', gap: 6 }, busy)} disabled={busy} onClick={ask}>
          <Wine size={16} aria-hidden="true" />{s.state === 'checked' ? 'Check again' : 'Ask for mini-bar check'}</button>)}
      {err && <span role="alert" style={{ color: '#9B2C2C' }}>{err}</span>}
    </div>
  )
}

function AskedRoom({ room, onDone, setErr }) {
  const [open, setOpen] = useState(false)
  const [vals, setVals] = useState({})
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setErr('')
    try {
      const r = await checkMinibar(room.unit_id, room.items.map((i) => ({ product_id: i.product_id, present: Number(vals[i.product_id] ?? i.qty) })))
      onDone(`Room ${r.number}: ${r.message}${r.total_kobo ? ` (${money(r.total_kobo)})` : ''}`)
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  return (
    <div style={{ border: `1px solid ${ds.border}`, borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <strong>Room {room.number}{room.guest_name ? ` · ${room.guest_name}` : ''}</strong>
        <span style={{ color: ds.gray, fontSize: 13 }}>asked {ago(room.asked_at)}</span>
      </div>
      {!open ? <div><button type="button" style={{ ...btnP, ...tap }} onClick={() => setOpen(true)}>Count now</button></div> : (
        <>
          <div style={{ color: ds.gray, fontSize: 13.5 }}>Count what is in the mini-bar now. Anything missing is charged to the guest's bill.</div>
          {room.items.map((i) => (
            <div key={i.product_id} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
              <label htmlFor={`ma-${room.unit_id}-${i.product_id}`} style={{ color: ds.dark }}>{i.label} <span style={{ color: ds.gray }}>(was {i.qty})</span></label>
              <input id={`ma-${room.unit_id}-${i.product_id}`} inputMode="numeric" style={{ ...inp, ...tap, width: 80 }} value={vals[i.product_id] ?? String(i.qty)} onChange={(e) => setVals({ ...vals, [i.product_id]: digits(e.target.value) })} />
            </div>))}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save check'}</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => { setOpen(false); setVals({}) }}>Cancel</button>
          </div>
        </>)}
    </div>
  )
}

/** Housekeeping's card: rooms the front desk wants counted now. */
export function MinibarAsks({ property, setErr, signal }) {
  const [list, setList] = useState([])
  const [note, setNote] = useState('')
  const load = useCallback(() => { getMinibarAsked(property.id).then(setList).catch(() => setList([])) }, [property.id])
  useEffect(() => { load(); const t = every(load, 30000); return () => clearInterval(t) }, [load, signal])
  if (list.length === 0 && !note) return null
  return (
    <div style={{ ...card, padding: 14, borderColor: ds.accent, marginBottom: 16, display: 'grid', gap: 10 }} aria-live="polite">
      {list.length > 0 && <div style={{ ...lab, fontWeight: 800 }}>Mini-bar checks asked ({list.length}) · guests checking out</div>}
      {note && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{note}</div>}
      {list.map((r) => <AskedRoom key={r.reservation_id} room={r} setErr={setErr} onDone={(m) => { setNote(m); load() }} />)}
    </div>
  )
}
