/**
 * frontend/src/modules/inventory/BarcodeLabels.jsx
 * BARCODE-1 — Inventory > Barcodes (optional): see which product sizes have a barcode, make one for those that don't,
 * and print labels to stick on the goods. Nothing in Opsra needs a barcode: sales, counts and deliveries work by name.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Printer, ScanLine, Upload } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getStock, makeBarcodes, importBarcodes, stockError } from '../../services/inventory.service'
import { barcodeRows, barcodeTemplate } from './barcodeCsv'
import { card, inp, btnP, btnG, disabled, errBox, sizeText } from './stockUi'
import { barcodeModules } from './ean'
import { printLabels } from './printLabels'

export default function BarcodeLabels({ onChanged }) {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [counts, setCounts] = useState({})        // `${product_id}|${variant}` -> how many labels
  const [layout, setLayout] = useState('roll')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState(null)         // BARCODE-2: { name, rows }
  const [replace, setReplace] = useState(false)
  const [result, setResult] = useState(null)
  const pickFile = useRef(null)

  const load = useCallback(() => getStock({}).then((r) => setRows((r?.items || []).filter((x) => x.product_active !== false)))
    .catch((e) => { setRows([]); setErr(stockError(e, 'Could not load your products.')) }), [])
  useEffect(() => { load() }, [load])

  const keyOf = (r) => `${r.product_id}|${r.variant || ''}`
  const without = useMemo(() => (rows || []).filter((r) => !r.barcode), [rows])
  const shown = (rows || []).filter((r) => !q.trim() || `${r.title} ${r.variant} ${r.barcode || ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const ready = (rows || []).filter((r) => r.barcode && barcodeModules(r.barcode))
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
  const chooseFile = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setResult(null); setErr(''); setMsg('')
    if (f.size > 2 * 1024 * 1024) { setFile(null); setErr('That file is too big. A barcode list is a small file.'); return }
    const parsed = barcodeRows(await f.text())
    if (parsed.error) { setFile(null); setErr(parsed.error); return }
    setFile({ name: f.name, rows: parsed.rows })
  }
  const runImport = async () => {
    if (!file || busy) return
    setBusy(true); setErr(''); setResult(null)
    try { setResult(await importBarcodes(file.rows, replace)); setFile(null); await load(); onChanged?.() } catch (e) { setErr(stockError(e, 'Could not import the file.')) } finally { setBusy(false) }
  }
  const template = () => {
    const url = URL.createObjectURL(new Blob([barcodeTemplate(rows || [])], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = 'barcodes.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500)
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
      <div style={{ ...card, display: 'grid', gap: 10 }}>
        <b style={{ color: ds.dark }}>Barcodes your supplier already prints</b>
        <span style={{ color: ds.gray, fontSize: 14 }}>Download the list, fill in the barcode column from your supplier's sheet, save it as CSV and bring it back. Products are matched by name and size. A size that already has a barcode is left alone unless you tick replace.</span>
        <input ref={pickFile} type="file" accept=".csv,text/csv" onChange={chooseFile} style={{ display: 'none' }} aria-label="Choose a CSV file" />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" style={btnG} onClick={template} disabled={!rows?.length}><Download size={16} />Download the list</button>
          <button type="button" style={btnG} onClick={() => pickFile.current?.click()} disabled={busy}><Upload size={16} />Choose a CSV file</button>
          {file && <>
            <span style={{ color: ds.dark, fontSize: 14 }}>{file.name}: {file.rows.length} row{file.rows.length === 1 ? '' : 's'}</span>
            <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 14, color: ds.dark }}><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />Replace barcodes that sizes already have</label>
            <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={runImport}>{busy ? 'Importing…' : 'Import'}</button>
          </>}
        </div>
        {result && (
          <div role="status" style={{ display: 'grid', gap: 6 }}>
            <span style={{ color: ds.dark }}>{result.updated} barcode{result.updated === 1 ? '' : 's'} saved{result.unchanged ? `, ${result.unchanged} already the same` : ''}{result.failed.length ? `, ${result.failed.length} not imported` : ''}.</span>
            {result.failed.slice(0, 20).map((f) => <small key={f.row} style={{ color: '#9A4A00' }}>Row {f.row + 1}{f.product ? ` (${f.product}${f.size ? `, ${f.size}` : ''})` : ''}: {f.reason}</small>)}
            {result.failed.length > 20 && <small style={{ color: ds.gray }}>and {result.failed.length - 20} more.</small>}
          </div>
        )}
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
            const printable = !!(r.barcode && barcodeModules(r.barcode))
            return (
              <div key={keyOf(r)} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 4px', borderTop: `1px solid ${ds.border}`, minWidth: 420, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 200px' }}><b style={{ color: ds.dark }}>{r.title}</b><div style={{ color: ds.gray, fontSize: 13 }}>{sizeText(r.variant)}</div></div>
                <div style={{ width: 150, fontSize: 13.5, color: r.barcode ? ds.dark : ds.gray }}>{r.barcode || 'No barcode'}
                  {r.barcode && !printable && <div style={{ color: '#9A4A00', fontSize: 12 }}>Can't print this one (letters outside A-Z, 0-9 and punctuation, or too long)</div>}</div>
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
