/**
 * frontend/src/pages/HotelSignupPage.jsx - HOTEL-SIGNUP-1. Public page /start/hotel.
 * Step 1 details and plan -> emailed 6-digit code. Step 2 code + a password -> the hotel exists, waiting for Opsra approval;
 * the owner signs in on the normal page and does the set-up.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { getHotelSignupInfo, getPartnerOffer, startHotelSignup, verifyHotelSignup } from '../services/hotelSignup.service'
import { signupError } from '../services/chatSignup.service'
import { validateDetails, validateCode } from './chatSignupLogic'
import { ds } from '../utils/ds'
import useAuthStore from '../store/authStore'

const SALES_WA = '2348056055896'
const C = { red: '#B3261E' }
const wrap = { minHeight: '100vh', background: ds.light, display: 'flex', justifyContent: 'center', padding: '32px 16px', fontFamily: ds.fontDm }
const card = { background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 16, padding: 24, width: '100%', maxWidth: 480, alignSelf: 'flex-start', boxSizing: 'border-box' }
const label = { display: 'block', fontSize: 13, fontWeight: 600, color: ds.dark, margin: '14px 0 5px' }
const input = { width: '100%', boxSizing: 'border-box', border: `1.5px solid ${ds.border}`, borderRadius: 9, padding: '11px 12px', fontSize: 16, color: ds.dark, background: '#fff', fontFamily: ds.fontDm }
const note = { fontSize: 12.5, color: ds.gray, margin: '6px 0 0' }
const primary = (off) => ({ width: '100%', marginTop: 18, background: off ? ds.gray : ds.teal, color: '#fff', border: 'none', borderRadius: 10, padding: '13px 16px', fontSize: 15, fontWeight: 700, cursor: off ? 'default' : 'pointer', minHeight: 46, fontFamily: ds.fontDm })
const naira = (n) => `₦${Number(n || 0).toLocaleString('en-NG')}`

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
  const [fromLink] = useState(() => (new URLSearchParams(window.location.search).get('code') || '').trim())
  const [offer, setOffer] = useState(null)
  const [typed, setTyped] = useState(fromLink)
  const [showCode, setShowCode] = useState(false)
  const [codeNote, setCodeNote] = useState('')
  const [help, setHelp] = useState(() => ({ choice: new URLSearchParams(window.location.search).get('setup') === 'consultant' ? 'consultant' : 'self', area: '', mode: 'either', share: false }))
  const setH = (k) => (e) => { setHelp((h) => ({ ...h, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })); setError('') }
  const lookUp = useCallback((value) => getPartnerOffer(value).then((found) => { setOffer(found); setCodeNote('') })
    .catch(() => { setOffer(null); setShowCode(true); setCodeNote("That partner code isn't valid. Check it, or leave it empty.") }), [])
  const applyCode = (value) => { if (value.trim()) lookUp(value.trim()) }
  useEffect(() => { if (fromLink) lookUp(fromLink) }, [fromLink, lookUp])
  const wantsHelp = !!offer && help.choice === 'consultant'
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
        partner_code: offer ? offer.code : typed.trim(), setup_choice: offer ? help.choice : '',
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
      setStage('done')
    } catch (err) {
      setStage('code'); setError(signupError(err, 'That did not work. Check the code and try again.'))
    }
  }

  const waLink = `https://wa.me/${SALES_WA}?text=${encodeURIComponent("Hi, I'd like to set up my hotel on Opsra.")}`
  return (
    <main style={wrap}>
      <div style={card}>
        <a href="/hospitality" style={{ fontSize: 13, color: ds.gray, textDecoration: 'none' }}>← Opsra Hospitality</a>
        <h1 style={{ fontSize: 24, lineHeight: 1.2, margin: '10px 0 6px', color: ds.dark }}>Set up your hotel</h1>
        {info?.open && <p style={{ color: ds.gray, fontSize: 14, margin: 0 }}>Set-up is free. Your {info.trial_days}-day free trial starts when Opsra approves your hotel.</p>}

        {info === null && <p style={{ color: ds.gray, fontSize: 14 }}>Loading…</p>}
        {info && !info.open && stage !== 'done' && (
          <div role="status" style={{ background: ds.light, borderRadius: 10, padding: 14, color: ds.dark, fontSize: 14, marginTop: 12 }}>
            <p style={{ margin: '0 0 8px' }}>Sign-ups are not open yet.</p>
            <a href={waLink} target="_blank" rel="noopener noreferrer" style={{ color: ds.teal, fontWeight: 600 }}>Message us on WhatsApp to set up your hotel</a>
          </div>
        )}

        {info?.open && (stage === 'details' || stage === 'sending') && (
          <form onSubmit={submitDetails} noValidate>
            {offer && (
              <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px', background: ds.mint, borderRadius: 10, padding: 14, margin: '14px 0 0', fontSize: 13.5, color: ds.dark }}>
                <dt style={{ color: ds.gray }}>Partner code</dt><dd style={{ margin: 0 }}><strong>{offer.code}</strong> · {offer.name}</dd>
                {offer.discount_pct > 0 && <><dt style={{ color: ds.gray }}>Discount</dt><dd style={{ margin: 0 }}>{offer.discount_pct}% off first payment</dd></>}
                <dt style={{ color: ds.gray }}>Setup</dt>
                <dd style={{ margin: 0 }}>{wantsHelp ? 'With a consultant' : 'On your own'} ·{' '}
                  <button type="button" onClick={() => setHelp((h) => ({ ...h, choice: h.choice === 'consultant' ? 'self' : 'consultant' }))} style={{ background: 'none', border: 0, padding: 0, color: ds.teal, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Change</button></dd>
              </dl>
            )}
            <label style={label} htmlFor={`${uid}-b`}>Hotel or shortlet name</label>
            <input id={`${uid}-b`} style={input} value={form.business_name} maxLength={80} onChange={set('business_name')} autoComplete="organization" />
            <label style={label} htmlFor={`${uid}-n`}>Your name</label>
            <input id={`${uid}-n`} style={input} value={form.full_name} maxLength={80} onChange={set('full_name')} autoComplete="name" />
            <label style={label} htmlFor={`${uid}-e`}>Email</label>
            <input id={`${uid}-e`} style={input} type="email" value={form.email} maxLength={255} onChange={set('email')} autoComplete="email" />
            <label style={label} htmlFor={`${uid}-p`}>Your WhatsApp number</label>
            <input id={`${uid}-p`} style={input} type="tel" inputMode="tel" value={form.phone} maxLength={20} onChange={set('phone')} autoComplete="tel" placeholder="0803 123 4567" />
            {!fromLink && !offer && !showCode && (
              <button type="button" onClick={() => setShowCode(true)} style={{ background: 'none', border: 0, padding: 0, marginTop: 10, color: ds.teal, textDecoration: 'underline', cursor: 'pointer', font: 'inherit', fontSize: 13.5 }}>Have a partner code?</button>
            )}
            {!offer && (showCode || fromLink) && <>
              <label style={label} htmlFor={`${uid}-pc`}>Partner code (optional)</label>
              <input id={`${uid}-pc`} style={{ ...input, textTransform: 'uppercase' }} value={typed} maxLength={20} autoComplete="off" onChange={(e) => { setTyped(e.target.value); setCodeNote(''); setError('') }} onBlur={() => applyCode(typed)} />
              <p role="status" style={{ ...note, color: codeNote ? C.red : ds.gray }}>{codeNote || "A valid code shows the partner's name and discount above."}</p>
            </>}
            {wantsHelp && <>
              <label style={label} htmlFor={`${uid}-a`}>Town or area of the property</label>
              <input id={`${uid}-a`} style={input} value={help.area} maxLength={80} onChange={setH('area')} />
              <fieldset style={{ border: 0, padding: 0, margin: '14px 0 0' }}>
                <legend style={{ fontSize: 13, fontWeight: 600, color: ds.dark, padding: 0, marginBottom: 6 }}>How should the consultant help?</legend>
                <div style={{ display: 'flex', gap: 8 }}>
                  {[['remote', 'Remote'], ['onsite', 'On-site'], ['either', 'Either']].map(([value, text]) => (
                    <label key={value} style={{ flex: 1, textAlign: 'center', minHeight: 44, lineHeight: '40px', borderRadius: 9, cursor: 'pointer', fontSize: 14, color: ds.dark, border: `1.5px solid ${help.mode === value ? ds.teal : ds.border}`, background: help.mode === value ? ds.mint : '#fff' }}>
                      <input type="radio" name="setup_mode" value={value} checked={help.mode === value} onChange={setH('mode')} style={{ marginRight: 6 }} />{text}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5, color: ds.dark, marginTop: 12 }}>
                <input type="checkbox" checked={help.share} onChange={setH('share')} style={{ marginTop: 3 }} />
                <span>Share my name, number and area with a consultant.</span>
              </label>
            </>}
            <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0' }}>
              <legend style={{ fontSize: 13, fontWeight: 600, color: ds.dark, padding: 0, marginBottom: 6 }}>Plan</legend>
              {(info.plans || []).map((p) => (
                <label key={p.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', border: `1.5px solid ${form.plan === p.key ? ds.teal : ds.border}`, background: form.plan === p.key ? ds.mint : '#fff', borderRadius: 10, padding: '10px 12px', marginBottom: 8, cursor: 'pointer' }}>
                  <input type="radio" name="plan" value={p.key} checked={form.plan === p.key} onChange={set('plan')} style={{ marginTop: 3 }} />
                  <span style={{ flex: 1, fontSize: 14, color: ds.dark }}>
                    <strong>{p.label}</strong>
                    {p.caps?.rooms ? <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Up to {p.caps.rooms} rooms</span> : null}
                  </span>
                  {p.monthly_ngn > 0 && <span style={{ fontSize: 13.5, color: ds.dark, whiteSpace: 'nowrap' }}>{naira(p.monthly_ngn)}/month</span>}
                </label>
              ))}
            </fieldset>
            <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set('website')} style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} />
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5, color: ds.dark, marginTop: 12 }}>
              <input type="checkbox" checked={form.accept_terms} onChange={set('accept_terms')} style={{ marginTop: 3 }} />
              <span>I agree to the <a href="/terms" target="_blank" rel="noreferrer">Terms</a> and the <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.</span>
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
              style={{ background: 'none', border: 'none', color: ds.gray, textDecoration: 'underline', cursor: 'pointer', marginTop: 12, fontSize: 13.5 }}>Use different details</button>
          </form>
        )}

        {stage === 'done' && (
          <div role="status">
            <h2 style={{ fontSize: 18, color: ds.dark, margin: '14px 0 8px' }}>Your account is ready</h2>
            {wantsHelp ? <>
              <p style={{ color: ds.gray, fontSize: 14, margin: '0 0 6px' }}>You asked for help with setup. Here is what happens next.</p>
              <ol style={{ color: ds.dark, fontSize: 14, lineHeight: 1.6, paddingLeft: 20, margin: '6px 0 10px' }}>
                <li>We connect you to an available consultant.</li>
                <li>You agree the price and date, and pay the consultant directly.</li>
                <li>They set up with you.</li>
                <li>We check and approve your hotel. Your free trial starts when setup is done, or 30 days after approval at the latest.</li>
              </ol>
              <p style={note}>Have these ready: rooms and prices, staff names, bank account, and the items you sell. You can sign in and start on your own while you wait.</p>
            </> : (
              <p style={{ color: ds.gray, fontSize: 14, margin: '0 0 6px' }}>
                Sign in and set up your rooms, prices, menu, stock items and staff. Bookings and sales open once Opsra approves your hotel.
              </p>
            )}
            {signedIn && <p style={note}>This signs out {signedIn.full_name || signedIn.email} on this device, so you can sign in to your new hotel.</p>}
            <a href="/" onClick={goToSignIn} style={{ ...primary(false), display: 'block', textAlign: 'center', textDecoration: 'none', boxSizing: 'border-box', lineHeight: '20px' }}>Sign in</a>
          </div>
        )}
      </div>
    </main>
  )
}
