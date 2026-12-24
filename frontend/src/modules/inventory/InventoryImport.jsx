/**
 * frontend/src/modules/inventory/InventoryImport.jsx
 * INV-IMPORT-1: add many products, sizes and opening stock from a spreadsheet. Download the template, upload the file,
 * look at every row (OK / Check / Fix, fix cells here), then Import. Nothing is saved until the last button.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Upload, PackagePlus } from 'lucide-react'
import { ds } from '../../utils/ds'
import StockModal from './StockModal'
import { inp, btnP, btnG, disabled, errBox, frozen } from './stockUi'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getImportTemplate, readImportFile, checkImportRows, commitImportRows, stockError } from '../../services/inventory.service'
import { STATUS_WORD, PAGE, editRow, shownRows, saveable, chunkByProduct, doneText, problemCsv, tidyNumber, tidyWhole } from './inventoryImportLogic'

const tap = { minHeight: 44 }
const TONE = { ok: ['#E3F5EA', '#1B6B3A'], check: ['#FFF4D6', '#8A5A00'], fix: ['#FFF1F0', '#B42318'] }
const cellInp = { ...inp, minHeight: 34, padding: '4px 8px', fontSize: 13.5 }
const GRID = '64px minmax(170px,1.6fr) minmax(80px,.7fr) minmax(90px,.8fr) minmax(120px,1.2fr) minmax(100px,1fr) minmax(80px,.7fr) minmax(90px,.9fr) minmax(90px,.7fr) minmax(90px,.7fr) minmax(130px,1.2fr) minmax(100px,.8fr)'

const save = (blob, name) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Chip({ text, k }) {
  const [bg, fg] = k ? TONE[k] : ['#0F172A', '#fff']
  return <span style={{ background: bg, color: fg, borderRadius: 99, padding: '3px 11px', fontSize: 12.5, fontWeight: 800, whiteSpace: 'nowrap' }}>{text}</span>
}

function Start({ busy, onFile, setFail }) {
  const input = useRef(null)
  const [over, setOver] = useState(false)
  const get = (format) => getImportTemplate(format).then((b) => save(b, `opsra-products-and-stock-template.${format}`)).catch((e) => setFail(stockError(e)))
  const take = (f) => { if (f) onFile(f) }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14 }}>
        <div style={{ fontWeight: 800, color: ds.dark, fontSize: 15.5 }}>1. Get the spreadsheet</div>
        <div style={{ color: '#475569', fontSize: 13.5, margin: '6px 0 10px', lineHeight: 1.5 }}>
          One row is one product, or one size of a product, in one place. A product with sizes uses a row per size, and stock in two places uses two rows. Only <b>Product name</b> is needed. Your stock places are listed in the Excel file.
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => get('xlsx')}><Download size={15} aria-hidden="true" />Download Excel template</button>
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => get('csv')}><Download size={15} aria-hidden="true" />Download CSV</button>
        </div>
      </div>
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14 }}>
        <div style={{ fontWeight: 800, color: ds.dark, fontSize: 15.5 }}>2. Upload it</div>
        <div onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files?.[0]) }}
          style={{ border: `2px dashed ${over ? ds.teal : '#B8C4DD'}`, background: over ? ds.mint : '#F8FAFE', borderRadius: 14, padding: 20, textAlign: 'center', marginTop: 10 }}>
          <div style={{ color: '#475569', fontSize: 14, marginBottom: 10 }}>Drop your file here, or choose it. Excel (.xlsx) or CSV, up to 500 rows.</div>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={() => input.current?.click()}><Upload size={15} aria-hidden="true" />{busy ? 'Reading…' : 'Choose a file'}</button>
          <input ref={input} type="file" accept=".xlsx,.csv,text/csv" hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
        </div>
      </div>
      <div style={{ color: ds.gray, fontSize: 12.5, lineHeight: 1.5 }}>You will see every row before anything is saved. Products you already have are not changed, except for the stock you add. Upload each count only once, or it is added twice.</div>
    </div>)
}

const FIELDS = [['name', 'Product name', 'text'], ['size', 'Size', 'text'], ['price', 'Selling price', 'money'], ['category', 'Category', 'text'], ['sub', 'Subcategory', 'text'],
  ['sku', 'SKU', 'text'], ['barcode', 'Barcode', 'text'], ['cost', 'Cost price', 'money'], ['low', 'Low-stock level', 'whole'], ['location', 'Location', 'place'], ['qty', 'Opening quantity', 'whole']]

function Review({ rows, checks, counts, places, only, setOnly, page, setPage, onEdit, busy, onImport, onBack, onProblems, stockOn, fill }) {
  const v = shownRows(rows, checks, only, page)
  return (
    <div style={fill ? { display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 } : { display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Chip text={`${counts.total} rows read`} /><Chip text={`${counts.ok} ready`} k="ok" />
        {counts.check > 0 && <Chip text={`${counts.check} to check`} k="check" />}{counts.fix > 0 && <Chip text={`${counts.fix} need a fix`} k="fix" />}
        {counts.new_products > 0 && <Chip text={`${counts.new_products} new ${counts.new_products === 1 ? 'product' : 'products'}`} />}
        <span style={{ flex: 1 }} />
        <button type="button" style={{ ...btnG, minHeight: 36 }} aria-pressed={only} onClick={() => { setOnly(!only); setPage(1) }}>{only ? 'Show all rows' : 'Show only problems'}</button>
        {counts.fix + counts.check > 0 && <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={onProblems}>Download problem list</button>}
      </div>
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, overflow: 'auto', ...(fill ? { flex: 1, minHeight: 160 } : null) }}>
        <div style={{ minWidth: 1320 }}>
          <div style={{ display: 'grid', gridTemplateColumns: GRID, gap: 8, padding: '8px 12px', background: '#F3F5F9', fontSize: 11.5, fontWeight: 800, color: ds.gray, letterSpacing: '.05em', position: 'sticky', top: 0, zIndex: 3 }}>
            <span style={frozen(12, '#F3F5F9')}>{' '}</span>{FIELDS.map(([k, l]) => <span key={k} style={k === 'name' ? frozen(84, '#F3F5F9') : undefined}>{l.toUpperCase()}</span>)}
          </div>
          {v.part.length === 0 && <div style={{ padding: 16, color: ds.gray }}>No problems. Every row is ready.</div>}
          {v.part.map(({ row, check }) => {
            const k = check?.status || 'ok'
            const bg = k === 'fix' ? '#FFF7F6' : k === 'check' ? '#FFFBEF' : '#fff'
            return (
              <div key={row.n} style={{ borderTop: `1px solid ${ds.border}`, background: bg, padding: '8px 12px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: GRID, gap: 8, alignItems: 'center' }}>
                  <span title={`Row ${row.n} in your file`} style={frozen(12, bg)}><Chip text={STATUS_WORD[k]} k={k} /></span>
                  {FIELDS.map(([f, label, kind]) => (kind === 'place'
                    ? (
                      <select key={f} aria-label={`${label}, row ${row.n}`} style={cellInp} value={row[f] || ''} onChange={(e) => onEdit(row.n, f, e.target.value)}>
                        <option value="">{places.some((p) => p.default) ? `${places.find((p) => p.default).name} (default)` : 'Choose…'}</option>
                        {row[f] && !places.some((p) => p.name.toLowerCase() === String(row[f]).toLowerCase()) && <option value={row[f]}>{row[f]}</option>}
                        {places.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                      </select>)
                    : f === 'name' ? (
                      <span key={f} style={frozen(84, bg)}><input aria-label={`${label}, row ${row.n}`} style={cellInp} maxLength={200} value={row[f] || ''} onChange={(e) => onEdit(row.n, f, e.target.value)} /></span>)
                    : (
                      <input key={f} aria-label={`${label}, row ${row.n}`} style={cellInp} inputMode={kind === 'text' ? 'text' : 'decimal'} maxLength={100} value={row[f] || ''}
                        onChange={(e) => onEdit(row.n, f, kind === 'money' ? tidyNumber(e.target.value) : kind === 'whole' ? tidyWhole(e.target.value) : e.target.value)} />)))}
                </div>
                <div style={{ margin: '4px 0 0 72px', fontSize: 12.5, color: '#475569', position: 'sticky', left: 84, width: 'max-content', maxWidth: 640 }}>
                  <b style={{ color: ds.dark }}>{check?.what || ''}</b>
                  {(check?.messages || []).map((m, i) => <div key={i} style={{ color: m.level === 'fix' ? '#B42318' : '#8A5A00' }}>{m.text}</div>)}
                </div>
              </div>)
          })}
        </div>
      </div>
      {!stockOn && <div style={{ ...errBox, marginBottom: 0 }}>Stock is switched off. Products can still be added, but rows with an opening quantity need stock turned on in Inventory &gt; Settings first.</div>}
      <div style={fill ? { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px' } : { display: 'grid', gap: 12 }}>
        {v.last > 1 && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', color: ds.gray, fontSize: 13, ...(fill ? { order: 3 } : null) }}>
            <button type="button" style={{ ...btnG, minHeight: 36 }} disabled={v.page <= 1} onClick={() => setPage(v.page - 1)}>Previous</button>
            <span>Page {v.page} of {v.last} ({v.total} rows, {PAGE} a page)</span>
            <button type="button" style={{ ...btnG, minHeight: 36 }} disabled={v.page >= v.last} onClick={() => setPage(v.page + 1)}>Next</button>
          </div>)}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy || counts.importable === 0)} disabled={busy || counts.importable === 0} onClick={onImport}>
            {counts.importable === 0 ? 'Nothing to import yet' : `Import ${counts.importable} ${counts.importable === 1 ? 'row' : 'rows'}`}</button>
          <button type="button" style={{ ...btnG, ...tap }} onClick={onBack}>Back</button>
        </div>
        <div style={{ color: ds.gray, fontSize: 12.5, ...(fill ? { flex: '1 1 240px' } : null) }}>Rows marked Fix are left out. Opening stock is received into the place on each row and shows in History as “Opening stock from a spreadsheet upload”.</div>
      </div>
    </div>)
}

export default function InventoryImport({ onClose, onDone }) {
  const phone = useIsMobile()
  const [stage, setStage] = useState('start')             // start | review | saving | done
  const [rows, setRows] = useState([])
  const [checks, setChecks] = useState([])
  const [counts, setCounts] = useState({ total: 0, ok: 0, check: 0, fix: 0, importable: 0, new_products: 0 })
  const [places, setPlaces] = useState([])
  const [stockOn, setStockOn] = useState(true)
  const [fileName, setFileName] = useState('')
  const [only, setOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState(null)
  const [dirty, setDirty] = useState(0)
  const live = useRef(0)

  const recheck = useCallback((list) => {
    const mine = ++live.current
    return checkImportRows(list).then((res) => { if (mine === live.current) { setChecks(res.rows); setCounts(res.counts); setPlaces(res.places || []); setStockOn(res.stock_on !== false) } })
      .catch((e) => { if (mine === live.current) setFail(stockError(e)) })
  }, [])

  useEffect(() => {          // after a cell is edited: wait a moment, then look at every row again
    if (!dirty) return undefined
    const t = setTimeout(() => recheck(rows), 600)
    return () => clearTimeout(t)
  }, [dirty, rows, recheck])

  const onFile = async (file) => {
    setFail('')
    if (!/\.(xlsx|csv)$/i.test(file.name)) { setFail('Please use a .xlsx or .csv file.'); return }
    setBusy(true)
    try {
      const read = await readImportFile(file)
      setRows(read.rows); setFileName(read.file_name || file.name); setOnly(false); setPage(1)
      await recheck(read.rows)
      setStage('review')
    } catch (e) { setFail(stockError(e)) } finally { setBusy(false) }
  }
  const onEdit = (n, field, value) => { setRows((r) => editRow(r, n, field, value)); setDirty((d) => d + 1) }
  const run = async () => {
    setBusy(true); setFail(''); setStage('saving'); setProgress(0)
    const sum = { created: 0, stocked: 0, updated: 0, skipped: 0, failed: 0 }
    const failed = []
    const todo = saveable(rows, checks)
    try {
      live.current += 1                                                  // a late "check" must not replace the screen while saving
      let done = 0
      for (const part of chunkByProduct(todo)) {
        const r = await commitImportRows(part, fileName)
        ;['created', 'stocked', 'updated', 'skipped'].forEach((k) => { sum[k] += r[k] || 0 })
        sum.failed += (r.failed || []).length; failed.push(...(r.failed || []))
        done += part.length; setProgress(done)
      }
      sum.skipped += rows.length - todo.length
      setResult({ sum, failed }); setStage('done')
    } catch (e) {
      setFail(`${stockError(e)} ${sum.created + sum.stocked ? 'Some of the file was already saved. Check Inventory before you upload it again, or the stock is added twice.' : ''}`.trim())
      setStage('review')
      recheck(rows)
    } finally { setBusy(false) }
  }
  const problems = () => save(new Blob([problemCsv(rows, checks)], { type: 'text/csv;charset=utf-8' }), 'products-and-stock-problems.csv')

  return (
    <StockModal title="Upload products and stock" icon={PackagePlus} width={1100} full={stage === 'review'} busy={stage === 'saving'} onClose={() => { if (stage === 'saving') return; if (stage === 'done') { onDone(`Spreadsheet imported. ${doneText(result.sum)}`) } else onClose() }}>
      {stage === 'review' && fileName && <div style={{ color: ds.gray, fontSize: 13, marginBottom: 8 }}>{fileName}</div>}
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {stage === 'start' && <Start busy={busy} onFile={onFile} setFail={setFail} />}
      {stage === 'review' && <Review rows={rows} checks={checks} counts={counts} places={places} only={only} setOnly={setOnly} page={page} setPage={setPage} onEdit={onEdit}
        busy={busy} stockOn={stockOn} fill={!phone} onImport={run} onBack={() => { live.current += 1; setStage('start'); setRows([]); setChecks([]); setDirty(0) }} onProblems={problems} />}
      {stage === 'saving' && (
        <div role="status" style={{ padding: '24px 0', textAlign: 'center' }}>
          <div style={{ fontWeight: 800, color: ds.dark }}>Saving your products and stock…</div>
          <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 4 }}>{progress} of {saveable(rows, checks).length}. Please keep this window open.</div>
        </div>)}
      {stage === 'done' && result && (
        <div role="status" style={{ display: 'grid', gap: 12 }}>
          <div style={{ fontWeight: 800, color: result.failed.length ? '#8A5A00' : '#1B6B3A', fontSize: 16 }}>Done. {doneText(result.sum)}</div>
          {result.failed.length > 0 && (
            <div style={errBox}>
              <b>These rows could not be saved. Add them by hand, or fix them and upload just those rows:</b>
              {result.failed.slice(0, 20).map((f, i) => <div key={i}>Row {f.row}, {f.name}: {f.message}</div>)}
            </div>)}
          <div style={{ color: '#475569', fontSize: 13.5, lineHeight: 1.5 }}>Your products are in the table behind this window. Opening stock is in History for each place. To correct a number, open the product, or adjust or count its stock.</div>
          <div><button type="button" style={{ ...btnP, ...tap }} onClick={() => onDone(`Spreadsheet imported. ${doneText(result.sum)}`)}>Close</button></div>
        </div>)}
    </StockModal>)
}
