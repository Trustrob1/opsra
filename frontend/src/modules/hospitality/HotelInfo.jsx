/**
 * frontend/src/modules/hospitality/HotelInfo.jsx
 * HOSP-9c - what guests read under "Hotel info" on the page they open from the QR code in their room: reception phone, wifi, check-out time and a few notes
 * (breakfast hours, pool rules, ...). Leave everything empty and guests simply see no Hotel info tile.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled } from '../inventory/stockUi'
import { getHotelInfo, saveHotelInfo, hospError } from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const blank = { reception_phone: '', wifi_name: '', wifi_password: '', checkout_time: '', items: [] }

export default function HotelInfo({ property, setErr }) {
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => { getHotelInfo(property.id).then((i) => setF({ ...blank, ...Object.fromEntries(Object.entries(i).map(([k, v]) => [k, v ?? (k === 'items' ? [] : '')])) })).catch((e) => { setF(blank); setErr(hospError(e)) }) }, [property.id, setErr])
  if (!f) return null
  const set = (k, v) => { setF({ ...f, [k]: v }); setSaved(false) }
  const setNote = (i, k, v) => set('items', f.items.map((n, x) => (x === i ? { ...n, [k]: v } : n)))
  const save = async () => {
    setBusy(true); setErr('')
    try { await saveHotelInfo(property.id, { ...f, reception_phone: f.reception_phone || null, wifi_name: f.wifi_name || null, wifi_password: f.wifi_password || null, checkout_time: f.checkout_time || null, items: f.items.filter((n) => n.title.trim() && n.text.trim()) }); setSaved(true) }
    catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const field = (id, label, key, ph, max) => <div><label style={lab} htmlFor={id}>{label}</label><input id={id} style={{ ...inp, ...tap }} maxLength={max} placeholder={ph} value={f[key]} onChange={(e) => set(key, e.target.value)} /></div>
  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ fontWeight: 800 }}>Hotel info for guests</div>
      <div style={{ color: ds.gray, fontSize: 14, marginBottom: 10 }}>Shown under &quot;Hotel info&quot; on the page guests open from the QR code in their room. The reception phone also gives guests a Call button.</div>
      <div style={{ display: 'grid', gap: 10 }}>
        {field('hi-phone', 'Reception phone', 'reception_phone', '+234 801 234 5678', 20)}
        {field('hi-wifi', 'Wifi name', 'wifi_name', 'Kcee-Guest', 60)}
        {field('hi-pass', 'Wifi password', 'wifi_password', '', 60)}
        {field('hi-out', 'Check-out time', 'checkout_time', '12:00 noon', 40)}
        <div>
          <div style={lab}>Other notes (breakfast hours, pool rules, ...)</div>
          {f.items.map((n, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
              <input aria-label={`Note ${i + 1} title`} style={{ ...inp, ...tap, width: 150 }} maxLength={40} placeholder="Breakfast" value={n.title} onChange={(e) => setNote(i, 'title', e.target.value)} />
              <input aria-label={`Note ${i + 1} text`} style={{ ...inp, ...tap, flex: 1, minWidth: 180 }} maxLength={300} placeholder="7am to 10am at the restaurant" value={n.text} onChange={(e) => setNote(i, 'text', e.target.value)} />
              <button type="button" style={{ ...btnG, ...tap }} aria-label={`Remove note ${i + 1}`} onClick={() => set('items', f.items.filter((_, x) => x !== i))}>Remove</button>
            </div>))}
          {f.items.length < 12 && <button type="button" style={{ ...btnG, ...tap }} onClick={() => set('items', [...f.items, { title: '', text: '' }])}>Add a note</button>}
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
          {saved && <span role="status" style={{ color: '#0F8A63', fontWeight: 700 }}>Saved</span>}
        </div>
      </div>
    </div>
  )
}
