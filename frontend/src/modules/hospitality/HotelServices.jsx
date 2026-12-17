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
const KIND = { laundry: 'Laundry', car_wash: 'Car wash', other: 'Other' }
const PRICE = { per_item: 'Price per item', flat: 'One price', on_request: 'Price on request' }
const PRESETS = {
  laundry: { kind: 'laundry', name: 'Laundry and ironing', price_mode: 'per_item', items: [['Shirt', '500'], ['Trousers', '600'], ['Dress', '1000'], ['Suit', '2500']], options: 'Wash + iron, Iron only, Dry clean', asks_plate: false, flat: '', description: 'Collected from your room and brought back clean.' },
  car_wash: { kind: 'car_wash', name: 'Car wash', price_mode: 'flat', items: [], options: '', asks_plate: true, flat: '3000', description: '' },
  other: { kind: 'other', name: '', price_mode: 'on_request', items: [], options: '', asks_plate: false, flat: '', description: '' },
}
const blank = (preset) => ({ id: '', ...PRESETS[preset], items: PRESETS[preset].items.map((x) => [...x]) })
const fromRow = (s) => ({ id: s.id, kind: s.kind, name: s.name, description: s.description || '', price_mode: s.price_mode, flat: s.flat_price_kobo ? String(toNaira(s.flat_price_kobo)) : '', items: (s.items || []).map((i) => [i.name, String(toNaira(i.price_kobo))]), options: (s.options || []).join(', '), asks_plate: !!s.asks_plate })

const toBody = (f) => ({
  kind: f.kind, name: f.name.trim(), description: f.description.trim() || null, price_mode: f.price_mode,
  flat_price_kobo: f.price_mode === 'flat' ? toKobo(f.flat || 0) : 0,
  items: f.price_mode === 'per_item' ? f.items.filter(([n]) => n.trim()).map(([n, p]) => ({ name: n.trim(), price_kobo: toKobo(p || 0) })) : [],
  options: f.options.split(',').map((x) => x.trim()).filter(Boolean), asks_plate: f.asks_plate,
})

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
          <div style={{ color: ds.gray, fontSize: 14 }}>Laundry, car wash and anything else you offer. Guests ask for them from the page they open with the QR code in their room. Switch on only what you offer.</div></div>
        {!f && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {Object.keys(KIND).map((k) => <button key={k} type="button" style={{ ...btnG, ...tap }} onClick={() => setF(blank(k))}>Add {KIND[k].toLowerCase()}</button>)}
        </div>}
      </div>
      {list === null && <div style={{ marginTop: 10, color: ds.gray }}><Loading list /></div>}
      {list && list.length === 0 && !f && <p style={{ color: ds.gray, margin: '10px 0 0' }}>No services yet. Guests can still order food, ask for housekeeping and report problems.</p>}
      {list && list.map((s) => (
        <div key={s.id} style={{ borderTop: `1px solid ${ds.border}`, marginTop: 10, paddingTop: 10, display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', opacity: s.is_active ? 1 : 0.6 }}>
          <div><strong style={{ color: ds.dark }}>{s.name}</strong>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>{KIND[s.kind]} · {s.price_mode === 'flat' ? naira(toNaira(s.flat_price_kobo)) : s.price_mode === 'per_item' ? `${(s.items || []).length} priced items` : 'Price on request'}{!s.is_active ? ' · Switched off' : ''}</div></div>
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
          <div><div style={lab}>Price</div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {Object.entries(PRICE).map(([v, l]) => <label key={v} style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44 }}><input type="radio" name="hs-price" checked={f.price_mode === v} onChange={() => setF({ ...f, price_mode: v })} /> {l}</label>)}
            </div></div>
          {f.price_mode === 'flat' && <div><label style={lab} htmlFor="hs-flat">Price (₦)</label><input id="hs-flat" inputMode="decimal" style={{ ...inp, ...tap, maxWidth: 160 }} value={f.flat} onChange={(e) => setF({ ...f, flat: e.target.value.replace(/[^\d.]/g, '') })} /></div>}
          {f.price_mode === 'per_item' && (
            <div><div style={lab}>Items and prices (₦ each)</div>
              {f.items.map((row, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                  <input aria-label={`Item ${i + 1} name`} style={{ ...inp, ...tap, flex: 1, minWidth: 140 }} maxLength={40} value={row[0]} onChange={(e) => setItem(i, 0, e.target.value)} placeholder="Shirt" />
                  <input aria-label={`Item ${i + 1} price`} inputMode="decimal" style={{ ...inp, ...tap, width: 110 }} value={row[1]} onChange={(e) => setItem(i, 1, e.target.value)} placeholder="500" />
                  <button type="button" style={{ ...btnG, ...tap }} aria-label={`Remove item ${i + 1}`} onClick={() => setF({ ...f, items: f.items.filter((_, n) => n !== i) })}>Remove</button>
                </div>))}
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setF({ ...f, items: [...f.items, ['', '']] })}>Add an item</button></div>)}
          <div><label style={lab} htmlFor="hs-opt">Choices for the guest (optional, separate with commas)</label><input id="hs-opt" style={{ ...inp, ...tap }} maxLength={200} value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} placeholder="Wash + iron, Iron only, Dry clean" /></div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}><input type="checkbox" checked={f.asks_plate} onChange={(e) => setF({ ...f, asks_plate: e.target.checked })} /> Ask for the car plate number</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.name.trim())} disabled={busy || !f.name.trim()} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => setF(null)}>Cancel</button>
          </div>
        </div>)}
    </div>
  )
}
