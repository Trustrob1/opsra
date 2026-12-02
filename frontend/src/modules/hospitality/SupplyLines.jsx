/**
 * frontend/src/modules/hospitality/SupplyLines.jsx
 * HOSP-4b — a small list of stock items with a quantity each. Used for the usual supplies per room (settings) and
 * for what a cleaner used on one room (finish screen). Lines: [{product_id, variant, quantity, label, sizes?}].
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { lab, inp, btnG } from '../inventory/stockUi'
import { ProductSearch } from '../inventory/StockForms'

const tap = { minHeight: 44 }

export default function SupplyLines({ lines, onChange, disabled, canAdd = true, canRemove = true }) {
  const [pick, setPick] = useState(null)   // a product with sizes, waiting for its size
  const setQty = (i, v) => onChange(lines.map((l, j) => (j === i ? { ...l, quantity: v.replace(/[^0-9]/g, '').slice(0, 4) } : l)))
  const add = (p, variant) => {
    if (lines.some((l) => l.product_id === p.id && (l.variant || '') === variant)) return
    onChange([...lines, { product_id: p.id, variant, quantity: '1', label: `${p.title}${variant ? ` ${variant}` : ''}` }])
    setPick(null)
  }
  const chosen = (p) => (p.sizes.length === 0 ? add(p, '') : p.sizes.length === 1 ? add(p, p.sizes[0]) : setPick(p))
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {lines.map((l, i) => (
        <div key={`${l.product_id}-${l.variant || ''}`} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1, color: ds.dark, fontSize: 15 }}>{l.label || 'Item'}</span>
          <input aria-label={`Quantity of ${l.label || 'item'}`} inputMode="numeric" style={{ ...inp, ...tap, width: 84, textAlign: 'right' }} disabled={disabled}
            value={l.quantity} onChange={(e) => setQty(i, e.target.value)} />
          {canRemove && !disabled && <button type="button" aria-label={`Remove ${l.label || 'item'}`} style={{ ...btnG, ...tap }} onClick={() => onChange(lines.filter((_, j) => j !== i))}>Remove</button>}
        </div>))}
      {lines.length === 0 && <span style={{ color: ds.gray, fontSize: 14 }}>None added.</span>}
      {canAdd && !disabled && (pick ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 160 }}><label style={lab} htmlFor="sl-size">Size of {pick.title}</label>
            <select id="sl-size" style={{ ...inp, ...tap }} defaultValue="" onChange={(e) => e.target.value && add(pick, e.target.value)}>
              <option value="" disabled>Choose a size</option>{pick.sizes.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => setPick(null)}>Cancel</button>
        </div>
      ) : <ProductSearch onPick={chosen} />)}
    </div>
  )
}
