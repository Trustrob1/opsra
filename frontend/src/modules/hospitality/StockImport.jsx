/**
 * frontend/src/modules/hospitality/StockImport.jsx
 * STOCK-IMPORT-1: add many stock items at once from a spreadsheet. Download the template, upload the file, look at every row
 * (OK / Check / Fix, fix cells here), then Import. Nothing is saved until the last button.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, disabled, errBox, frozen } from '../inventory/stockUi'
import { Dialog } from './BookingScreenParts'
import { Pager } from './listUi'
import UploadSteps from '../inventory/UploadSteps'   // UPLOAD-STEPS-1
import StarterList from './StarterList'      // STOCK-IMPORT-3
import {
  getStockTemplate, getStockExport, readStockFile, checkStockRows, commitStockRows, hospError,
} from '../../services/hospitality.service'
import {
  TYPES, COUNTED, OUTLETS, STATUS_WORD, typeValue, dishesLast, editRow, shownRows, saveable, chunk, doneText, problemCsv, tidyNumber, PAGE,
} from './stockImportLogic'

const tap = { minHeight: 44 }
const TONE = { ok: ['#E3F5EA', '#1B6B3A'], check: ['#FFF4D6', '#8A5A00'], fix: ['#FFF1F0', '#B42318'] }
const cellInp = { ...inp, minHeight: 34, padding: '4px 8px', fontSize: 13.5 }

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

function Start({ property, busy, onFile, setFail, onStarter }) {
  const input = useRef(null)
  const [over, setOver] = useState(false)
  const get = (format) => getStockTemplate(property.id, format)
    .then((b) => save(b, `opsra-stock-template.${format}`)).catch((e) => setFail(hospError(e)))
  const mine = (format) => getStockExport(property.id, format)
    .then((b) => save(b, `opsra-my-items.${format}`)).catch((e) => setFail(hospError(e)))
  const take = (f) => { if (f) onFile(f) }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ border: `1px solid ${ds.teal}`, background: ds.mint, borderRadius: 12, padding: 14, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 260px' }}>
          <div style={{ fontWeight: 800, color: ds.dark, fontSize: 15.5 }}>No spreadsheet? Start from a list.</div>
          <div style={{ color: '#475569', fontSize: 13.5, marginTop: 3, lineHeight: 1.5 }}>Tick the kitchen, bar and room items you use, then fill in the amounts on the next screen.</div>
        </div>
        <button type="button" style={{ ...btnP, ...tap }} onClick={onStarter}>Pick from a list</button>
      </div>
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14 }}>
        <div style={{ fontWeight: 800, color: ds.dark, fontSize: 15.5 }}>1. Get the spreadsheet</div>
        <div style={{ color: '#475569', fontSize: 13.5, margin: '6px 0 10px', lineHeight: 1.5 }}>
          One file for everything. The <b>Type</b> column says what each row is: Ingredient (kitchen), Drink (bar) or Room supply. Leave a cell blank when it does not apply.
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => get('xlsx')}><Download size={15} aria-hidden="true" />Download Excel template</button>
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => get('csv')}><Download size={15} aria-hidden="true" />Download CSV</button>
        </div>
        <div style={{ borderTop: `1px solid ${ds.border}`, marginTop: 12, paddingTop: 12 }}>
          <div style={{ fontWeight: 700, color: ds.dark, fontSize: 14 }}>Already have items? Change them here.</div>
          <div style={{ color: '#475569', fontSize: 13.5, margin: '4px 0 10px', lineHeight: 1.5 }}>
            Download what you have now, change names, costs, levels, prices or ingredients, and upload it again. Rows keep their ID, so they are updated, not added twice. Stock quantities are never changed.
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => mine('xlsx')}><Download size={15} aria-hidden="true" />Download my current items (Excel)</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => mine('csv')}><Download size={15} aria-hidden="true" />CSV</button>
          </div>
        </div>
      </div>
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14 }}>
        <div style={{ fontWeight: 800, color: ds.dark, fontSize: 15.5 }}>2. Upload it</div>
        <div onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files?.[0]) }}
          style={{ border: `2px dashed ${over ? ds.teal : '#B8C4DD'}`, background: over ? ds.mint : '#F8FAFE', borderRadius: 14, padding: 20, textAlign: 'center', marginTop: 10 }}>
          <div style={{ fontWeight: 800, color: ds.dark }}>Drop your .xlsx or .csv here</div>
          <div style={{ color: ds.gray, fontSize: 12.5, margin: '3px 0 10px' }}>Up to 500 items. Nothing is saved until you check it on the next screen.</div>
          <input ref={input} type="file" accept=".xlsx,.csv" aria-label="Choose a spreadsheet" style={{ display: 'none' }} onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
          <button type="button" style={disabled({ ...btnG, ...tap }, busy)} disabled={busy} onClick={() => input.current?.click()}><Upload size={15} aria-hidden="true" />{busy ? 'Reading…' : 'Choose file'}</button>
        </div>
      </div>
    </div>)
}

function Cells({ row, check, onEdit, bg }) {
  const e = (f) => (ev) => onEdit(row.n, f, ev.target.value)
  const bad = check?.status === 'fix'
  return (
    <>
      <span style={frozen(84, bg)}><select aria-label={`Type, row ${row.n}`} style={cellInp} value={typeValue(row.type)} onChange={e('type')}>
        {!TYPES.some(([v]) => v === typeValue(row.type)) && <option value={typeValue(row.type)}>{typeValue(row.type) || 'Choose…'}</option>}
        {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></span>
      <span style={frozen(222, bg)}><input aria-label={`Name, row ${row.n}`} style={{ ...cellInp, borderColor: bad && !row.name ? '#E05252' : ds.border }} maxLength={80} value={row.name} onChange={e('name')} /></span>
      <select aria-label={`Counted in, row ${row.n}`} style={cellInp} value={row.unit || ''} onChange={e('unit')}>
        {!COUNTED.some(([v]) => v.toLowerCase() === String(row.unit || '').toLowerCase()) && <option value={row.unit}>{row.unit}</option>}
        {COUNTED.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <input aria-label={`Opening quantity, row ${row.n}`} inputMode="decimal" style={cellInp} value={row.qty} onChange={(ev) => onEdit(row.n, 'qty', tidyNumber(ev.target.value))} />
      <input aria-label={`Cost each, row ${row.n}`} inputMode="decimal" style={cellInp} value={row.cost} onChange={(ev) => onEdit(row.n, 'cost', ev.target.value.replace(/[^0-9.,₦NnGg]/g, ''))} />
      <input aria-label={`Low-stock level, row ${row.n}`} inputMode="decimal" style={cellInp} value={row.low} onChange={(ev) => onEdit(row.n, 'low', tidyNumber(ev.target.value))} />
      <input aria-label={`Category, row ${row.n}`} style={cellInp} maxLength={40} value={row.category} onChange={e('category')} />
      <input aria-label={`Sell price, row ${row.n}`} inputMode="decimal" style={cellInp} value={row.sell || ''} onChange={(ev) => onEdit(row.n, 'sell', ev.target.value.replace(/[^0-9.,₦NnGg]/g, ''))} />
      <select aria-label={`Sell at, row ${row.n}`} style={cellInp} value={row.sell_at || ''} onChange={e('sell_at')}>
        {!OUTLETS.some(([v]) => v.toLowerCase() === String(row.sell_at || '').toLowerCase()) && <option value={row.sell_at}>{row.sell_at}</option>}
        {OUTLETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <input aria-label={`Ingredients, row ${row.n}`} style={cellInp} placeholder={typeValue(row.type) === 'Dish' ? 'Rice 200 g; Oil 50 ml' : ''} value={row.ingredients || ''} onChange={e('ingredients')} />
    </>)
}

const GRID = '64px 130px minmax(150px,1.2fr) 80px 90px 90px 84px minmax(100px,0.8fr) 90px 112px minmax(220px,1.6fr)'

function Review({ rows, checks, counts, only, setOnly, page, setPage, onEdit, update, setUpdate, busy, onImport, onBack, onProblems, fill }) {
  const v = shownRows(rows, checks, only, page)
  return (
    <div style={fill ? { display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 } : { display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Chip text={`${counts.rows} rows read`} /><Chip text={`${counts.ok} ready`} k="ok" />
        {counts.check > 0 && <Chip text={`${counts.check} to check`} k="check" />}{counts.fix > 0 && <Chip text={`${counts.fix} need a fix`} k="fix" />}
        <span style={{ flex: 1 }} />
        <button type="button" style={{ ...btnG, minHeight: 36 }} aria-pressed={only} onClick={() => { setOnly(!only); setPage(1) }}>{only ? 'Show all rows' : 'Show only problems'}</button>
        {counts.fix + counts.check > 0 && <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={onProblems}>Download problem list</button>}
      </div>
      <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, overflow: 'auto', ...(fill ? { flex: 1, minHeight: 160 } : null) }}>
        <div style={{ minWidth: 1320 }}>
          <div style={{ display: 'grid', gridTemplateColumns: GRID, gap: 8, padding: '8px 12px', background: '#F3F5F9', fontSize: 11.5, fontWeight: 800, color: ds.gray, letterSpacing: '.05em', position: 'sticky', top: 0, zIndex: 3 }}>
            <span style={frozen(12, '#F3F5F9')}>{' '}</span><span style={frozen(84, '#F3F5F9')}>TYPE</span><span style={frozen(222, '#F3F5F9')}>NAME</span><span>COUNTED IN</span><span>OPENING QTY</span><span>COST EACH</span><span>LOW AT</span><span>CATEGORY</span><span>SELL PRICE</span><span>SELL AT</span><span>INGREDIENTS (DISHES)</span></div>
          {v.part.length === 0 && <div style={{ padding: 16, color: ds.gray }}>No problems. Every row is ready.</div>}
          {v.part.map(({ row, check }) => {
            const k = check?.status || 'ok'
            const bg = k === 'fix' ? '#FFF7F6' : k === 'check' ? '#FFFBEF' : '#fff'
            return (
              <div key={row.n} style={{ borderTop: `1px solid ${ds.border}`, background: bg, padding: '8px 12px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: GRID, gap: 8, alignItems: 'center' }}>
                  <span title={`Row ${row.n} in your file`} style={frozen(12, bg)}><Chip text={STATUS_WORD[k]} k={k} /></span>
                  <Cells row={row} check={check} onEdit={onEdit} bg={bg} />
                </div>
                <div style={{ margin: '4px 0 0 72px', fontSize: 12.5, color: '#475569', position: 'sticky', left: 84, width: 'max-content', maxWidth: 640 }}>
                  <b style={{ color: ds.dark }}>{check?.what || ''}</b>
                  {(check?.messages || []).map((m, i) => <div key={i} style={{ color: m.level === 'fix' ? '#B42318' : '#8A5A00' }}>{m.text}</div>)}
                </div>
              </div>)
          })}
        </div>
      </div>
      <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14, color: ds.dark, lineHeight: 1.4 }}>
        <input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} style={{ marginTop: 3 }} />
        <span><b>Items that already exist: also take the low-stock level and category from this file.</b><br />
          <span style={{ color: ds.gray, fontSize: 12.5 }}>Off by default. Either way, a quantity on a row adds to the stock you already have, and nothing else about the item changes.</span></span>
      </label>
      <div style={fill ? { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px' } : { display: 'grid', gap: 12 }}>
        <div style={fill ? { order: 3, flex: '0 1 420px' } : undefined}>
          <Pager page={v.page} size={PAGE} total={v.total} noun={v.total === 1 ? 'row' : 'rows'} onPage={setPage} numbers />
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={disabled({ ...btnP, ...tap }, busy || counts.importable === 0)} disabled={busy || counts.importable === 0} onClick={onImport}>
            {counts.importable === 0 ? 'Nothing to import yet' : `Import ${counts.importable} ${counts.importable === 1 ? 'item' : 'items'}`}</button>
          <button type="button" style={{ ...btnG, ...tap }} onClick={onBack}>Back</button>
        </div>
        <div style={{ color: ds.gray, fontSize: 12.5, ...(fill ? { flex: '1 1 240px' } : null) }}>Rows marked Fix are left out. Opening stock is saved as a “Starting stock” entry in each place, dated today, so counts and reports stay clean.</div>
      </div>
    </div>)
}

export default function StockImport({ property, phone, onClose, onDone }) {
  const [stage, setStage] = useState('start')             // start | starter | review | saving | done
  const [rows, setRows] = useState([])
  const [checks, setChecks] = useState([])
  const [counts, setCounts] = useState({ rows: 0, ok: 0, check: 0, fix: 0, importable: 0 })
  const [fileName, setFileName] = useState('')
  const [update, setUpdate] = useState(false)
  const [only, setOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState(null)
  const [dirty, setDirty] = useState(0)
  const [note, setNote] = useState('')
  const live = useRef(0)

  const recheck = useCallback((list, upd) => {
    const mine = ++live.current
    return checkStockRows(property.id, list, upd).then((res) => { if (mine === live.current) { setChecks(res.rows); setCounts(res.counts) } })
      .catch((e) => { if (mine === live.current) setFail(hospError(e)) })
  }, [property.id])

  useEffect(() => {          // after a cell is edited: wait a moment, then look at every row again
    if (!dirty) return undefined
    const t = setTimeout(() => recheck(rows, update), 600)
    return () => clearTimeout(t)
  }, [dirty, rows, update, recheck])

  const onFile = async (file) => {
    setFail('')
    if (!/\.(xlsx|csv)$/i.test(file.name)) { setFail('Please use a .xlsx or .csv file.'); return }
    setBusy(true)
    try {
      const read = await readStockFile(property.id, file)
      setRows(read.rows); setFileName(read.file_name || file.name); setOnly(false); setPage(1)
      await recheck(read.rows, update)
      setStage('review')
    } catch (e) { setFail(hospError(e)) } finally { setBusy(false) }
  }
  const useStarter = async (list) => {                  // STOCK-IMPORT-3: the ticked starter items become rows on the check screen
    setFail(''); setBusy(true)
    try {
      setRows(list); setFileName('Starter list'); setOnly(false); setPage(1)
      setNote('Fill in how many you have now (Opening qty) and what each cost. Things you sell need a Sell price. Leave a cell blank for none.')
      await recheck(list, update)
      setStage('review')
    } finally { setBusy(false) }
  }
  const onEdit = (n, field, value) => { setRows((r) => editRow(r, n, field, value)); setDirty((d) => d + 1) }
  const flip = (v) => { setUpdate(v); setDirty((d) => d + 1) }
  const run = async () => {
    setBusy(true); setFail(''); setStage('saving'); setProgress(0)
    const sum = { created: 0, stocked: 0, updated: 0, menu: 0, skipped: 0 }
    try {
      live.current += 1                                                  // a late "check" must not replace the screen while saving
      const todo = dishesLast(saveable(rows, checks))
      let done = 0
      for (const part of chunk(todo)) {
        const r = await commitStockRows(property.id, part, update, fileName)
        Object.keys(sum).forEach((k) => { sum[k] += r[k] || 0 })
        done += part.length; setProgress(done)
      }
      sum.skipped += rows.length - todo.length
      setResult(sum); setStage('done')
    } catch (e) {
      setFail(`${hospError(e)} ${sum.created + sum.stocked ? 'Some items were already saved. Upload the same file again to carry on: the same names are never made twice.' : ''}`.trim())
      setStage('review')
      recheck(rows, update)
    } finally { setBusy(false) }
  }
  const problems = () => save(new Blob([problemCsv(rows, checks)], { type: 'text/csv;charset=utf-8' }), 'stock-problems.csv')

  const todo = stage === 'saving' ? saveable(rows, checks) : []
  const dishes = todo.filter((r) => typeValue(r.type) === 'Dish').length

  return (
    <Dialog title={stage === 'saving' ? `Adding ${todo.length} ${todo.length === 1 ? 'item' : 'items'}` : 'Add many items from a spreadsheet'} locked={stage === 'saving'} subtitle={stage === 'review' ? fileName : undefined} onClose={() => (stage === 'saving' ? null : onClose(stage === 'done'))} phone={phone} width={stage === 'saving' ? 560 : 1080} full={stage === 'review'}>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {stage === 'start' && <Start property={property} busy={busy} onFile={onFile} setFail={setFail} onStarter={() => setStage('starter')} />}
      {stage === 'starter' && <StarterList onUse={useStarter} onBack={() => setStage('start')} />}
      {stage === 'review' && note && <div style={{ background: ds.mint, border: `1px solid ${ds.teal}`, borderRadius: 10, padding: '8px 12px', color: ds.dark, fontSize: 13.5, marginBottom: 10 }}>{note}</div>}
      {stage === 'review' && <Review rows={rows} checks={checks} counts={counts} only={only} setOnly={setOnly} page={page} setPage={setPage} onEdit={onEdit}
        update={update} setUpdate={flip} busy={busy} fill={!phone} onImport={run} onBack={() => { live.current += 1; setStage('start'); setRows([]); setChecks([]); setDirty(0); setNote('') }} onProblems={problems} />}
      {stage === 'saving' && (
        <UploadSteps done={progress} checkedText={`${rows.length} rows, ${counts.fix ? `${counts.fix} left out` : 'none to fix'}`}
          groups={[{ label: 'Stock items', count: todo.length - dishes }, { label: 'Dishes', count: dishes }]} />)}
      {stage === 'done' && result && (
        <div role="status" style={{ display: 'grid', gap: 12 }}>
          <div style={{ fontWeight: 800, color: '#1B6B3A', fontSize: 16 }}>Done. {doneText(result)}</div>
          <div style={{ color: '#475569', fontSize: 13.5, lineHeight: 1.5 }}>Drinks and ingredients are in Restaurant and Bar, Stock. Room supplies are under the “Room supplies” filter there. To correct a number, open the item and edit it, or count the stock.</div>
          <div><button type="button" style={{ ...btnP, ...tap }} onClick={() => { onDone(`Spreadsheet imported. ${doneText(result)}`); onClose(true) }}>Close</button></div>
        </div>)}
    </Dialog>)
}
