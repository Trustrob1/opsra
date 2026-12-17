/**
 * frontend/src/modules/hospitality/Complimentary.jsx
 * REPORTS-4a — giving food, drinks or room nights free. A manager gives them at once; anyone else asks and a manager
 * approves (CompApprovals, on Today and on Orders).
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Gift } from 'lucide-react'
import { ds } from '../../utils/ds'
import { btnP, btnG, disabled, errBox, inp, lab, nairaShort } from '../inventory/stockUi'
import { Dialog } from './BookingScreenParts'
import { pill } from './tabPill'
import {
  askOrderComp, getRoomComp, askRoomComp, getCompRequests, decideComp, hospError, toNaira, niceDay,
} from '../../services/hospitality.service'

const money = (k) => nairaShort(toNaira(k))
const ORDER_REASONS = [['guest_complaint', 'Guest complaint'], ['management_guest', 'Management guest'], ['staff_meal', 'Staff meal'], ['promotion', 'Promotion'], ['other', 'Other']]
const ROOM_REASONS = [['guest_complaint', 'Guest complaint'], ['management_guest', 'Management guest'], ['staff', 'Staff'], ['promotion', 'Promotion'], ['other', 'Other']]
const row = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, borderBottom: '1px solid #EEF0F4', fontSize: 14, color: ds.dark }
const box = { width: 18, height: 18, margin: 0, accentColor: ds.teal, flex: 'none' }

function Reason({ list, value, onPick, note, onNote }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div role="group" aria-label="Why">
        <span style={lab}>Why</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {list.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onPick(id)} style={{ ...pill(value === id) }}>{text}</button>)}
        </div>
      </div>
      <input aria-label="Note" style={{ ...inp, minHeight: 42 }} maxLength={200} placeholder={value === 'other' ? 'Say why' : 'Note (optional)'} value={note} onChange={(e) => onNote(e.target.value)} />
    </div>
  )
}

function Foot({ manager, off, busy, onSave, onClose, children }) {
  return (
    <>
      <div style={{ fontSize: 13.5, color: ds.gray }}>{children}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={{ ...disabled(btnP, off || busy), flex: 1, justifyContent: 'center' }} disabled={off || busy} onClick={onSave}>{busy ? 'Saving…' : manager ? 'Make complimentary' : 'Send for approval'}</button>
        <button type="button" style={btnG} onClick={onClose}>Cancel</button>
      </div>
    </>
  )
}

export function OrderComp({ order, waiting, manager, phone, onClose, onDone }) {
  const lines = order.lines.filter((l) => l.status !== 'void' && !l.comp && Number(l.price_kobo) > 0)
  const [picked, setPicked] = useState(() => new Set())
  const [reason, setReason] = useState('guest_complaint')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const worth = lines.filter((l) => picked.has(l.id)).reduce((t, l) => t + Number(l.price_kobo) * Number(l.quantity), 0)
  const off = !picked.size || (reason === 'other' && !note.trim())
  const flip = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const save = () => {
    setBusy(true); setErr('')
    askOrderComp(order.id, { line_ids: [...picked], reason_type: reason, note: note.trim() || null })
      .then((r) => onDone(r)).catch((e) => { setErr(hospError(e)); setBusy(false) })
  }
  return (
    <Dialog title="Make complimentary" subtitle={`Order #${order.number}`} phone={phone} onClose={onClose}>
      <div style={{ display: 'grid', gap: 12 }}>
        {err && <div style={errBox} role="alert">{err}</div>}
        <div>
          {lines.length === 0 && <div style={{ color: ds.gray, fontSize: 14 }}>Everything on this order is already free.</div>}
          {lines.map((l) => {
            const asked = waiting.includes(l.id)
            return (
              <label key={l.id} style={{ ...row, cursor: asked ? 'default' : 'pointer', opacity: asked ? 0.55 : 1 }}>
                <input type="checkbox" style={box} checked={picked.has(l.id)} disabled={asked} onChange={() => flip(l.id)} />
                <span style={{ flex: 1, minWidth: 0 }}>{l.quantity} × {l.name}{asked && <span style={{ display: 'block', fontSize: 12.5, color: '#7A5300' }}>Waiting for a manager</span>}</span>
                <b style={{ whiteSpace: 'nowrap' }}>{money(Number(l.price_kobo) * Number(l.quantity))}</b>
              </label>
            )
          })}
        </div>
        <Reason list={ORDER_REASONS} value={reason} onPick={setReason} note={note} onNote={setNote} />
        <Foot manager={manager} off={off} busy={busy} onSave={save} onClose={onClose}>
          {worth > 0 ? (manager ? `${money(worth)} comes off the bill.` : `A manager must approve this. The bill stays as it is until then (${money(worth)} would come off).`) : 'Tick what is free.'}
        </Foot>
      </div>
    </Dialog>
  )
}

export function RoomComp({ reservation, phone, onClose, onDone }) {
  const [data, setData] = useState(null)
  const [picked, setPicked] = useState(() => new Set())
  const [reason, setReason] = useState('management_guest')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { getRoomComp(reservation.id).then(setData).catch((e) => setErr(hospError(e))) }, [reservation.id])
  const nights = data?.nights || []
  const worth = nights.filter((n) => picked.has(n.date)).reduce((t, n) => t + n.rate_kobo, 0)
  const off = !picked.size || (reason === 'other' && !note.trim())
  const flip = (d) => setPicked((s) => { const n = new Set(s); if (n.has(d)) n.delete(d); else n.add(d); return n })
  const save = () => {
    setBusy(true); setErr('')
    askRoomComp(reservation.id, { dates: [...picked], reason_type: reason, note: note.trim() || null })
      .then(() => onDone(data.manager)).catch((e) => { setErr(hospError(e)); setBusy(false) })
  }
  return (
    <Dialog title="Which nights are free?" subtitle={reservation.guest_name} phone={phone} onClose={onClose}>
      <div style={{ display: 'grid', gap: 12 }}>
        {err && <div style={errBox} role="alert">{err}</div>}
        {!data && !err && <div style={{ color: ds.gray }}><Loading list /></div>}
        {data && (
          <>
            <div>
              {nights.map((n) => {
                const taken = n.state !== 'paid'
                return (
                  <label key={n.date} style={{ ...row, cursor: taken ? 'default' : 'pointer', opacity: taken ? 0.55 : 1 }}>
                    <input type="checkbox" style={box} checked={picked.has(n.date) || n.state === 'free'} disabled={taken} onChange={() => flip(n.date)} />
                    <span style={{ flex: 1 }}>{niceDay(n.date)}{taken && <span style={{ display: 'block', fontSize: 12.5, color: '#7A5300' }}>{n.state === 'free' ? 'Already complimentary' : 'Waiting for a manager'}</span>}</span>
                    <b>{money(n.rate_kobo)}</b>
                  </label>
                )
              })}
            </div>
            <Reason list={ROOM_REASONS} value={reason} onPick={setReason} note={note} onNote={setNote} />
            <Foot manager={data.manager} off={off} busy={busy} onSave={save} onClose={onClose}>
              The room still counts as occupied. {money(worth)} shows in reports as value given away.{!data.manager && ' A manager must approve this.'}
            </Foot>
          </>
        )}
      </div>
    </Dialog>
  )
}

/** The manager's card: what staff asked to give free. Shown to managers only. */
export function CompApprovals({ property, signal, kind, onChanged }) {
  const [rows, setRows] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(() => { getCompRequests(property.id).then(setRows).catch(() => setRows([])) }, [property.id])
  useEffect(() => { load() }, [load, signal])
  const decide = (q, approve) => {
    setBusy(q.id); setErr('')
    decideComp(q.id, approve).then(() => { load(); onChanged?.() }).catch((e) => { setErr(hospError(e)); load() }).finally(() => setBusy(''))
  }
  const shown = kind ? rows.filter((r) => r.kind === kind) : rows
  if (!shown.length && !err) return null
  return (
    <section aria-label="Complimentary waiting for approval" style={{ background: '#FFF7E0', border: '1px solid #F0D78A', borderRadius: 12, padding: '14px 16px', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Gift size={20} color="#B45309" aria-hidden="true" />
        <h3 style={{ margin: 0, fontSize: 14, letterSpacing: '.08em', textTransform: 'uppercase', color: '#7A5300' }}>Needs you now · Complimentary to approve</h3>
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {shown.map((q) => (
        <div key={q.id} style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '12px 14px', display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', color: ds.dark }}>
            <strong>{q.title}{q.guest_name && q.guest_name !== q.title ? ` · ${q.guest_name}` : ''}</strong>
            <strong>{money(q.value_kobo)} free</strong>
          </div>
          <div style={{ color: ds.gray, fontSize: 14 }}>
            {(q.items || []).map((i) => i.label).join(', ')}
            <br />{q.requested_by_name || 'A staff member'} · {q.reason}{q.note ? `: “${q.note}”` : ''}
            {q.kind === 'order' && q.cost_kobo !== null && q.cost_kobo !== undefined ? ` · costs you ${money(q.cost_kobo)}` : ''}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnP, busy === q.id)} disabled={busy === q.id} onClick={() => decide(q, true)}>Approve</button>
            <button type="button" style={btnG} disabled={busy === q.id} onClick={() => decide(q, false)}>Refuse</button>
          </div>
        </div>))}
    </section>
  )
}
