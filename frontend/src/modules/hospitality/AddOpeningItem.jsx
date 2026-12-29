/**
 * frontend/src/modules/hospitality/AddOpeningItem.jsx
 * SETUP-EDIT-2: an item that is not on the list, added from the stock set-up screens. It joins the list at once;
 * its quantity and price are saved with the rest.
 */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, lab, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import { addOpeningItem, hospError } from '../../services/hospitality.service'

const KINDS = { drink: 'Drink', shop: 'Shop item', ingredient: 'Kitchen ingredient', consumable: 'Room supply' }
const UNITS = [['g', 'kg or grams'], ['ml', 'litres or ml'], ['pcs', 'pieces']]

export default function AddOpeningItem({ propertyId, kinds, phone, onAdded }) {
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!propertyId || !kinds.length) return null
  const cell = { ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box' }
  const open = () => { setErr(''); setForm({ name: '', kind: kinds[0], unit: 'g' }) }
  const add = async () => {
    if (!form.name.trim()) return setErr('Type the item’s name.')
    setBusy(true); setErr('')
    try {
      const r = await addOpeningItem({ property_id: propertyId, name: form.name.trim(), kind: form.kind, unit: form.kind === 'ingredient' ? form.unit : 'pcs' })
      onAdded(r); setForm(null)
    } catch (e) { setErr(hospError(e)) }
    setBusy(false)
  }
  if (!form) {
    return <button type="button" style={{ ...btnG, minHeight: 44, marginTop: 12, display: 'inline-flex', gap: 8, alignItems: 'center' }} onClick={open}><Plus size={16} aria-hidden="true" />Add an item that is not listed</button>
  }
  return (
    <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, marginTop: 12, display: 'grid', gap: 10 }}>
      {err && <div role="alert" style={{ ...errBox, marginBottom: 0 }}>{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : 'minmax(200px, 2fr) minmax(150px, 1fr) minmax(140px, 1fr)', gap: 10 }}>
        <label style={lab}>Item name<input style={cell} maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label style={lab}>Type<select style={cell} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{kinds.map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</select></label>
        {form.kind === 'ingredient' && <label style={lab}>Counted in<select style={cell} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>{UNITS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44 }} disabled={busy} onClick={add}>{busy ? 'Adding…' : 'Add to the list'}</button>
        <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={() => setForm(null)}>Cancel</button>
      </div>
    </div>
  )
}
