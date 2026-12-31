/**
 * frontend/src/pages/HotelSignupPage.jsx - HOTEL-SIGNUP-1. Public page /start/hotel.
 * PARTNER-SIGNUP-4: photo page with the form on it; anyone can ask for a consultant, with or without a partner code.
 * Step 1 details and plan -> emailed 6-digit code. Step 2 code + a password -> the hotel exists, waiting for Opsra approval;
 * the owner signs in on the normal page and does the set-up.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { getHotelSignupInfo, getPartnerOffer, startHotelSignup, verifyHotelSignup } from '../services/hotelSignup.service'
import { signupError } from '../services/chatSignup.service'
import { validateDetails, validateCode } from './chatSignupLogic'
import { ds } from '../utils/ds'
import useAuthStore from '../store/authStore'
import WebsiteBar from '../shared/WebsiteBar'
import DemoForm from '../shared/DemoForm'
import { INK, TEXT, GREY, LINE, TINT, RADIUS, CARD_RADIUS, inkButton } from '../shared/publicTheme'
import './HotelSignupPage.css'
import { salesWaLink, recallPartner, forgetPartner, SALES_TEL, SALES_DISPLAY } from '../utils/salesContact'
import PlanByRooms from './PlanByRooms'

const C = { red: '#B3261E' }
const label = { display: 'block', fontSize: 13, fontWeight: 700, color: TEXT, margin: '14px 0 6px' }
const input = { width: '100%', boxSizing: 'border-box', border: '1px solid #D9DCE3', borderRadius: RADIUS, padding: '12px', fontSize: 16, color: TEXT, background: '#fff', fontFamily: ds.fontDm }
const note = { fontSize: 12.5, color: GREY, margin: '6px 0 0' }
const primary = (off) => ({ ...inkButton, marginTop: 18, background: off ? GREY : INK, cursor: off ? 'default' : 'pointer' })

const Icon = ({ children }) => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)

export default function HotelSignupPage() {
  const uid = useId()
  const [info, setInfo] = useState(null)
  const [stage, setStage] = useState('details')       // details | sending | code | verifying | done
  const [form, setForm] = useState(() => {
    const asked = new URLSearchParams(window.location.search).get('plan')
    return { business_name: '', full_name: '', email: '', phone: '', plan: asked && asked.startsWith('hotel_') ? asked : 'hotel_operations', accept_terms: false, website: '' }
  })
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [requestId, setRequestId] = useState('')
  const [hint, setHint] = useState('')
  const [error, setError] = useState('')
  // PARTNER-SIGNUP-1: the code from a partner's link is locked; anyone else can type one.
  const [urlCode] = useState(() => (new URLSearchParams(window.location.search).get('code') || '').trim())
  // A visitor who opened a partner's link earlier, looked around and came back still counts for that partner.
  const [fromLink] = useState(() => urlCode || recallPartner())
  const [offer, setOffer] = useState(null)
  const [typed, setTyped] = useState(fromLink)
  const [showCode, setShowCode] = useState(false)
  const [codeNote, setCodeNote] = useState('')
  const [help, setHelp] = useState(() => ({ choice: new URLSearchParams(window.location.search).get('setup') === 'consultant' ? 'consultant' : 'self', area: '', mode: 'either', share: false }))
  const setH = (k) => (e) => { setHelp((h) => ({ ...h, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })); setError('') }
  const lookUp = useCallback((value) => getPartnerOffer(value).then((found) => { setOffer(found); setCodeNote('') })
    .catch(() => { setOffer(null); setShowCode(true); setCodeNote("That partner code isn't valid. Check it, or leave it empty.") }), [])
  const applyCode = (value) => { if (value.trim()) lookUp(value.trim()) }
  useEffect(() => {
    if (urlCode) lookUp(urlCode)
    // A remembered code that no longer works is dropped without troubling the visitor.
    else if (fromLink) getPartnerOffer(fromLink).then(setOffer).catch(() => { forgetPartner(); setTyped('') })
  }, [urlCode, fromLink, lookUp])
  const wantsHelp = help.choice === 'consultant'
  const [demo, setDemo] = useState(false)             // Book a demo swaps the form out, keeping what was typed
  const signedIn = useAuthStore((s) => s.user)        // HOTEL-SIGNUP-1a: someone else's session on this device

  // Sign in must open the sign-in page, not whichever account is already open here.
  const goToSignIn = (e) => { e.preventDefault(); useAuthStore.getState().clearAuth(); window.location.assign('/') }

  useEffect(() => { getHotelSignupInfo().then(setInfo).catch(() => setInfo({ open: false })) }, [])
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })); setError('') }

  async function submitDetails(e) {
    e.preventDefault()
    let problem = validateDetails(form)
    if (!problem && wantsHelp && help.area.trim().length < 2) problem = 'Enter the town or area of the property.'
    if (!problem && wantsHelp && !help.share) problem = 'Tick the box to share your details with a consultant.'
    if (problem) return setError(problem)
    setStage('sending'); setError('')
    try {
      const res = await startHotelSignup({ ...form, business_name: form.business_name.trim(), full_name: form.full_name.trim(), email: form.email.trim(), phone: form.phone.trim(),
        partner_code: offer ? offer.code : typed.trim(), setup_choice: help.choice,
        ...(wantsHelp ? { setup_mode: help.mode, area: help.area.trim(), share_consent: help.share } : {}) })
      setRequestId(res.request_id); setHint(res.email_hint || ''); setStage('code')
    } catch (err) {
      setStage('details'); setError(signupError(err, 'We could not start that just now. Please try again in a moment.'))
    }
  }

  async function submitCode(e) {
    e.preventDefault()
    const problem = validateCode(code, password)
    if (problem) return setError(problem)
    setStage('verifying'); setError('')
    try {
      await verifyHotelSignup(requestId, code.replace(/\D/g, ''), password)
      forgetPartner()
      setStage('done')
    } catch (err) {
      setStage('code'); setError(signupError(err, 'That did not work. Check the code and try again.'))
    }
  }

  const waLink = salesWaLink("Hi, I'd like to set up my hotel on Opsra.")
  const partnerCard = offer && (
    <div className="hs-partner">
      <div>
        <div className="hs-eyebrow">FROM YOUR PARTNER</div>
        <div style={{ fontSize: 15, fontWeight: 700 }}>{offer.name} · {offer.code}</div>
      </div>
      {offer.discount_pct > 0 && <div className="hs-badge">{offer.discount_pct}% off first payment</div>}
    </div>
  )
  return (
    <main className="hs-page" style={{ fontFamily: ds.fontDm }}>
      <div className="hs-photo" aria-hidden="true" />
      <header className="hs-top">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <a href={fromLink ? `/go/${encodeURIComponent(fromLink)}` : '/hospitality'} aria-label="Back" style={{ display: 'flex', color: '#fff', padding: 6, marginLeft: -6 }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
          </a>
          <a href="/hospitality" target="_blank" rel="noopener" style={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.3px', color: '#fff', textDecoration: 'none' }}>
            Opsra <span style={{ fontWeight: 500 }}>Hospitality</span>
          </a>
        </div>
        <nav className="hs-nav">
          <a href="/hospitality" target="_blank" rel="noopener">Visit website</a>
        </nav>
      </header>

      <div className="hs-body">
        <section className="hs-hero">
          <p className="hs-headline">Run your hotel from booking to checkout.</p>
          <p className="hs-sub">Bookings, rooms, food and drinks, stock and payments in one place.</p>
          {partnerCard}
        </section>
        <div className="hs-card">
        {demo && <DemoForm code={offer ? offer.code : ''} onBack={() => setDemo(false)} style={{ padding: 0 }} />}
        <div style={{ display: demo ? 'none' : 'block' }}>
        <h1 style={{ fontSize: 24, lineHeight: 1.15, letterSpacing: '-0.5px', margin: '0 0 6px', color: TEXT }}>Set up your hotel</h1>
        {info?.open && <p style={{ color: GREY, fontSize: 14, margin: 0 }}>{wantsHelp
          ? `Nothing to pay Opsra today. Your ${info.trial_days}-day free trial starts when setup is done, or 30 days after approval at the latest.`
          : `Set-up is free. Your ${info.trial_days}-day free trial starts when Opsra approves your hotel.`}</p>}

        {(stage === 'details' || stage === 'sending') && (
          <section aria-label="Talk to us first" style={{ marginTop: 14 }}>
            <div style={{ fontSize: 13, color: GREY, marginBottom: 6 }}>Prefer to talk to someone first? {SALES_DISPLAY}</div>
            <div className="hs-talk">
              <a href={waLink} target="_blank" rel="noopener noreferrer">
                <Icon><path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z" /></Icon>WhatsApp
              </a>
              <a href={`tel:${SALES_TEL}`}>
                <Icon><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></Icon>Call us
              </a>
              <button type="button" onClick={() => { setDemo(true); window.scrollTo(0, 0) }}>
                <Icon><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></Icon>Book a demo
              </button>
            </div>
          </section>
        )}
        {partnerCard && <div className="hs-partner-phone">{partnerCard}</div>}
        {info === null && <p style={{ color: GREY, fontSize: 14 }}>Loading…</p>}
        {info && !info.open && stage !== 'done' && (
          <div role="status" style={{ background: TINT, borderRadius: CARD_RADIUS, padding: 14, color: TEXT, fontSize: 14, marginTop: 12 }}>
            <p style={{ margin: '0 0 8px' }}>Sign-ups are not open yet.</p>
            <a href={waLink} target="_blank" rel="noopener noreferrer" style={{ color: TEXT, fontWeight: 600 }}>Message us on WhatsApp to set up your hotel</a>
          </div>
        )}

        {info?.open && (stage === 'details' || stage === 'sending') && (
          <form onSubmit={submitDetails} noValidate>
            <fieldset className="hs-choose">
              <legend style={{ fontSize: 13, fontWeight: 700, color: TEXT, padding: 0, marginBottom: 6 }}>Who will set up your hotel?</legend>
              <div style={{ display: 'flex', gap: 8 }}>
                {[['self', 'I’ll do it myself', 'Free'], ['consultant', 'Use a consultant', 'Paid. You agree the price.']].map(([value, title, sub]) => (
                  <label key={value} className={help.choice === value ? 'hs-option on' : 'hs-option'}>
                    <input type="radio" name="setup_choice" value={value} checked={help.choice === value} onChange={setH('choice')} />
                    <span><strong>{title}</strong><small>{sub}</small></span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="hs-row">
              <div>
              <label style={label} htmlFor={`${uid}-b`}>Hotel or shortlet name</label>
              <input id={`${uid}-b`} style={input} value={form.business_name} maxLength={80} onChange={set('business_name')} autoComplete="organization" />
              </div>
              <div>
              <label style={label} htmlFor={`${uid}-n`}>Your name</label>
              <input id={`${uid}-n`} style={input} value={form.full_name} maxLength={80} onChange={set('full_name')} autoComplete="name" />
              </div>
            </div>
            <div className="hs-row">
              <div>
              <label style={label} htmlFor={`${uid}-e`}>Email</label>
              <input id={`${uid}-e`} style={input} type="email" value={form.email} maxLength={255} onChange={set('email')} autoComplete="email" />
              </div>
              <div>
              <label style={label} htmlFor={`${uid}-p`}>Your WhatsApp number</label>
              <input id={`${uid}-p`} style={input} type="tel" inputMode="tel" value={form.phone} maxLength={20} onChange={set('phone')} autoComplete="tel" placeholder="0803 123 4567" />
              </div>
            </div>
            {!urlCode && !offer && !showCode && (
              <button type="button" onClick={() => setShowCode(true)} style={{ background: 'none', border: 0, padding: 0, marginTop: 10, color: TEXT, textDecoration: 'underline', cursor: 'pointer', font: 'inherit', fontSize: 13.5 }}>Have a partner code?</button>
            )}
            {!offer && (showCode || urlCode) && <>
              <label style={label} htmlFor={`${uid}-pc`}>Partner code (optional)</label>
              <input id={`${uid}-pc`} style={{ ...input, textTransform: 'uppercase' }} value={typed} maxLength={20} autoComplete="off" onChange={(e) => { setTyped(e.target.value); setCodeNote(''); setError('') }} onBlur={() => applyCode(typed)} />
              <p role="status" style={{ ...note, color: codeNote ? C.red : ds.gray }}>{codeNote || "A valid code shows the partner's name and discount."}</p>
            </>}
            {wantsHelp && <>
              <label style={label} htmlFor={`${uid}-a`}>Town or area of the property</label>
              <input id={`${uid}-a`} style={input} value={help.area} maxLength={80} onChange={setH('area')} />
              <fieldset style={{ border: 0, padding: 0, margin: '14px 0 0' }}>
                <legend style={{ fontSize: 13, fontWeight: 600, color: TEXT, padding: 0, marginBottom: 6 }}>How should the consultant help?</legend>
                <div style={{ display: 'flex', gap: 8 }}>
                  {[['remote', 'Remote'], ['onsite', 'On-site'], ['either', 'Either']].map(([value, text]) => (
                    <label key={value} style={{ flex: 1, textAlign: 'center', minHeight: 44, lineHeight: '40px', borderRadius: RADIUS, cursor: 'pointer', fontSize: 14, color: TEXT, border: `1.5px solid ${help.mode === value ? INK : LINE}`, background: help.mode === value ? TINT : '#fff' }}>
                      <input type="radio" name="setup_mode" value={value} checked={help.mode === value} onChange={setH('mode')} style={{ marginRight: 6, accentColor: INK }} />{text}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5, color: TEXT, marginTop: 12 }}>
                <input type="checkbox" checked={help.share} onChange={setH('share')} style={{ marginTop: 3, accentColor: INK }} />
                <span>Share my name, number and area with a consultant.</span>
              </label>
            </>}
            <PlanByRooms plans={info.plans || []} annualMonths={info.annual_months || 0} value={form.plan} onChange={(plan) => { setForm((f) => ({ ...f, plan })); setError('') }} />
            <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set('website')} style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} />
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5, color: TEXT, marginTop: 12 }}>
              <input type="checkbox" checked={form.accept_terms} onChange={set('accept_terms')} style={{ marginTop: 3, accentColor: INK }} />
              <span>I agree to the <a href="/terms" target="_blank" rel="noreferrer" style={{ color: TEXT }}>Terms</a> and the <a href="/privacy" target="_blank" rel="noreferrer" style={{ color: TEXT }}>Privacy Policy</a>.</span>
            </label>
            <div aria-live="polite">{error && <p role="alert" style={{ color: C.red, fontSize: 13.5, margin: '10px 0 0' }}>{error}</p>}</div>
            <button type="submit" style={primary(stage === 'sending')} disabled={stage === 'sending'}>{stage === 'sending' ? 'Sending your code…' : 'Email me a code'}</button>
          </form>
        )}

        {info?.open && (stage === 'code' || stage === 'verifying') && (
          <form onSubmit={submitCode} noValidate>
            <label style={label} htmlFor={`${uid}-c`}>Enter your code</label>
            <input id={`${uid}-c`} style={{ ...input, letterSpacing: 4, fontSize: 20 }} value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000000" autoFocus onChange={(e) => { setCode(e.target.value); setError('') }} />
            <p style={note}>We emailed a 6-digit code to {hint || 'you'}. It works for 15 minutes. If it has not arrived, check spam. If that email already has an Opsra account, we sent sign-in help instead of a code.</p>
            <label style={label} htmlFor={`${uid}-w`}>Choose a password</label>
            <input id={`${uid}-w`} style={input} type="password" value={password} maxLength={72} autoComplete="new-password" onChange={(e) => { setPassword(e.target.value); setError('') }} />
            <p style={note}>At least 8 characters. You will use it with your email to sign in.</p>
            <div aria-live="polite">{error && <p role="alert" style={{ color: C.red, fontSize: 13.5, margin: '10px 0 0' }}>{error}</p>}</div>
            <button type="submit" style={primary(stage === 'verifying')} disabled={stage === 'verifying'}>{stage === 'verifying' ? 'Creating your account…' : 'Create my account'}</button>
            <button type="button" onClick={() => { setStage('details'); setCode(''); setPassword(''); setError('') }}
              style={{ background: 'none', border: 'none', color: GREY, textDecoration: 'underline', cursor: 'pointer', marginTop: 12, fontSize: 13.5 }}>Use different details</button>
          </form>
        )}

        {stage === 'done' && (
          <div role="status">
            <h2 style={{ fontSize: 18, color: TEXT, margin: '14px 0 8px' }}>Your account is ready</h2>
            {wantsHelp ? <>
              <p style={{ color: GREY, fontSize: 14, margin: '0 0 6px' }}>You asked for help with setup. Here is what happens next.</p>
              <ol style={{ color: TEXT, fontSize: 14, lineHeight: 1.6, paddingLeft: 20, margin: '6px 0 10px' }}>
                <li>We connect you to an available consultant.</li>
                <li>You agree the price and date, and pay the consultant directly.</li>
                <li>They set up with you.</li>
                <li>We check and approve your hotel. Your free trial starts when setup is done, or 30 days after approval at the latest.</li>
              </ol>
              <p style={note}>Have these ready: rooms and prices, staff names, bank account, and the items you sell. You can sign in and start on your own while you wait.</p>
            </> : (
              <p style={{ color: GREY, fontSize: 14, margin: '0 0 6px' }}>
                Sign in and set up your rooms, prices, menu, stock items and staff. Bookings and sales open once Opsra approves your hotel.
              </p>
            )}
            {signedIn && <p style={note}>This signs out {signedIn.full_name || signedIn.email} on this device, so you can sign in to your new hotel.</p>}
            <a href="/" onClick={goToSignIn} style={{ ...primary(false), display: 'block', textAlign: 'center', textDecoration: 'none', boxSizing: 'border-box', lineHeight: '20px' }}>Sign in</a>
          </div>
        )}
        </div>
        <div style={{ borderTop: `1px solid ${LINE}`, margin: '20px -28px -26px' }} className="hs-foot"><WebsiteBar /></div>
        </div>
      </div>
    </main>
  )
}
