/** LAUNDRY-8: an order taken by phone or WhatsApp. With no items it is saved as "pickup only" and counted later. */
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Plus, Repeat } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { createLaundryOrder, findLaundryCustomer, getLaundrySetup, laundryError } from '../../services/laundry.service'
import { naira, unitPrice } from './public/money'
import { card, ghost, h1, h2, input, label, MUTED, note, page, primary, sub } from './ui'

// today and the next six days, on Lagos time
const lagosDay = (n) => new Date(Date.now() + (1 + n * 24) * 3600e3).toISOString().slice(0, 10)
const newKey = () => window.crypto?.randomUUID?.() || `staff-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
const blank = { service_id: '', qty: '1', ironing: true, starch: 'none' }

export default function LaundryNewOrder({ onBack, onSaved }) {
  const isMobile = useIsMobile()
  const key = useRef(newKey())
  const asked = useRef('')
  const [setup, setSetup] = useState(null)
  const [f, setF] = useState({ source: 'phone', phone: '', name: '', address: '', area: '', speed: 'regular', pickup_date: lagosDay(0), pickup_slot: '' })
  const [items, setItems] = useState([])
  const [found, setKnown] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [find, setFind] = useState('')      // LAUNDRY-12: type to add an item

  useEffect(() => { getLaundrySetup().then(setSetup).catch((e) => setError(laundryError(e))) }, [])
  const set = (patch) => setF((x) => ({ ...x, ...patch }))

  // a returning customer: fill in what is still empty
  useEffect(() => {
    const digits = f.phone.replace(/\D/g, '')
    if (digits.length < 11) { asked.current = ''; return undefined }
    const wait = setTimeout(() => {
      asked.current = digits
      findLaundryCustomer(digits).then((c) => {
        if (asked.current !== digits) return
        setKnown(c.found ? { ...c, digits } : null)
        if (c.found) setF((x) => ({ ...x, name: x.name || c.name || '', address: x.address || c.address || '', area: x.area || c.area || '' }))
      }).catch(() => {})
    }, 400)
    return () => clearTimeout(wait)
  }, [f.phone])

  const known = found && found.digits === f.phone.replace(/\D/g, '') ? found : null   // never another number's details
  const services = (setup?.services || []).filter((s) => s.is_active)
  const service = (id) => services.find((s) => s.id === id)
  const speeds = (setup?.settings.speeds || []).filter((s) => s.on)
  const slots = setup?.settings.pickup_slots || []
  const areas = setup?.areas || []
  const setItem = (i, patch) => setItems((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const chosen = items.filter((a) => a.service_id)
  const subtotal = chosen.reduce((n, a) => n + Number((service(a.service_id) && unitPrice(service(a.service_id), a)) || 0) * (parseInt(a.qty, 10) || 1), 0)
  const repeat = () => setItems(known.items.map((x) => ({ service_id: x.service_id, qty: String(x.qty), ironing: x.ironing, starch: x.starch })))

  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = words.length ? services.filter((s) => words.every((w) => s.name.toLowerCase().includes(w))) : []
  // tapping a result adds one; tapping it again adds another
  const pick = (id) => {
    setItems((a) => (a.some((x) => x.service_id === id)
      ? a.map((x) => (x.service_id === id ? { ...x, qty: String((parseInt(x.qty, 10) || 0) + 1) } : x))
      : [...a.filter((x) => x.service_id), { ...blank, service_id: id }]))
    setFind('')
  }

  const save = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const order = await createLaundryOrder({ ...f, area: areas.some((a) => a.name === f.area) ? f.area : null, pickup_slot: f.pickup_slot || null,
        client_key: key.current, items: chosen.map((a) => ({ ...a, qty: Math.max(1, parseInt(a.qty, 10) || 1) })) })
      onSaved(order.id)
    } catch (err) { setError(laundryError(err)); setBusy(false) }
  }

  const choice = (on) => ({ ...(on ? primary : ghost), minHeight: 40, padding: '0 16px', fontSize: 13.5 })
  const chips = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }

  return (
    <form style={page(isMobile)} onSubmit={save}>
      <button type="button" style={{ ...ghost, marginBottom: 12 }} onClick={onBack}><ArrowLeft size={15} />Orders</button>
      <h1 style={h1}>New order</h1>
      <p style={sub}>For a customer who called or sent a message.</p>
      {error && <div role="alert" style={note(false)}>{error}</div>}
      {!setup ? (!error && <p style={{ color: MUTED }}>Loading…</p>) : (
        <>
          <section style={card}>
            <div style={{ ...chips, marginBottom: 12 }}>
              {[['phone', 'Phone call'], ['whatsapp', 'WhatsApp']].map(([k, text]) => <button type="button" key={k} aria-pressed={f.source === k} style={choice(f.source === k)} onClick={() => set({ source: k })}>{text}</button>)}
            </div>
            <label style={{ display: 'block', marginBottom: 10 }}><span style={label}>Phone number</span>
              <input style={input} inputMode="tel" required maxLength={40} value={f.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="0803 000 0000" /></label>
            {known && <div style={note(true)}>Returning customer{known.last_pieces ? ` · last order: ${known.last_pieces} pieces, ${naira(known.last_total)}` : ''}</div>}
            <label style={{ display: 'block', marginBottom: 10 }}><span style={label}>Name</span>
              <input style={input} required maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
            <label style={{ display: 'block' }}><span style={label}>Pickup address</span>
              <input style={input} required maxLength={250} value={f.address} onChange={(e) => set({ address: e.target.value })} /></label>
            {areas.length > 0 && (
              <label style={{ display: 'block', marginTop: 10 }}><span style={label}>Area</span>
                <select style={input} required value={f.area} onChange={(e) => set({ area: e.target.value })}>
                  <option value="">Choose</option>{areas.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
                </select></label>)}
          </section>

          <section style={card}>
            <h2 style={h2}>Items</h2>
            <p style={{ ...sub, margin: '0 0 10px' }}>Leave this empty for pickup only, and count the clothes after collection.</p>
            <input type="search" aria-label="Search items" style={input} value={find} maxLength={40} placeholder="Search to add, e.g. shirt or duvet"
              onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
            {words.length > 0 && (
              <div style={{ margin: '8px 0 12px', maxHeight: 280, overflowY: 'auto' }}>
                {!matches.length && <p style={{ color: MUTED, fontSize: 13, margin: 0 }}>Nothing found. Try another word.</p>}
                {matches.map((s) => (
                  <button type="button" key={s.id} style={{ ...ghost, width: '100%', justifyContent: 'space-between', marginBottom: 6, minHeight: 44, textAlign: 'left' }} onClick={() => pick(s.id)}>
                    <span>{s.name}</span><span style={{ whiteSpace: 'nowrap' }}>{s.price === null ? 'Quote' : naira(s.price)}</span>
                  </button>))}
              </div>)}
            {items.map((a, i) => {
              const s = service(a.service_id)
              return (
                <div key={i} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid #EDF4F3' }}>
                  <label style={{ flex: '1 1 200px' }}><span style={label}>Item</span>
                    <select style={input} value={a.service_id} onChange={(e) => setItem(i, { service_id: e.target.value, ironing: true, starch: 'none' })}>
                      <option value="">Choose</option>
                      {services.filter((x) => !items.some((y, j) => j !== i && y.service_id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}{x.price === null ? '' : ` · ${naira(x.price)}`}</option>)}
                    </select></label>
                  <label style={{ width: 80 }}><span style={label}>How many</span><input style={input} inputMode="numeric" value={a.qty} onChange={(e) => setItem(i, { qty: e.target.value.replace(/\D/g, '') })} /></label>
                  {s && s.no_iron_less !== null && (
                    <label><span style={label}>Ironing</span><select style={input} value={a.ironing ? 'yes' : 'no'} onChange={(e) => setItem(i, { ironing: e.target.value === 'yes' })}><option value="yes">Iron</option><option value="no">No ironing</option></select></label>)}
                  {s && (s.light_starch !== null || s.heavy_starch !== null) && (
                    <label><span style={label}>Starch</span><select style={input} value={a.starch} onChange={(e) => setItem(i, { starch: e.target.value })}>
                      <option value="none">None</option>{s.light_starch !== null && <option value="light">Light</option>}{s.heavy_starch !== null && <option value="heavy">Heavy</option>}
                    </select></label>)}
                  <button type="button" style={{ ...ghost, alignSelf: 'end' }} onClick={() => setItems((x) => x.filter((_, j) => j !== i))}>Remove</button>
                </div>)
            })}
            <div style={{ ...chips, marginTop: 10 }}>
              {known?.items?.length > 0 && <button type="button" style={ghost} onClick={repeat}><Repeat size={15} />Same as last time</button>}
              <button type="button" style={ghost} onClick={() => setItems((a) => [...a, { ...blank }])}><Plus size={15} />Add item</button>
            </div>
            {subtotal > 0 && <div style={{ marginTop: 12, fontWeight: 700 }}>Items: {naira(subtotal)} <span style={{ fontWeight: 400, fontSize: 13, color: MUTED }}>before fees and discounts</span></div>}
          </section>

          <section style={card}>
            <h2 style={h2}>Pickup</h2>
            <div style={chips}>
              {[[0, 'Today'], [1, 'Tomorrow']].map(([n, text]) => <button type="button" key={n} aria-pressed={f.pickup_date === lagosDay(n)} style={choice(f.pickup_date === lagosDay(n))} onClick={() => set({ pickup_date: lagosDay(n) })}>{text}</button>)}
              <input aria-label="Pickup date" type="date" required style={{ ...input, width: 170 }} min={lagosDay(0)} max={lagosDay(6)} value={f.pickup_date} onChange={(e) => set({ pickup_date: e.target.value })} />
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
              {slots.length > 0 && (
                <label style={{ flex: '1 1 160px' }}><span style={label}>Time (optional)</span>
                  <select style={input} value={f.pickup_slot} onChange={(e) => set({ pickup_slot: e.target.value })}><option value="">Any time</option>{slots.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>)}
              {speeds.length > 1 && (
                <label style={{ flex: '1 1 160px' }}><span style={label}>Speed</span>
                  <select style={input} value={f.speed} onChange={(e) => set({ speed: e.target.value })}>{speeds.map((s) => <option key={s.key} value={s.key}>{s.name}{Number(s.percent) > 0 ? ` (+${Number(s.percent)}%)` : ''}</option>)}</select></label>)}
            </div>
          </section>

          <button type="submit" style={{ ...primary, width: '100%' }} disabled={busy}>{busy ? 'Saving…' : chosen.length ? 'Save order' : 'Save pickup only'}</button>
        </>)}
    </form>
  )
}
