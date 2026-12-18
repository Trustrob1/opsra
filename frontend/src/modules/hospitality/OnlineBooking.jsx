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
  const qrOpen = useHotelHas('hotel_guest_qr')   // PLAN-HOTEL-1: the QR code, services and hotel info cards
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
  const [bank, setBank] = useState({ on: false, mins: 240, opts: 'both', acct: '' })
  const [grp, setGrp] = useState({ on: false, max: 5, each: false, hours: 48, drop: true })      // ONLINE-GROUP-1
  const [roomLink, setRoomLink] = useState(true)                                              // ROOM-GATE-1
  const [tu, setTu] = useState({ on: false, min: '5000', max: '', q: ['20000', '50000', '100000'] })      // ONLINE-TOPUP-1 (naira in the boxes, kobo on the wire)

  const fill = (o) => { setOn(o); setGrp({ on: !!o.multi_room, max: o.max_rooms || 5, each: !!o.each_guest_pays, hours: o.group_hold_hours || 48, drop: o.guest_remove_room !== false }); setRoomLink(o.room_link !== false); setTu({ on: !!o.topup, min: String((o.topup_min_kobo || 500000) / 100), max: o.topup_max_kobo ? String(o.topup_max_kobo / 100) : '', q: (o.topup_quick || [2000000, 5000000, 10000000]).map((k) => String(k / 100)) }); setBank({ on: !!o.bank_transfer, mins: o.bank_hold_minutes || 240, opts: o.bank_pay_options || 'both', acct: o.bank_account_id || '' }); setSlug(o.slug || o.suggested_slug || ''); setDesc(o.description || ''); setMins(o.hold_minutes || 30) }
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
            <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 2 }}>Guests pick dates, choose a room type and pay a deposit by card (Paystack) or bank transfer. The room is held while they pay.</div>
          </div>
          {canManage && <button type="button" disabled={busy} onClick={() => save({ ...details, enabled: !on.enabled }, on.enabled ? 'Online booking is off. Your page is hidden.' : 'Online booking is on.')} style={{ ...(on.enabled ? btnG : btnP), ...disabled(busy) }}>{on.enabled ? 'Turn off' : 'Turn on'}</button>}
        </div>
        {!on.payments_ready && !on.bank_ready && <div style={{ ...errBox, marginTop: 12, marginBottom: 0 }}>Guests have no way to pay yet. Turn on bank transfer below (with a bank account), or add your Paystack keys in Integrations.</div>}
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

      <div style={{ ...card, ...gap }}>
        <div style={{ fontWeight: 800, fontSize: 16, color: ds.dark }}>Pay by bank transfer</div>
        <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 2 }}>No Paystack needed. The guest sees your account, sends the money and taps I have paid. You confirm it in Reserved rooms once you see it in your bank.</div>
        <div style={{ display: 'grid', gap: 14, marginTop: 14 }}>
          <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, minHeight: 44 }}>
            <input type="checkbox" checked={bank.on} disabled={!canManage} onChange={(e) => setBank((x) => ({ ...x, on: e.target.checked }))} style={{ width: 22, height: 22 }} />Let guests pay by bank transfer
          </label>
          {bank.on && (
            <>
              <div>
                <label style={lab} htmlFor="ob-acct">Account guests pay into (for {property.name})</label>
                {(on.bank_accounts || []).length === 0
                  ? <div style={{ ...errBox, marginBottom: 0 }}>This branch has no bank account yet. Add one in Settings, Payment accounts, then come back.</div>
                  : <select id="ob-acct" value={bank.acct} disabled={!canManage} onChange={(e) => setBank((x) => ({ ...x, acct: e.target.value }))} style={{ ...inp, maxWidth: 360 }}>
                      <option value="">First active bank account</option>
                      {on.bank_accounts.map((a) => <option key={a.id} value={a.id}>{a.label} · {a.bank_name} {a.account_number}</option>)}
                    </select>}
              </div>
              <div>
                <label style={lab} htmlFor="ob-bhold">Hours to hold the room for a transfer</label>
                <input id="ob-bhold" type="number" min={1} max={24} value={Math.round((Number(bank.mins) || 240) / 60)} disabled={!canManage} onChange={(e) => setBank((x) => ({ ...x, mins: Math.max(1, Math.min(24, Number(e.target.value) || 4)) * 60 }))} style={{ ...inp, maxWidth: 120 }} />
                <div style={{ color: ds.gray, fontSize: 12.5, marginTop: 4 }}>Once a guest says they have paid, the room stays held for at least 24 hours while you check.</div>
              </div>
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={lab}>What can the guest pay by transfer?</legend>
                {[['deposit', 'Deposit only'], ['full', 'Full amount only'], ['both', 'Guest chooses']].map(([v, l]) => (
                  <label key={v} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40 }}>
                    <input type="radio" name="ob-bopts" checked={bank.opts === v} disabled={!canManage} onChange={() => setBank((x) => ({ ...x, opts: v }))} />{l}
                  </label>))}
              </fieldset>
            </>)}
          {canManage && <div><button type="button" disabled={busy} onClick={() => save({ bank_transfer: bank.on, bank_hold_minutes: Number(bank.mins) || 240, bank_pay_options: bank.opts, bank_account_id: bank.acct || null }, 'Bank transfer settings saved.')} style={{ ...btnP, ...disabled(busy) }}>{busy ? 'Saving…' : 'Save bank transfer'}</button></div>}
        </div>
      </div>

      <div style={{ ...card, ...gap }}>
        <div style={{ fontWeight: 800, fontSize: 16, color: ds.dark }}>Several rooms in one booking</div>
        <div style={{ color: ds.gray, fontSize: 13.5, margin: '4px 0 12px' }}>Let a guest book more than one room online and pay once. Each room still shows as its own reservation, with its own bill.</div>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40 }}>
          <input type="checkbox" checked={grp.on} disabled={!canManage} onChange={(e) => setGrp((x) => ({ ...x, on: e.target.checked }))} />Guests can book several rooms at once
        </label>
        {grp.on && (
          <div style={{ display: 'grid', gap: 14, marginTop: 10 }}>
            <div>
              <label style={lab} htmlFor="ob-gmax">Most rooms in one booking</label>
              <input id="ob-gmax" type="number" min={2} max={20} value={grp.max} disabled={!canManage} onChange={(e) => setGrp((x) => ({ ...x, max: Math.max(2, Math.min(20, Number(e.target.value) || 2)) }))} style={{ ...inp, maxWidth: 120 }} />
              <div style={{ color: ds.gray, fontSize: 12.5, marginTop: 4 }}>For more rooms than this, guests see your phone number and are asked to call.</div>
            </div>
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <input type="checkbox" checked={grp.each} disabled={!canManage} onChange={(e) => setGrp((x) => ({ ...x, each: e.target.checked }))} style={{ marginTop: 4 }} />
              <span>Let each guest pay for their own room<span style={{ display: 'block', color: ds.gray, fontSize: 12.5 }}>The booker gets a payment link for every room to share. A room is held until its guest pays or the time runs out; only the unpaid rooms are released.</span></span>
            </label>
            {grp.each && (
              <div>
                <label style={lab} htmlFor="ob-ghold">Hours to hold the rooms while guests pay</label>
                <input id="ob-ghold" type="number" min={1} max={168} value={grp.hours} disabled={!canManage} onChange={(e) => setGrp((x) => ({ ...x, hours: Math.max(1, Math.min(168, Number(e.target.value) || 48)) }))} style={{ ...inp, maxWidth: 120 }} />
              </div>)}
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <input type="checkbox" checked={grp.drop} disabled={!canManage} onChange={(e) => setGrp((x) => ({ ...x, drop: e.target.checked }))} style={{ marginTop: 4 }} />
              <span>Guests can remove one room online<span style={{ display: 'block', color: ds.gray, fontSize: 12.5 }}>The refund follows your cancellation rule. Switch this off and guests must call you to drop a single room (they can still cancel the whole booking).</span></span>
            </label>
          </div>)}
        {canManage && <div style={{ marginTop: 14 }}><button type="button" disabled={busy} onClick={() => save({ multi_room: grp.on, max_rooms: Number(grp.max) || 5, each_guest_pays: grp.each, group_hold_hours: Number(grp.hours) || 48, guest_remove_room: grp.drop }, 'Several-room settings saved.')} style={{ ...btnP, ...disabled(busy) }}>{busy ? 'Saving…' : 'Save'}</button></div>}
      </div>

      <div style={{ ...card, ...gap }}>
        <div style={{ fontWeight: 800, fontSize: 16, color: ds.dark }}>Room page link</div>
        <div style={{ color: ds.gray, fontSize: 14, margin: '4px 0 10px' }}>When you check a guest in, they get an email with the link to their room page (food, services, call reception, add money). It asks for their surname and the phone number on the booking, and only works while they are checked in.</div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 15 }}>
          <input type="checkbox" checked={roomLink} disabled={!canManage} onChange={(e) => setRoomLink(e.target.checked)} />Email the room link at check-in
        </label>
        {canManage && <div style={{ marginTop: 14 }}><button type="button" disabled={busy} onClick={() => save({ room_link: roomLink }, 'Room link setting saved.')} style={{ ...btnP, ...disabled(busy) }}>{busy ? 'Saving…' : 'Save'}</button></div>}
      </div>

      <div style={{ ...card, ...gap }}>
        <div style={{ fontWeight: 800, fontSize: 16, color: ds.dark }}>Spending money</div>
        <div style={{ color: ds.gray, fontSize: 14, margin: '4px 0 10px' }}>Guests can add money to their stay from their booking page. It goes on the stay as an advance, the same as money you take at the desk.</div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 15 }}>
          <input type="checkbox" checked={tu.on} disabled={!canManage} onChange={(e) => setTu((x) => ({ ...x, on: e.target.checked }))} />Let guests add spending money online
        </label>
        {tu.on && (
          <div style={{ marginTop: 12, display: 'grid', gap: 12, maxWidth: 420 }}>
            <label style={{ fontSize: 14 }}>Smallest amount (₦)
              <input type="number" min={100} value={tu.min} disabled={!canManage} onChange={(e) => setTu((x) => ({ ...x, min: e.target.value }))} style={{ ...inp, marginTop: 4 }} />
            </label>
            <label style={{ fontSize: 14 }}>Largest amount (₦), leave empty for no limit
              <input type="number" min={100} value={tu.max} disabled={!canManage} onChange={(e) => setTu((x) => ({ ...x, max: e.target.value }))} style={{ ...inp, marginTop: 4 }} />
            </label>
            <div style={{ fontSize: 14 }}>Quick amounts (₦)
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                {tu.q.map((v, i) => <input key={i} aria-label={`Quick amount ${i + 1}`} type="number" min={100} value={v} disabled={!canManage} onChange={(e) => setTu((x) => ({ ...x, q: x.q.map((y, j) => (j === i ? e.target.value : y)) }))} style={inp} />)}
              </div>
            </div>
          </div>)}
        {canManage && <div style={{ marginTop: 14 }}><button type="button" disabled={busy} onClick={() => save({ topup: tu.on, topup_min_kobo: Math.round((Number(tu.min) || 5000) * 100), topup_max_kobo: tu.max ? Math.round(Number(tu.max) * 100) : 0, topup_quick: tu.q.map((v) => Math.round((Number(v) || 0) * 100)).filter((k) => k >= 10000) }, 'Spending-money settings saved.')} style={{ ...btnP, ...disabled(busy) }}>{busy ? 'Saving…' : 'Save'}</button></div>}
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
