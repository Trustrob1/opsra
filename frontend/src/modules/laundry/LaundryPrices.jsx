/** LAUNDRY-1: the laundry's services and prices (owner and managers). Saved as one table. */
import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getLaundrySetup, saveLaundryServices, laundryError } from '../../services/laundry.service'
import { asText, card, ghost, h1, h2, iconBtn, input, label, LINE, MUTED, note, page, primary, sub } from './ui'

const AMOUNTS = [['price', 'Price (₦)', 'On inspection'], ['no_iron_less', 'Less without ironing', 'No choice'],
  ['light_starch', 'Light starch', 'Not offered'], ['heavy_starch', 'Heavy starch', 'Not offered']]
const toRow = (s, key) => ({ key, id: s.id, category: s.category, name: s.name, price: asText(s.price), no_iron_less: asText(s.no_iron_less), light_starch: asText(s.light_starch), heavy_starch: asText(s.heavy_starch), for_who: s.for_who || '', at_customer: !!s.at_customer, is_active: s.is_active !== false })

export default function LaundryPrices() {
  const isMobile = useIsMobile()
  const [rows, setRows] = useState(null)
  const [categories, setCategories] = useState([])
  const [busy, setBusy] = useState(false)
  const [changed, setChanged] = useState(false)
  const [msg, setMsg] = useState(null)
  const nextKey = useRef(0)
  const load = (list) => setRows(list.map((s) => toRow(s, nextKey.current++)))

  useEffect(() => {
    getLaundrySetup().then((d) => { setCategories(d.categories); load(d.services) })
      .catch((e) => setMsg({ ok: false, text: laundryError(e) }))
  }, [])
  useEffect(() => {      // leaving the site with unsaved prices asks first
    if (!changed) return undefined
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changed])

  const set = (key, patch) => { setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r))); setChanged(true); setMsg(null) }
  const add = (category) => { setRows((all) => [...all, toRow({ category, name: '' }, nextKey.current++)]); setChanged(true) }
  const remove = (row) => {
    if (row.id && !window.confirm(`Remove "${row.name}" from your services? It is removed when you save.`)) return
    setRows((all) => all.filter((r) => r.key !== row.key)); setChanged(true); setMsg(null)
  }
  const save = async () => {
    setBusy(true); setMsg(null)
    try {
      // eslint-disable-next-line no-unused-vars
      const d = await saveLaundryServices(rows.map(({ key: _key, ...r }) => r))
      load(d.services); setChanged(false); setMsg({ ok: true, text: 'Saved.' })
    } catch (e) { setMsg({ ok: false, text: laundryError(e) }) }
    setBusy(false)
  }

  const cols = isMobile ? 'repeat(2, minmax(0, 1fr))' : 'minmax(170px, 2fr) repeat(4, minmax(0, 1fr)) minmax(100px, 1fr) 64px 40px'
  return (
    <div style={page(isMobile)}>
      <h1 style={h1}>Services and prices</h1>
      <p style={sub}>Washing and ironing are included in each price. Leave a price empty to price the item after you see it. Leave ironing or starch empty if you do not offer the choice; 0 means it is offered free.</p>
      {msg && <div role="status" style={note(msg.ok)}>{msg.text}</div>}
      {!rows ? (!msg && <p style={{ color: MUTED }}>Loading…</p>) : (
        <>
          {categories.map((category) => (
            <section key={category} style={card}>
              <h2 style={h2}>{category}</h2>
              {!isMobile && (
                <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 8, marginBottom: 4 }}>
                  <span style={label}>Item</span>
                  {AMOUNTS.map(([f, text]) => <span key={f} style={label}>{text}</span>)}
                  <span style={label}>For</span><span style={label}>Show</span><span />
                </div>)}
              {rows.filter((r) => r.category === category).map((r) => (
                <div key={r.key} style={{ display: 'grid', gridTemplateColumns: cols, gap: 8, alignItems: 'end', padding: isMobile ? '12px 0' : '4px 0', borderTop: isMobile ? `1px solid ${LINE}` : 'none' }}>
                  <div style={{ gridColumn: isMobile ? '1 / -1' : 'auto' }}>
                    <input aria-label="Item name" style={{ ...input, fontWeight: 600 }} value={r.name} placeholder="Item name" maxLength={80} onChange={(e) => set(r.key, { name: e.target.value })} />
                    {r.at_customer && <span style={{ fontSize: 11.5, color: MUTED }}>At the customer’s place</span>}
                  </div>
                  {AMOUNTS.map(([f, text, empty]) => (
                    <label key={f}>
                      {isMobile && <span style={label}>{text}</span>}
                      <input aria-label={`${text} for ${r.name || 'new item'}`} style={input} type="number" min="0" inputMode="decimal" value={r[f]} placeholder={empty} onChange={(e) => set(r.key, { [f]: e.target.value })} />
                    </label>))}
                  <label>
                    {isMobile && <span style={label}>For</span>}
                    <select aria-label={`Who ${r.name || 'new item'} is for`} style={input} value={r.for_who} onChange={(e) => set(r.key, { for_who: e.target.value })}>
                      <option value="">Everyone</option>
                      <option value="men">Men</option>
                      <option value="women">Women</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, fontSize: 13 }}>
                    <input type="checkbox" aria-label={`Show ${r.name || 'new item'} to customers`} checked={r.is_active} onChange={(e) => set(r.key, { is_active: e.target.checked })} style={{ width: 20, height: 20 }} />
                    {isMobile && 'Show to customers'}
                  </label>
                  <button type="button" style={{ ...iconBtn, justifySelf: 'end' }} aria-label={`Remove ${r.name || 'new item'}`} title="Remove" onClick={() => remove(r)}><Trash2 size={16} /></button>
                </div>))}
              <button type="button" style={{ ...ghost, marginTop: 10 }} onClick={() => add(category)}><Plus size={15} />Add item</button>
            </section>))}
          <div style={{ position: 'sticky', bottom: isMobile ? 'calc(72px + env(safe-area-inset-bottom))' : 0, background: '#fff', border: `1px solid ${LINE}`, borderRadius: 20, boxShadow: '0 -6px 22px rgba(13, 30, 50, 0.08)', padding: 12, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" style={{ ...primary, opacity: busy || !changed ? 0.5 : 1 }} disabled={busy || !changed} onClick={save}>{busy ? 'Saving…' : 'Save prices'}</button>
            <span style={{ fontSize: 13, color: msg && !msg.ok ? '#7A1F1F' : MUTED }}>{msg && !msg.ok ? msg.text : (changed ? 'You have changes to save.' : 'All changes saved.')}</span>
          </div>
        </>)}
    </div>
  )
}
