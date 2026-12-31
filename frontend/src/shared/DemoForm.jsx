/**
 * frontend/src/shared/DemoForm.jsx - Book a demo, used on /go/<CODE> and /start/hotel.
 * Nothing is stored; the details open in WhatsApp for the visitor to send.
 */
import { useState } from 'react'
import { ds } from '../utils/ds'
import { TEXT, GREY, LINE, RADIUS, inkButton } from './publicTheme'
import { salesWaLink, SALES_DISPLAY } from '../utils/salesContact'

const fieldLabel = { display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 5 }
const field = { width: '100%', boxSizing: 'border-box', border: `1.5px solid ${LINE}`, borderRadius: RADIUS, padding: 12, fontSize: 16, color: TEXT, background: '#fff', fontFamily: ds.fontDm, minHeight: 48 }

/** Book a demo: nothing is stored; the details open in WhatsApp for the visitor to send. */
export default function DemoForm({ code, onBack, style }) {
  const [f, setF] = useState({ name: '', hotel: '', phone: '', day: '', time: 'Morning' })
  const [error, setError] = useState('')
  const set = (k) => (e) => { setF((v) => ({ ...v, [k]: e.target.value })); setError('') }
  const send = (e) => {
    e.preventDefault()
    if (f.name.trim().length < 2 || f.hotel.trim().length < 2) return setError('Enter your name and your hotel or shortlet name.')
    const day = f.day ? new Date(`${f.day}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Any day'
    const lines = ["Hi, I'd like a demo of Opsra.", `Name: ${f.name.trim()}`, `Property: ${f.hotel.trim()}`, f.phone.trim() && `WhatsApp: ${f.phone.trim()}`, `Best day: ${day}`, `Best time: ${f.time}`].filter(Boolean)
    window.open(salesWaLink(lines.join('\n')), '_blank', 'noopener,noreferrer')
  }
  const row = (id, text, props) => (
    <div><label htmlFor={id} style={fieldLabel}>{text}</label><input id={id} style={field} {...props} /></div>
  )
  return (
    <form onSubmit={send} noValidate style={{ padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 14, ...style }}>
      {onBack
        ? <button type="button" onClick={onBack} style={{ alignSelf: 'flex-start', background: 'none', border: 0, padding: 0, color: GREY, fontSize: 14, cursor: 'pointer', fontFamily: ds.fontDm }}>← Back</button>
        : <a href="#" style={{ color: GREY, fontSize: 14, textDecoration: 'none' }}>← Back</a>}
      <h1 style={{ margin: 0, fontSize: 24, lineHeight: 1.15 }}>Book a demo</h1>
      <p style={{ margin: 0, fontSize: 14, color: GREY }}>A 15-minute walkthrough. No obligation.</p>
      {row('d-name', 'Your name', { value: f.name, onChange: set('name'), maxLength: 80, autoComplete: 'name' })}
      {row('d-hotel', 'Hotel or shortlet name', { value: f.hotel, onChange: set('hotel'), maxLength: 80, autoComplete: 'organization' })}
      {row('d-phone', 'Your WhatsApp number', { value: f.phone, onChange: set('phone'), maxLength: 20, type: 'tel', inputMode: 'tel', autoComplete: 'tel', placeholder: '0803 123 4567' })}
      {row('d-day', 'Best day', { value: f.day, onChange: set('day'), type: 'date', min: new Date().toLocaleDateString('en-CA') })}
      <div>
        <label htmlFor="d-time" style={fieldLabel}>Best time</label>
        <select id="d-time" style={field} value={f.time} onChange={set('time')}><option>Morning</option><option>Afternoon</option><option>Evening</option></select>
      </div>
      {error && <p role="alert" style={{ margin: 0, color: '#B3261E', fontSize: 13.5 }}>{error}</p>}
      <button type="submit" style={inkButton}>Send on WhatsApp</button>
      <p style={{ margin: 0, fontSize: 13, color: GREY, textAlign: 'center', lineHeight: 1.5 }}>This opens WhatsApp to {SALES_DISPLAY} with your details{code ? ` and partner code ${code}` : ''} ready to send.</p>
    </form>
  )
}
