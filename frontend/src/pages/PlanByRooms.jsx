/**
 * frontend/src/pages/PlanByRooms.jsx - PARTNER-SIGNUP-2b. The plan step on /start/hotel.
 * Asks how many rooms, shows the one plan that fits, and keeps "Compare all plans" and "Help me choose" one tap away.
 */
import { useState } from 'react'
import { ds } from '../utils/ds'
import { salesWaLink } from '../utils/salesContact'
import { INK, TEXT, GREY, LINE, TINT, RADIUS, CARD_RADIUS } from '../shared/publicTheme'

const naira = (n) => `₦${Number(n || 0).toLocaleString('en-NG')}`
// Kept in step with the price list on the hospitality website.
const HAS = {
  hotel_starter: ['Bookings, check-in and check-out', 'Billing and payments', 'Food and drink sales, store and stock', 'Reports'],
  hotel_operations: ['Everything in Starter', 'Guest QR ordering and kitchen screen', 'Online booking page and housekeeping', 'HR and accounting'],
  hotel_complete: ['Everything in Operations', 'WhatsApp campaigns to past guests', 'Opsra AI and staff tasks', 'Priority support'],
}
const SIZES = [['1–15', 'hotel_starter'], ['16–40', 'hotel_operations'], ['41–80', 'hotel_complete'], ['80+', 'hotel_complete']]
const link = { background: 'none', border: 0, padding: '8px 0', color: TEXT, fontWeight: 700, fontSize: 14, cursor: 'pointer', textDecoration: 'none', fontFamily: ds.fontDm }

