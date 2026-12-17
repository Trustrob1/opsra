/**
 * frontend/src/modules/hospitality/OnlineBooking.jsx
 * HOSP-3 - Hotel & Shortlets > Online booking: the public page guests book and pay on, and the "tell me if one opens up" list.
 * Managers turn it on (needs a web address and the Paystack keys from Integrations); everyone else can see it.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import BookingBranding from './BookingBranding'
import BookingShare from './BookingShare'
import { useHotelHas } from '../../utils/hotelPlan'   // PLAN-HOTEL-1
import RoomCodes from './RoomCodes'
import HotelServices from './HotelServices'
import HotelInfo from './HotelInfo'
import ChiomaChatCard from './ChiomaChatCard'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getOnline, saveOnline, getWaitlist, hospError, niceDay } from '../../services/hospitality.service'

const gap = { marginBottom: 16 }

export default function OnlineBooking({ property, canManage }) {
  const [on, setOn] = useState(null)
  const [waiting, setWaiting] = useState([])
  const [slug, setSlug] = useState('')
  const [desc, setDesc] = useState('')
  const [mins, setMins] = useState(30)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState('')
  const [copied, setCopied] = useState(false)
  const [brandColor, setBrandColor] = useState('')

  const fill = (o) => { setOn(o); setSlug(o.slug || o.suggested_slug || ''); setDesc(o.description || ''); setMins(o.hold_minutes || 30) }
  const load = useCallback(() => {
    getOnline(property.id).then(fill).catch((e) => setErr(hospError(e)))
    getWaitlist(property.id).then(setWaiting).catch(() => setWaiting([]))
  }, [property.id])
  useEffect(() => { load() }, [load])

  const save = async (patch, msg) => {
    setBusy(true); setErr(''); setSaved('')
    try { fill(await saveOnline(property.id, patch)); setSaved(msg) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(on.url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* the link is shown on screen to copy by hand */ }
  }

  if (!on) return err ? <div style={errBox}>{err}</div> : <div style={{ color: ds.gray }}><Loading icon="booking" text="Getting online booking…" /></div>
  const details = { slug: slug.trim().toLowerCase(), description: desc, hold_minutes: Number(mins) || 30 }

  return (
    <div style={{ fontFamily: ds.fontDm, maxWidth: 760, paddingBottom: 24 }}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {saved && <div style={{ background: ds.mint, border: `1px solid ${ds.border}`, borderRadius: 10, padding: '10px 14px', marginBottom: 14, fontSize: 14 }}>{saved}</div>}

      <div style={{ ...card, ...gap }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 16, color: ds.dark }}>Online booking is {on.enabled ? 'on' : 'off'}</div>
            <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 2 }}>Guests pick dates, choose a room type and pay a deposit on Paystack. The room is held while they pay.</div>
          </div>
          {canManage && <button type="button" disabled={busy} onClick={() => save({ ...details, enabled: !on.enabled }, on.enabled ? 'Online booking is off. Your page is hidden.' : 'Online booking is on.')} style={{ ...(on.enabled ? btnG : btnP), ...disabled(busy) }}>{on.enabled ? 'Turn off' : 'Turn on'}</button>}
        </div>
        {!on.payments_ready && <div style={{ ...errBox, marginTop: 12, marginBottom: 0 }}>Paystack is not connected yet. Add your Paystack keys in Integrations first, so guests can pay.</div>}
        {on.enabled && on.url && (
          <div style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <a href={on.url} target="_blank" rel="noreferrer" style={{ color: ds.teal, fontWeight: 700, wordBreak: 'break-all' }}>{on.url}</a>
            <button type="button" onClick={copy} style={btnG}>{copied ? 'Copied' : 'Copy link'}</button>
          </div>
        )}
      </div>

      <div style={{ ...card, ...gap }}>
        <div style={{ display: 'grid', gap: 14 }}>
          <div>
            <label style={lab} htmlFor="ob-slug">Web address</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ color: ds.gray, fontSize: 14 }}>…/stay/</span>
              <input id="ob-slug" value={slug} onChange={(e) => setSlug(e.target.value)} disabled={!canManage} maxLength={40} style={{ ...inp, maxWidth: 260 }} />
            </div>
            <div style={{ color: ds.gray, fontSize: 12.5, marginTop: 4 }}>Letters, numbers and dashes. Changing it breaks links you have already shared.</div>
          </div>
          <div>
            <label style={lab} htmlFor="ob-desc">About your property (shown on the page)</label>
            <textarea id="ob-desc" value={desc} onChange={(e) => setDesc(e.target.value)} disabled={!canManage} maxLength={1000} rows={4} style={{ ...inp, height: 'auto', padding: 10 }} />
          </div>
          <div>
            <label style={lab} htmlFor="ob-hold">Minutes to hold a room while the guest pays</label>
            <input id="ob-hold" type="number" min={10} max={1440} value={mins} onChange={(e) => setMins(e.target.value)} disabled={!canManage} style={{ ...inp, maxWidth: 140 }} />
          </div>
          <div style={{ color: ds.gray, fontSize: 13 }}>The deposit and refund rule come from Settings (deposit, cancel cut-off, refund rule). Guests see them before they pay.</div>
          {canManage && <div><button type="button" disabled={busy} onClick={() => save(details, 'Saved.')} style={{ ...btnP, ...disabled(busy) }}>{busy ? 'Saving…' : 'Save'}</button></div>}
        </div>
      </div>

      {on.slug && <BookingBranding property={property} canManage={canManage} style={gap} onColor={setBrandColor} />}
      {on.slug && <BookingShare property={property} canManage={canManage} color={brandColor} style={gap} />}
      {canManage && qrOpen && <div style={gap}><RoomCodes property={property} setErr={setErr} /></div>}
      {canManage && qrOpen && <div style={gap}><HotelServices property={property} setErr={setErr} /></div>}
      {canManage && qrOpen && <div style={gap}><HotelInfo property={property} setErr={setErr} /></div>}
      {canManage && on.slug && <div style={gap}><ChiomaChatCard /></div>}

      <div style={{ ...card, ...gap }}>
        <div style={{ fontWeight: 800, fontSize: 16, color: ds.dark, marginBottom: 8 }}>Waiting list{waiting.length ? ` (${waiting.length})` : ''}</div>
        {waiting.length === 0 ? <div style={{ color: ds.gray, fontSize: 14 }}>No one is waiting. When a room type is sold out, guests can ask to be told if one opens up.</div> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr>{['Guest', 'Contact', 'Room type', 'Dates', 'Status'].map((h) => <th key={h} style={{ textAlign: 'left', padding: '6px 8px', color: ds.gray, fontSize: 12, borderBottom: `1px solid ${ds.border}` }}>{h}</th>)}</tr></thead>
              <tbody>{waiting.map((w) => (
                <tr key={w.id}>
                  <td style={{ padding: '7px 8px', borderBottom: `1px solid ${ds.border}` }}>{w.name}</td>
                  <td style={{ padding: '7px 8px', borderBottom: `1px solid ${ds.border}` }}>{w.phone || w.email}</td>
                  <td style={{ padding: '7px 8px', borderBottom: `1px solid ${ds.border}` }}>{w.type}</td>
                  <td style={{ padding: '7px 8px', borderBottom: `1px solid ${ds.border}` }}>{niceDay(w.check_in)} to {niceDay(w.check_out)}</td>
                  <td style={{ padding: '7px 8px', borderBottom: `1px solid ${ds.border}` }}>{w.status === 'notified' ? 'Told' : 'Waiting'}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
