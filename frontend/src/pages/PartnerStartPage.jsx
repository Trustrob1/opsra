/**
 * frontend/src/pages/PartnerStartPage.jsx - PARTNER-SIGNUP-1. Public page /go/<CODE>, opened by the QR on a partner's Setup Pack.
 * Shows who the pack is from and the discount, offers a call, WhatsApp or demo first, then asks how the hotel wants to set up.
 * The code is remembered on the device, so a visitor who looks around first still counts for the partner.
 */
import { useEffect, useState } from 'react'
import { getPartnerOffer } from '../services/hotelSignup.service'
import { ds } from '../utils/ds'
import { INK, TEXT, GREY, LINE, TINT, GREEN, RADIUS, CARD_RADIUS, inkButton } from '../shared/publicTheme'
import { rememberPartner, salesWaLink, SALES_TEL, SALES_DISPLAY } from '../utils/salesContact'
import WebsiteBar from '../shared/WebsiteBar'
import DemoForm from '../shared/DemoForm'

const page = { minHeight: '100vh', background: '#F4F5F7', fontFamily: ds.fontDm, color: TEXT, display: 'flex', justifyContent: 'center' }
const col = { maxWidth: 480, width: '100%', background: '#fff', display: 'flex', flexDirection: 'column', minHeight: '100vh' }
const logo = { fontSize: 18, fontWeight: 800, letterSpacing: '-0.3px', color: 'inherit', textDecoration: 'none' }

const Icon = ({ size = 22, width = 1.8, children }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const contact = { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, color: TEXT, textDecoration: 'none', fontSize: 13, fontWeight: 600 }
const tile = { width: 52, height: 52, borderRadius: CARD_RADIUS, background: TINT, display: 'flex', alignItems: 'center', justifyContent: 'center' }

function HelpButtons({ offer }) {
  return (
    <section aria-label="Talk to us first" style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 6 }}>
      <div style={{ textAlign: 'center', fontSize: 13, color: GREY }}>Prefer to talk to someone first?</div>
      <div style={{ display: 'flex', justifyContent: 'space-around' }}>
        <a href={salesWaLink(offer ? `Hi, I have a Setup Pack from ${offer.name} and I'd like to know more about Opsra.` : "Hi, I'd like to know more about Opsra for my hotel.")} target="_blank" rel="noopener noreferrer" style={contact}>
          <span style={tile}><Icon><path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z" /></Icon></span>WhatsApp
        </a>
        <a href={`tel:${SALES_TEL}`} style={contact}>
          <span style={tile}><Icon><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></Icon></span>Call
        </a>
        <a href="#demo" style={contact}>
          <span style={tile}><Icon><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></Icon></span>Book a demo
        </a>
      </div>
      <div style={{ textAlign: 'center', fontSize: 12.5, color: GREY }}>{SALES_DISPLAY}</div>
    </section>
  )
}

function Choice({ value, pick, setPick, title, text, tag }) {
  const on = pick === value
  return (
    <label style={{ display: 'flex', gap: 12, padding: '15px 16px', cursor: 'pointer' }}>
      <input type="radio" name="setup" value={value} checked={on} onChange={() => setPick(value)} style={{ width: 20, height: 20, margin: '1px 0 0', accentColor: INK, flex: 'none' }} />
      <span style={{ flex: 1 }}>
        <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 16, fontWeight: 700 }}><span>{title}</span>{tag && <span style={{ color: GREEN, fontSize: 14 }}>{tag}</span>}</span>
        <span style={{ display: 'block', fontSize: 13.5, color: GREY, marginTop: 3, lineHeight: 1.4 }}>{text}</span>
      </span>
    </label>
  )
}

