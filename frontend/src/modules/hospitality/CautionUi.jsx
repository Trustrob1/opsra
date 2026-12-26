/**
 * CAUTION-1: the refundable damage deposit on a booking: taking it, the room check, approving damage, and
 * how what is left goes back at check-out.
 */
import { useEffect, useState } from 'react'
import { Printer } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import {
  answerRoomCheck, approveDamage, askRoomCheck, getCautionSlip, getPaymentAccounts, hospError, takeCaution, toKobo, toNaira,
} from '../../services/hospitality.service'
import { paperWidth, printSlipHtml } from '../invoices/printSlip'
import { RefundForm, choice } from './RefundParts'
import { EMPTY_WAY, depositBox, panelNeeded, split, wayBody, wayIssue } from './cautionLogic'
import { money } from './refundMoney'

const note = { margin: 0, color: ds.gray, fontSize: 13.5 }
const row = { display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14.5 }
const amber = { background: '#FEF3C7', color: '#92400E', borderRadius: 999, padding: '4px 10px', fontSize: 12.5, fontWeight: 800, justifySelf: 'start' }
const METHODS = [['cash', 'Cash'], ['bank_transfer', 'Transfer'], ['pos', 'POS']]

export function useAccounts(propertyId) {
  const [accts, setAccts] = useState([])
  useEffect(() => { if (propertyId) getPaymentAccounts(propertyId, true).then(setAccts).catch(() => setAccts([])) }, [propertyId])
  return accts
}

export function PayWay({ value, onChange, accts, id = 'cd' }) {
  const kind = value.method === 'pos' ? 'pos' : value.method === 'bank_transfer' ? 'bank' : null
  const opts = kind ? accts.filter((a) => a.kind === kind) : []
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="group" aria-label="How the caution deposit is paid">
        {METHODS.map(([k, text]) => <button key={k} type="button" aria-pressed={value.method === k} style={{ ...choice(value.method === k), flex: '1 1 90px', minHeight: 44 }} onClick={() => onChange({ ...value, method: k, account: '' })}>{text}</button>)}
      </div>
      {opts.length > 1 && <div><label style={lab} htmlFor={`${id}-a`}>{kind === 'pos' ? 'POS terminal' : 'Bank account'}</label>
        <select id={`${id}-a`} style={inp} value={value.account} onChange={(e) => onChange({ ...value, account: e.target.value })}>
          <option value="">Choose…</option>{opts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>}
      {value.method && value.method !== 'cash' && <div><label style={lab} htmlFor={`${id}-r`}>Reference (optional)</label>
        <input id={`${id}-r`} style={inp} maxLength={200} value={value.reference} onChange={(e) => onChange({ ...value, reference: e.target.value })} /></div>}
    </div>)
}

const blank = () => ({ item: '', amount: '' })

/** The list of damaged things with a price each. */
export function DamageList({ rows, onChange, fixed = false }) {
  const set = (i, k, v) => onChange(rows.map((x, n) => (n === i ? { ...x, [k]: v } : x)))
  const total = rows.reduce((s, x) => s + (toKobo(x.amount) || 0), 0)
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {rows.map((x, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 8 }}>
          <input style={inp} aria-label={`Damaged item ${i + 1}`} placeholder="What is damaged" maxLength={120} readOnly={fixed} value={x.item} onChange={(e) => set(i, 'item', e.target.value)} />
          <input style={inp} aria-label={`Charge for item ${i + 1} in naira`} placeholder="₦" inputMode="decimal" value={x.amount} onChange={(e) => set(i, 'amount', e.target.value.replace(/[^0-9.]/g, ''))} />
        </div>))}
      {!fixed && <button type="button" style={{ border: 0, background: 'none', color: '#2467E3', fontWeight: 700, padding: 0, justifySelf: 'start', cursor: 'pointer', fontFamily: 'inherit' }} onClick={() => onChange([...rows, blank()])}>+ Add another</button>}
      <div style={{ ...row, fontWeight: 800 }}><span>{fixed ? 'Total' : 'Suggested total'}</span><span>{money(total)}</span></div>
    </div>)
}

const toItems = (rows) => rows.map((x) => ({ item: x.item.trim(), amount_kobo: toKobo(x.amount) || 0 }))

