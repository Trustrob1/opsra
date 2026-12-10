/**
 * frontend/src/modules/hospitality/StatementSend.jsx
 * LEDGER-2 — Print, Email and WhatsApp for the guest's statement, at the top of the statement in the booking panel.
 * Print opens the PDF. WhatsApp opens the guest's chat with a private link already typed. Email goes to the address on the
 * booking, or asks for one when there is none.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { btnG, btnP, disabled, inp, lab, errBox } from '../inventory/stockUi'
import { getStatementPdf, getStatementShare, emailStatement, hospError } from '../../services/hospitality.service'
import Ic from './BtnIcon'

const small = { ...btnG, minHeight: 34, padding: '0 10px', fontSize: 13 }

// A new tab must be opened by the tap itself, before anything is fetched, or the browser blocks it
const openTab = () => { const w = window.open('', '_blank'); if (w) w.opener = null; return w }

export default function StatementSend({ reservationId, onSent }) {
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState(null)       // { ok, text }
  const [ask, setAsk] = useState(false)        // no email on the booking: type one
  const [email, setEmail] = useState('')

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

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" style={disabled(small, !!busy)} disabled={!!busy} onClick={print}><Ic n="print" />{busy === 'print' ? 'Making…' : 'Print'}</button>
        <button type="button" style={disabled(small, !!busy)} disabled={!!busy} onClick={startEmail}><Ic n="mail" />{busy === 'email' ? 'Sending…' : 'Email'}</button>
        <button type="button" style={disabled(small, !!busy)} disabled={!!busy} onClick={whatsapp}><Ic n="message" />WhatsApp</button>
      </div>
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
    </div>)
}