export default function PartnerStartPage() {
  const code = decodeURIComponent(window.location.pathname.split('/')[2] || '')
  const [offer, setOffer] = useState(null)        // null = loading, false = not a valid code
  const [pick, setPick] = useState('self')
  const [demo, setDemo] = useState(() => window.location.hash === '#demo')
  useEffect(() => { getPartnerOffer(code || '-').then((found) => { rememberPartner(found.code, found.name); setOffer(found) }).catch(() => setOffer(false)) }, [code])
  useEffect(() => {
    const onHash = () => { setDemo(window.location.hash === '#demo'); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (demo) return <main style={page}><div style={col}><DemoForm code={offer ? offer.code : ''} /><div style={{ marginTop: 'auto', borderTop: `1px solid ${LINE}` }}><WebsiteBar /></div></div></main>

  return (
    <main style={page}>
      <div style={col}>
        <header style={{ position: 'relative', height: 310, flex: 'none', color: '#fff', background: INK }}>
          <img src="/images/hospitality-who-hotel.jpg" alt="A receptionist welcoming a guest" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: '55% 30%' }} />
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(10,12,18,.55) 0%, rgba(10,12,18,0) 35%, rgba(10,12,18,.82) 100%)' }} />
          <div style={{ position: 'absolute', left: 24, top: 20 }}><a href="/hospitality" target="_blank" rel="noopener" style={logo}>Opsra <span style={{ fontWeight: 500, opacity: 0.75 }}>Hospitality</span></a></div>
          <div style={{ position: 'absolute', left: 24, right: 24, bottom: 44 }}>
            {offer && <div style={{ fontSize: 13, fontWeight: 600, opacity: 0.85, overflowWrap: 'anywhere' }}>A Setup Pack from {offer.name}</div>}
            <h1 style={{ margin: '6px 0 0', fontSize: 31, lineHeight: 1.08, letterSpacing: '-0.8px' }}>Your hotel, running smoothly.</h1>
          </div>
        </header>

        <div style={{ marginTop: -24, position: 'relative', background: '#fff', borderRadius: '12px 12px 0 0', padding: '22px 24px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {offer === null && <p role="status" style={{ color: GREY, fontSize: 14, margin: 0 }}>Loading…</p>}
          {offer === false && <>
            <h2 style={{ margin: 0, fontSize: 20 }}>We could not find that partner code</h2>
            <p style={{ margin: 0, color: GREY, fontSize: 14 }}>You can still set up your hotel, and type a partner code on the next page.</p>
            <a href="/start/hotel" style={inkButton}>Set up my hotel</a>
            <HelpButtons offer={null} />
          </>}
          {offer && <>
            {offer.discount_pct > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, alignSelf: 'flex-start', background: TINT, borderRadius: RADIUS, padding: '7px 14px', fontSize: 13, fontWeight: 700 }}>
                <Icon size={15} width={2.6}><path d="M5 12.5l4.5 4.5L19 7.5" /></Icon>{offer.discount_pct}% off your first payment
              </div>
            )}
            <fieldset style={{ margin: 0, padding: 0, border: `1px solid ${LINE}`, borderRadius: CARD_RADIUS, boxShadow: '0 8px 24px rgba(20,30,60,.07)', minInlineSize: 0 }}>
              <legend style={{ position: 'absolute', left: -9999 }}>How would you like to set up?</legend>
              <Choice value="self" pick={pick} setPick={setPick} title="I'll set it up myself" tag="Free" text="The app guides you, at your own pace." />
              <div style={{ height: 1, background: LINE, margin: '0 16px' }} />
              <Choice value="consultant" pick={pick} setPick={setPick} title="Connect me to a consultant" text="Remote or on-site. You agree the price and pay them directly." />
            </fieldset>
            <a href={`/start/hotel?code=${encodeURIComponent(offer.code)}&setup=${pick}`} style={inkButton}>
              Get started<Icon size={18} width={2.2}><path d="M5 12h14M13 6l6 6-6 6" /></Icon>
            </a>
            {pick === 'consultant' && <div style={{ fontSize: 13, lineHeight: 1.5, color: GREY, textAlign: 'center' }}>With a consultant, your free trial starts when setup is done, or 30 days after approval at the latest.</div>}
            <HelpButtons offer={offer} />
          </>}
        </div>
        <div style={{ marginTop: 'auto', borderTop: `1px solid ${LINE}` }}><WebsiteBar /></div>
      </div>
    </main>
  )
}
