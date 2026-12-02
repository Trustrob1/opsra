/**
 * frontend/src/modules/hospitality/SupplyLines.jsx
 * HOSP-4b — a small list of housekeeping supply items with a quantity each. Used for the usual supplies per room
 * (settings) and for what a cleaner used on one room (finish screen). Items come from the Supplies tab.
 * Lines: [{product_id, variant, quantity, label}]. options: [{product_id, label, on_hand}].
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { inp, btnG } from '../inventory/stockUi'

const tap = { minHeight: 44 }

export default function SupplyLines({ lines, options = [], onChange, disabled, canAdd = true, canRemove = true }) {
  const [choice, setChoice] = useState('')
  const setQty = (i, v) => onChange(lines.map((l, j) => (j === i ? { ...l, quantity: v.replace(/[^0-9]/g, '').slice(0, 4) } : l)))
  const left = options.filter((o) => !lines.some((l) => l.product_id === o.product_id))
  const add = () => {
    const o = options.find((x) => x.product_id === choice)
    if (!o) return
    onChange([...lines, { product_id: o.product_id, variant: o.variant || '', quantity: '1', label: o.label }])
    setChoice('')
  }
  const stock = (l) => options.find((o) => o.product_id === l.product_id)?.on_hand
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {lines.map((l, i) => (
        <div key={`${l.product_id}-${l.variant || ''}`} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1, color: ds.dark, fontSize: 15 }}>{l.label || 'Item'}
            {typeof stock(l) === 'number' && <span style={{ color: ds.gray, fontSize: 13 }}> · {stock(l)} left</span>}</span>
          <input aria-label={`Quantity of ${l.label || 'item'}`} inputMode="numeric" style={{ ...inp, ...tap, width: 84, textAlign: 'right' }} disabled={disabled}
            value={l.quantity} onChange={(e) => setQty(i, e.target.value)} />
          {canRemove && !disabled && <button type="button" aria-label={`Remove ${l.label || 'item'}`} style={{ ...btnG, ...tap }} onClick={() => onChange(lines.filter((_, j) => j !== i))}>Remove</button>}
        </div>))}
      {lines.length === 0 && <span style={{ color: ds.gray, fontSize: 14 }}>None added.</span>}
      {canAdd && !disabled && (options.length === 0
        ? <span style={{ color: ds.gray, fontSize: 14 }}>No supply items yet. Add them on the Housekeeping › Supplies tab.</span>
        : left.length > 0 && (
          <div style={{ display: 'flex', gap: 8 }}>
            <select aria-label="Add a supply" style={{ ...inp, ...tap, flex: 1 }} value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">Add a supply…</option>{left.map((o) => <option key={o.product_id} value={o.product_id}>{o.label}</option>)}</select>
            <button type="button" style={{ ...btnG, ...tap }} disabled={!choice} onClick={add}>Add</button>
          </div>))}
    </div>
  )
}
