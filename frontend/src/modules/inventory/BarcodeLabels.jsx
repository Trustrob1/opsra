/**
 * frontend/src/modules/inventory/BarcodeLabels.jsx
 * BARCODE-1 — Inventory > Barcodes (optional): see which product sizes have a barcode, make one for those that don't,
 * and print labels to stick on the goods. Nothing in Opsra needs a barcode: sales, counts and deliveries work by name.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Printer, ScanLine } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getStock, makeBarcodes, stockError } from '../../services/inventory.service'
import { card, inp, btnP, btnG, disabled, errBox, sizeText } from './stockUi'
import { eanModules } from './ean'
import { printLabels } from './printLabels'

export default function BarcodeLabels({ onChanged }) {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [counts, setCounts] = useState({})        // `${product_id}|${variant}` -> how many labels
  const [layout, setLayout] = useState('roll')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => getStock({}).then((r) => setRows((r?.items || []).filter((x) => x.product_active !== false)))
    .catch((e) => { setRows([]); setErr(stockError(e, 'Could not load your products.')) }), [])
  useEffect(() => { load() }, [load])

  const keyOf = (r) => `${r.product_id}|${r.variant || ''}`
  const without = useMemo(() => (rows || []).filter((r) => !r.barcode), [rows])
  const shown = (rows || []).filter((r) => !q.trim() || `${r.title} ${r.variant} ${r.barcode || ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const ready = (rows || []).filter((r) => r.barcode && eanModules(r.barcode))
  const picked = ready.filter((r) => Number(counts[keyOf(r)]) > 0)
  const total = picked.reduce((s, r) => s + Number(counts[keyOf(r)]), 0)

  const make = async () => {
    setBusy(true); setErr(''); setMsg('')
    try {
      const out = await makeBarcodes()
      setMsg(`Made ${out.made} barcode${out.made === 1 ? '' : 's'}. ${out.already_had ? `${out.already_had} already had one and were left alone.` : ''}`)
      await load(); onChanged?.()
    } catch (e) { setErr(stockError(e, 'Could not make the barcodes.')) } finally { setBusy(false) }
  }
  const setAll = (n) => setCounts(Object.fromEntries(ready.map((r) => [keyOf(r), n])))
  const print = () => printLabels(picked.map((r) => ({ title: r.title, size: r.variant, code: r.barcode, count: Number(counts[keyOf(r)]) })), layout)

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ ...card, display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><ScanLine size={18} color={ds.tealDark} /><b style={{ color: ds.dark }}>Barcodes</b></div>
        <span style={{ color: ds.gray, fontSize: 14 }}>Barcodes are optional. If you use them, scanning with a scanner or the phone camera finds a product at once in Make a sale and in a stock count. Products you buy may already carry the maker's barcode: type or scan it into the product. For the rest, Opsra can make one.</span>
        {rows && <span style={{ color: ds.dark }}>{rows.length - without.length} of {rows.length} product sizes have a barcode.</span>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" style={disabled(btnP, busy || !without.length)} disabled={busy || !without.length} onClick={make}>
            {busy ? 'Making…' : `Make barcodes for the ${without.length} without one`}</button>
          {rows && !without.length && <small style={{ color: ds.gray }}>Every size has one.</small>}
        </div>
      </div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {msg && <div role="status" style={{ ...errBox, background: '#EAF7EE', borderColor: '#BFE3CB', color: '#1A7A40' }}>{msg}</div>}
      <div style={{ ...card, display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <b style={{ color: ds.dark }}>Print labels</b>
          <select aria-label="Label paper" style={{ ...inp, width: 'auto', minHeight: 40 }} value={layout} onChange={(e) => setLayout(e.target.value)}>
            <option value="roll">Label roll, 50 × 30 mm</option><option value="sheet">A4 sheet, 3 × 8 labels</option></select>
          <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setAll(1)} disabled={!ready.length}>1 each for all</button>
          <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setAll(0)} disabled={!total}>Clear</button>
          <button type="button" style={disabled({ ...btnP, minHeight: 40, marginLeft: 'auto' }, !total)} disabled={!total} onClick={print}><Printer size={16} />Print {total || ''} label{total === 1 ? '' : 's'}</button>
        </div>
        <input aria-label="Search products" style={inp} placeholder="Search by product, size or barcode" maxLength={100} value={q} onChange={(e) => setQ(e.target.value)} />
        {rows === null && <small style={{ color: ds.gray }}>Loading…</small>}
        <div style={{ overflowX: 'auto' }}>
          {shown.map((r) => {
            const printable = !!(r.barcode && eanModules(r.barcode))
            return (
              <div key={keyOf(r)} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 4px', borderTop: `1px solid ${ds.border}`, minWidth: 420, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 200px' }}><b style={{ color: ds.dark }}>{r.title}</b><div style={{ color: ds.gray, fontSize: 13 }}>{sizeText(r.variant)}</div></div>
                <div style={{ width: 150, fontSize: 13.5, color: r.barcode ? ds.dark : ds.gray }}>{r.barcode || 'No barcode'}
                  {r.barcode && !printable && <div style={{ color: '#9A4A00', fontSize: 12 }}>Can't print this one (not a standard number)</div>}</div>
                <input aria-label={`Labels for ${r.title} ${sizeText(r.variant)}`} inputMode="numeric" maxLength={3} disabled={!printable}
                  style={{ ...inp, width: 72, minHeight: 40, textAlign: 'center' }} placeholder="0" value={counts[keyOf(r)] ?? ''}
                  onChange={(e) => setCounts((c) => ({ ...c, [keyOf(r)]: e.target.value.replace(/\D/g, '') }))} />
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
