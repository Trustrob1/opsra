/**
 * frontend/src/modules/hospitality/BookingSaved.jsx
 * BOOKING-FLOW-1 — the "Booking saved" screen after the New booking flow. Says what happened (booking, payment, discount,
 * check-in), and offers the next steps: take payment, open the booking or group, or start another booking.
 * BOOKING-FLOW-2: when each guest pays their own room the rooms are held; this screen says until when and leads to sending the details.
 */
import { useEffect } from 'react'
import { CheckCircle2, AlertTriangle, Clock, Printer } from 'lucide-react'
import { autoPrint, printSlip } from '../invoices/printSlip'   // PRINT-AUTO-1
import AutoPrintSwitch from '../invoices/AutoPrintSwitch'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, nairaShort } from '../inventory/stockUi'
import { toNaira, niceDay } from '../../services/hospitality.service'
import Ic from './BtnIcon'

const money = (k) => nairaShort(toNaira(k))
const Line = ({ tone, Icon, children }) => {
  const look = { ok: ['#136B3A', '#DDF3E6'], warn: ['#7A5300', '#FFF7E0'], bad: ['#8A1C1C', '#FBE4E4'] }[tone]
  return (
    <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', background: look[1], color: look[0], borderRadius: 10, padding: '10px 14px', fontSize: 15 }}>
      <Icon size={20} aria-hidden="true" style={{ flex: 'none', marginTop: 1 }} /><span>{children}</span>
    </div>)
}

export default function BookingSaved({ result, onOpen, onOpenGroup, onPay, onAnother, onToday }) {
  const { group, reservations: rs, discount: dsc, payment: pay, not_checked_in: notIn, totals } = result
  const first = rs[0]
  const receiptIds = (pay.receipts || []).map((x) => x.id).filter(Boolean)
  const receiptKey = receiptIds.join()
  useEffect(() => { if (receiptKey) autoPrint(receiptKey.split(',')) }, [receiptKey])
  const many = rs.length > 1
  const owed = totals.balance_kobo
  const checkedIn = rs.filter((r) => r.status === 'checked_in').length
  const held = pay.status === 'hold'
  const until = group?.hold_until ? new Date(group.hold_until).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
  return (
    <div style={{ ...card, maxWidth: 640, margin: '0 auto', display: 'grid', gap: 14 }} aria-label="Booking saved">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <CheckCircle2 size={30} color="#27AE60" aria-hidden="true" />
        <div>
          <h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>Booking saved</h2>
          <div style={{ color: ds.gray, fontSize: 14.5 }}>
            {many ? `${group?.name || first.guest_name} · ${rs.length} rooms` : first.guest_name} · {niceDay(first.check_in)} to {niceDay(first.check_out)}
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 6, borderTop: `1px solid ${ds.border}`, borderBottom: `1px solid ${ds.border}`, padding: '12px 0' }}>
        {rs.map((r) => (
          <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 15, color: ds.dark }}>
            <span>{r.unit_number ? `Room ${r.unit_number}` : 'Room'} · {r.guest_name}{r.status === 'checked_in' ? ' · checked in' : ''}</span>
            <strong>{money(r.total_kobo)}</strong>
          </div>))}
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: ds.dark, marginTop: 4 }}><span>Total after discounts</span><strong>{money(totals.charges_kobo)}</strong></div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: ds.dark }}><span>Paid</span><strong>{money(totals.paid_kobo)}</strong></div>
        <div style={owed > 0 ? { display: 'flex', justifyContent: 'space-between', fontSize: 16, color: '#9B1C1C', background: '#FBE4E4', borderRadius: 8, padding: '6px 10px' } : { display: 'flex', justifyContent: 'space-between', fontSize: 16, color: ds.dark }}><span>Still to pay</span><strong>{money(owed)}</strong></div>
        {!held && totals.paid_kobo > totals.charges_kobo && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: '#136B3A' }}><span>Extra to spend (advance)</span><strong>{money(totals.paid_kobo - totals.charges_kobo)}</strong></div>}
      </div>

      {held && <Line tone="warn" Icon={Clock}>The rooms are held until {until}. Each guest pays their own room. Send them their payment details from the group.</Line>}
      {held && pay.paid_room && <Line tone="ok" Icon={CheckCircle2}>Payment of {money(pay.amount_kobo)} taken for the booker’s room. {pay.receipts?.length ? `Receipt ${pay.receipts.map((x) => x.number).join(', ')}.` : ''}</Line>}
      {held && pay.error && <Line tone="bad" Icon={AlertTriangle}>The booker’s payment was not taken: {pay.error.message} Take it from the booking.</Line>}
      {pay.status === 'paid' && <Line tone="ok" Icon={CheckCircle2}>Payment of {money(pay.amount_kobo)} taken{many ? ` and shared across ${pay.rooms} rooms` : ''}{pay.advance_kobo > 0 ? `, ${money(pay.advance_kobo)} of it kept as an advance` : ''}. {pay.receipts?.length ? `Receipt${pay.receipts.length > 1 ? 's' : ''} ${pay.receipts.map((x) => x.number).join(', ')}.` : ''}</Line>}
      {pay.status === 'partial' && <Line tone="bad" Icon={AlertTriangle}>Only part of the payment was recorded ({money(pay.amount_kobo)}). {pay.error?.message} Take the rest from the booking.</Line>}
      {pay.status === 'failed' && <Line tone="bad" Icon={AlertTriangle}>The booking is saved, but the payment was not taken: {pay.error?.message} Take it from the booking.</Line>}
      {pay.status === 'none' && <Line tone="ok" Icon={CheckCircle2}>{pay.message}</Line>}
      {dsc.status === 'applied' && <Line tone="ok" Icon={CheckCircle2}>Discount of {money(dsc.amount_kobo)} is on the bill.</Line>}
      {dsc.status === 'requested' && <Line tone="warn" Icon={Clock}>Discount of {money(dsc.amount_kobo)} is waiting for a manager to approve (your limit is {dsc.limit_pct}%). It goes on the bill once they do.</Line>}
      {dsc.status === 'failed' && <Line tone="bad" Icon={AlertTriangle}>The discount was not added: {dsc.error?.message} Add it from the bill.</Line>}
      {many && checkedIn > 0 && <Line tone="ok" Icon={CheckCircle2}>{checkedIn} of {rs.length} rooms checked in.</Line>}
      {(notIn || []).map((h) => <Line key={h.reservation_id} tone="warn" Icon={AlertTriangle}>{h.message} That room stays booked; check the guest in from Today.</Line>)}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {held && <button type="button" style={btnP} onClick={onOpenGroup}><Ic n="send" />Send payment details</button>}
        {!held && owed > 0 && <button type="button" style={btnP} onClick={onPay}><Ic n="pay" />Take payment</button>}
        <button type="button" style={btnG} onClick={many ? onOpenGroup : () => onOpen(first.id)}><Ic n={many ? 'group' : 'open'} />{many ? 'See all the rooms' : 'Open the booking'}</button>
        <button type="button" style={btnG} onClick={onAnother}><Ic n="add" />New booking</button>
        {receiptIds.map((id, i) => <button key={id} type="button" style={btnG} onClick={() => printSlip(id, true).catch(() => {})}><Printer size={16} aria-hidden="true" />Print receipt{receiptIds.length > 1 ? ` ${i + 1}` : ''}</button>)}
        <button type="button" style={btnG} onClick={onToday}><Ic n="back" />Back to Today</button>
      </div>
      {receiptIds.length > 0 && <AutoPrintSwitch />}
    </div>
  )
}
