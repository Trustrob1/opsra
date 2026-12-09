/**
 * frontend/src/modules/hospitality/ReservedRooms.jsx
 * BOOKING-FLOW-2e — "Reserved rooms": every room that is blocked for a guest who has not checked in, in one list, with where each one stands
 * (overdue, waiting for payment, not fully paid, paid). Release one or several; a reason is always needed. Nothing is released by itself.
 */
import { useCallback, useEffect, useState } from 'react'
import { BedDouble } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnG, btnP, errBox, nairaShort } from '../inventory/stockUi'
import { getReservedRooms, releaseReservedRooms, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import { pill } from './tabPill'
import { ReasonBox } from './GroupSend'
import { Chip, GroupChip } from './TodayRow'
import Ic from './BtnIcon'

const FILTERS = [['all', 'All'], ['overdue', 'Overdue'], ['waiting', 'Waiting for payment'], ['unpaid', 'Not fully paid'], ['paid', 'Paid']]
const PRESETS = ['Guest cancelled', 'Guest did not arrive', 'Could not reach the guest', 'Booked by mistake']
const when = (v) => new Date(v).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function StateChip({ r }) {
  if (r.state === 'overdue') return <Chip tone="bad">{r.arrive_by && !r.days_late ? `Was due by ${new Date(r.arrive_by).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : r.days_late === 1 ? 'Overdue: was due yesterday' : `Overdue: was due ${niceDay(r.check_in)}`}</Chip>
  if (r.state === 'waiting') return <Chip tone="warn">{r.hold_until ? `Held until ${when(r.hold_until)}` : 'Waiting for payment'}</Chip>
  if (r.state === 'unpaid') return <Chip tone="warn">Owes {nairaShort(toNaira(r.balance_kobo))}</Chip>
  return <Chip tone="ok">Paid</Chip>
}

export default function ReservedRooms({ property, canAct, refreshKey, onOpen, onOpenGroup, onChanged }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [view, setView] = useState('all')
  const [picked, setPicked] = useState([])
  const [asking, setAsking] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  const load = useCallback(() => getReservedRooms(property.id).then((x) => { setData(x); setErr('') }).catch((e) => setErr(hospError(e))), [property.id])
  useEffect(() => { load() }, [load, refreshKey])

  if (err) return <div style={errBox} role="alert">{err}</div>
  if (!data) return <div style={{ color: ds.gray }}>Loading…</div>
  const c = data.counts || {}
  const rows = (data.rows || []).filter((r) => view === 'all' || r.state === view)
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const release = async (reason) => {
    setBusy(true)
    try {
      const out = await releaseReservedRooms(property.id, asking, reason)
      const n = (out.released || []).length
      const bad = (out.errors || []).length
      setNote(`${n === 1 ? '1 room' : `${n} rooms`} released${bad ? `. ${bad} could not be released, so they are still listed` : ''}.`)
      setData(out); setAsking(null); setPicked([])
      if (onChanged) onChanged()
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const askRows = asking ? (data.rows || []).filter((r) => asking.includes(r.id)) : []
  const paidRows = askRows.filter((r) => Number(r.paid_kobo) > 0)

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <BedDouble size={20} color={ds.tealDark} aria-hidden="true" />
        <h2 style={{ margin: 0, fontSize: 18, color: ds.dark }}>Reserved rooms</h2>
        <span style={{ color: ds.gray, fontSize: 13.5 }}>Every room blocked for a guest who has not checked in yet. A reserved room cannot be booked by anyone else until you release it.</span>
      </div>
      <div role="group" aria-label="Show" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {FILTERS.map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} style={pill(view === k)} onClick={() => { setView(k); setPicked([]) }}>{l} · {c[k] || 0}</button>)}
      </div>
      {note && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>{note}</div>}
      {data.truncated && <div role="status" style={{ color: ds.gray, fontSize: 13.5 }}>Showing the 200 nearest arrivals. Use All bookings or the Calendar for later dates.</div>}
      {asking && (
        <ReasonBox title={askRows.length === 1 ? `Release the room for ${askRows[0].guest_name}?` : `Release ${askRows.length} rooms?`}
          text={<span style={{ color: ds.dark, fontSize: 14.5 }}>Rooms for guests who were due are marked no-show. Rooms for later dates are cancelled. Either way the room is free to book again.{paidRows.length > 0 ? ` Money already paid stays on the bill (${paidRows.map((r) => `${r.guest_name}: ${nairaShort(toNaira(r.paid_kobo))}`).join(', ')}). A manager can record a refund there.` : ''}</span>}
          presets={PRESETS} confirm={askRows.length === 1 ? 'Release the room' : `Release ${askRows.length} rooms`} keepLabel="Keep them" busy={busy}
          onConfirm={release} onCancel={() => setAsking(null)} />)}
      {rows.length === 0 && <div style={{ background: '#EEF0F4', borderRadius: 10, padding: '14px 18px', color: '#3B4254', fontSize: 15 }}>{view === 'all' ? 'No rooms are reserved right now.' : 'No rooms in this group.'}</div>}
      {rows.map((r) => (
        <div key={r.id} style={{ ...card, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {canAct && <input type="checkbox" aria-label={`Select ${r.guest_name}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} style={{ width: 22, height: 22 }} />}
          <button type="button" onClick={() => onOpen(r.id)} aria-label={`Open booking for ${r.guest_name}`} style={{ flex: '1 1 240px', minWidth: 0, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: ds.fontDm, minHeight: 44 }}>
            <span style={{ display: 'block', color: ds.dark, fontWeight: 700, fontSize: 16 }}>{r.guest_name}</span>
            <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', color: ds.gray, fontSize: 13.5 }}>
              <span>{r.type_name}{r.unit_number ? ` · Room ${r.unit_number}` : ''}</span>
              <span>{niceDay(r.check_in)} to {niceDay(r.check_out)}</span>
              <StateChip r={r} />
              {Number(r.paid_kobo) > 0 && r.state !== 'paid' && <Chip tone="ok">Paid {nairaShort(toNaira(r.paid_kobo))}</Chip>}
              {r.source === 'online' && <Chip tone="info">Website</Chip>}
            </span>
          </button>
          {r.group_id && (onOpenGroup ? <GroupChip id={r.group_id} onOpenGroup={onOpenGroup} /> : <Chip tone="info">Group</Chip>)}
          {canAct && <button type="button" style={btnG} onClick={() => setAsking([r.id])}><Ic n="release" />Release the room</button>}
        </div>))}
      {canAct && rows.length > 1 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={btnG} onClick={() => setPicked(rows.every((r) => picked.includes(r.id)) ? [] : rows.map((r) => r.id))}><Ic n="selectall" />{rows.every((r) => picked.includes(r.id)) ? 'Clear selection' : 'Select all'}</button>
          <button type="button" style={{ ...btnP, opacity: picked.length ? 1 : 0.5 }} disabled={!picked.length} onClick={() => setAsking(picked)}><Ic n="release" />Release selected{picked.length ? ` (${picked.length})` : ''}</button>
        </div>)}
    </div>)
}
