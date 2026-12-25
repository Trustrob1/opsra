/**
 * frontend/src/modules/hospitality/BookingGroupPanel.jsx
 * BOOKING-FLOW-1 (stage C) — a group booking: the rooms with each room's bill, the group total, one payment for all
 * the rooms, and a request for a group discount. Slides in from the right like a single booking.
 * BOOKING-FLOW-2: when each guest pays their own room it also shows who has paid, the hold deadline, sends each guest their
 * payment details (WhatsApp, SMS or email opens with the message typed), extends the hold, and releases the rooms nobody paid for.
 */
import { isOverdue, statusText, OVERDUE_LOOK } from './overdue'   // OVERDUE-1
import Loading from '../../components/Loading'
import { useCallback, useEffect, useRef, useState } from 'react'
import { autoPrint } from '../invoices/printSlip'   // PRINT-AUTO-1
import { X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getBookingGroup, payBookingGroup, askGroupDiscount, getPaymentAccounts, getPaymentRequests, markPaymentDetailsSent, extendGroupHold, releaseUnpaidRooms,
  hospError, toKobo, toNaira, niceDay,
} from '../../services/hospitality.service'
import { sendLink, bestVia, VIA } from './payLinks'
import ViaIcon from './ViaIcon'
import { SendDraft, ReasonBox } from './GroupSend'
import GroupManage from './GroupManage'
import Ic from './BtnIcon'

const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD'], ['other', 'Other']]
const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show' }
const money = (k) => nairaShort(toNaira(k))
const cleanAmt = (v) => String(v).replace(/[^0-9.]/g, '')

