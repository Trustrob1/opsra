/**
 * frontend/src/pages/PartnerStartPage.jsx - PARTNER-SIGNUP-1. Public page /go/<CODE>, opened by the QR on a partner's Setup Pack.
 * Shows who the pack is from and the discount, offers a call, WhatsApp or demo first, then asks how the hotel wants to set up.
 * The code is remembered on the device, so a visitor who looks around first still counts for the partner.
 */
import { useEffect, useState } from 'react'
import { getPartnerOffer } from '../services/hotelSignup.service'
import { ds } from '../utils/ds'
import { rememberPartner, salesWaLink, SALES_TEL, SALES_DISPLAY } from '../utils/salesContact'
import WebsiteBar from '../shared/WebsiteBar'

const DARK = '#17171A'
const SOFT = '#B8B8C0'
const page = { minHeight: '100vh', background: ds.light, fontFamily: ds.fontDm, color: ds.dark }
const col = { maxWidth: 480, margin: '0 auto', width: '100%', boxSizing: 'border-box' }
const card = (on) => ({ textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark, cursor: 'pointer', background: '#fff', border: `2px solid ${on ? ds.teal : ds.border}`, borderRadius: 10, padding: 16, width: '100%' })
const button = { display: 'block', textAlign: 'center', background: ds.teal, color: '#fff', textDecoration: 'none', borderRadius: 4, padding: 15, fontSize: 16, fontWeight: 700 }

