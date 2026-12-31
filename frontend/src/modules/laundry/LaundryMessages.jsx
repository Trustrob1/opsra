/** LAUNDRY-4: the bank account customers transfer to, and which WhatsApp updates go out by themselves. */
import { useEffect, useState } from 'react'
import { Check, Send } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getLaundryPayments, saveLaundryPayments, submitLaundryTemplates, laundryError } from '../../services/laundry.service'
import { card, ghost, h1, h2, input, label, MUTED, note, page, primary, sub } from './ui'

const STATE = {
  not_sent: ['Not sent to Meta', '#F1F1F1', '#444'], waiting: ['Awaiting Meta', '#FFF1D6', '#7A4A00'],
  approved: ['Approved', '#E2F5F2', '#0A4F4A'], rejected: ['Rejected', '#FDE2E1', '#8F1D18'],
}
const toForm = (d) => ({ ...d, on: d.messages.filter((m) => m.on).map((m) => m.key) })

export default function LaundryMessages() {
  const isMobile = useIsMobile()
  const [f, setF] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { getLaundryPayments().then((d) => setF(toForm(d))).catch((e) => setMsg({ ok: false, text: laundryError(e) })) }, [])

  if (!f) return <div style={page(isMobile)}>{msg ? <div role="alert" style={note(false)}>{msg.text}</div> : <p style={{ color: MUTED }}>Loading…</p>}</div>

  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setMsg(null) }
  const body = () => ({ bank_name: f.bank_name, bank_account_name: f.bank_account_name, bank_account_number: f.bank_account_number, messages: f.on })
  const run = async (submit) => {
    setBusy(true); setMsg(null)
    try {
      let out = await saveLaundryPayments(body())
      if (submit) out = await submitLaundryTemplates()
      setF(toForm(out))
      setMsg(out.failed?.length
        ? { ok: false, text: `Meta did not accept: ${out.failed.join(', ')}. Check the WhatsApp connection and try again.` }
        : { ok: true, text: submit ? 'Sent to Meta. Approval can take up to a day.' : 'Saved.' })
    } catch (e) { setMsg({ ok: false, text: laundryError(e) }) }
    setBusy(false)
  }
  const box = (field, text, props) => (
    <label style={{ display: 'block', marginBottom: 10, maxWidth: 420 }}><span style={label}>{text}</span>
      <input style={input} value={f[field]} onChange={(e) => set({ [field]: e.target.value })} {...props} /></label>)
  const toSend = f.messages.some((m) => f.on.includes(m.key) && m.state === 'not_sent')
  const sample = (t) => t.replace('{{1}}', '[name]').replace('{{2}}', '[order]').replace('{{3}}', t.includes('total') ? '[total]' : '[link]').replace('{{4}}', '[link]')

  return (
    <div style={page(isMobile)}>
      <h1 style={h1}>Payments and messages</h1>
      <p style={sub}>Where customers pay, and what they are told on WhatsApp.</p>
      {msg && <div role="status" style={note(msg.ok)}>{msg.text}</div>}

      <section style={card}>
        <h2 style={h2}>Bank account for transfers</h2>
        <p style={{ ...sub, margin: '0 0 10px' }}>Shown to customers on their order page. Leave all three empty to hide it.</p>
        {box('bank_name', 'Bank name', { maxLength: 60 })}
        {box('bank_account_name', 'Account name', { maxLength: 80 })}
        {box('bank_account_number', 'Account number', { maxLength: 14, inputMode: 'numeric' })}
      </section>

      <section style={card}>
        <h2 style={h2}>Automatic WhatsApp updates</h2>
        <p style={{ ...sub, margin: '0 0 10px' }}>Sent from the laundry’s WhatsApp business number. Meta must approve each message first and charges for them.</p>
        {!f.whatsapp_connected && <div style={note(false)}>No WhatsApp business number is connected yet. Connect it under Admin, then WhatsApp.</div>}
        {f.messages.map((m) => {
          const [text, background, color] = STATE[m.state]
          return (
            <div key={m.key} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '10px 0', borderTop: '1px solid #EDF4F3', flexWrap: 'wrap' }}>
              <input type="checkbox" aria-label={`Send ${m.title}`} checked={f.on.includes(m.key)} onChange={(e) => set({ on: e.target.checked ? [...f.on, m.key] : f.on.filter((k) => k !== m.key) })} />
              <div style={{ flex: '1 1 220px' }}>
                <strong style={{ fontSize: 14 }}>{m.title}</strong>
                <div style={{ fontSize: 13, color: MUTED, lineHeight: 1.5 }}>{sample(m.text)}</div>
                {m.state === 'rejected' && m.reason && <div style={{ fontSize: 13, color: '#8F1D18' }}>{m.reason}</div>}
              </div>
              <span style={{ fontSize: 12, fontWeight: 700, borderRadius: 999, padding: '4px 10px', background, color }}>{text}</span>
            </div>)
        })}
        <p style={{ ...sub, margin: '10px 0' }}>Until a message is approved, the Send on WhatsApp button on each order still works.</p>
        {toSend && <button type="button" style={ghost} disabled={busy || !f.whatsapp_connected} onClick={() => run(true)}><Send size={15} />Send to Meta for approval</button>}
      </section>

      <button type="button" style={{ ...primary, display: 'inline-flex', alignItems: 'center', gap: 8 }} disabled={busy} onClick={() => run(false)}><Check size={17} />{busy ? 'Saving…' : 'Save changes'}</button>
    </div>
  )
}
