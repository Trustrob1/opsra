/**
 * frontend/src/modules/inventory/StockItemPanel.jsx
 * STOCK-1 — one product + size: numbers per location, its recent history, and (managers) cost price, reorder level
 * and SKU, plus shortcuts to Receive and Adjust for it.
 */
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { Camera, Package } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getStockHistory, updateStockItem, stockError } from '../../services/inventory.service'
import StockModal from './StockModal'
import SellingPrice from './SellingPrice'   // PRICE-1
import CameraScanner from '../../shared/CameraScanner'   // SCAN-1
import { cameraScanSupported } from '../../shared/cameraSupport'
import { lab, inp, btnP, btnG, disabled, errBox, units, signed, dateTime, naira, th, td } from './stockUi'

export default function StockItemPanel({ row, locations, canManage, canPrice, onClose, onChanged, onReceive, onAdjust, onHistory }) {
  const [moves, setMoves] = useState(null)
  const [cost, setCost] = useState(row.cost_price != null ? String(row.cost_price) : '')
  const [reorder, setReorder] = useState(String(row.reorder_level ?? ''))
  const [sku, setSku] = useState(row.sku || '')
  const [barcode, setBarcode] = useState(row.barcode || '')   // COUNT-1
  const [cam, setCam] = useState(false)   // SCAN-1
  // PLACE-LEVEL-1: an optional low level per place; empty = the place follows the whole product
  const levelsNow = Object.fromEntries((row.locations || []).map((l) => [l.location_id, l.reorder_level == null ? '' : String(l.reorder_level)]))
  const [placeLv, setPlaceLv] = useState(levelsNow)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    getStockHistory({ product_id: row.product_id, variant: row.variant, limit: 10 })
      .then((r) => { if (live) setMoves(r?.items || []) }).catch(() => { if (live) setMoves([]) })
    return () => { live = false }
  }, [row.product_id, row.variant])

  const names = Object.fromEntries((locations || []).map((l) => [l.id, l.name]))
  const costOk = cost === '' || /^\d+(\.\d{1,2})?$/.test(cost)
  const reorderOk = reorder === '' || /^\d+$/.test(reorder)
  const activePlaces = (locations || []).filter((l) => l.is_active !== false)
  const placeOk = activePlaces.every((l) => (placeLv[l.id] ?? '') === '' || /^\d+$/.test(placeLv[l.id]))
  const placeChanges = activePlaces.filter((l) => (placeLv[l.id] ?? '') !== (levelsNow[l.id] ?? ''))
    .map((l) => ({ location_id: l.id, reorder_level: (placeLv[l.id] ?? '') === '' ? null : Number(placeLv[l.id]) }))
  const save = async () => {
    if (!costOk || !reorderOk || !placeOk || busy) return
    setBusy(true); setErr(''); setMsg('')
    try {
      await updateStockItem({ product_id: row.product_id, variant: row.variant || null, cost_price: cost === '' ? null : cost,
        reorder_level: reorder === '' ? null : Number(reorder), sku: sku.trim() || null, barcode: barcode.trim() || null,
        ...(placeChanges.length ? { place_levels: placeChanges } : {}) })
      setMsg('Saved.')
      onChanged?.()
    } catch (e) {
      setErr(stockError(e, 'Could not save. Please try again.'))
    } finally { setBusy(false) }
  }

  const preset = { product_id: row.product_id, title: row.title, variant: row.variant, sizes: row.variant ? [row.variant] : [] }
  return (
    <StockModal title={`${row.title}${row.variant ? ` · ${row.variant}` : ''}`} icon={Package} onClose={onClose} busy={busy} width={760}
      footer={canManage ? <>
        <button type="button" style={btnG} onClick={() => onAdjust(preset)}>Adjust</button>
        <button type="button" style={btnP} onClick={() => onReceive(preset)}>Receive stock</button>
      </> : null}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {!row.product_active && <p style={{ color: ds.gray, marginTop: 0 }}>This product is archived in your catalogue but still has stock.</p>}
      {row.old_size && <p style={{ color: ds.gray, marginTop: 0 }}>This size is no longer on the product but still has stock.</p>}

      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, overflowX: 'auto', marginBottom: 18 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr style={{ background: ds.light, color: ds.gray, textAlign: 'right' }}>
            <th style={{ ...th, textAlign: 'left' }}>Location</th><th style={th}>On hand</th><th style={th}>Held</th>
            <th style={th}>To deliver</th><th style={th}>Coming in</th><th style={th}>Available</th>
          </tr></thead>
          <tbody>
            {row.locations.length === 0 && <tr><td colSpan={6} style={{ ...td, color: ds.gray }}>No stock recorded yet.</td></tr>}
            {row.locations.map((l) => (
              <tr key={l.location_id} style={{ borderTop: `1px solid ${ds.border}`, textAlign: 'right' }}>
                <td style={{ ...td, textAlign: 'left' }}>{names[l.location_id] || 'Location'}</td>
                <td style={td}>{units(l.on_hand)}</td><td style={td}>{units(l.held)}</td><td style={td}>{units(l.sold_pending)}</td>
                <td style={td}>{units(l.in_transit_in)}</td><td style={{ ...td, fontWeight: 700 }}>{units(l.available)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canPrice && !row.old_size && <SellingPrice productId={row.product_id} size={row.variant || ''} />}

      {canManage && (
        <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14, marginBottom: 18 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
            <div><label style={lab} htmlFor="it-cost">Cost price per unit ₦</label>
              <input id="it-cost" style={{ ...inp, borderColor: costOk ? ds.border : ds.red }} inputMode="decimal" maxLength={14} value={cost} onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ''))} /></div>
            <div><label style={lab} htmlFor="it-reorder">Low stock at</label>
              <input id="it-reorder" style={inp} inputMode="numeric" maxLength={7} value={reorder} onChange={(e) => setReorder(e.target.value.replace(/\D/g, ''))} /></div>
            <div><label style={lab} htmlFor="it-sku">SKU</label>
              <input id="it-sku" style={inp} maxLength={100} value={sku} onChange={(e) => setSku(e.target.value)} /></div>
            <div><label style={lab} htmlFor="it-barcode">Barcode</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input id="it-barcode" style={inp} maxLength={100} placeholder="Scan it here" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
                {cameraScanSupported() && <button type="button" aria-label="Scan the barcode with the camera" style={{ ...btnG, minHeight: 44, padding: '0 12px' }} onClick={() => setCam(true)}><Camera size={18} /></button>}
              </div>
              {cam && <CameraScanner once title="Scan this product's barcode" onCode={(code) => { setBarcode(code.slice(0, 100)); return 'Barcode filled in. Press Save details.' }} onClose={() => setCam(false)} />}</div>
          </div>
          {activePlaces.length > 1 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontWeight: 700, color: ds.dark, fontSize: 14 }}>Low stock level per place <span style={{ color: ds.gray, fontWeight: 400 }}>(optional)</span></div>
              <p style={{ color: ds.gray, fontSize: 12.5, margin: '2px 0 8px' }}>Shown on Compare locations: amber at or below the number, red at zero. A place left empty follows the whole product.</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                {activePlaces.map((l) => (
                  <div key={l.id}><label style={lab} htmlFor={`it-lv-${l.id}`}>{l.name}</label>
                    <input id={`it-lv-${l.id}`} style={{ ...inp, borderColor: /^\d*$/.test(placeLv[l.id] ?? '') ? ds.border : ds.red }} inputMode="numeric" maxLength={7} placeholder="Same as product"
                      value={placeLv[l.id] ?? ''} onChange={(e) => setPlaceLv((m) => ({ ...m, [l.id]: e.target.value.replace(/\D/g, '') }))} /></div>
                ))}
              </div>
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
            <button type="button" style={disabled(btnG, busy || !costOk || !reorderOk || !placeOk)} disabled={busy || !costOk || !reorderOk || !placeOk} onClick={save}>{busy ? 'Saving…' : 'Save details'}</button>
            {msg && <span role="status" style={{ color: ds.green, fontSize: 13.5 }}>{msg}</span>}
            {!costOk && <span role="status" style={{ color: ds.gray, fontSize: 13.5 }}>Cost price must be a number, like 25000 or 25000.50.</span>}
            {row.cost_price != null && <span style={{ color: ds.gray, fontSize: 13.5, marginLeft: 'auto' }}>Value on hand {naira(row.cost_price * row.on_hand)}</span>}
          </div>
          <p style={{ color: ds.gray, fontSize: 12.5, margin: '8px 0 0' }}>Leave "Low stock at" empty to use the business default. Only managers see cost prices.</p>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 8 }}>
        <div style={{ fontWeight: 700, color: ds.dark }}>Recent changes</div>
        {onHistory && <button type="button" style={{ ...btnG, minHeight: 36, fontSize: 13.5 }} onClick={() => onHistory({ product_id: row.product_id, variant: row.variant || '', title: row.title })}>See the full history</button>}
      </div>
      {moves === null && <p style={{ color: ds.gray }}><Loading list /></p>}
      {moves && moves.length === 0 && <p style={{ color: ds.gray }}>No changes yet.</p>}
      {moves && moves.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }}>
          {moves.map((m) => (
            <div key={m.id} style={{ display: 'flex', gap: 12, alignItems: 'baseline', borderBottom: `1px solid ${ds.border}`, paddingBottom: 8, fontSize: 13.5 }}>
              <span style={{ color: ds.gray, whiteSpace: 'nowrap', minWidth: 130 }}>{dateTime(m.created_at)}</span>
              <span style={{ flex: 1, color: ds.dark }}>{m.kind_label} · {m.location}{m.reason ? ` · ${m.reason}` : ''}{m.by ? ` · ${m.by}` : ''}</span>
              <b style={{ color: m.change < 0 ? ds.red : m.change > 0 ? ds.green : ds.gray, whiteSpace: 'nowrap' }}>{m.change ? signed(m.change) : '—'}</b>
            </div>
          ))}
        </div>
      )}
    </StockModal>
  )
}
