/**
 * PIN-1 — sign-in on an approved device: names, PIN pad, asking for a reset code, choosing a new PIN.
 */
import { useCallback, useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import { ds } from '../../utils/ds'
import PinPad from './PinPad'
import { pinPeople, pinLogin, pinForgot, pinReset, pinError, forgetPinDevice, pinResume, setPinResume } from '../../services/pin.service'

const initials = (n) => String(n || '?').split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase()
const h1 = { fontWeight: 800, fontSize: 22, color: ds.dark, margin: '0 0 6px', textAlign: 'center' }
const sub = { fontSize: 14, color: ds.gray, margin: '0 0 18px', textAlign: 'center', lineHeight: 1.55 }
const link = { background: 'none', border: 0, color: ds.tealDark, fontSize: 14, fontWeight: 600, cursor: 'pointer', textDecoration: 'underline', padding: 8, fontFamily: ds.fontDm }
const primary = { width: '100%', minHeight: 50, border: 0, borderRadius: 999, background: ds.teal, color: ds.white, fontSize: 16, fontWeight: 700, fontFamily: ds.fontDm, cursor: 'pointer' }

export default function PinSignIn({ onSignedIn, onUseEmail }) {
  const [info, setInfo] = useState(null)
  const [who, setWho] = useState(null)
  const [step, setStep] = useState('names')      // names | pin | ask | sent | code | new | again
  const [code, setCode] = useState('')
  const [first, setFirst] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [tries, setTries] = useState(0)          // clears the pad

  const fail = useCallback((e) => {
    const x = pinError(e)
    if (x.code === 'DEVICE_REMOVED') { forgetPinDevice(); onUseEmail(x.message); return x }
    setError(x.message); setTries((n) => n + 1)
    return x
  }, [onUseEmail])

  useEffect(() => {
    pinPeople().then((d) => {
      setInfo(d)
      const back = d.people.find((p) => p.id === pinResume())
      if (back && back.has_pin) { setWho(back); setStep('pin') }
    }).catch(fail)
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const go = (next) => { setError(''); setTries((n) => n + 1); setStep(next) }
  const names = () => { setPinResume(null); setWho(null); setCode(''); setFirst(''); go('names') }
  const pick = (p) => { setWho(p); go(!p.has_pin || p.locked ? 'ask' : 'pin') }

  const run = async (fn) => {
    setBusy(true); setError('')
    try { await fn() } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const signIn = (pin) => run(async () => { const s = await pinLogin(who.id, pin); setPinResume(null); await onSignedIn(s) })
  const ask = () => run(async () => { await pinForgot(who.id); go('sent') })
  const chosen = (pin) => { setFirst(pin); go('again') }
  const confirm = async (pin) => {
    if (pin !== first) { go('new'); setError('The two PINs did not match. Choose again.'); return }
    setBusy(true); setError('')
    try { const s = await pinReset(who.id, code, pin); setPinResume(null); await onSignedIn(s) }
    catch (e) { const x = fail(e); if (x.code === 'VALIDATION_ERROR') { setStep('new') } else if (x.code !== 'DEVICE_REMOVED') setStep('code') }
    finally { setBusy(false) }
  }

  const firstName = String(who?.name || '').split(' ')[0]
  const giver = who?.manager ? 'the owner' : 'your manager'
  const Giver = giver.charAt(0).toUpperCase() + giver.slice(1)
  const msg = error && <p role="alert" style={{ fontSize: 14, color: '#B3261E', textAlign: 'center', margin: '0 0 14px' }}>{error}</p>
  const foot = (children) => <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>{children}</div>

  if (step === 'names') return (
    <div>
      <h1 style={h1}>Who is signing in?</h1>
      <p style={sub}>{info ? `${info.business} · ${info.device_name}` : 'Loading…'}</p>
      {msg}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, maxHeight: '46vh', overflowY: 'auto' }}>
        {(info?.people || []).map((p) => (
          <button key={p.id} type="button" onClick={() => pick(p)} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '14px 8px', border: `1px solid ${ds.border}`, borderRadius: 14, background: ds.white, cursor: 'pointer', fontFamily: ds.fontDm }}>
            <span aria-hidden="true" style={{ width: 44, height: 44, borderRadius: '50%', background: ds.mint, color: ds.tealDark, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{initials(p.name)}</span>
            <span style={{ fontSize: 14, fontWeight: 600, color: ds.dark }}>{p.name}</span>
            {!p.has_pin && <span style={{ fontSize: 12, color: ds.gray }}>Set up PIN</span>}
            {p.locked && <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#B3261E' }}><Lock size={12} aria-hidden="true" />Locked</span>}
          </button>))}
      </div>
      {info && info.people.length === 0 && <p style={sub}>No staff can use a PIN on this device yet.</p>}
      {foot(<button type="button" style={link} onClick={() => onUseEmail()}>Sign in with email and password</button>)}
    </div>)

  if (step === 'pin') return (
    <div>
      <h1 style={h1}>Hello, {firstName}</h1>
      <p style={sub}>Enter your 6-digit PIN</p>
      {msg}
      <PinPad busy={busy} onDone={signIn} resetKey={`pin${tries}`} />
      {foot(<><button type="button" style={link} onClick={names}>Not you?</button><button type="button" style={link} onClick={() => go('ask')}>Forgot PIN?</button></>)}
    </div>)

  if (step === 'ask') return (
    <div>
      <h1 style={h1}>{who.has_pin ? 'Ask for a PIN reset' : 'Set up your PIN'}</h1>
      <p style={sub}>{who.locked ? 'Your PIN is locked. ' : ''}{Giver} will be told, and will give you a 4-digit code.</p>
      {msg}
      <button type="button" style={primary} disabled={busy} onClick={ask}>{who.has_pin ? 'Ask for a PIN reset' : 'Ask for a code'}</button>
      {foot(<><button type="button" style={link} onClick={() => go('code')}>I have my code</button><button type="button" style={link} onClick={names}>Back to names</button></>)}
    </div>)

  if (step === 'sent') return (
    <div>
      <h1 style={h1}>Request sent</h1>
      <p style={sub}>Ask {giver} for your code. It works on this device only, for 15 minutes.</p>
      <button type="button" style={primary} onClick={() => go('code')}>I have my code</button>
      {foot(<button type="button" style={link} onClick={names}>Back to names</button>)}
    </div>)

  if (step === 'code') return (
    <form onSubmit={(e) => { e.preventDefault(); if (code.length === 4) go('new') }}>
      <h1 style={h1}>Enter your code</h1>
      <p style={sub}>The 4 digits {giver} gave you.</p>
      {msg}
      <input aria-label="4-digit code" autoFocus inputMode="numeric" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
        style={{ width: '100%', boxSizing: 'border-box', textAlign: 'center', letterSpacing: '0.4em', fontSize: 28, padding: 12, border: `1.5px solid ${ds.border}`, borderRadius: 14, marginBottom: 14, color: ds.dark, fontFamily: ds.fontDm }} />
      <button type="submit" style={{ ...primary, opacity: code.length === 4 ? 1 : 0.5 }} disabled={code.length !== 4}>Continue</button>
      {foot(<button type="button" style={link} onClick={names}>Back to names</button>)}
    </form>)

  return (
    <div>
      <h1 style={h1}>{step === 'new' ? 'Choose a new PIN' : 'Enter it again'}</h1>
      <p style={sub}>{step === 'new' ? '6 digits that only you know.' : 'To make sure it is right.'}</p>
      {msg}
      <PinPad busy={busy} onDone={step === 'new' ? chosen : confirm} resetKey={`${step}${tries}`} />
      {foot(<button type="button" style={link} onClick={names}>Back to names</button>)}
    </div>)
}
