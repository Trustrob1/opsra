/**
 * frontend/src/modules/hospitality/DiscountBox.jsx
 * ORDER-DISC-1: "Add discount" on an order. Percent or amount, with a reason. Above the front desk limit the button
 * becomes "Ask a manager" (the same approval list as room discounts).
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, disabled, naira } from '../inventory/stockUi'
import { toNaira } from '../../services/hospitality.service'
import { discountState } from './discountLogic'

const money = (kobo) => naira(toNaira(kobo))

export default function DiscountBox({ subtotal, limitPct, manager, busy, onApply, onClose }) {
  const [kind, setKind] = useState('percent')
  const [value, setValue] = useState('')
  const [reason, setReason] = useState('')
  const { state, kobo } = discountState(kind, value, subtotal, limitPct, manager)
  const off = busy || (state !== 'ok' && state !== 'ask') || reason.trim().length < 3
  const tab = (on) => ({ ...(on ? btnP : btnG), minHeight: 40, justifyContent: 'center' })
  const note = (bg, color) => ({ background: bg, color, borderRadius: 10, padding: '8px 10px', fontSize: 13.5, fontWeight: 600 })
  return (
    <div role="group" aria-label="Discount" style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 8, background: '#fff' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <button type="button" aria-pressed={kind === 'percent'} style={tab(kind === 'percent')} onClick={() => { setKind('percent'); setValue('') }}>Percent</button>
        <button type="button" aria-pressed={kind === 'amount'} style={tab(kind === 'amount')} onClick={() => { setKind('amount'); setValue('') }}>Amount (₦)</button>
      </div>
      <input aria-label={kind === 'percent' ? 'Percent off' : 'Amount off in naira'} placeholder={kind === 'percent' ? 'Percent off' : 'Amount off (₦)'} inputMode="decimal" style={{ ...inp, width: '100%', minHeight: 42, boxSizing: 'border-box' }} value={value}
        onChange={(e) => setValue(e.target.value.replace(kind === 'percent' ? /[^0-9.]/g : /[^0-9]/g, ''))} />
      <input aria-label="Reason for the discount" placeholder="Reason" maxLength={200} style={{ ...inp, width: '100%', minHeight: 42, boxSizing: 'border-box' }} value={reason} onChange={(e) => setReason(e.target.value)} />
      {state === 'ok' && <div style={note('#EAF6EE', '#1E6B3A')}>{money(kobo)} off{manager ? '' : `. Within your ${limitPct}% limit.`}</div>}
      {state === 'ask' && <div style={note('#FDF3E1', '#7A4E00')}>{limitPct > 0 ? `Above your ${limitPct}% limit.` : 'A manager must approve discounts.'} The order stays unpaid until they answer.</div>}
      {state === 'all' && <div style={note('#FDF3E1', '#7A4E00')}>To give it free, use Complimentary.</div>}
      <button type="button" style={disabled({ ...btnP, minHeight: 44, justifyContent: 'center' }, off)} disabled={off}
        onClick={() => onApply({ ...(kind === 'percent' ? { percent: Number(value) } : { amount_kobo: kobo }), reason: reason.trim() }, state)}>{state === 'ask' ? 'Ask a manager' : 'Apply discount'}</button>
      <button type="button" style={{ ...btnG, minHeight: 40, justifyContent: 'center' }} onClick={onClose}>Cancel</button>
    </div>
  )
}
