/**
 * frontend/src/pages/PlanByRooms.jsx - PARTNER-SIGNUP-2b. The plan step on /start/hotel.
 * Asks how many rooms, shows the one plan that fits, and keeps "Compare all plans" and "Help me choose" one tap away.
 */
import { useState } from 'react'
import { ds } from '../utils/ds'
import { salesWaLink } from '../utils/salesContact'

const naira = (n) => `₦${Number(n || 0).toLocaleString('en-NG')}`
// Kept in step with the price list on the hospitality website.
const HAS = {
  hotel_starter: ['Bookings, check-in and check-out', 'Billing and payments', 'Food and drink sales, store and stock', 'Reports'],
  hotel_operations: ['Everything in Starter', 'Guest QR ordering and kitchen screen', 'Online booking page and housekeeping', 'HR and accounting'],
  hotel_complete: ['Everything in Operations', 'WhatsApp campaigns to past guests', 'Opsra AI and staff tasks', 'Priority support'],
}
const SIZES = [['1 to 15', 'hotel_starter'], ['16 to 40', 'hotel_operations'], ['41 to 80', 'hotel_complete'], ['Over 80', 'hotel_complete']]
const link = { background: 'none', border: 0, padding: '8px 0', color: ds.teal, fontWeight: 600, fontSize: 14, cursor: 'pointer', textDecoration: 'none', fontFamily: ds.fontDm }

function limits(plan) {
  const { rooms, reps } = plan.caps || {}
  return [rooms && `Up to ${rooms} rooms`, reps && `${reps} staff logins`].filter(Boolean).join(' · ')
}

export default function PlanByRooms({ plans, value, onChange }) {
  const [over, setOver] = useState(false)          // "Over 80": a plan we agree with the hotel
  const [all, setAll] = useState(false)
  const plan = plans.find((p) => p.key === value) || plans[0]
  const picked = over ? 3 : SIZES.findIndex(([, key]) => key === value)

  return (
    <fieldset style={{ border: 0, padding: 0, margin: '18px 0 0' }}>
      <legend style={{ fontSize: 17, fontWeight: 700, color: ds.dark, padding: 0, marginBottom: 10 }}>How many rooms do you have?</legend>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {SIZES.map(([text, key], i) => (
          <button key={text} type="button" aria-pressed={picked === i} onClick={() => { setOver(i === 3); onChange(key) }}
            style={{ minHeight: 46, fontFamily: ds.fontDm, fontSize: 15, fontWeight: 700, color: ds.dark, cursor: 'pointer', borderRadius: 8, border: `2px solid ${picked === i ? ds.teal : ds.border}`, background: picked === i ? ds.mint : '#fff' }}>{text}</button>
        ))}
      </div>

      {plan && (
        <div aria-live="polite" style={{ border: `2px solid ${ds.teal}`, borderRadius: 10, padding: 16, marginTop: 12, color: ds.dark }}>
          <div style={{ fontSize: 13, color: ds.gray }}>The plan that fits you</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 10, marginTop: 2 }}>
            <span style={{ fontSize: 20, fontWeight: 700 }}>{over ? 'Custom' : plan.label}</span>
            <span style={{ fontSize: 16, fontWeight: 700 }}>{over ? 'From ₦250,000/month' : plan.monthly_ngn > 0 && `${naira(plan.monthly_ngn)}/month`}</span>
          </div>
          {over ? <>
            <p style={{ fontSize: 14, lineHeight: 1.5, margin: '10px 0' }}>Over 80 rooms or several properties: we agree the plan with you. Talk to us before you sign up.</p>
            <a href={salesWaLink('Hi, I have over 80 rooms and would like to talk about a plan.')} target="_blank" rel="noopener noreferrer" style={link}>Talk to us on WhatsApp</a>
          </> : <>
            <div style={{ fontSize: 13, color: ds.gray, marginTop: 2 }}>{limits(plan)}</div>
            <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 14, lineHeight: 1.6 }}>
              {(HAS[plan.key] || []).map((h) => <li key={h}>{h}</li>)}
            </ul>
          </>}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginTop: 4 }}>
        <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} style={link}>{all ? 'Hide other plans' : 'Compare all plans'}</button>
        <a href={salesWaLink("Hi, I'd like help choosing an Opsra Hospitality plan.")} target="_blank" rel="noopener noreferrer" style={link}>Not sure? Help me choose</a>
      </div>

      {all && plans.map((p) => (
        <label key={p.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', border: `1.5px solid ${value === p.key ? ds.teal : ds.border}`, background: value === p.key ? ds.mint : '#fff', borderRadius: 10, padding: '10px 12px', marginBottom: 8, cursor: 'pointer', color: ds.dark }}>
          <input type="radio" name="plan" value={p.key} checked={value === p.key} onChange={() => { setOver(false); onChange(p.key) }} style={{ marginTop: 3 }} />
          <span style={{ flex: 1, fontSize: 14 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}><strong>{p.label}</strong>{p.monthly_ngn > 0 && <span>{naira(p.monthly_ngn)}/month</span>}</span>
            <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{limits(p)}</span>
            <span style={{ display: 'block', fontSize: 12.5, color: ds.gray, marginTop: 4 }}>{(HAS[p.key] || []).join(' · ')}</span>
          </span>
        </label>
      ))}
      <p style={{ fontSize: 13, color: ds.gray, margin: '6px 0 0', lineHeight: 1.5 }}>You pay nothing today, and you can change your plan before you pay.</p>
    </fieldset>
  )
}