export default function BookingGroupPanel({ groupId, propertyId, canAct, onClose, onChanged, onOpenBooking, intent = '' }) {
  const [g, setG] = useState(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('')    // '' | pay | discount
  const [f, setF] = useState({ amount: '', method: '', account: '', reference: '', percent: '', reason: '' })
  const [accts, setAccts] = useState([])
  const [pr, setPr] = useState(null)                 // BOOKING-FLOW-2: payment details per room (when each guest pays their own)
  const [confirmRelease, setConfirmRelease] = useState(false)
  const [draft, setDraft] = useState(null)               // { row, via, step }: the message the front desk is about to open in WhatsApp, SMS or email
  const [queue, setQueue] = useState([])                // rows still to be reminded after this one (the Remind everyone button)
  const [total, setTotal] = useState(0)
  const [asked, setAsked] = useState(null)               // { row, via }: the message app was opened; waiting for the front desk to say it was sent
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))

  const load = useCallback(() => {
    getBookingGroup(groupId).then((x) => {
      setG(x)
      if (x.hold?.mode === 'guests') getPaymentRequests(groupId).then(setPr).catch(() => setPr(null))
    }).catch((e) => setErr(hospError(e)))
  }, [groupId])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (propertyId) getPaymentAccounts(propertyId, true).then(setAccts).catch(() => setAccts([])) }, [propertyId])

  const kind = f.method === 'pos' ? 'pos' : f.method === 'bank_transfer' ? 'bank' : null
  const opts = kind ? accts.filter((a) => a.kind === kind) : []
  const acctId = opts.length === 1 ? opts[0].id : f.account
  const amountKobo = toKobo(f.amount)
  const owed = g ? g.totals.balance_kobo : 0
  const payWhy = amountKobo < 1 ? 'Enter the amount the guest is paying.' : amountKobo > owed ? 'That is more than the group owes.' : !f.method ? 'Choose how they paid.' : (opts.length && !acctId) ? 'Choose the bank account or POS terminal.' : ''
  const pct = Number(f.percent)
  const roomTotal = g ? g.reservations.filter((r) => ['confirmed', 'held', 'checked_in'].includes(r.status)).reduce((s, r) => s + (r.folio?.room_kobo || 0), 0) : 0
  const discWhy = !(pct > 0 && pct <= 100) ? 'Enter a percentage between 1 and 100.' : f.reason.trim().length < 3 ? 'Say what the discount is for.' : ''

  const leftText = (sec) => (sec == null ? '' : sec >= 7200 ? `${Math.floor(sec / 3600)}h left` : sec >= 60 ? `${Math.floor(sec / 60)} min left` : 'less than a minute left')
  const whenText = (iso) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const canSend = (row) => !!bestVia(pr?.send_via, row)
  const openDraft = (row, rest = [], n = 1) => {
    const via = bestVia(pr.send_via, row)
    if (!via) { setErr('There is no phone or email for this guest. Open their booking to add one.'); return }
    setErr(''); setOk(''); setAsked(null); setQueue(rest); setTotal(n)
    setDraft({ row, via })
  }
  const sendTo = (row) => openDraft(row)
  const nextInQueue = () => {                                    // after one guest in a "remind everyone" run: the next one, or done
    setAsked(null); setDraft(null)
    if (queue.length) { const [row, ...rest] = queue; setQueue(rest); setDraft({ row, via: bestVia(pr.send_via, row) }) } else setTotal(0)
  }
  const remindAll = () => {
    const rows = pr.rooms.filter((r) => (r.state === 'unpaid' || r.state === 'part') && canSend(r))
    const skipped = pr.rooms.filter((r) => (r.state === 'unpaid' || r.state === 'part') && !canSend(r)).length
    if (!rows.length) { setErr('None of the guests who still owe have a phone or email.'); return }
    openDraft(rows[0], rows.slice(1), rows.length)
    if (skipped) setOk(`${skipped} guest${skipped === 1 ? ' has' : 's have'} no phone or email and will be skipped.`)
  }
  const opened = (via, text) => {                                // the front desk presses send in that app
    const { row } = draft
    window.open(sendLink(via, { ...row, message: text }), '_blank', 'noopener')
    setDraft(null); setAsked({ row, via })                       // marked as sent only when they say so
  }
  // BOOKING-FLOW-2g: a button on a group card opens the group already at that step (remind, release or take payment)
  const didIntent = useRef(false)
  useEffect(() => {
    if (!intent || didIntent.current || !g || !canAct) return
    if (intent === 'remind' && g.hold?.mode === 'guests' && !pr) return
    didIntent.current = true
    if (intent === 'remind' && pr) remindAll()
    else if (intent === 'release') setConfirmRelease(true)
    else if (intent === 'pay' && g.totals.balance_kobo > 0) { setMode('pay'); set('amount', String(toNaira(g.totals.deposit_outstanding_kobo || g.totals.balance_kobo))) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent, g, pr, canAct])
  const confirmSent = async () => {
    const { row, via } = asked
    try { await markPaymentDetailsSent(row.reservation_id, via); setOk(`Marked as sent to ${row.guest_name}.`); load() } catch (e) { setErr(hospError(e)) }
    nextInQueue()
  }

  const go = async (fn, done) => {
    setBusy(true); setErr(''); setOk('')
    try { await fn(); setMode(''); setF((x) => ({ ...x, amount: '', method: '', account: '', reference: '', percent: '', reason: '' })); setOk(done); load(); onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Group booking" style={{ position: 'fixed', inset: 0, background: 'rgba(15,27,45,.45)', zIndex: 61, display: 'flex', justifyContent: 'flex-end' }} onClick={onClose}>
      <div style={{ width: 'min(520px, 100%)', background: '#F7F8FA', height: '100%', overflowY: 'auto', padding: 20, boxSizing: 'border-box' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{g ? g.group.name : 'Group booking'}</h2>
          <button type="button" style={{ ...btnG, minWidth: 42, padding: 0 }} aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        {err && <div style={errBox} role="alert">{err}</div>}
        {ok && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 10, padding: '10px 14px', marginBottom: 12, fontSize: 14.5 }}>{ok}</div>}
        {!g && !err && <div style={{ color: ds.gray }}><Loading icon="hotel" text="Getting this booking…" /></div>}
        {g && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={card}>
              <div style={{ color: ds.gray, fontSize: 14 }}>{g.reservations.length} rooms{g.group.lead_name ? ` · booked by ${g.group.lead_name}` : ''}{g.group.lead_phone ? ` · ${g.group.lead_phone}` : ''}</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, color: ds.dark }}><span>Total</span><strong>{money(g.totals.charges_kobo)}</strong></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: ds.dark }}><span>Paid</span><strong>{money(g.totals.paid_kobo)}</strong></div>
              <div style={g.totals.balance_kobo > 0 ? { display: 'flex', justifyContent: 'space-between', color: '#9B1C1C', background: '#FBE4E4', borderRadius: 8, padding: '6px 10px', fontSize: 17 } : { display: 'flex', justifyContent: 'space-between', color: ds.dark, fontSize: 17 }}><span>Still to pay</span><strong>{money(g.totals.balance_kobo)}</strong></div>
              {canAct && !mode && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                  {owed > 0 && <button type="button" style={btnP} onClick={() => { setMode('pay'); set('amount', String(toNaira(g.totals.deposit_outstanding_kobo || owed))); setErr(''); setOk('') }}><Ic n="pay" />Take payment for all rooms</button>}
                  <button type="button" style={btnG} onClick={() => { setMode('discount'); setErr(''); setOk('') }}><Ic n="discount" />Ask for a group discount</button>
                </div>)}
            </div>

            {pr && g.hold?.mode === 'guests' && (
              <div style={{ ...card, display: 'grid', gap: 10, borderColor: pr.hold.expired ? '#E5C27A' : undefined, background: pr.hold.expired ? '#FFFBF2' : undefined }} aria-label="Who has paid">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ color: ds.dark, fontSize: 16, flex: 1 }}>Who has paid</strong>
                  <span style={{ fontSize: 13, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: pr.hold.expired ? '#FFF1D6' : '#E8EEFD', color: pr.hold.expired ? '#8A5A00' : ds.tealDark }}>
                    {pr.hold.expired ? `The hold ended ${whenText(pr.hold.until)}` : `Pay by ${whenText(pr.hold.until)} · ${leftText(pr.hold.seconds_left)}`}</span>
                </div>
                <div style={{ height: 10, borderRadius: 5, background: '#E3E7EE', overflow: 'hidden' }} aria-hidden="true">
                  <div style={{ width: `${pr.totals.paid_kobo + pr.totals.owed_kobo > 0 ? Math.round(100 * pr.totals.paid_kobo / (pr.totals.paid_kobo + pr.totals.owed_kobo)) : 0}%`, height: '100%', background: '#136B3A' }} /></div>
                <div style={{ color: ds.gray, fontSize: 14 }}>{pr.totals.rooms_paid} of {pr.totals.rooms} rooms paid · <b style={{ color: pr.totals.owed_kobo > 0 ? '#9B1C1C' : ds.gray }}>{money(pr.totals.owed_kobo)} still owed</b></div>
                {pr.hold.expired && pr.totals.owed_kobo > 0 && <div style={{ color: '#9B1C1C', fontSize: 14.5 }}>Nothing is released automatically. A room with a payment recorded is never released.</div>}
                {pr.rooms.map((r) => (
                  <div key={r.reservation_id} style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 10, display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: ds.dark }}>
                      <strong>Room {r.unit_number} · {r.guest_name}</strong><strong style={{ color: (r.state === 'unpaid' || r.state === 'part') && r.owed_kobo > 0 ? '#9B1C1C' : undefined }}>{money(r.state === 'paid' ? r.paid_kobo : r.owed_kobo)}</strong></div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, padding: '3px 9px', borderRadius: 999,
                        background: r.state === 'paid' ? '#DDF3E6' : r.state === 'released' ? '#EEF0F4' : '#FBE4E4', color: r.state === 'paid' ? '#136B3A' : r.state === 'released' ? '#3B4254' : '#9B1C1C' }}>
                        {{ paid: 'Paid in full', part: 'Part paid', unpaid: r.sent_at ? 'Waiting' : 'Not sent', released: 'Released' }[r.state]}</span>
                      <span style={{ color: ds.gray, fontSize: 13.5, flex: 1 }}>{r.sent_at ? `Sent by ${(VIA.find(([k]) => k === r.sent_via) || [])[1] || ''} ${whenText(r.sent_at)}` : (r.phone || r.email || 'No contact yet')}</span>
                      {canAct && (r.state === 'unpaid' || r.state === 'part') && <button type="button" style={{ ...btnG, minHeight: 38, fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => sendTo(r)}><ViaIcon via={bestVia(pr.send_via, r)} />{r.sent_at ? 'Send again' : 'Send details'}</button>}
                      {canAct && (r.state === 'unpaid' || r.state === 'part') && <button type="button" style={{ ...btnP, minHeight: 38, fontSize: 14 }} onClick={() => onOpenBooking(r.reservation_id)}><Ic n="pay" />Record payment</button>}
                    </div>
                  </div>))}
                {draft && <SendDraft key={draft.row.reservation_id} row={draft.row} via={draft.via} step={total > 1 ? { i: total - queue.length, n: total } : null} onOpen={opened} onSkip={nextInQueue} />}
                {asked && (
                  <div role="alert" style={{ padding: '10px 12px', borderRadius: 10, background: '#F2F5FD', border: '1px solid #C9D6F7', display: 'grid', gap: 8 }}>
                    <div><strong>Did you press send to {asked.row.guest_name}?</strong> <span style={{ color: ds.gray }}>We opened {(VIA.find(([k]) => k === asked.via) || [])[1]} with the message ready. Mark it as sent only after you pressed send there.</span></div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button type="button" style={btnP} onClick={confirmSent}><Ic n="ok" />Yes, I sent it</button>
                      <button type="button" style={btnG} onClick={nextInQueue}><Ic n="back" />Not yet</button>
                    </div>
                  </div>)}
                {canAct && pr.totals.owed_kobo > 0 && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
                    <button type="button" style={disabled(btnG, busy)} disabled={busy} onClick={() => go(() => extendGroupHold(groupId, 24), 'The hold is extended by 24 hours.')}><Ic n="hold" />Extend the hold by 24 hours</button>
                    {pr.rooms.some((r) => (r.state === 'unpaid' || r.state === 'part') && canSend(r)) && <button type="button" style={btnG} onClick={remindAll}><Ic n="remind" />Remind everyone who owes</button>}
                    {!confirmRelease && <button type="button" style={btnG} onClick={() => setConfirmRelease(true)}><Ic n="release" />Release the unpaid rooms</button>}
                  </div>)}
                {confirmRelease && (() => {
                  const rel = pr.rooms.filter((x) => x.state === 'unpaid' && !(x.paid_kobo > 0)); const keep = pr.rooms.filter((x) => !rel.includes(x) && x.state !== 'released'); const nm = (x) => `room ${x.unit_number} (${x.guest_name})`
                  return (
                    <ReasonBox title="Release the unpaid rooms?" busy={busy} presets={['Not paid before the hold ended', 'Guests cancelled', 'Booked by mistake']} confirm="Yes, release these rooms"
                      text={<div style={{ fontSize: 14, color: ds.dark }}><div><strong>Will be released:</strong> {rel.length ? rel.map(nm).join(', ') : 'none'}.</div><div style={{ color: ds.gray }}><strong>Will be kept:</strong> {keep.length ? keep.map(nm).join(', ') : 'none'}. A room with any payment is never released.</div></div>}
                      onConfirm={(reason) => { setConfirmRelease(false); go(() => releaseUnpaidRooms(groupId, reason), 'The unpaid rooms are released. Rooms with a payment were kept.') }} onCancel={() => setConfirmRelease(false)} />)
                })()}
              </div>)}

            {mode === 'pay' && (
              <div style={{ ...card, display: 'grid', gap: 10 }}>
                <div><label style={lab} htmlFor="gp-a">Amount (₦)</label><input id="gp-a" style={inp} inputMode="decimal" value={f.amount} onChange={(e) => set('amount', cleanAmt(e.target.value))} /></div>
                <div><label style={lab} htmlFor="gp-m">How they paid</label><select id="gp-m" style={inp} value={f.method} onChange={(e) => { set('method', e.target.value); set('account', '') }}><option value="">Choose…</option>{METHODS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
                {opts.length > 1 && <div><label style={lab} htmlFor="gp-c">{kind === 'pos' ? 'Which POS terminal' : 'Which bank account'}</label>
                  <select id="gp-c" style={inp} value={f.account} onChange={(e) => set('account', e.target.value)}><option value="">Choose…</option>{opts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>}
                <div><label style={lab} htmlFor="gp-r">Reference (optional)</label><input id="gp-r" style={inp} maxLength={200} value={f.reference} onChange={(e) => set('reference', e.target.value)} /></div>
                <p style={{ margin: 0, color: ds.gray, fontSize: 13.5 }}>One payment, shared across the rooms in proportion to what each one still owes.</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" style={disabled(btnP, busy || !!payWhy)} disabled={busy || !!payWhy}
                    onClick={() => go(async () => { const got = await payBookingGroup(groupId, { amount_kobo: amountKobo, method: f.method, reference: f.reference.trim() || null, payment_account_id: acctId || null }); autoPrint((got?.receipts || []).map((x) => x.id)) }, `Payment of ${money(amountKobo)} taken for all rooms.`)}>Take {amountKobo > 0 ? money(amountKobo) : 'payment'}</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Back</button>
                </div>
                {payWhy && <p role="status" style={{ margin: 0, fontSize: 13.5, color: ds.gray }}>{payWhy}</p>}
              </div>)}

            {mode === 'discount' && (
              <div style={{ ...card, display: 'grid', gap: 10 }}>
                <div><label style={lab} htmlFor="gd-p">Percent off the room prices</label><input id="gd-p" style={{ ...inp, maxWidth: 140 }} inputMode="decimal" value={f.percent} onChange={(e) => set('percent', cleanAmt(e.target.value))} /></div>
                <div><label style={lab} htmlFor="gd-r">What for</label><input id="gd-r" style={inp} maxLength={200} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></div>
                {pct > 0 && pct <= 100 && <p style={{ margin: 0, color: ds.gray, fontSize: 13.5 }}>That is about {money(Math.round(roomTotal * pct / 100))} off, shared across the rooms. A manager approves it first.</p>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" style={disabled(btnP, busy || !!discWhy)} disabled={busy || !!discWhy}
                    onClick={() => go(() => askGroupDiscount(groupId, { percent: pct, reason: f.reason.trim() }), 'Sent to a manager. It goes on the bills once they approve.')}><Ic n="approve" />Ask a manager</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Back</button>
                </div>
                {discWhy && <p role="status" style={{ margin: 0, fontSize: 13.5, color: ds.gray }}>{discWhy}</p>}
              </div>)}

            <div style={{ display: 'grid', gap: 8 }}>
              {g.reservations.map((r) => (
                <button key={r.id} type="button" onClick={() => onOpenBooking(r.id)} aria-label={`Open room ${r.unit_number}, ${r.guest_name}`}
                  style={{ ...card, textAlign: 'left', cursor: 'pointer', font: 'inherit', display: 'grid', gap: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: ds.dark }}>
                    <strong>Room {r.unit_number} · {r.guest_name}</strong><span style={{ color: isOverdue(r) ? OVERDUE_LOOK[1] : ds.gray, fontSize: 13.5 }}>{statusText(r, STATUS[r.status] || r.status)}</span></span>
                  <span style={{ color: ds.gray, fontSize: 14 }}>{r.type_name} · {niceDay(r.check_in)} to {niceDay(r.check_out)} · {r.adults} adult{r.adults === 1 ? '' : 's'}{r.children ? `, ${r.children} child${r.children === 1 ? '' : 'ren'}` : ''}</span>
                  {r.folio && <span style={{ color: ds.dark, fontSize: 14 }}>Bill {money(r.folio.charges_kobo)}{r.folio.discounts_kobo > 0 ? ` (after ${money(r.folio.discounts_kobo)} discount)` : ''} · {r.folio.balance_kobo > 0 ? <b style={{ color: '#9B1C1C' }}>{money(r.folio.balance_kobo)} due</b> : 'paid'}</span>}
                </button>))}
            </div>
            {canAct && !mode && <GroupManage g={g} groupId={groupId} propertyId={propertyId} onError={setErr} onDone={(msg) => { setOk(msg); load(); onChanged() }} />}
          </div>)}
      </div>
    </div>
  )
}
