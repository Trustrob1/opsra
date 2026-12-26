/** LONG-STAY-1: on the booking. Waiting for approval, or how far the money reaches and what to do next. */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, errBox, nairaShort } from '../inventory/stockUi'
import { approveLongStay, declineLongStay, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import Ic from './BtnIcon'
import { daysWord, PAYS } from './longStayLogic'

const money = (kobo) => nairaShort(toNaira(kobo))

function Stat({ label, value }) {
  return <div style={{ flex: '1 1 110px', minWidth: 0 }}><div style={{ fontSize: 12.5, color: ds.gray }}>{label}</div><div style={{ fontSize: 19, fontWeight: 800, color: ds.dark }}>{value}</div></div>
}

export default function LongStayPanel({ r, info, canAct, canManage, onChanged, onPay, onCharge, onLeaving }) {
  const [free, setFree] = useState(null)
  const [reason, setReason] = useState('')
  const [declining, setDeclining] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  if (!info?.long_stay) return null
  const t = info.terms
  const waiting = t.approval === 'waiting' && ['confirmed', 'held'].includes(r.status)
  const run = async (fn) => {
    setBusy(true); setErr('')
    try { const x = await fn(); setNote(x?.note || ''); onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const errors = err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>

  if (waiting) {
    const value = free ?? String(t.free_nights ?? 0)
    return (
      <section style={{ ...card, border: '1.5px solid #E5C27A', background: '#FFFBF0', display: 'grid', gap: 12 }} aria-label="Long stay approval">
        <div><h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>{canManage ? 'Approve this long stay?' : 'Waiting for a manager'}</h2>
          <p style={{ margin: '4px 0 0', color: ds.gray, fontSize: 14 }}>No end date from {niceDay(r.check_in)}. {money(t.rate_kobo)} a night. Usually pays: {(PAYS.find((p) => p[0] === t.pays) || PAYS[2])[1].toLowerCase()}. Paid so far: {money(info.paid_kobo)}.</p></div>
        {canManage && <>
          <p style={{ margin: 0, fontSize: 14, color: ds.dark }}>Room {r.unit_number} can’t be booked by anyone else until a leaving date is set.</p>
          <div style={{ maxWidth: 260 }}><label style={lab} htmlFor="ls-free">Free nights for every {t.free_every} paid</label>
            <input id="ls-free" style={inp} inputMode="numeric" value={value} onChange={(e) => setFree(e.target.value.replace(/[^0-9]/g, ''))} /></div>
          {errors}
          {declining ? <>
            <div><label style={lab} htmlFor="ls-why">Why is it declined?</label><input id="ls-why" style={inp} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={disabled(btnDanger, busy || reason.trim().length < 3)} disabled={busy || reason.trim().length < 3} onClick={() => run(() => declineLongStay(r.id, reason.trim()))}><Ic n="cancel" />Decline and free the room</button>
              <button type="button" style={btnG} onClick={() => setDeclining(false)}><Ic n="back" />Back</button>
            </div>
          </> : <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => run(() => approveLongStay(r.id, { free_nights: Number(value) || 0 }))}><Ic n="ok" />{r.check_in <= new Date().toLocaleDateString('en-CA') ? 'Approve and check in' : 'Approve'}</button>
            <button type="button" style={btnG} onClick={() => setDeclining(true)}>Decline</button>
          </div>}
        </>}
      </section>)
  }
  if (!info.open || !['confirmed', 'checked_in'].includes(r.status)) return null

  const behind = info.days_left < 0 || info.owed_kobo > 0
  const soon = !behind && info.days_left <= (info.rules?.warn_days ?? 5)
  const [bg, line, fg] = behind ? ['#FCEEEC', '#F3C4BE', '#9B1C1C'] : soon ? ['#FFF4DC', '#E5C27A', '#7A5300'] : ['#E8F6EE', '#C4E6D2', '#136B3A']
  return (
    <section style={{ ...card, display: 'grid', gap: 12 }} aria-label="Long stay">
      <div role="status" style={{ background: bg, border: `1px solid ${line}`, color: fg, borderRadius: 12, padding: '10px 14px', display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <strong style={{ fontSize: 17 }}>Paid up to {niceDay(info.paid_up_to)}</strong>
        <b>{behind ? `${info.nights_behind ? `${info.nights_behind} night${info.nights_behind === 1 ? '' : 's'} behind, ` : ''}${money(info.owed_kobo)} owed` : daysWord(info.days_left)}</b>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        <Stat label="Nights so far" value={r.status === 'checked_in' ? info.nights_charged : 0} />
        <Stat label="Money paid" value={money(info.paid_kobo)} />
        <Stat label="Used" value={money(info.used_kobo)} />
        <Stat label="Unused" value={money(info.unused_kobo)} />
        <Stat label="Free nights given" value={info.free_given} />
      </div>
      {note && <div role="status" style={{ color: '#7A5300', fontSize: 14 }}>{note}</div>}
      {canAct && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={{ ...btnP, minHeight: 44 }} onClick={onPay}><Ic n="pay" />Take payment</button>
        <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={onCharge}><Ic n="add" />Add extra to room bill</button>
        <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={onLeaving}><Ic n="dates" />Set leaving date</button>
      </div>}
    </section>)
}