/** The answer to a room check, and the manager's decision on it. Used on the booking, on Today and in Housekeeping. */
export function RoomCheckActions({ reservationId, checkStatus, damage, canApprove, onDone }) {
  const [rows, setRows] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async (fn) => {
    setBusy(true); setErr('')
    try { await fn(); setRows(null); onDone() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const agreed = rows || (damage || []).map((x) => ({ item: x.item, amount: String(toNaira(x.amount_kobo)) }))
  const badReport = !rows || rows.some((x) => !x.item.trim() || !(toKobo(x.amount) > 0))
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      {checkStatus === 'damage' ? (canApprove ? (<>
        <b style={{ fontSize: 14 }}>Approve the damage charge</b>
        <DamageList rows={agreed} onChange={setRows} fixed />
        <p style={note}>You can lower an amount or set it to 0.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => run(() => approveDamage(reservationId, toItems(agreed)))}>Approve</button>
          <button type="button" style={disabled(btnG, busy)} disabled={busy} onClick={() => run(() => approveDamage(reservationId, toItems(agreed.map((x) => ({ ...x, amount: '0' })))))}>No charge</button>
        </div></>) : <p style={note}>Damage was reported. Waiting for a manager to approve the charge.</p>)
        : rows ? (<>
          <DamageList rows={rows} onChange={setRows} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnP, busy || badReport)} disabled={busy || badReport} onClick={() => run(() => answerRoomCheck(reservationId, toItems(rows)))}>Send to manager</button>
            <button type="button" style={btnG} onClick={() => setRows(null)}>Back</button>
          </div></>) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnG, busy)} disabled={busy} onClick={() => run(() => answerRoomCheck(reservationId, []))}>No damage</button>
            <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => setRows([blank()])}>Report damage</button>
          </div>)}
    </div>)
}

export async function printCaution(reservationId) {
  printSlipHtml((await getCautionSlip(reservationId, paperWidth())).html)
}

