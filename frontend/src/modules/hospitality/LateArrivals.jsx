/**
 * frontend/src/modules/hospitality/LateArrivals.jsx
 * BOOKING-FLOW-2c — booked guests who have not come and are still holding a room (their arrival day has passed, or the
 * "arrive by" time passed). Per row: "Guest is coming" (leave it) or "Release the room" (no-show, a reason is always needed).
 * Select several and release them together. Nothing is released by itself.
 */
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnG, btnP, errBox, nairaShort } from '../inventory/stockUi'
import { getLateArrivals, releaseLateArrivals, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import { ReasonBox } from './GroupSend'
import { Chip } from './TodayRow'
import Ic from './BtnIcon'

const PRESETS = ['Guest did not arrive', 'Guest cancelled by phone', 'Could not reach the guest', 'Booked by mistake']
const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

export default function LateArrivals({ property, canAct, refreshKey, onOpen, onChanged, onLoaded }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [picked, setPicked] = useState([])
  const [asking, setAsking] = useState(null)     // list of ids waiting for a reason
  const [kept, setKept] = useState([])           // "Guest is coming": hidden here until the page is reloaded
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  const load = useCallback(() => getLateArrivals(property.id).then((x) => { setData(x); setErr(''); if (onLoaded) onLoaded((x.rows || []).map((r) => r.id)) }).catch((e) => setErr(hospError(e))), [property.id, onLoaded])
  useEffect(() => { load() }, [load, refreshKey])

  if (err) return <div style={errBox} role="alert">{err}</div>
  if (!data) return null
  const rows = (data.rows || []).filter((r) => !kept.includes(r.id))
  if (rows.length === 0 && !note) return null

  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const release = async (reason) => {
    setBusy(true)
    try {
      const out = await releaseLateArrivals(property.id, asking, reason)
      const n = (out.released || []).length
      const bad = (out.errors || []).length
      setNote(`${n === 1 ? '1 room' : `${n} rooms`} released${bad ? `. ${bad} could not be released, so they are still listed` : ''}.`)
      setAsking(null); setPicked([])
      await load()
      if (onChanged) onChanged()
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const askRows = asking ? rows.filter((r) => asking.includes(r.id)) : []
  const paidRows = askRows.filter((r) => Number(r.paid_kobo) > 0)

  return (
    <section id="today-late" aria-label="Late arrivals" style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <AlertTriangle size={20} color="#B45309" aria-hidden="true" />
        <h3 style={{ margin: 0, fontSize: 14, letterSpacing: '.08em', textTransform: 'uppercase', color: '#8A5A00' }}>Late arrivals</h3>
        <Chip tone="warn">{rows.length}</Chip>
        <span style={{ color: ds.gray, fontSize: 13.5 }}>These guests have not come. Their rooms stay blocked until you release them.</span>
      </div>
      {note && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>{note}</div>}
      {asking && (
        <ReasonBox title={askRows.length === 1 ? `Release the room for ${askRows[0].guest_name}?` : `Release ${askRows.length} rooms?`}
          text={<span style={{ color: ds.dark, fontSize: 14.5 }}>They are marked as no-show and the rooms are free to book again.{paidRows.length > 0 ? ` Money already paid stays on the bill (${paidRows.map((r) => `${r.guest_name}: ${nairaShort(toNaira(r.paid_kobo))}`).join(', ')}). A manager can record a refund there.` : ''}</span>}
          presets={PRESETS} confirm={askRows.length === 1 ? 'Release the room' : `Release ${askRows.length} rooms`} keepLabel="Keep them" busy={busy}
          onConfirm={release} onCancel={() => setAsking(null)} />)}
      {rows.map((r) => (
        <div key={r.id} style={{ ...card, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {canAct && <input type="checkbox" aria-label={`Select ${r.guest_name}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} style={{ width: 22, height: 22 }} />}
          <button type="button" onClick={() => onOpen(r.id)} aria-label={`Open booking for ${r.guest_name}`} style={{ flex: '1 1 220px', minWidth: 0, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: ds.fontDm, minHeight: 44 }}>
            <span style={{ display: 'block', color: ds.dark, fontWeight: 700, fontSize: 16 }}>{r.guest_name}</span>
            <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', color: ds.gray, fontSize: 13.5 }}>
              <span>{r.type_name}{r.unit_number ? ` · Room ${r.unit_number}` : ''}</span>
              {r.why === 'arrive_by' ? <Chip tone="bad">Was due by {timeOf(r.arrive_by)}</Chip> : <Chip tone="warn">{r.days_late === 1 ? 'Was due yesterday' : `Was due ${niceDay(r.check_in)}`}</Chip>}
              {Number(r.paid_kobo) > 0 && <Chip tone="ok">Paid {nairaShort(toNaira(r.paid_kobo))}</Chip>}
              {r.guest_phone && <span>{r.guest_phone}</span>}
            </span>
          </button>
          {canAct && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={btnG} onClick={() => { setKept((k) => [...k, r.id]); setPicked((p) => p.filter((x) => x !== r.id)) }}><Ic n="ok" />Guest is coming</button>
              <button type="button" style={btnP} onClick={() => setAsking([r.id])}><Ic n="release" />Release the room</button>
            </div>)}
        </div>))}
      {canAct && rows.length > 1 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={btnG} onClick={() => setPicked(picked.length === rows.length ? [] : rows.map((r) => r.id))}><Ic n="selectall" />{picked.length === rows.length ? 'Clear selection' : 'Select all'}</button>
          <button type="button" style={{ ...btnP, opacity: picked.length ? 1 : 0.5 }} disabled={!picked.length} onClick={() => setAsking(picked)}><Ic n="release" />Release selected{picked.length ? ` (${picked.length})` : ''}</button>
        </div>)}
    </section>)
}
