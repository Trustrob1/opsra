/** LAUNDRY-1: speeds, pickup and visit times, delivery areas and fees, and when the customer pays. */
import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getLaundrySetup, saveLaundryFees, laundryError } from '../../services/laundry.service'
import { asText, card, ghost, h1, h2, iconBtn, input, label, MUTED, note, page, primary, sub } from './ui'

const FEE_TO = [['rider', 'The rider', 'Shown to the customer apart from your total. Never counted in your money or records.'],
  ['laundry', 'My laundry', 'Added to the order total.']]
const PAY_WHEN = [['count', 'After we count the items at pickup'], ['order', 'When placing the order'], ['delivery', 'When the clothes are delivered']]

export default function LaundryFees() {
  const isMobile = useIsMobile()
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const nextKey = useRef(0)
  const k = () => nextKey.current++

  const load = (d) => {
    const s = d.settings
    setF({
      delivery_fee_to: s.delivery_fee_to, pay_when: s.pay_when, visit_fee: asText(s.visit_fee),
      call_phone: asText(s.call_phone), whatsapp_phone: asText(s.whatsapp_phone),
      speeds: s.speeds.map((x) => ({ key: x.key, name: x.name, on: !!x.on, percent: asText(x.percent), ready_days: asText(x.ready_days) })),
      pickup_slots: s.pickup_slots.map((text) => ({ key: k(), text })),
      visit_slots: s.visit_slots.map((text) => ({ key: k(), text })),
      areas: d.areas.map((a) => ({ key: k(), name: a.name, fee: asText(a.fee) })),
    })
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { getLaundrySetup().then(load).catch((e) => setMsg({ ok: false, text: laundryError(e) })) }, [])

  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setMsg(null) }
  const setIn = (list, key, patch) => set({ [list]: f[list].map((r) => (r.key === key ? { ...r, ...patch } : r)) })
  const drop = (list, key) => set({ [list]: f[list].filter((r) => r.key !== key) })

  const save = async () => {
    setBusy(true); setMsg(null)
    try {
      const d = await saveLaundryFees({
        delivery_fee_to: f.delivery_fee_to, pay_when: f.pay_when, visit_fee: f.visit_fee,
        call_phone: f.call_phone, whatsapp_phone: f.whatsapp_phone,
        speeds: f.speeds.map(({ key, on, percent, ready_days }) => ({ key, on, percent, ready_days })),
        pickup_slots: f.pickup_slots.map((r) => r.text), visit_slots: f.visit_slots.map((r) => r.text),
        areas: f.areas.filter((a) => a.name.trim() || a.fee !== '').map(({ name, fee }) => ({ name, fee })),
      })
      load(d); setMsg({ ok: true, text: 'Saved.' })
    } catch (e) { setMsg({ ok: false, text: laundryError(e) }) }
    setBusy(false)
  }

  const slots = (list, title, help, example) => (
    <section style={card}>
      <h2 style={h2}>{title}</h2>
      <p style={{ ...sub, margin: '0 0 10px' }}>{help}</p>
      {f[list].map((r) => (
        <div key={r.key} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input aria-label={`${title} time`} style={input} value={r.text} placeholder={example} maxLength={40} onChange={(e) => setIn(list, r.key, { text: e.target.value })} />
          <button type="button" style={iconBtn} aria-label="Remove time" title="Remove" onClick={() => drop(list, r.key)}><Trash2 size={16} /></button>
        </div>))}
      <button type="button" style={ghost} onClick={() => set({ [list]: [...f[list], { key: k(), text: '' }] })}><Plus size={15} />Add time</button>
    </section>)

  const choice = (name, value, title, help) => (
    <label key={value} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0', cursor: 'pointer', fontSize: 14 }}>
      <input type="radio" name={name} checked={f[name] === value} onChange={() => set({ [name]: value })} style={{ width: 18, height: 18, marginTop: 1 }} />
      <span><strong style={{ fontWeight: 600 }}>{title}</strong>{help && <span style={{ display: 'block', color: MUTED, fontSize: 13 }}>{help}</span>}</span>
    </label>)

  return (
    <div style={page(isMobile)}>
      <h1 style={h1}>Fees and delivery</h1>
      <p style={sub}>What customers can choose when they book, and what it costs.</p>
      {msg && <div role="status" style={note(msg.ok)}>{msg.text}</div>}
      {!f ? (!msg && <p style={{ color: MUTED }}>Loading…</p>) : (
        <>
          <section style={card}>
            <h2 style={h2}>Speed</h2>
            {f.speeds.map((s) => (
              <div key={s.key} style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : '1.4fr 1fr 1fr', gap: 10, alignItems: 'end', marginBottom: 12 }}>
                <label style={{ gridColumn: isMobile ? '1 / -1' : 'auto', display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, fontSize: 14, fontWeight: 600 }}>
                  <input type="checkbox" checked={s.on} disabled={s.key === 'regular'} onChange={(e) => setIn('speeds', s.key, { on: e.target.checked })} style={{ width: 20, height: 20 }} />
                  {s.key === 'regular' ? `${s.name} (always offered)` : `Offer ${s.name}`}
                </label>
                <label><span style={label}>Extra fee (% of item prices)</span>
                  <input style={input} type="number" min="0" max="500" inputMode="decimal" disabled={s.key === 'regular' || !s.on} value={s.key === 'regular' ? '0' : s.percent} onChange={(e) => setIn('speeds', s.key, { percent: e.target.value })} /></label>
                <label><span style={label}>Ready in (days)</span>
                  <input style={input} type="number" min="0" max="60" inputMode="numeric" disabled={!s.on} value={s.ready_days} onChange={(e) => setIn('speeds', s.key, { ready_days: e.target.value })} /></label>
              </div>))}
            <p style={{ ...sub, margin: 0 }}>Speed fees apply to items taken away, not to furniture cleaned at the customer’s place.</p>
          </section>

          {slots('pickup_slots', 'Pickup times', 'The times a customer can ask you to pick up.', 'e.g. 9am – 12pm')}
          {slots('visit_slots', 'Furniture visit times', 'For sofas and chairs cleaned at the customer’s place.', 'e.g. Morning')}
          <section style={card}>
            <label style={{ display: 'block', maxWidth: 260 }}><span style={label}>Visit fee (₦), 0 for none</span>
              <input style={input} type="number" min="0" inputMode="decimal" value={f.visit_fee} onChange={(e) => set({ visit_fee: e.target.value })} /></label>
          </section>

          <section style={card}>
            <h2 style={h2}>Delivery areas and fees</h2>
            {f.areas.map((a) => (
              <div key={a.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) 40px', gap: 8, marginBottom: 8 }}>
                <input aria-label="Area name" style={input} value={a.name} placeholder="Area name" maxLength={80} onChange={(e) => setIn('areas', a.key, { name: e.target.value })} />
                <input aria-label={`Delivery fee for ${a.name || 'new area'}`} style={input} type="number" min="0" inputMode="decimal" value={a.fee} placeholder="Fee (₦)" onChange={(e) => setIn('areas', a.key, { fee: e.target.value })} />
                <button type="button" style={iconBtn} aria-label={`Remove ${a.name || 'area'}`} title="Remove" onClick={() => drop('areas', a.key)}><Trash2 size={16} /></button>
              </div>))}
            <button type="button" style={ghost} onClick={() => set({ areas: [...f.areas, { key: k(), name: '', fee: '' }] })}><Plus size={15} />Add area</button>
          </section>

          <section style={card}>
            <h2 style={h2}>Who gets the delivery fee?</h2>
            {FEE_TO.map(([v, t, h]) => choice('delivery_fee_to', v, t, h))}
          </section>
          <section style={card}>
            <h2 style={h2}>When does the customer pay?</h2>
            {PAY_WHEN.map(([v, t]) => choice('pay_when', v, t))}
          </section>

          <section style={card}>
            <h2 style={h2}>Call and WhatsApp buttons</h2>
            <p style={{ ...sub, margin: '0 0 10px' }}>Shown on your booking page for customers with questions. Leave a box empty to hide that button.</p>
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10 }}>
              {[['call_phone', 'Number to call'], ['whatsapp_phone', 'WhatsApp number']].map(([field, text]) => (
                <label key={field}><span style={label}>{text}</span>
                  <input style={input} type="tel" inputMode="tel" maxLength={20} value={f[field]} placeholder="0800 000 0000" onChange={(e) => set({ [field]: e.target.value })} /></label>))}
            </div>
          </section>

          {msg && !msg.ok && <div role="alert" style={note(false)}>{msg.text}</div>}
          <button type="button" style={{ ...primary, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save fees and delivery'}</button>
        </>)}
    </div>
  )
}