/** The deposit on the booking screen. `dep` is GET .../caution. */
export function DepositPanel({ dep, propertyId, canAct, canManage, inHouse, onChanged }) {
  const accts = useAccounts(propertyId)
  const [way, setWay] = useState(EMPTY_WAY)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const d = dep?.deposit
  if (!panelNeeded(dep)) return null
  const run = async (fn) => {
    setBusy(true); setErr('')
    try { await fn(); onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const why = wayIssue(way, accts)
  return (
    <section id="caution-panel" style={{ ...card, display: 'grid', gap: 10 }} aria-label="Caution deposit">
      <h3 style={{ margin: 0, fontSize: 16, color: ds.dark }}>Caution deposit</h3>
      {err && <div style={errBox} role="alert">{err}</div>}
      {!d ? (<>
        <div style={row}><b>Not paid</b><b style={{ color: '#B45309' }}>{money(dep.due_kobo)}</b></div>
        {canAct && <><PayWay value={way} onChange={setWay} accts={accts} id="dp" />
          <button type="button" style={{ ...disabled(btnP, busy || !!why), minHeight: 46, justifyContent: 'center' }} disabled={busy || !!why}
            onClick={() => run(async () => { await takeCaution(dep.reservation_id, wayBody(way, accts)); try { await printCaution(dep.reservation_id) } catch { /* it can be printed again */ } })}>
            {why ? 'Choose how the guest is paying' : `Take ${money(dep.due_kobo)} deposit`}</button></>}
        {!inHouse && <p style={note}>Check-in opens once it is paid.</p>}
      </>) : (<>
        <div style={row}><span>Paid</span><b>{money(d.received_kobo)}</b></div>
        {d.damage_used_kobo + d.bill_kobo > 0 && <div style={row}><span>Used for damage or the bill</span><b>−{money(d.damage_used_kobo + d.bill_kobo)}</b></div>}
        {d.returned_kobo > 0 && <div style={row}><span>Returned to guest</span><b>{money(d.returned_kobo)}</b></div>}
        {d.status === 'held' && <div style={row}><span>Held for the guest</span><b>{money(d.left_kobo)}</b></div>}
        {d.status === 'to_return' && <span style={amber}>{money(d.left_kobo)} waiting to be sent back (Refunds)</span>}
        {d.status === 'held' && inHouse && canAct && d.check_status === 'none' && (
          <button type="button" style={{ ...disabled(btnG, busy), justifyContent: 'center' }} disabled={busy} onClick={() => run(() => askRoomCheck(dep.reservation_id))}>Ask for a room check</button>)}
        {d.status === 'held' && d.check_status === 'asked' && <span style={amber}>Waiting for room check</span>}
        {d.check_status === 'clean' && <p style={note}>Room checked: no damage.</p>}
        {d.check_status === 'approved' && <p style={note}>{d.damage_kobo > 0 ? `Damage charge approved: ${money(d.damage_kobo)}.` : 'The manager charged nothing for damage.'}</p>}
        {d.status === 'held' && inHouse && canAct && ['asked', 'damage'].includes(d.check_status) && (
          <RoomCheckActions reservationId={dep.reservation_id} checkStatus={d.check_status} damage={d.damage} canApprove={canManage} onDone={onChanged} />)}
        <button type="button" style={{ ...btnG, justifyContent: 'center' }} onClick={() => run(() => printCaution(dep.reservation_id))}><Printer size={15} aria-hidden="true" />Print deposit slip</button>
      </>)}
    </section>)
}

/** Shown inside check-out once the room is checked. value: {use_for_bill, return_method, refund} */
export function CautionSettle({ dep, balanceKobo, value, onChange }) {
  const left = dep?.deposit?.left_kobo || 0
  if (!dep?.deposit || dep.deposit.status !== 'held') return null
  const owed = Math.max(0, balanceKobo || 0)
  const { toBill, back } = split(left, owed, value.use_for_bill)
  return (
    <div style={{ display: 'grid', gap: 10, border: `1px solid ${ds.border}`, borderRadius: 12, padding: '12px 14px' }}>
      <div style={row}><span>Caution deposit held</span><b>{money(left)}</b></div>
      {owed > 0 && left > 0 && (
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14, cursor: 'pointer' }}>
          <input type="checkbox" style={{ width: 20, height: 20, flex: 'none' }} checked={value.use_for_bill} onChange={(e) => onChange({ ...value, use_for_bill: e.target.checked })} />
          <span><b>Guest agrees to pay the unpaid {money(owed)} from the deposit</b><br /><span style={{ color: ds.gray }}>{value.use_for_bill ? `${money(toBill)} comes out of the deposit.` : 'Unticked: the guest pays it another way first.'}</span></span>
        </label>)}
      {left > 0 && <>
        <div style={{ ...row, fontWeight: 800, fontSize: 16 }}><span>Return to guest</span><span>{money(back)}</span></div>
        {back > 0 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[['cash', 'Cash given at the desk'], ['refund', 'Send refund request']].map(([k, text]) => <button key={k} type="button" aria-pressed={value.return_method === k} style={choice(value.return_method === k)} onClick={() => onChange({ ...value, return_method: k })}>{text}</button>)}
        </div>}
        {back > 0 && value.return_method === 'refund' && <RefundForm value={value.refund} onChange={(refund) => onChange({ ...value, refund })} />}
      </>}
    </div>)
}

/** CAUTION-2: under the statement, apart from the balance. */
export function CautionNote({ dep }) {
  const d = dep?.deposit
  const box = depositBox(dep, money)
  if (!box) return null
  const lines = !d ? ['Not part of the balance above.']
    : d.status === 'held' ? ['Refundable. Not part of the balance above, and cannot be spent on food or drinks.']
      : [`Paid ${money(d.received_kobo)}.`, d.status === 'to_return' ? `${money(d.left_kobo)} is waiting to be sent back.` : box.note]
  const title = !d ? 'Caution deposit not paid' : d.status === 'held' ? 'Caution deposit held' : d.status === 'to_return' ? 'Caution deposit to return' : 'Caution deposit (finished)'
  const [bg, fg] = box.tone === 'done' ? ['#F6F8FC', ds.dark] : ['#FEF3C7', '#92400E']
  return (
    <div style={{ margin: '0 12px 12px', background: bg, color: fg, borderRadius: 12, padding: '12px 14px', display: 'grid', gap: 4 }}>
      <div style={{ ...row, fontWeight: 800 }}><span>{title}</span><span>{money(d && box.tone === 'done' ? d.received_kobo : box.kobo)}</span></div>
      {lines.map((t) => <span key={t} style={{ fontSize: 13 }}>{t}</span>)}
    </div>)
}
