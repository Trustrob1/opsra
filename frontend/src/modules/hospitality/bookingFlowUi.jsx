/**
 * frontend/src/modules/hospitality/bookingFlowUi.jsx
 * BOOKING-FLOW-2 — the small pieces the guided New booking uses: the six-step progress bar, the "what to do now" header
 * for each step, the Back / Next bar, plus the counter, segmented buttons and quick-choice style.
 */
import { Check, Minus, Plus, Sparkles, ArrowLeft, ArrowRight } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, disabled } from '../inventory/stockUi'

export const STEPS = ['Dates', 'Rooms needed', 'Choose rooms', 'Guests', 'Payment', 'Review']
export const GREEN = '#136B3A'

export const quick = (on) => ({ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 38, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 600,
  border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', color: on ? ds.tealDark : ds.dark })
export const note = (tone) => ({ margin: '10px 0 0', padding: '10px 12px', borderRadius: 10, fontSize: 14,
  background: tone === 'warn' ? '#FFF7E0' : '#F2F5FD', border: `1px solid ${tone === 'warn' ? '#F0D78A' : '#C9D6F7'}`, color: tone === 'warn' ? '#7A5300' : ds.dark })

export function Counter({ value, onChange, min = 0, max = 99, label }) {
  const b = { width: 42, height: 42, border: 0, background: '#fff', color: ds.teal, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', border: `1.5px solid ${ds.border}`, borderRadius: 10, overflow: 'hidden', background: '#fff' }}>
      <button type="button" style={{ ...b, opacity: value <= min ? 0.4 : 1, cursor: value <= min ? 'not-allowed' : 'pointer' }} disabled={value <= min} aria-label={`Fewer ${label}`} onClick={() => onChange(value - 1)}><Minus size={18} aria-hidden="true" /></button>
      <span style={{ minWidth: 38, textAlign: 'center', fontWeight: 700, fontSize: 16, color: ds.dark }} aria-live="polite">{value}</span>
      <button type="button" style={{ ...b, opacity: value >= max ? 0.4 : 1, cursor: value >= max ? 'not-allowed' : 'pointer' }} disabled={value >= max} aria-label={`More ${label}`} onClick={() => onChange(value + 1)}><Plus size={18} aria-hidden="true" /></button>
    </div>)
}

export function Seg({ value, options, onChange, label }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 1, background: ds.border, border: `1.5px solid ${ds.border}`, borderRadius: 10, overflow: 'hidden' }}>
      {options.map(([k, v]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
          style={{ minHeight: 42, padding: '0 16px', border: 0, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, background: value === k ? ds.mint : '#fff', color: value === k ? ds.tealDark : ds.dark, fontWeight: value === k ? 700 : 600 }}>{v}</button>))}
    </div>)
}