const Icon = ({ children }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={ds.teal} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const help = { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '12px 4px', minHeight: 68, boxSizing: 'border-box', border: `2px solid ${ds.border}`, borderRadius: 10, background: '#fff', color: ds.dark, textDecoration: 'none', fontSize: 13, fontWeight: 700 }
const fieldLabel = { display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 5 }
const field = { width: '100%', boxSizing: 'border-box', border: `2px solid ${ds.border}`, borderRadius: 8, padding: 12, fontSize: 16, color: ds.dark, background: '#fff', fontFamily: ds.fontDm, minHeight: 48 }

function HelpButtons({ offer }) {
  return (
    <section aria-labelledby="talk-first" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 id="talk-first" style={{ margin: 0, fontSize: 16 }}>Not sure yet? Talk to us first</h2>
      <div style={{ display: 'flex', gap: 8 }}>
        <a href={salesWaLink(offer ? `Hi, I have a Setup Pack from ${offer.name} and I'd like to know more about Opsra.` : "Hi, I'd like to know more about Opsra for my hotel.")} target="_blank" rel="noopener noreferrer" style={help}>
          <Icon><path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z" /></Icon>WhatsApp us
        </a>
        <a href={`tel:${SALES_TEL}`} style={help}>
          <Icon><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></Icon>Call us
        </a>
        <a href="#demo" style={help}>
          <Icon><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></Icon>Book a demo
        </a>
      </div>
      <div style={{ fontSize: 13, color: ds.gray, textAlign: 'center' }}>Call or WhatsApp: {SALES_DISPLAY}</div>
    </section>
  )
}

/** Book a demo: nothing is stored; the details open in WhatsApp for the visitor to send. */
function DemoForm({ code }) {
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
    <form onSubmit={send} noValidate style={{ ...col, padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <a href="#" style={{ color: ds.gray, fontSize: 14, textDecoration: 'none' }}>← Back</a>
      <h1 style={{ margin: 0, fontSize: 24, lineHeight: 1.15 }}>Book a demo</h1>
      <p style={{ margin: 0, fontSize: 14, color: ds.gray }}>A 15-minute walkthrough. No obligation.</p>
      {row('d-name', 'Your name', { value: f.name, onChange: set('name'), maxLength: 80, autoComplete: 'name' })}
      {row('d-hotel', 'Hotel or shortlet name', { value: f.hotel, onChange: set('hotel'), maxLength: 80, autoComplete: 'organization' })}
      {row('d-phone', 'Your WhatsApp number', { value: f.phone, onChange: set('phone'), maxLength: 20, type: 'tel', inputMode: 'tel', autoComplete: 'tel', placeholder: '0803 123 4567' })}
      {row('d-day', 'Best day', { value: f.day, onChange: set('day'), type: 'date', min: new Date().toLocaleDateString('en-CA') })}
      <div>
        <label htmlFor="d-time" style={fieldLabel}>Best time</label>
        <select id="d-time" style={field} value={f.time} onChange={set('time')}><option>Morning</option><option>Afternoon</option><option>Evening</option></select>
      </div>
      {error && <p role="alert" style={{ margin: 0, color: '#B3261E', fontSize: 13.5 }}>{error}</p>}
      <button type="submit" style={{ ...button, border: 0, width: '100%', cursor: 'pointer', fontFamily: ds.fontDm }}>Send on WhatsApp</button>
      <p style={{ margin: 0, fontSize: 13, color: ds.gray, textAlign: 'center', lineHeight: 1.5 }}>This opens WhatsApp to {SALES_DISPLAY} with your details{code ? ` and partner code ${code}` : ''} ready to send.</p>
    </form>
  )
}

export default function PartnerStartPage() {
  const code = decodeURIComponent(window.location.pathname.split('/')[2] || '')
  const [offer, setOffer] = useState(null)        // null = loading, false = not a valid code
  const [pick, setPick] = useState('self')
  const [demo, setDemo] = useState(() => window.location.hash === '#demo')
  useEffect(() => { getPartnerOffer(code || '-').then((found) => { rememberPartner(found.code); setOffer(found) }).catch(() => setOffer(false)) }, [code])
  useEffect(() => {
    const onHash = () => { setDemo(window.location.hash === '#demo'); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (demo) return <main style={page}><DemoForm code={offer ? offer.code : ''} /><WebsiteBar color={ds.teal} /></main>

  return (
    <main style={page}>
      <header style={{ background: DARK, color: '#fff' }}>
        <div style={{ ...col, position: 'relative', minHeight: 224, padding: '18px 20px 0' }}>
          <a href="/hospitality" style={{ color: '#fff', textDecoration: 'none', fontSize: 17, fontWeight: 700 }}>Opsra Hospitality</a>
          <div style={{ marginTop: 22, maxWidth: '56%', paddingBottom: 18 }}>
            {offer && <>
              <div style={{ fontSize: 13, color: SOFT }}>Your Setup Pack from</div>
              <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.2, marginTop: 2, overflowWrap: 'anywhere' }}>{offer.name}</div>
            </>}
            <a href="/hospitality" style={{ display: 'inline-block', marginTop: 12, color: '#fff', fontSize: 14, fontWeight: 600 }}>See how Opsra works</a>
          </div>
          <img src="/images/hospitality-guest-ade.webp" alt="A guest seated with her tablet and suitcase" style={{ position: 'absolute', right: 4, bottom: 0, width: '46%', maxWidth: 200, height: 'auto' }} />
        </div>
      </header>

      {offer && offer.discount_pct > 0 && (
        <div style={{ background: ds.teal, color: '#fff', fontSize: 14, fontWeight: 600 }}>
          <div style={{ ...col, padding: '11px 20px' }}>{offer.discount_pct}% off your first payment. Code {offer.code} applied.</div>
        </div>
      )}

      <div style={{ ...col, padding: '20px 20px 32px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {offer === null && <p role="status" style={{ color: ds.gray, fontSize: 14 }}>Loading…</p>}
        {offer === false && <>
          <h1 style={{ margin: 0, fontSize: 22 }}>We could not find that partner code</h1>
          <p style={{ margin: 0, color: ds.gray, fontSize: 14 }}>You can still set up your hotel, and type a partner code on the next page.</p>
          <a href="/start/hotel" style={button}>Set up my hotel</a>
          <HelpButtons offer={null} />
        </>}
        {offer && <>
          <HelpButtons offer={offer} />
          <h1 style={{ margin: '8px 0 0', fontSize: 20, lineHeight: 1.2 }}>Ready? Choose how to set up</h1>
          <button type="button" onClick={() => setPick('self')} aria-pressed={pick === 'self'} style={card(pick === 'self')}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 17, fontWeight: 700 }}><span>I'll set it up myself</span><span style={{ color: '#1C7A4B' }}>Free</span></span>
            <span style={{ display: 'block', marginTop: 6, fontSize: 14, lineHeight: 1.45, color: ds.gray }}>The app guides you through rooms, prices, items and staff, at your own pace.</span>
          </button>
          <button type="button" onClick={() => setPick('consultant')} aria-pressed={pick === 'consultant'} style={card(pick === 'consultant')}>
            <span style={{ display: 'block', fontSize: 17, fontWeight: 700 }}>Connect me to a consultant</span>
            <span style={{ display: 'block', marginTop: 6, fontSize: 14, lineHeight: 1.45, color: ds.gray }}>An independent consultant helps you set up, remote or on-site. You agree the price with them and pay them directly.</span>
          </button>
          <a href={`/start/hotel?code=${encodeURIComponent(offer.code)}&setup=${pick}`} style={button}>Continue</a>
          <div style={{ fontSize: 13, lineHeight: 1.5, color: ds.gray, textAlign: 'center' }}>Your free trial starts when Opsra approves your hotel. With a consultant, it starts when setup is done, or 30 days after approval at the latest.</div>
        </>}
      </div>
      <div style={{ background: '#fff', borderTop: `1px solid ${ds.border}` }}><WebsiteBar color={ds.teal} /></div>
    </main>
  )
}
