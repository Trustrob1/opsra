/**
 * frontend/src/pages/PartnerStartPage.jsx - PARTNER-SIGNUP-1. Public page /go/<CODE>, opened by the QR on a partner's Setup Pack.
 * Shows who the pack is from and the discount, asks how the hotel wants to set up, then opens sign-up with the code filled in.
 */
import { useEffect, useState } from 'react'
import { getPartnerOffer } from '../services/hotelSignup.service'
import { ds } from '../utils/ds'

const DARK = '#17171A'
const SOFT = '#B8B8C0'
const page = { minHeight: '100vh', background: ds.light, fontFamily: ds.fontDm, color: ds.dark }
const col = { maxWidth: 480, margin: '0 auto', width: '100%', boxSizing: 'border-box' }
const card = (on) => ({ textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark, cursor: 'pointer', background: '#fff', border: `2px solid ${on ? ds.teal : ds.border}`, borderRadius: 10, padding: 16, width: '100%' })
const button = { display: 'block', textAlign: 'center', background: ds.teal, color: '#fff', textDecoration: 'none', borderRadius: 4, padding: 15, fontSize: 16, fontWeight: 700 }

export default function PartnerStartPage() {
  const code = decodeURIComponent(window.location.pathname.split('/')[2] || '')
  const [offer, setOffer] = useState(null)        // null = loading, false = not a valid code
  const [pick, setPick] = useState('self')
  useEffect(() => { getPartnerOffer(code || '-').then(setOffer).catch(() => setOffer(false)) }, [code])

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
            <div style={{ marginTop: 12, fontSize: 14, lineHeight: 1.45, color: SOFT }}>Run your hotel or shortlet from booking to checkout.</div>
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
        </>}
        {offer && <>
          <h1 style={{ margin: 0, fontSize: 24, lineHeight: 1.15 }}>How would you like to set up?</h1>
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
    </main>
  )
}