/** The six steps across the top (wide screens). Steps already done can be tapped to go back. */
export function Stepper({ step, onGo, values }) {
  return (
    <nav aria-label="Booking steps" style={{ display: 'flex', gap: 10 }}>
      {STEPS.map((name, i) => {
        const done = i < step, on = i === step
        const bar = done ? GREEN : on ? ds.teal : ds.border
        const inner = (
          <>
            <div style={{ height: 5, borderRadius: 3, background: bar, marginBottom: 10 }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 24, height: 24, borderRadius: '50%', flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, background: done ? GREEN : on ? ds.teal : '#E3E7EE', color: done || on ? '#fff' : '#4A5568' }}>
                {done ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : i + 1}</span>
              <span style={{ fontSize: 14, fontWeight: on ? 700 : 600, color: done ? GREEN : on ? ds.tealDark : '#4A5568', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
            </div>
            <div style={{ fontSize: 13, color: ds.gray, margin: '3px 0 0 32px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minHeight: 17 }}>{done ? values[i] : ''}</div>
          </>)
        return done
          ? <button key={name} type="button" onClick={() => onGo(i)} aria-label={`Go back to ${name}`} style={{ flex: 1, minWidth: 0, background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit' }}>{inner}</button>
          : <div key={name} aria-current={on ? 'step' : undefined} style={{ flex: 1, minWidth: 0 }}>{inner}</div>
      })}
    </nav>)
}

/** The thin progress bar on phones. */
export function PhoneProgress({ step }) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
        <strong style={{ color: ds.dark }}>{STEPS[step]}</strong><span style={{ color: ds.gray, fontSize: 14 }}>Step {step + 1} of 6</span></div>
      <div style={{ display: 'flex', gap: 4 }} aria-hidden="true">
        {STEPS.map((s, i) => <span key={s} style={{ flex: 1, height: 5, borderRadius: 3, background: i < step ? GREEN : i === step ? ds.teal : ds.border }} />)}
      </div>
    </div>)
}

/** "Step 3 of 6: what to do now" — tells the receptionist what this screen is for, so they never have to guess. */
export function Guide({ n, title, text }) {
  return (
    <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', background: '#F2F5FD', border: '1px solid #C9D6F7', borderRadius: 12, padding: '14px 16px', marginBottom: 18 }}>
      <span style={{ width: 40, height: 40, borderRadius: '50%', background: ds.teal, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Sparkles size={20} aria-hidden="true" /></span>
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.06em', color: ds.tealDark }}>STEP {n} OF 6</div>
        <h2 style={{ margin: '2px 0 2px', fontSize: 21, color: ds.dark }}>{title}</h2>
        <div style={{ fontSize: 15, color: '#2B3647' }}>{text}</div>
      </div>
    </div>)
}

export function StepCard({ label, children }) {
  return <section style={{ ...card, padding: '22px 24px' }} aria-label={label}>{children}</section>
}

/** Back and Next. Next names the next step. When it can't be pressed, one plain line says what is missing.
 *  On phones (sticky) it sits at the bottom of the screen with the total beside the button. */
export function NavBar({ onBack, backLabel, onNext, nextLabel, canNext, why, busy, last, sticky, totalText }) {
  const nextBtn = (
    <button type="button" style={{ ...disabled(btnP, !canNext || busy), minHeight: last ? 52 : 46, fontSize: last ? 16 : 15, minWidth: sticky ? 150 : undefined }} disabled={!canNext || busy} onClick={onNext}>
      {last && <Check size={18} aria-hidden="true" />}{nextLabel}{!last && <ArrowRight size={16} aria-hidden="true" />}</button>)
  const whyLine = !canNext && why && <div role="status" style={{ textAlign: sticky ? 'center' : 'right', color: '#8A5A00', fontWeight: 600, fontSize: 14, marginBottom: 8 }}>{why}</div>
  if (sticky) {
    return (
      <div style={{ position: 'sticky', bottom: 0, zIndex: 5, background: '#fff', borderTop: `1px solid ${ds.border}`, margin: '22px -24px -22px', padding: '10px 16px 14px', boxShadow: '0 -4px 16px rgba(0,0,0,0.06)' }}>
        {whyLine}
        {totalText && <div style={{ fontWeight: 700, color: ds.dark, fontSize: 14, textAlign: 'center', marginBottom: 8 }}>{totalText}</div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {onBack && <button type="button" style={{ ...btnG, minHeight: 46, minWidth: 46, padding: 0 }} aria-label={backLabel || 'Back'} onClick={onBack}><ArrowLeft size={18} aria-hidden="true" /></button>}
          <div style={{ flex: 1, minWidth: 0, display: 'grid' }}>{nextBtn}</div>
        </div>
      </div>)
  }
  return (
    <div style={{ marginTop: 22, paddingTop: 18, borderTop: `1px solid ${ds.border}` }}>
      {whyLine}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        {onBack ? <button type="button" style={{ ...btnG, minHeight: 46 }} onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />{backLabel || 'Back'}</button> : <span />}
        {nextBtn}
      </div>
    </div>)
}
