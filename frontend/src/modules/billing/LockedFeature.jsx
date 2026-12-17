/**
 * frontend/src/modules/billing/LockedFeature.jsx
 * PLAN-HOTEL-1 - what an owner sees when they open something their hotel plan doesn't include.
 */
import { Lock } from 'lucide-react'
import { ds } from '../../utils/ds'

const INFO = {
  hotel_hr: ['HR', 'Staff records, roster, leave, clock-in, shift handover and salary advances.', 'It comes with Hotel Operations and Hotel Complete, or as an add-on for ₦15,000 a month.'],
  hotel_accounting: ['Accounting', 'Expenses and approvals, petty cash, supplier bills, end of day and money reports.', 'It comes with Hotel Operations and Hotel Complete, or as an add-on for ₦15,000 a month.'],
  hotel_housekeeping: ['Housekeeping', 'Cleaning jobs, checklists, inspections, supplies and mini-bar. You can still mark a room clean from Reservations, under Rooms.', 'It comes with Hotel Operations and Hotel Complete, or as an add-on for ₦15,000 a month.'],
  hotel_kitchen_prep: ['Kitchen prep', 'Prepared items and batches: what is in the kitchen, what it costs, what to use today and what was thrown away.', 'It comes with Hotel Operations and Hotel Complete.'],
  hotel_online_booking: ['Online booking', 'Your own booking page where guests see your rooms and book online.', 'It comes with Hotel Operations and Hotel Complete, or as an add-on for ₦15,000 a month.'],
}

export default function LockedFeature({ feature, staff, onOpenBilling }) {
  let [title, what, how] = INFO[feature] || ['Not in your plan', '', 'Open Billing to see the plans.']
  if (staff) [what, how] = ['', 'Ask your manager if you need it.']
  return (
    <div style={{ display: 'flex', justifyContent: 'center', padding: '48px 16px', fontFamily: ds.fontDm }}>
      <div style={{ maxWidth: 460, width: '100%', background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 16, padding: '28px 24px', textAlign: 'center' }}>
        <div style={{ width: 52, height: 52, borderRadius: 999, background: ds.mint, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: ds.tealDark }}><Lock size={24} aria-hidden="true" /></div>
        <h2 style={{ margin: '14px 0 6px', fontSize: 20, color: ds.dark }}>{title} isn&rsquo;t in your plan</h2>
        {what && <p style={{ margin: '0 0 8px', color: '#3C4352', fontSize: 15, lineHeight: 1.5 }}>{what}</p>}
        <p style={{ margin: 0, color: ds.gray, fontSize: 14, lineHeight: 1.5 }}>{how}</p>
        {onOpenBilling && (
          <button type="button" onClick={onOpenBilling} style={{ marginTop: 18, minHeight: 44, padding: '0 22px', borderRadius: 10, border: 0, background: ds.teal, color: '#fff', fontWeight: 700, fontSize: 15, fontFamily: ds.fontDm, cursor: 'pointer' }}>See plans</button>)}
      </div>
    </div>
  )
}
