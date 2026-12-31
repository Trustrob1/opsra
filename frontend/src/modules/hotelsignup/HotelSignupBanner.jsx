/**
 * HOTEL-SIGNUP-1 - above every screen of a hotel that signed itself up: waiting for approval, then the free trial.
 * `status` is GET /hotel-signup/status.
 */
import { ds } from '../../utils/ds'

const bar = (bg, color, edge) => ({ background: bg, color, borderBottom: `1px solid ${edge}`, padding: '10px 16px', fontSize: 14, fontFamily: ds.fontDm, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', borderTopLeftRadius: 18 })
const btn = (bg) => ({ minHeight: 36, padding: '0 14px', borderRadius: 8, border: 0, background: bg, color: '#fff', fontWeight: 700, fontFamily: ds.fontDm, cursor: 'pointer' })

export default function HotelSignupBanner({ status, canBilling, onBilling, onSetup }) {
  if (!status) return null
  if (status.approval === 'pending') {
    return (
      <div role="status" style={bar('#FFF4E5', '#7A4A00', '#F5D9A8')}>
        <span><strong>Waiting for Opsra approval.</strong> Set up your rooms, prices, menu, stock items and staff now. Bookings, sales and stock open once we approve, and your {status.trial_days}-day free trial starts then.</span>
        {onSetup && <button type="button" onClick={onSetup} style={btn('#7A4A00')}>Review your setup</button>}
      </div>
    )
  }
  const t = status.trial
  if (!t) return null
  if (t.ended) {
    return (
      <div role="status" style={bar('#FDECEC', '#7A1F1F', '#F5C2C2')}>
        <span><strong>Your free trial has ended.</strong> You can still see your records, but nothing can be changed until you pay for your plan.</span>
        {canBilling && <button type="button" onClick={onBilling} style={btn('#9B2C2C')}>Pay now</button>}
      </div>
    )
  }
  return (
    <div role="status" style={bar('#E4EDFD', '#1B1F28', '#C9D9F8')}>
      {t.waiting_setup
        ? <span>Your {t.days_left}-day free trial <strong>starts when your setup is done</strong>, or in {t.starts_in} day{t.starts_in === 1 ? '' : 's'} at the latest.</span>
        : <span>Your free trial: <strong>{t.days_left} day{t.days_left === 1 ? '' : 's'} left</strong></span>}
      {canBilling && <button type="button" onClick={onBilling} style={btn(ds.teal)}>Pay now</button>}
    </div>
  )
}
