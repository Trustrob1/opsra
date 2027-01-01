/** LAUNDRY-4: promo codes, first order and bulk discounts. A staff discount is given on the order itself. */
import { useEffect, useState } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getLaundryDiscounts, saveLaundryDiscounts, laundryError } from '../../services/laundry.service'
import { asText, card, ghost, h1, h2, iconBtn, input, label, MUTED, note, page, primary, SOFT, sub } from './ui'

const toForm = (d) => ({
  ...d, first_order_percent: asText(d.first_order_percent || ''), bulk_min: asText(d.bulk_min || ''), bulk_percent: asText(d.bulk_percent || ''),
  reward_every: asText(d.reward_every), reward_percent: asText(d.reward_percent), reward_cap: asText(d.reward_cap),
  promos: d.promos.map((p) => ({ ...p, value: asText(p.value), ends_on: p.ends_on || '' })),
})

export default function LaundryDiscounts() {
  const isMobile = useIsMobile()
  const [f, setF] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { getLaundryDiscounts().then((d) => setF(toForm(d))).catch((e) => setMsg({ ok: false, text: laundryError(e) })) }, [])

  if (!f) return <div style={page(isMobile)}>{msg ? <div role="alert" style={note(false)}>{msg.text}</div> : <p style={{ color: MUTED }}>Loading…</p>}</div>

  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setMsg(null) }
  const setPromo = (i, patch) => set({ promos: f.promos.map((p, j) => (j === i ? { ...p, ...patch } : p)) })
  const save = async () => {
    setBusy(true); setMsg(null)
    try {
      const body = { ...f, promos: f.promos.map(({ code, kind, value, ends_on, is_active }) => ({ code, kind, value, ends_on: ends_on || null, is_active })) }
      setF(toForm(await saveLaundryDiscounts(body)))
      setMsg({ ok: true, text: 'Saved.' })
    } catch (e) { setMsg({ ok: false, text: laundryError(e) }) }
    setBusy(false)
  }
  const onOff = (field, name) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, fontWeight: 600 }}>
      <input type="checkbox" aria-label={name} checked={f[field]} onChange={(e) => set({ [field]: e.target.checked })} />On
    </label>)
  const amount = (field, text) => (
    <label style={{ width: 170 }}><span style={label}>{text}</span>
      <input style={input} inputMode="decimal" value={f[field]} onChange={(e) => set({ [field]: e.target.value.replace(/[^\d.]/g, '') })} /></label>)

  return (
    <div style={page(isMobile)}>
      <h1 style={h1}>Discounts</h1>
      <p style={sub}>Only one of promo code, first order, bulk or reward applies to an order: the one that saves the customer most.</p>
      {msg && <div role="status" style={note(msg.ok)}>{msg.text}</div>}

      <section style={card}>
        <h2 style={h2}>Promo codes</h2>
        <p style={{ ...sub, margin: '0 0 10px' }}>The customer types the code before placing the order.</p>
        {f.promos.map((p, i) => (
          <div key={i} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', padding: '10px 0', borderTop: '1px solid #EDF4F3' }}>
            <label style={{ flex: '1 1 140px' }}><span style={label}>Code</span><input style={{ ...input, textTransform: 'uppercase' }} maxLength={20} value={p.code} onChange={(e) => setPromo(i, { code: e.target.value.replace(/[^a-zA-Z0-9]/g, '') })} /></label>
            <label style={{ width: 130 }}><span style={label}>Kind</span><select style={input} value={p.kind} onChange={(e) => setPromo(i, { kind: e.target.value })}><option value="percent">Percent (%)</option><option value="amount">Amount (₦)</option></select></label>
            <label style={{ width: 100 }}><span style={label}>Off</span><input style={input} inputMode="decimal" value={p.value} onChange={(e) => setPromo(i, { value: e.target.value.replace(/[^\d.]/g, '') })} /></label>
            <label style={{ width: 160 }}><span style={label}>Ends (optional)</span><input style={input} type="date" value={p.ends_on} onChange={(e) => setPromo(i, { ends_on: e.target.value })} /></label>
            <span style={{ fontSize: 13, color: MUTED, minWidth: 56, paddingBottom: 10 }}>Used {p.used || 0}</span>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, paddingBottom: 10 }}><input type="checkbox" checked={p.is_active} onChange={(e) => setPromo(i, { is_active: e.target.checked })} />On</label>
            <button type="button" style={iconBtn} aria-label={`Remove ${p.code || 'code'}`} onClick={() => set({ promos: f.promos.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>
          </div>))}
        <button type="button" style={{ ...ghost, marginTop: 10 }} onClick={() => set({ promos: [...f.promos, { code: '', kind: 'percent', value: '', ends_on: '', is_active: true }] })}><Plus size={15} />Add code</button>
      </section>

      <section style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><h2 style={h2}>First order discount</h2>{onOff('first_order_on', 'First order discount')}</div>
        <p style={{ ...sub, margin: '0 0 10px' }}>For a phone number that has never ordered before.</p>
        {amount('first_order_percent', 'Percent off')}
      </section>

      <section style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><h2 style={h2}>Bulk discount</h2>{onOff('bulk_on', 'Bulk discount')}</div>
        <p style={{ ...sub, margin: '0 0 10px' }}>When the items add up to a set amount or more.</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{amount('bulk_min', 'Items total from (₦)')}{amount('bulk_percent', 'Percent off')}</div>
      </section>

      <section style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><h2 style={h2}>Booking page reward</h2>{onOff('reward_on', 'Booking page reward')}</div>
        <p style={{ ...sub, margin: '0 0 10px' }}>Money off every so many orders placed on your booking page. Only delivered and paid orders count. Phone and WhatsApp orders do not.</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{amount('reward_every', 'Reward every (orders)')}{amount('reward_percent', 'Percent off')}{amount('reward_cap', 'Most to take off (₦, 0 = no limit)')}</div>
      </section>

      <div style={{ background: SOFT, borderRadius: 20, padding: 18, fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
        Discounts come off the items only, never off urgent or delivery fees. They are worked out again after the items are counted. A staff discount is added on the order itself.
      </div>
      <button type="button" style={{ ...primary, display: 'inline-flex', alignItems: 'center', gap: 8 }} disabled={busy} onClick={save}><Check size={17} />{busy ? 'Saving…' : 'Save changes'}</button>
    </div>
  )
}
