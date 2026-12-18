/**
 * frontend/src/modules/hospitality/ReservedRooms.jsx
 * BOOKING-FLOW-2e / HOSP-BANK-1 — Bookings > "Reserved rooms": every room blocked for a guest who has not checked in, room first, in groups by what needs doing:
 * Needs you now (overdue, or a guest says they paid by transfer), On hold (waiting for payment), Balance due, Paid in full.
 * Confirm or reject a guest's bank transfer here. Release one or several rooms; a reason is always needed. Nothing is released by itself.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnG, btnP, errBox, nairaShort } from '../inventory/stockUi'
import { getReservedRooms, releaseReservedRooms, confirmBankPayment, rejectBankPayment, getBankProof, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import { pill } from './tabPill'
import { ReasonBox } from './GroupSend'
import { Chip, GroupChip } from './TodayRow'
import Ic from './BtnIcon'
import SelectBar from './SelectBar'

const GROUPS = [['needs', 'Needs you now'], ['hold', 'On hold'], ['balance', 'Balance due'], ['paid', 'Paid in full']]
const FILTERS = [['all', 'All'], ...GROUPS]
const PRESETS = ['Guest cancelled', 'Guest did not arrive', 'Could not reach the guest', 'Booked by mistake']
const REJECT_PRESETS = ['No credit seen in the account', 'Amount is less than required', 'Paid into a different account']
const when = (v) => new Date(v).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const nights = (r) => Math.max(1, Math.round((new Date(`${r.check_out}T00:00:00`) - new Date(`${r.check_in}T00:00:00`)) / 86400000))

// which group a room sits in
const groupOf = (r) => (r.needs_action || r.state === 'overdue' ? 'needs' : r.state === 'waiting' ? 'hold' : r.state === 'unpaid' ? 'balance' : 'paid')

function StateChip({ r }) {
  if (r.needs_action) return <Chip tone="warn">Guest says paid by transfer</Chip>
  if (r.state === 'overdue') return <Chip tone="bad">{r.arrive_by && !r.days_late ? `Was due by ${new Date(r.arrive_by).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : r.days_late === 1 ? 'Overdue: was due yesterday' : `Overdue: was due ${niceDay(r.check_in)}`}</Chip>
  if (r.state === 'waiting') return <Chip tone="warn">{r.payment_method === 'bank_transfer' ? 'Waiting for transfer' : 'Waiting for payment'}{r.hold_until ? ` · until ${when(r.hold_until)}` : ''}</Chip>
  if (r.state === 'unpaid') return <Chip tone="bad">Owes {nairaShort(toNaira(r.balance_kobo))}</Chip>
  return <Chip tone="ok">Paid in full</Chip>
}

const tile = (label, value, tone) => (
  <div key={label} style={{ ...card, flex: '1 1 130px', minWidth: 120, padding: '12px 14px' }}>
    <div style={{ color: ds.gray, fontSize: 12.5 }}>{label}</div>
    <div style={{ color: tone || ds.dark, fontWeight: 800, fontSize: 22, marginTop: 2 }}>{value}</div>
  </div>
)

export default function ReservedRooms({ property, canAct, refreshKey, onOpen, onOpenGroup, onChanged }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [view, setView] = useState('all')
  const [picked, setPicked] = useState([])
  const [asking, setAsking] = useState(null)
  const [rejecting, setRejecting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  const load = useCallback(() => getReservedRooms(property.id).then((x) => { setData(x); setErr('') }).catch((e) => setErr(hospError(e))), [property.id])
  useEffect(() => { load() }, [load, refreshKey])

  if (err) return <div style={errBox} role="alert">{err}</div>
  if (!data) return <div style={{ color: ds.gray }}><Loading list /></div>
  const all = data.rows || []
  const c = { all: all.length, needs: 0, hold: 0, balance: 0, paid: 0 }
  all.forEach((r) => { c[groupOf(r)] += 1 })
  const rows = all.filter((r) => view === 'all' || groupOf(r) === view)
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const changed = () => { if (onChanged) onChanged() }

  const release = async (reason) => {
    setBusy(true)
    try {
      const out = await releaseReservedRooms(property.id, asking, reason)
      const n = (out.released || []).length
      const bad = (out.errors || []).length
      setNote(`${n === 1 ? '1 room' : `${n} rooms`} released${bad ? `. ${bad} could not be released, so they are still listed` : ''}.`)
      setData(out); setAsking(null); setPicked([]); changed()
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const confirm = async (r) => {
    setBusy(true); setNote('')
    try { await confirmBankPayment(r.payment_id); setNote(`${r.guest_name}'s booking is confirmed and the payment is on the bill.`); await load(); changed() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const reject = async (reason) => {
    setBusy(true)
    try { await rejectBankPayment(rejecting.payment_id, reason); setNote(`The room for ${rejecting.guest_name} was released and the guest was told.`); setRejecting(null); await load(); changed() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const receipt = async (r) => {
    try { const x = await getBankProof(r.payment_id); window.open(x.url, '_blank', 'noopener') } catch (e) { setErr(hospError(e)) }
  }
  const askRows = asking ? all.filter((r) => asking.includes(r.id)) : []
  const paidRows = askRows.filter((r) => Number(r.paid_kobo) > 0)

  const row = (r) => (
    <div key={r.id} style={{ ...card, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 0 }}>
      {canAct && <input type="checkbox" aria-label={`Select ${r.guest_name}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} style={{ width: 22, height: 22 }} />}
      <button type="button" onClick={() => onOpen(r.id)} aria-label={`Open booking for ${r.guest_name}`} style={{ flex: '1 1 240px', minWidth: 0, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: ds.fontDm, minHeight: 44 }}>
        <span style={{ display: 'block', color: ds.dark, fontWeight: 800, fontSize: 17 }}>{r.unit_number ? `Room ${r.unit_number}` : r.type_name || 'Room'}</span>
        <span style={{ display: 'block', color: ds.gray, fontSize: 13.5, marginTop: 1 }}>{r.unit_number && r.type_name ? `${r.type_name} · ` : ''}{niceDay(r.check_in)} to {niceDay(r.check_out)} · {nights(r)} night{nights(r) === 1 ? '' : 's'}</span>
        <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', color: ds.dark, fontSize: 14, marginTop: 4 }}>
          <span style={{ fontWeight: 600 }}>{r.guest_name}</span>
          <StateChip r={r} />
          {Number(r.paid_kobo) > 0 && r.state !== 'paid' && <Chip tone="ok">Paid {nairaShort(toNaira(r.paid_kobo))}</Chip>}
          {r.source === 'online' && <Chip tone="info">Website</Chip>}
        </span>
      </button>
      {r.group_id && (onOpenGroup ? <GroupChip id={r.group_id} onOpenGroup={onOpenGroup} /> : <Chip tone="info">Group</Chip>)}
      {r.needs_action && canAct && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {r.has_proof && <button type="button" style={btnG} onClick={() => receipt(r)}>See receipt</button>}
          <button type="button" disabled={busy} style={btnP} onClick={() => confirm(r)}>Confirm {nairaShort(toNaira(r.payment_kobo))}</button>
          <button type="button" disabled={busy} style={btnG} onClick={() => setRejecting(r)}>Not received</button>
        </div>)}
      {canAct && <button type="button" style={btnG} onClick={() => setAsking([r.id])}><Ic n="release" />Release the room</button>}
    </div>
  )

  const sections = view === 'all' ? GROUPS : GROUPS.filter(([k]) => k === view)

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ color: ds.gray, fontSize: 14 }}>Every room blocked for a guest who has not checked in yet. A reserved room cannot be booked by anyone else until you release it.</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {tile('Rooms reserved', c.all)}
        {tile('Need you now', c.needs, c.needs ? '#B42318' : undefined)}
        {tile('On hold', c.hold)}
        {tile('Still owed', nairaShort(toNaira(data.owed_kobo || 0)))}
      </div>
      <div role="group" aria-label="Show" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {FILTERS.map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} style={pill(view === k)} onClick={() => { setView(k); setPicked([]) }}>{l} · {c[k] || 0}</button>)}
      </div>
      {note && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>{note}</div>}
      {data.truncated && <div role="status" style={{ color: ds.gray, fontSize: 13.5 }}>Showing the 200 nearest arrivals. Use All or the Rooms calendar for later dates.</div>}
      {rejecting && (
        <ReasonBox title={`Release the room for ${rejecting.guest_name}?`}
          text={<span style={{ color: ds.dark, fontSize: 14.5 }}>Use this only if the money is not in your bank. The room is freed and the guest gets an email saying the transfer was not confirmed.</span>}
          presets={REJECT_PRESETS} confirm="Release the room" keepLabel="Keep waiting" busy={busy} onConfirm={reject} onCancel={() => setRejecting(null)} />)}
      {asking && (
        <ReasonBox title={askRows.length === 1 ? `Release the room for ${askRows[0].guest_name}?` : `Release ${askRows.length} rooms?`}
          text={<span style={{ color: ds.dark, fontSize: 14.5 }}>Rooms for guests who were due are marked no-show. Rooms for later dates are cancelled. Either way the room is free to book again.{paidRows.length > 0 ? ` Money already paid stays on the bill (${paidRows.map((r) => `${r.guest_name}: ${nairaShort(toNaira(r.paid_kobo))}`).join(', ')}).` : ''}</span>}
          presets={PRESETS} confirm={askRows.length === 1 ? 'Release the room' : `Release ${askRows.length} rooms`} keepLabel="Keep them" busy={busy}
          onConfirm={release} onCancel={() => setAsking(null)} />)}
      {canAct && <SelectBar ids={rows.map((r) => r.id)} picked={picked} setPicked={setPicked} onRelease={() => setAsking(picked)} />}
      {rows.length === 0 && <div style={{ background: '#EEF0F4', borderRadius: 10, padding: '14px 18px', color: '#3B4254', fontSize: 15 }}>{view === 'all' ? 'No rooms are reserved right now.' : 'No rooms in this group.'}</div>}
      {sections.map(([k, label]) => {
        const list = rows.filter((r) => groupOf(r) === k)
        if (!list.length) return null
        return (
          <section key={k} aria-label={label} style={{ display: 'grid', gap: 8 }}>
            {view === 'all' && <h3 style={{ margin: '6px 0 0', fontSize: 13, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: k === 'needs' ? '#B42318' : ds.gray }}>{label} · {list.length}</h3>}
            {list.map(row)}
          </section>)
      })}
    </div>)
}
