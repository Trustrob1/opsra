/**
 * frontend/src/modules/hospitality/HotelServices.jsx
 * HOSP-9b - the hotel's own services (laundry, car wash, anything else). Switch on only what the hotel offers: guests see just those tiles
 * on the page they open from the QR code in their room. Each service has a price (per item, one price, or "on request") and optional choices.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, naira } from '../inventory/stockUi'
import { getHotelServices, createHotelService, updateHotelService, hospError, toKobo, toNaira } from '../../services/hospitality.service'

const tap = { minHeight: 44 }
import { HOW, JOB_NAME, KIND_NAME, WHEN } from './requestsLogic'   // ROOM-REQ-1

const KIND = KIND_NAME
const PRICE = { per_item: 'Price per item', flat: 'One price', on_request: 'Price on request' }
const PRESETS = {
  laundry: { kind: 'laundry', name: 'Laundry and ironing', price_mode: 'per_item', items: [['Shirt', '500'], ['Trousers', '600'], ['Dress', '1000'], ['Suit', '2500']], options: 'Wash + iron, Iron only, Dry clean', asks_plate: false, flat: '', description: 'Collected from your room and brought back clean.' },
  car_wash: { kind: 'car_wash', name: 'Car wash', price_mode: 'flat', items: [], options: '', asks_plate: true, flat: '3000', description: '' },
  other: { kind: 'other', name: '', price_mode: 'on_request', items: [], options: '', asks_plate: false, flat: '', description: '' },
  airport_pickup: { kind: 'airport_pickup', name: 'Airport pickup', price_mode: 'on_request', items: [], options: '', asks_plate: false, flat: '', description: 'We arrange your ride from the airport.', provider: 'outside' },
  shuttle: { kind: 'shuttle', name: 'Hotel shuttle', price_mode: 'flat', items: [], options: '', asks_plate: false, flat: '', description: '', provider: 'hotel' },
  taxi: { kind: 'taxi', name: 'Taxi', price_mode: 'on_request', items: [], options: '', asks_plate: false, flat: '', description: '', provider: 'outside' },
}
const PAY_DEFAULTS = { handled_by: 'front_desk', provider: 'hotel', provider_name: '', provider_phone: '', provider_accepts: ['cash', 'bank_transfer'], pay_timings: ['after'], pay_methods: ['room_bill'], deposit_min_pct: '50' }
const blank = (preset) => ({ id: '', ...PAY_DEFAULTS, ...PRESETS[preset], items: PRESETS[preset].items.map((x) => [...x]) })
const fromRow = (s) => ({ id: s.id, kind: s.kind, name: s.name, description: s.description || '', price_mode: s.price_mode, flat: s.flat_price_kobo ? String(toNaira(s.flat_price_kobo)) : '', items: (s.items || []).map((i) => [i.name, String(toNaira(i.price_kobo))]), options: (s.options || []).join(', '), asks_plate: !!s.asks_plate,
  handled_by: s.handled_by || 'front_desk', provider: s.provider || 'hotel', provider_name: s.provider_name || '', provider_phone: s.provider_phone || '', provider_accepts: s.provider_accepts?.length ? s.provider_accepts : PAY_DEFAULTS.provider_accepts,
  pay_timings: s.pay_timings?.length ? s.pay_timings : ['after'], pay_methods: s.pay_methods?.length ? s.pay_methods : ['room_bill'], deposit_min_pct: String(s.deposit_min_pct || 50) })

const toBody = (f) => {
  const outside = f.provider === 'outside'      // the price is agreed between guest and driver, outside Opsra: the hotel sets none
  return {
    kind: f.kind, name: f.name.trim(), description: f.description.trim() || null, price_mode: outside ? 'on_request' : f.price_mode,
    flat_price_kobo: !outside && f.price_mode === 'flat' ? toKobo(f.flat || 0) : 0,
    items: !outside && f.price_mode === 'per_item' ? f.items.filter(([n]) => n.trim()).map(([n, p]) => ({ name: n.trim(), price_kobo: toKobo(p || 0) })) : [],
    options: f.options.split(',').map((x) => x.trim()).filter(Boolean), asks_plate: f.asks_plate,
    handled_by: f.handled_by, provider: f.provider,
    ...(outside ? { provider_name: f.provider_name.trim() || null, provider_phone: f.provider_phone.trim() || null, provider_accepts: f.provider_accepts }
      : { pay_timings: f.pay_timings, pay_methods: f.pay_methods, deposit_min_pct: Math.max(1, Math.min(99, Number(f.deposit_min_pct) || 50)) }),
  }
}
const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

export default function HotelServices({ property, setErr }) {
  const [list, setList] = useState(null)
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { getHotelServices(property.id).then(setList).catch((e) => { setList([]); setErr(hospError(e)) }) }, [property.id, setErr])
  useEffect(() => { load() }, [load])
  const run = async (fn, done) => { setBusy(true); setErr(''); try { await fn(); if (done) done(); load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  const save = () => run(() => (f.id ? updateHotelService(f.id, toBody(f)) : createHotelService(property.id, toBody(f))), () => setF(null))
  const setItem = (i, k, v) => setF({ ...f, items: f.items.map((row, n) => (n === i ? (k === 0 ? [v, row[1]] : [row[0], v.replace(/[^\d.]/g, '')]) : row)) })
  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div><div style={{ fontWeight: 800 }}>Hotel services for guests</div>
          <div style={{ color: ds.gray, fontSize: 14 }}>Laundry, car wash, rides and anything else you offer. Guests ask for them from the page they open with the QR code in their room. Switch on only what you offer.</div></div>
        {!f && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {Object.keys(KIND).map((k) => <button key={k} type="button" style={{ ...btnG, ...tap }} onClick={() => setF(blank(k))}>Add {KIND[k].toLowerCase()}</button>)}
        </div>}
      </div>
      {list === null && <div style={{ marginTop: 10, color: ds.gray }}><Loading list /></div>}
      {list && list.length === 0 && !f && <p style={{ color: ds.gray, margin: '10px 0 0' }}>No services yet. Guests can still order food, ask for housekeeping and report problems.</p>}
      {list && list.map((s) => (
        <div key={s.id} style={{ borderTop: `1px solid ${ds.border}`, marginTop: 10, paddingTop: 10, display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', opacity: s.is_active ? 1 : 0.6 }}>
          <div><strong style={{ color: ds.dark }}>{s.name}</strong>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>{KIND[s.kind]} · {s.provider === 'outside' ? `Outside provider${s.provider_name ? `: ${s.provider_name}` : ''}` : s.price_mode === 'flat' ? naira(toNaira(s.flat_price_kobo)) : s.price_mode === 'per_item' ? `${(s.items || []).length} priced items` : 'Price on request'}{s.handled_by && s.handled_by !== 'front_desk' ? ` · ${JOB_NAME[s.handled_by]}` : ''}{!s.is_active ? ' · Switched off' : ''}</div></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => setF(fromRow(s))}>Edit</button>
            <button type="button" style={{ ...btnG, ...tap }} disabled={busy} aria-pressed={s.is_active} onClick={() => run(() => updateHotelService(s.id, { is_active: !s.is_active }))}>{s.is_active ? 'Switch off' : 'Switch on'}</button>
          </div>
        </div>))}
      {f && (
        <div style={{ borderTop: `1px solid ${ds.border}`, marginTop: 12, paddingTop: 12, display: 'grid', gap: 10 }}>
          <div style={{ fontWeight: 700 }}>{f.id ? `Edit ${f.name || 'service'}` : `New ${KIND[f.kind].toLowerCase()} service`}</div>
          <div><label style={lab} htmlFor="hs-name">Name guests see</label><input id="hs-name" style={{ ...inp, ...tap }} maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div><label style={lab} htmlFor="hs-desc">Short description (optional)</label><input id="hs-desc" style={{ ...inp, ...tap }} maxLength={200} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          <div><label style={lab} htmlFor="hs-by">Who handles it</label>
            <select id="hs-by" style={{ ...inp, ...tap, maxWidth: 260 }} value={f.handled_by} onChange={(e) => setF({ ...f, handled_by: e.target.value })}>{Object.entries(JOB_NAME).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <div style={{ color: ds.gray, fontSize: 13 }}>Only this team is alerted, and sees the request on their Requests list. Managers see everything.</div></div>
          <div><div style={lab}>Who does the service</div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {[['hotel', 'The hotel (our own staff or vehicle)'], ['outside', 'An outside provider (driver or taxi)']].map(([v, l]) => <label key={v} style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44 }}><input type="radio" name="hs-prov" checked={f.provider === v} onChange={() => setF({ ...f, provider: v })} /> {l}</label>)}
            </div></div>
          {f.provider === 'outside' && (
            <div style={{ background: '#F6F8FB', borderRadius: 10, padding: 12, display: 'grid', gap: 10 }}>
              <div style={{ color: ds.gray, fontSize: 14 }}>The guest agrees the price with the driver and pays the driver. The hotel sets no price and records no money. You send the driver a link to accept the trip.</div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 180 }}><label style={lab} htmlFor="hs-pn">Driver or company</label><input id="hs-pn" style={{ ...inp, ...tap }} maxLength={60} value={f.provider_name} onChange={(e) => setF({ ...f, provider_name: e.target.value })} /></div>
                <div style={{ flex: 1, minWidth: 180 }}><label style={lab} htmlFor="hs-pp">Phone (for the link)</label><input id="hs-pp" inputMode="tel" style={{ ...inp, ...tap }} maxLength={20} value={f.provider_phone} onChange={(e) => setF({ ...f, provider_phone: e.target.value })} /></div>
              </div>
              <div><div style={lab}>The driver takes</div>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>{['cash', 'bank_transfer', 'pos'].map((m) => <label key={m} style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44 }}><input type="checkbox" checked={f.provider_accepts.includes(m)} onChange={() => setF({ ...f, provider_accepts: toggle(f.provider_accepts, m) })} /> {HOW[m]}</label>)}</div></div>
            </div>)}
          {f.provider !== 'outside' && <div><div style={lab}>Price</div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {Object.entries(PRICE).map(([v, l]) => <label key={v} style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44 }}><input type="radio" name="hs-price" checked={f.price_mode === v} onChange={() => setF({ ...f, price_mode: v })} /> {l}</label>)}
            </div></div>}
          {f.provider !== 'outside' && f.price_mode === 'flat' && <div><label style={lab} htmlFor="hs-flat">Price (₦)</label><input id="hs-flat" inputMode="decimal" style={{ ...inp, ...tap, maxWidth: 160 }} value={f.flat} onChange={(e) => setF({ ...f, flat: e.target.value.replace(/[^\d.]/g, '') })} /></div>}
          {f.provider !== 'outside' && f.price_mode === 'per_item' && (
            <div><div style={lab}>Items and prices (₦ each)</div>
              {f.items.map((row, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                  <input aria-label={`Item ${i + 1} name`} style={{ ...inp, ...tap, flex: 1, minWidth: 140 }} maxLength={40} value={row[0]} onChange={(e) => setItem(i, 0, e.target.value)} placeholder="Shirt" />
                  <input aria-label={`Item ${i + 1} price`} inputMode="decimal" style={{ ...inp, ...tap, width: 110 }} value={row[1]} onChange={(e) => setItem(i, 1, e.target.value)} placeholder="500" />
                  <button type="button" style={{ ...btnG, ...tap }} aria-label={`Remove item ${i + 1}`} onClick={() => setF({ ...f, items: f.items.filter((_, n) => n !== i) })}>Remove</button>
                </div>))}
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setF({ ...f, items: [...f.items, ['', '']] })}>Add an item</button></div>)}
          <div><label style={lab} htmlFor="hs-opt">Choices for the guest (optional, separate with commas)</label><input id="hs-opt" style={{ ...inp, ...tap }} maxLength={200} value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} placeholder="Wash + iron, Iron only, Dry clean" /></div>
          {f.provider !== 'outside' && (
            <div style={{ background: '#F6F8FB', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
              <div style={{ color: ds.gray, fontSize: 14 }}>The payment goes to the hotel. Choose what guests may do on the room page. A card or bank transfer is paid online straight away; cash and POS are taken by your staff.</div>
              <div><div style={lab}>When may guests pay</div>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>{Object.entries(WHEN).map(([v, l]) => <label key={v} style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44 }}><input type="checkbox" checked={f.pay_timings.includes(v)} onChange={() => setF({ ...f, pay_timings: toggle(f.pay_timings, v) })} /> {l}</label>)}</div></div>
              <div><div style={lab}>How may guests pay</div>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>{Object.entries(HOW).map(([v, l]) => <label key={v} style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44 }}><input type="checkbox" checked={f.pay_methods.includes(v)} onChange={() => setF({ ...f, pay_methods: toggle(f.pay_methods, v) })} /> {l}</label>)}</div></div>
              {f.pay_timings.includes('deposit') && <div><label style={lab} htmlFor="hs-dep">Smallest deposit (% of the price)</label><input id="hs-dep" inputMode="numeric" style={{ ...inp, ...tap, maxWidth: 100 }} value={f.deposit_min_pct} onChange={(e) => setF({ ...f, deposit_min_pct: e.target.value.replace(/\D/g, '').slice(0, 2) })} /></div>}
            </div>)}
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}><input type="checkbox" checked={f.asks_plate} onChange={(e) => setF({ ...f, asks_plate: e.target.checked })} /> Ask for the car plate number</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.name.trim() || (f.provider !== 'outside' && (!f.pay_timings.length || !f.pay_methods.length)))} disabled={busy || !f.name.trim() || (f.provider !== 'outside' && (!f.pay_timings.length || !f.pay_methods.length))} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => setF(null)}>Cancel</button>
          </div>
        </div>)}
    </div>
  )
}
