/**
 * frontend/src/modules/hospitality/BookingShare.jsx
 * HOSP-3h - Online booking > Share and website: the page link (tagged by where you use it), a QR code, and for a hotel that already has a
 * website a booking bar or a Book now button (one line of code, the same way as the Chioma chat bubble), with an email for the person who
 * looks after the website and a check that it is installed.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getShare, getShareQr, emailShare, hospError } from '../../services/hospitality.service'

const small = { fontSize: 12.5, color: ds.gray, margin: '4px 0 8px', lineHeight: 1.5 }
const h4 = { fontSize: 14, color: ds.dark, margin: '0 0 4px' }
const hr = { border: 0, borderTop: `1px solid ${ds.border}`, margin: '16px 0' }

const CHANNELS = { instagram: 'Instagram bio or story', facebook: 'Facebook page or post', google: 'Google Business Profile', whatsapp: 'WhatsApp status or message', email: 'Email signature', sms: 'SMS or flyers' }
const PLATFORMS = [
  ['WordPress', 'Edit the page, add a "Custom HTML" block where it should show, paste the code, then Update.'],
  ['Wix', 'Add an "Embed code" element (Embed, then Custom embed), choose Code, paste it and apply. Needs a Wix plan with a domain.'],
  ['Shopify', 'In the theme editor add a "Custom Liquid" section where it should show, paste the code and Save.'],
  ['Squarespace', 'Edit the page, add a "Code" block, paste the code and turn Display Source off. Needs a Business plan or higher.'],
  ['Webflow', 'Add an "Embed" element where it should show, paste the code, save, then Publish.'],
  ['Other / my developer', 'Paste the line into the page where the bar or button should appear. Not sure? Use "Send to my web person" below.'],
]

const ago = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000))
  if (m < 2) return 'just now'
  if (m < 60) return `${m} minutes ago`
  if (m < 60 * 24) return `${Math.round(m / 60)} hours ago`
  return `${Math.round(m / 1440)} days ago`
}

export default function BookingShare({ property, canManage, color, style }) {
  const [v, setV] = useState(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [qr, setQr] = useState('')
  const [tag, setTag] = useState('qr')
  const [mode, setMode] = useState('bar')
  const [plat, setPlat] = useState(0)
  const [mail, setMail] = useState({ to: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState(false)

  const load = useCallback(() => getShare(property.id).then(setV).catch((e) => setErr(hospError(e))), [property.id])
  useEffect(() => { load() }, [load])
  const ready = !!v?.ready
  useEffect(() => {
    if (!ready) { setQr(''); return undefined }
    let live = true
    getShareQr(property.id, tag || 'qr').then((s) => { if (live) setQr(s) }).catch(() => { if (live) setQr('') })
    return () => { live = false }
  }, [property.id, ready, tag])

  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); setMsg(`${what} copied.`) } catch { setMsg('Select the text and copy it by hand.') } }
  const download = async () => {
    try {
      const svg = await getShareQr(property.id, tag || 'qr', true)
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
      const a = document.createElement('a'); a.href = url; a.download = `booking-qr-${tag || 'qr'}.svg`; a.click(); URL.revokeObjectURL(url)
    } catch (e) { setErr(hospError(e)) }
  }
  const check = async () => { setBusy(true); try { await load(); setChecked(true) } finally { setBusy(false) } }
  const send = async (e) => {
    e.preventDefault(); setBusy(true); setErr(''); setMsg('')
    try { await emailShare(property.id, mail.to, mail.note); setMsg(`Instructions sent to ${mail.to}.`); setMail({ to: '', note: '' }) } catch (x) { setErr(hospError(x)) } finally { setBusy(false) }
  }

  if (!v) return err ? <div style={errBox} role="alert">{err}</div> : null
  if (!v.ready) return <section style={{ ...card, ...style }} aria-label="Share and website"><h3 style={{ margin: '0 0 4px', fontSize: 16, color: ds.dark }}>Share and website</h3><div style={{ color: ds.gray, fontSize: 14 }}>Turn online booking on to get your link, QR code and the booking bar for your website.</div></section>

  const code = mode === 'bar' ? v.bar_code : v.button_code
  const accent = /^#[0-9A-Fa-f]{6}$/.test(color || '') ? color : '#2467E3'
  return (
    <section style={{ ...card, ...style }} aria-label="Share and website">
      <h3 style={{ margin: '0 0 4px', fontSize: 16, color: ds.dark }}>Share and website</h3>
      <div style={{ color: ds.gray, fontSize: 13.5, marginBottom: 8 }}>Put your booking page where guests are. Each place has its own tag, so you can see where bookings came from.</div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {msg && <div style={{ background: ds.mint, border: `1px solid ${ds.border}`, borderRadius: 10, padding: '8px 12px', marginBottom: 12, fontSize: 14 }} aria-live="polite">{msg}</div>}

      <h4 style={h4}>Your links</h4>
      <div style={{ display: 'grid', gap: 6 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><strong style={{ minWidth: 190, fontSize: 14 }}>Plain link</strong><span style={{ fontSize: 13, color: ds.gray, wordBreak: 'break-all', flex: '1 1 200px' }}>{v.url}</span><button type="button" style={btnG} onClick={() => copy(v.url, 'Link')}>Copy</button></div>
        {v.channels.map((c) => (
          <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><strong style={{ minWidth: 190, fontSize: 14 }}>{CHANNELS[c.id] || c.id}</strong><span style={{ fontSize: 13, color: ds.gray, wordBreak: 'break-all', flex: '1 1 200px' }}>{c.link}</span><button type="button" style={btnG} onClick={() => copy(c.link, 'Link')}>Copy</button></div>))}
      </div>

      <hr style={hr} />
      <h4 style={h4}>QR code</h4>
      <p style={small}>Print it at the front desk, on a table card or a flyer. Guests scan it and land on your booking page.</p>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ width: 168, height: 168, border: `1px solid ${ds.border}`, borderRadius: 12, padding: 8, background: '#fff', flex: 'none' }}>
          {qr ? <img alt="QR code for your booking page" src={`data:image/svg+xml;utf8,${encodeURIComponent(qr)}`} style={{ width: '100%', height: '100%' }} /> : <span style={{ color: ds.gray, fontSize: 13 }}>One moment…</span>}
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <label style={lab} htmlFor="qr-tag">Where will you put it? (a short tag)</label>
          <input id="qr-tag" style={{ ...inp, maxWidth: 240 }} value={tag} maxLength={30} onChange={(e) => setTag(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder="frontdesk" />
          <div style={{ marginTop: 10 }}><button type="button" style={btnP} onClick={download} disabled={!qr}>Download QR code</button></div>
        </div>
      </div>

      <hr style={hr} />
      <h4 style={h4}>On your own website</h4>
      <p style={small}>Already have a website? Add one line of code and guests can start booking from it. The bar sends them to your booking page with their dates filled in.</p>
      <div role="tablist" aria-label="What to add" style={{ display: 'flex', gap: 6, margin: '6px 0 12px' }}>
        {[['bar', 'Booking bar'], ['button', 'Book now button']].map(([id, name]) => (
          <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)} style={mode === id ? btnP : btnG}>{name}</button>))}
      </div>
      <div style={{ background: ds.light, border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14, marginBottom: 12 }} aria-label="Preview">
        {mode === 'bar' ? (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, padding: 12 }}>
            {['Check-in', 'Check-out', 'Guests'].map((t) => <div key={t} style={{ flex: '1 1 110px' }}><div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: ds.gray, marginBottom: 4 }}>{t}</div><div style={{ height: 40, border: `1.5px solid ${ds.border}`, borderRadius: 10 }} /></div>)}
            <div style={{ flex: '1 1 130px' }}><div style={{ height: 40, borderRadius: 10, background: accent, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14 }}>Check rooms</div></div>
          </div>
        ) : <span style={{ display: 'inline-block', background: accent, color: '#fff', borderRadius: 10, padding: '11px 22px', fontWeight: 700 }}>Book now</span>}
      </div>
      <label style={lab} htmlFor="stay-code">Your code (the same on every website builder)</label>
      <textarea id="stay-code" readOnly rows={3} style={{ ...inp, fontFamily: 'monospace', fontSize: 12, height: 'auto' }} value={code} onFocus={(e) => e.target.select()} />
      <div style={{ margin: '6px 0 4px' }}><button type="button" style={btnP} onClick={() => copy(code, 'Code')}>Copy code</button></div>

      <div role="tablist" aria-label="Website platform" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '12px 0 8px' }}>
        {PLATFORMS.map(([name], i) => <button key={name} type="button" role="tab" aria-selected={plat === i} onClick={() => setPlat(i)} style={{ ...(plat === i ? btnP : btnG), minHeight: 36, padding: '6px 12px', fontSize: 13 }}>{name}</button>)}
      </div>
      <p style={{ ...small, color: ds.dark, fontSize: 13.5 }}>{PLATFORMS[plat][1]}</p>
      <p style={small}>The colour comes from "Your look" above. Menu names change now and then: look for "embed", "custom HTML" or "custom code".</p>

      {canManage && (
        <form onSubmit={send} style={{ marginTop: 8 }}>
          <h4 style={h4}>Someone else looks after your website?</h4>
          <label style={lab} htmlFor="sm-to">Their email address</label>
          <input id="sm-to" type="email" required style={inp} value={mail.to} maxLength={200} onChange={(e) => setMail({ ...mail, to: e.target.value })} />
          <label style={lab} htmlFor="sm-note">A message for them (optional)</label>
          <input id="sm-note" style={inp} value={mail.note} maxLength={500} onChange={(e) => setMail({ ...mail, note: e.target.value })} placeholder="Please put this on the home page" />
          <div style={{ marginTop: 8 }}><button type="submit" style={{ ...btnG, ...disabled(busy || !mail.to) }} disabled={busy || !mail.to}>Send instructions</button></div>
          <p style={small}>They get the code and plain steps by email. Nothing about your guests is included.</p>
        </form>)}

      <hr style={hr} />
      <h4 style={h4}>Is it working?</h4>
      <p style={small}>After the code is saved, open your website once, wait a few seconds, then press Check. Your website reports in when anyone loads the bar.</p>
      <button type="button" style={btnG} onClick={check} disabled={busy}>{busy ? 'Checking…' : 'Check installation'}</button>
      {v.seen.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, fontSize: 13 }} aria-live="polite">
          {v.seen.map((s) => <li key={s.host} style={{ display: 'flex', gap: 8, padding: '4px 0' }}><span aria-hidden="true" style={{ color: '#1E7A44', fontWeight: 700 }}>✓</span><strong>{s.host}</strong><span style={{ color: ds.gray }}>last seen {ago(s.last_seen_at)}</span></li>)}
        </ul>)}
      {v.seen.length === 0 && checked && <p style={{ ...small, color: ds.dark }}>Not seen yet. Check that the code was saved on the live site (not a draft), reload your website, and try again.</p>}
    </section>
  )
}
