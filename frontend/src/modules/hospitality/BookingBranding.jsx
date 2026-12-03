/**
 * frontend/src/modules/hospitality/BookingBranding.jsx
 * HOSP-3h - Online booking > Your look: the hotel's logo and colour on the booking page, and whether "powered by Opsra" shows.
 * Managers change it; everyone else sees the preview.
 */
import { useEffect, useRef, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getBranding, saveBranding, uploadLogo, removeLogo, hospError } from '../../services/hospitality.service'

const HEX = /^#[0-9A-Fa-f]{6}$/
const ink = (hex) => { const n = parseInt(hex.slice(1), 16); return (((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000) > 150 ? '#0F1B2D' : '#FFFFFF' }

export default function BookingBranding({ property, canManage, style, onColor }) {
  const [b, setB] = useState(null)
  const [color, setColor] = useState('')
  const [hide, setHide] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const fileRef = useRef(null)

  const fill = (x) => { setB(x); setColor(x.color || ''); setHide(!!x.hide_opsra); onColor?.(x.color || '') }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { getBranding(property.id).then(fill).catch((e) => setErr(hospError(e))) }, [property.id])

  const run = async (fn, msg) => {
    setBusy(true); setErr(''); setOk('')
    try { fill(await fn()); setOk(msg) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  if (!b) return err ? <div style={errBox} role="alert">{err}</div> : null

  const shown = HEX.test(color) ? color : b.default_color
  const bad = color !== '' && !HEX.test(color)
  return (
    <section style={{ ...card, ...style }} aria-label="Your look">
      <h3 style={{ margin: '0 0 4px', fontSize: 16, color: ds.dark }}>Your look</h3>
      <div style={{ color: ds.gray, fontSize: 13.5, marginBottom: 12 }}>Your logo and colour on the booking page, and on the booking bar for your website.</div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {ok && <div style={{ background: ds.mint, border: `1px solid ${ds.border}`, borderRadius: 10, padding: '8px 12px', marginBottom: 12, fontSize: 14 }}>{ok}</div>}

      <div style={{ background: shown, color: ink(shown), borderRadius: 12, padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12, minHeight: 64 }} aria-label="Preview">
        {b.logo_url ? <img src={b.logo_url} alt={`${property.name} logo`} style={{ height: 40, maxWidth: 200, objectFit: 'contain' }} /> : <strong style={{ fontSize: 17 }}>{property.name}</strong>}
        <span style={{ marginLeft: 'auto', background: '#fff', color: shown === '#FFFFFF' ? '#0F1B2D' : shown, borderRadius: 8, padding: '6px 12px', fontSize: 13, fontWeight: 700 }}>Preview</span>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12, alignItems: 'center' }}>
        {canManage && <button type="button" style={{ ...btnG, ...disabled(busy) }} disabled={busy} onClick={() => fileRef.current?.click()}>{b.logo_url ? 'Replace logo' : 'Upload logo'}</button>}
        {canManage && b.logo_url && <button type="button" style={{ ...btnG, ...disabled(busy) }} disabled={busy} onClick={() => run(() => removeLogo(property.id), 'Logo removed.')}>Remove logo</button>}
        <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="Upload logo"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run(() => uploadLogo(property.id, f), 'Logo saved.') }} />
        <span style={{ color: ds.gray, fontSize: 12.5 }}>PNG with a see-through background looks best. Up to 3 MB.</span>
      </div>

      <div style={{ marginTop: 14 }}>
        <label style={lab} htmlFor="br-hex">Brand colour</label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="color" aria-label="Pick a colour" value={shown} disabled={!canManage} onChange={(e) => setColor(e.target.value.toUpperCase())} style={{ width: 48, height: 44, padding: 2, border: `1px solid ${ds.border}`, borderRadius: 8, background: '#fff' }} />
          <input id="br-hex" value={color} placeholder={b.default_color} maxLength={7} disabled={!canManage} onChange={(e) => setColor(e.target.value.trim())} style={{ ...inp, maxWidth: 140 }} aria-invalid={bad} />
          {canManage && color && <button type="button" style={btnG} onClick={() => setColor('')}>Use Opsra blue</button>}
        </div>
        {bad && <div style={{ color: '#B42318', fontSize: 12.5, marginTop: 4 }}>Use a colour like #1B5E20 (a # and six letters or numbers).</div>}
      </div>

      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, minHeight: 44, marginTop: 8, opacity: b.hide_opsra_allowed ? 1 : 0.6 }}>
        <input type="checkbox" checked={hide && b.hide_opsra_allowed} disabled={!canManage || !b.hide_opsra_allowed} onChange={(e) => setHide(e.target.checked)} />
        Hide "Bookings powered by Opsra" on my booking page
      </label>
      {!b.hide_opsra_allowed && <div style={{ color: ds.gray, fontSize: 12.5, margin: '0 0 6px 26px' }}>This is a paid add-on: "Hotel booking page without the Opsra name". Open Billing to add it.</div>}
      {canManage && <div style={{ marginTop: 6 }}><button type="button" style={{ ...btnP, ...disabled(busy || bad) }} disabled={busy || bad} onClick={() => run(() => saveBranding(property.id, b.hide_opsra_allowed ? { color, hide_opsra: hide } : { color }), 'Saved.')}>{busy ? 'Saving…' : 'Save look'}</button></div>}
    </section>
  )
}