const Tick = () => (
  <span style={{ flex: 'none', width: 20, height: 20, borderRadius: '50%', background: TINT, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
  </span>
)
const ticks = (list) => (
  <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
    {list.map((h) => <li key={h} style={{ display: 'flex', gap: 11, alignItems: 'flex-start' }}><Tick /><span>{h}</span></li>)}
  </ul>
)

function limits(plan) {
  const { rooms, reps } = plan.caps || {}
  return [rooms && `Up to ${rooms} rooms`, reps && `${reps} staff logins`].filter(Boolean).join(' · ')
}

export default function PlanByRooms({ plans, value, onChange, annualMonths = 0 }) {
  const [yearly, setYearly] = useState(false)    // only changes what is shown: monthly or yearly is chosen when paying
  const [over, setOver] = useState(false)          // "Over 80": a plan we agree with the hotel
  const [all, setAll] = useState(false)
  const plan = plans.find((p) => p.key === value) || plans[0]
  const picked = over ? 3 : SIZES.findIndex(([, key]) => key === value)
  const free = annualMonths > 0 && annualMonths < 12 ? 12 - annualMonths : 0
  const byYear = yearly && annualMonths > 0
  const price = (p) => naira(p.monthly_ngn * (byYear ? annualMonths : 1))
  const per = byYear ? 'year' : 'month'

  return (
    <fieldset style={{ border: 0, padding: 0, margin: '22px 0 0', minInlineSize: 0 }}>
      <legend style={{ fontSize: 18, fontWeight: 700, letterSpacing: '-0.3px', color: TEXT, padding: 0 }}>Pricing plan</legend>
      <p style={{ fontSize: 13, color: GREY, margin: '4px 0 12px', lineHeight: 1.5 }}>
        Pay monthly or yearly{free > 0 && <>; <strong style={{ color: TEXT }}>yearly gives you {free} month{free > 1 ? 's' : ''} free</strong></>}. You choose when you pay.
      </p>
      {annualMonths > 0 && (
        <div role="group" aria-label="Show prices" style={{ display: 'flex', border: '1px solid #D9DCE3', borderRadius: CARD_RADIUS, padding: 4, gap: 4, marginBottom: 12 }}>
          {[[false, 'Monthly'], [true, free > 0 ? `Yearly · ${free} month${free > 1 ? 's' : ''} free` : 'Yearly']].map(([v, text]) => (
            <button key={text} type="button" aria-pressed={yearly === v} onClick={() => setYearly(v)}
              style={{ flex: 1, minHeight: 40, border: 0, borderRadius: RADIUS, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, cursor: 'pointer', background: yearly === v ? INK : 'transparent', color: yearly === v ? '#fff' : GREY }}>{text}</button>
          ))}
        </div>
      )}
      <div style={{ fontSize: 13, fontWeight: 700, color: TEXT, marginBottom: 6 }} id="rooms-q">How many rooms do you have?</div>
      <div role="group" aria-labelledby="rooms-q" style={{ display: 'flex', border: '1px solid #D9DCE3', borderRadius: CARD_RADIUS, padding: 4, gap: 4 }}>
        {SIZES.map(([text, key], i) => (
          <button key={text} type="button" aria-pressed={picked === i} onClick={() => { setOver(i === 3); onChange(key) }}
            style={{ flex: 1, minHeight: 40, border: 0, borderRadius: RADIUS, fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, cursor: 'pointer', background: picked === i ? INK : 'transparent', color: picked === i ? '#fff' : GREY }}>{text}</button>
        ))}
      </div>

      {plan && (
        <div aria-live="polite" style={{ border: '1px solid #D9DCE3', borderRadius: CARD_RADIUS, padding: '14px 16px', marginTop: 13, color: TEXT }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 15 }}>{over ? 'Custom' : plan.label}</strong>
            <span>
              {over && <span style={{ color: GREY, fontSize: 12 }}>From </span>}
              <strong style={{ fontSize: 20 }}>{over ? '₦250,000' : plan.monthly_ngn > 0 && price(plan)}</strong>
              <span style={{ color: GREY, fontSize: 12 }}> / {over ? 'month' : per}</span>
            </span>
          </div>
          {!over && <div style={{ color: GREY, fontSize: 12.5 }}>{limits(plan)}</div>}
          {over ? <>
            <p style={{ fontSize: 13.5, lineHeight: 1.5, margin: '8px 0 0' }}>Over 80 rooms or several properties: we agree the plan with you. Talk to us before you sign up.</p>
            <a href={salesWaLink('Hi, I have over 80 rooms and would like to talk about a plan.')} target="_blank" rel="noopener noreferrer" style={{ ...link, textDecoration: 'underline' }}>Talk to us on WhatsApp</a>
          </> : (
            <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '6px 14px', fontSize: 12.5 }}>
              {(HAS[plan.key] || []).map((h) => <li key={h} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Tick /><span>{h}</span></li>)}
            </ul>
          )}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginTop: 4 }}>
        <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} style={link}>{all ? 'Hide other plans' : 'Compare all plans'}</button>
        <a href={salesWaLink("Hi, I'd like help choosing an Opsra Hospitality plan.")} target="_blank" rel="noopener noreferrer" style={link}>Not sure? Help me choose</a>
      </div>

      {all && plans.map((p) => (
        <label key={p.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', border: `1.5px solid ${value === p.key ? INK : LINE}`, background: '#fff', borderRadius: CARD_RADIUS, padding: '12px', marginBottom: 8, cursor: 'pointer', color: TEXT }}>
          <input type="radio" name="plan" value={p.key} checked={value === p.key} onChange={() => { setOver(false); onChange(p.key) }} style={{ marginTop: 3, accentColor: INK }} />
          <span style={{ flex: 1, fontSize: 14 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}><strong>{p.label}</strong>{p.monthly_ngn > 0 && <span>{price(p)}/{per}</span>}</span>
            <span style={{ display: 'block', fontSize: 12.5, color: GREY }}>{limits(p)}</span>
            <span style={{ display: 'block', fontSize: 13, marginTop: 10 }}>{ticks(HAS[p.key] || [])}</span>
          </span>
        </label>
      ))}
      <p style={{ fontSize: 13, color: GREY, margin: '6px 0 0', lineHeight: 1.5 }}>Nothing to pay today. Change plan any time before you pay.</p>
    </fieldset>
  )
}
