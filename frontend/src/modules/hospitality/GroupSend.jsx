/**
 * frontend/src/modules/hospitality/GroupSend.jsx
 * BOOKING-FLOW-2b — sending a guest their payment details from a group booking.
 *   SendDraft  shows the message first so the front desk can change the wording, pick WhatsApp, SMS or email, then opens that app.
 *   ReasonBox  asks why before a group's unpaid rooms are released or the whole group is cancelled. A reason is always needed.
 * Opsra never sends anything by itself: the front desk presses send in the other app.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled } from '../inventory/stockUi'
import { sendLink, VIA } from './payLinks'
import ViaIcon from './ViaIcon'
import Ic from './BtnIcon'

const chip = (on) => ({ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 38, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 600,
  border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', color: on ? ds.tealDark : ds.dark })

export function SendDraft({ row, via, step, onOpen, onSkip }) {
  const [text, setText] = useState(row.message || '')
  const [v, setV] = useState(via)
  const link = sendLink(v, { ...row, message: text })
  const label = (VIA.find(([k]) => k === v) || [])[1]
  const last = !step || step.i >= step.n
  return (
    <div role="group" aria-label={`Message to ${row.guest_name}`} style={{ ...card, display: 'grid', gap: 10, borderColor: ds.teal }}>
      <div style={{ color: ds.dark }}>
        <strong>{step ? `Message ${step.i} of ${step.n} · ` : ''}{row.guest_name}</strong>
        <span style={{ color: ds.gray }}> · room {row.unit_number}</span>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} aria-label="Send by">
        {VIA.map(([k, l]) => <button key={k} type="button" aria-pressed={v === k} disabled={!sendLink(k, row)} title={sendLink(k, row) ? '' : `No ${k === 'email' ? 'email' : 'phone number'} for this guest`}
          style={{ ...chip(v === k), opacity: sendLink(k, row) ? 1 : 0.45, cursor: sendLink(k, row) ? 'pointer' : 'not-allowed' }} onClick={() => setV(k)}><ViaIcon via={k} />{l}</button>)}
      </div>
      <div><label style={lab} htmlFor="sd-text">The message. You can change it.</label>
        <textarea id="sd-text" style={{ ...inp, minHeight: 120, height: 'auto', padding: '10px 12px', resize: 'vertical', lineHeight: 1.45 }} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></div>
      {text !== (row.message || '') && <div><button type="button" style={{ background: 'none', border: 0, padding: 0, color: ds.tealDark, textDecoration: 'underline', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14 }} onClick={() => setText(row.message || '')}><Ic n="again" />Use the standard message again</button></div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={{ ...disabled(btnP, !link || !text.trim()), display: 'inline-flex', alignItems: 'center', gap: 8 }} disabled={!link || !text.trim()} onClick={() => onOpen(v, text)}>
          <ViaIcon via={v} color="#fff" />Open {label}</button>
        <button type="button" style={btnG} onClick={onSkip}>{step && !last ? <Ic n="skip" /> : null}{step && !last ? 'Skip this guest' : 'Cancel'}</button>
      </div>
      <div style={{ color: ds.gray, fontSize: 13.5 }}>{label} opens with this message ready. You press send there. Opsra does not send it for you.</div>
    </div>)
}

export function ReasonBox({ title, text, presets = [], confirm, keepLabel = 'Keep them', onConfirm, onCancel, busy }) {
  const [reason, setReason] = useState('')
  const ok = reason.trim().length >= 3
  return (
    <div role="alert" style={{ ...card, display: 'grid', gap: 10, borderColor: '#E5C27A', background: '#FFFBF2' }}>
      <strong style={{ color: ds.dark }}>{title}</strong>
      {text}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{presets.map((p) => <button key={p} type="button" aria-pressed={reason === p} style={chip(reason === p)} onClick={() => setReason(p)}>{p}</button>)}</div>
      <div><label style={lab} htmlFor="rb-reason">Why? (required)</label>
        <input id="rb-reason" style={inp} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Write the reason" /></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={disabled(btnP, busy || !ok)} disabled={busy || !ok} onClick={() => onConfirm(reason.trim())}>{confirm}</button>
        <button type="button" style={btnG} onClick={onCancel}>{keepLabel}</button>
      </div>
      {!ok && <div role="status" style={{ color: ds.gray, fontSize: 13.5 }}>Choose a reason or write one to go on.</div>}
    </div>)
}
