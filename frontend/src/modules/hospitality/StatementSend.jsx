/**
 * frontend/src/modules/hospitality/StatementSend.jsx
 * LEDGER-2 / LEDGER-4 — one Send button on the statement, opening Print, Email and WhatsApp.
 * Print opens the PDF. WhatsApp opens the guest's chat with a private link already typed. Email goes to the address on the
 * booking, or asks for one when there is none.
 */
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnG, btnP, disabled, inp, lab, errBox } from '../inventory/stockUi'
import { getStatementPdf, getStatementShare, emailStatement, hospError } from '../../services/hospitality.service'
import Ic from './BtnIcon'

const small = { ...btnG, minHeight: 44, padding: '0 12px', whiteSpace: 'nowrap' }
const item = { ...btnG, minHeight: 44, border: 0, justifyContent: 'flex-start', width: '100%' }

// A new tab must be opened by the tap itself, before anything is fetched, or the browser blocks it
const openTab = () => { const w = window.open('', '_blank'); if (w) w.opener = null; return w }

export default function StatementSend({ reservationId, onSent, triggerStyle, label = 'Send', inline = false }) {
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState(null)       // { ok, text }
  const [ask, setAsk] = useState(false)        // no email on the booking: type one
  const [email, setEmail] = useState('')
  const [open, setOpen] = useState(false)

  const fail = (e, fallback) => setNote({ ok: false, text: hospError(e, fallback) })

  const print = async () => {
    const tab = openTab()
    setBusy('print'); setNote(null)
    try {
      const url = URL.createObjectURL(await getStatementPdf(reservationId))
      if (tab) tab.location = url
      else { const a = document.createElement('a'); a.href = url; a.download = 'Statement.pdf'; a.click() }
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) { tab?.close(); fail(e, 'The statement could not be made. Please try again.') } finally { setBusy('') }
  }

  const whatsapp = async () => {
    const tab = openTab()
    setBusy('wa'); setNote(null)
    try {
      const s = await getStatementShare(reservationId)
      if (!s.wa_link) { tab?.close(); setNote({ ok: false, text: 'Add the guest’s phone number to send by WhatsApp.' }); return }
      const url = `${s.wa_link}?text=${encodeURIComponent(s.text)}`
      if (tab) tab.location = url
      else window.location.assign(url)
    } catch (e) { tab?.close(); fail(e) } finally { setBusy('') }
  }

  const send = async (typed) => {
    setBusy('email'); setNote(null)
    try {
      const out = await emailStatement(reservationId, typed)
      setAsk(false); setEmail(''); setNote({ ok: true, text: `Statement emailed to ${out.sent_to}.` }); onSent?.()
    } catch (e) { fail(e) } finally { setBusy('') }
  }

  const startEmail = async () => {
    setBusy('email'); setNote(null)
    try {
      const s = await getStatementShare(reservationId)
      if (s.email) await send(null)
      else { setAsk(true); setBusy('') }
    } catch (e) { fail(e); setBusy('') }
  }

  // close the list first; print and WhatsApp still open their tab from this same click
  const pick = (fn) => () => { setOpen(false); fn() }

  return (
    <>
      <div style={{ position: 'relative' }} onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
        <button type="button" style={triggerStyle || small} aria-expanded={open} onClick={(e) => { e.currentTarget.focus(); setOpen((v) => !v) }}><Ic n="send" />{busy === 'print' ? 'Making…' : busy === 'email' ? 'Sending…' : label}<ChevronDown size={16} aria-hidden="true" /></button>
        {open && (
          <div style={inline                    // TODAY-4: inside a scrolling list the choices sit in the page, so nothing cuts them off
            ? { ...card, padding: 4, display: 'flex', gap: 4, flexWrap: 'wrap' }
            : { position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 5, ...card, padding: 6, width: 170, display: 'grid', gap: 4, boxShadow: '0 14px 34px rgba(11,27,43,.18)' }}>
            <button type="button" style={disabled(item, !!busy)} disabled={!!busy} onClick={pick(print)}><Ic n="print" />Print</button>
            <button type="button" style={disabled(item, !!busy)} disabled={!!busy} onClick={pick(startEmail)}><Ic n="mail" />Email</button>
            <button type="button" style={disabled(item, !!busy)} disabled={!!busy} onClick={pick(whatsapp)}><Ic n="message" />WhatsApp</button>
          </div>)}
      </div>
      {(ask || note) && (
        <div style={{ flexBasis: '100%', display: 'grid', gap: 8, justifyItems: 'stretch', minWidth: 0 }}>
      {ask && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
          <div style={{ flex: '1 1 200px' }}><label style={lab} htmlFor="st-email">Guest’s email</label>
            <input id="st-email" type="email" style={inp} maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <button type="button" style={disabled(btnP, !!busy || !email.includes('@'))} disabled={!!busy || !email.includes('@')} onClick={() => send(email.trim())}><Ic n="mail" />Send</button>
          <button type="button" style={btnG} onClick={() => setAsk(false)}><Ic n="close" />Cancel</button>
        </div>)}
      {note && (note.ok
        ? <div role="status" style={{ fontSize: 13.5, color: '#136B3A', fontWeight: 600 }}>{note.text}</div>
        : <div role="alert" style={{ ...errBox, marginBottom: 0 }}>{note.text}</div>)}
      {ask && <div style={{ fontSize: 12.5, color: ds.gray }}>It is saved on the booking once the email is sent.</div>}
        </div>)}
    </>)
}
