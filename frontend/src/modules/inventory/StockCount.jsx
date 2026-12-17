/**
 * frontend/src/modules/inventory/StockCount.jsx
 * COUNT-1 — Inventory > Count: pick a location, count what is really there (type, or scan a barcode: each scan adds one),
 * then Finish and adjust. Lines left empty are not counted and stay as they are. Saves as you go.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Printer, ScanLine } from 'lucide-react'
import { ds } from '../../utils/ds'
import { listCounts, startCount, getCount, saveCountLines, finishCount, cancelCount, stockError } from '../../services/inventory.service'
import { card, inp, btnP, btnG, disabled, errBox, dateTime } from './stockUi'
import { printCountSheet } from './printCountSheet'   // COUNT-2
import CameraScanner from '../../shared/CameraScanner'   // SCAN-1
import { cameraScanSupported } from '../../shared/cameraSupport'

const pill = (d) => {
  if (d == null) return <span style={{ background: '#F6F7FA', color: ds.gray, borderRadius: 999, padding: '4px 10px', fontSize: 12.5, fontWeight: 700 }}>Not counted</span>
  if (d === 0) return <span style={{ background: '#EAF7EE', color: '#1A7A40', borderRadius: 999, padding: '4px 10px', fontSize: 12.5, fontWeight: 700 }}>Matches</span>
  return <span style={{ background: d < 0 ? '#FDECEC' : '#FFF3E0', color: d < 0 ? '#B3261E' : '#9A4A00', borderRadius: 999, padding: '4px 10px', fontSize: 12.5, fontWeight: 700 }}>{d > 0 ? `+${d}` : `−${Math.abs(d)}`}</span>
}
const sizeText = (v) => v || 'One size'

export default function StockCount({ locations, onChanged }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(null)   // the count being worked on
  const [loc, setLoc] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { listCounts().then((r) => setList(r?.items || [])).catch((e) => setErr(stockError(e))) }, [])
  useEffect(() => { load() }, [load])
  const active = locations.filter((l) => l.is_active !== false)

  const begin = () => {
    if (!loc || busy) return
    setBusy(true); setErr('')
    startCount(loc).then((c) => { setOpen(c); load() }).catch((e) => setErr(stockError(e))).finally(() => setBusy(false))
  }
  const resume = (id) => { setErr(''); getCount(id).then(setOpen).catch((e) => setErr(stockError(e))) }

  if (open) return <CountScreen count={open} onBack={() => { setOpen(null); load() }} onDone={() => { setOpen(null); load(); onChanged?.() }} />
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      <div style={{ ...card, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <b style={{ color: ds.dark }}>Start a count at</b>
        <select aria-label="Location to count" style={{ ...inp, width: 'auto', minWidth: 200 }} value={loc} onChange={(e) => setLoc(e.target.value)}>
          <option value="">Choose a location</option>{active.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        <button type="button" style={disabled(btnP, !loc || busy)} disabled={!loc || busy} onClick={begin}>{busy ? 'Starting…' : 'Start count'}</button>
      </div>
      {list === null && !err && <p style={{ color: ds.gray }}><Loading list /></p>}
      {list && list.length === 0 && <div style={{ ...card, color: ds.gray }}>No counts yet. A count compares what is on your shelves with what Opsra says, then fixes the difference.</div>}
      {(list || []).map((c) => (
        <div key={c.id} style={{ ...card, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <b style={{ color: ds.dark }}>{c.location_name || 'Location'}</b>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>{dateTime(c.started_at)}{c.started_by_name ? ` · ${c.started_by_name}` : ''} · {c.counted_lines} of {c.total_lines} lines counted
              {c.status === 'finished' ? ` · ${c.adjusted || 0} adjusted` : ''}</div>
          </div>
          <span style={{ color: ds.gray, fontSize: 13.5 }}>{c.status === 'open' ? 'In progress' : c.status === 'finished' ? 'Finished' : 'Cancelled'}</span>
          {c.status === 'open' && <button type="button" style={btnG} onClick={() => resume(c.id)}>Carry on</button>}
        </div>
      ))}
    </div>
  )
}

function CountScreen({ count, onBack, onDone }) {
  const [c, setC] = useState(count)
  const [vals, setVals] = useState(() => Object.fromEntries(count.lines.map((l) => [l.id, l.counted == null ? '' : String(l.counted)])))
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const scan = useRef(null)
  const [cam, setCam] = useState(false)   // SCAN-1

  const merge = (res) => setC(res)
  const payload = () => c.lines.map((l) => ({ line_id: l.id, counted: vals[l.id] === '' || vals[l.id] == null ? null : Number(vals[l.id]) }))
  const save = () => saveCountLines(c.id, payload()).then(merge)
  const diffOf = (l) => (vals[l.id] === '' || vals[l.id] == null ? null : Number(vals[l.id]) - l.on_hand_now)

  const countCode = (raw) => {   // a scanned code (handheld, typed or camera): add one to the matching line; returns what to tell the user
    const code = String(raw).trim().toLowerCase()
    if (!code) return ''
    const hit = c.lines.find((l) => (l.barcode || '').toLowerCase() === code) || c.lines.find((l) => (l.sku || '').toLowerCase() === code)
    const only = c.lines.filter((l) => `${l.title} ${l.variant}`.toLowerCase().includes(code))
    const line = hit || (only.length === 1 ? only[0] : null)
    if (!line) return `Nothing matches "${String(raw).trim()}".`
    setVals((v) => ({ ...v, [line.id]: String(Number(v[line.id] || 0) + 1) }))
    return `${line.title}${line.variant ? ` · ${line.variant}` : ''}: ${Number(vals[line.id] || 0) + 1}`
  }
  const onScan = (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (!q.trim()) return
    const out = countCode(q)
    setMsg(out)
    if (!out.startsWith('Nothing matches')) setQ('')
  }
  const shown = c.lines.filter((l) => !q.trim() || `${l.title} ${l.variant} ${l.sku || ''} ${l.barcode || ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const counted = c.lines.filter((l) => vals[l.id] !== '' && vals[l.id] != null).length
  const changes = c.lines.filter((l) => diffOf(l) !== null && diffOf(l) !== 0)

  const run = (fn, after) => { setBusy(true); setErr(''); fn().then((r) => after?.(r)).catch((e) => setErr(stockError(e))).finally(() => setBusy(false)) }
  const later = () => run(save, () => onBack())
  const finish = () => run(async () => { await save(); return finishCount(c.id) }, () => onDone())
  const cancel = () => run(() => cancelCount(c.id), () => onBack())

  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <div style={{ ...card, flex: '999 1 620px', minWidth: 0, display: 'grid', gap: 12 }}>
        <div><div style={{ fontSize: 20, fontWeight: 700, color: ds.dark }}>Count at {c.location_name}</div>
          <div style={{ color: ds.gray }}>Started {dateTime(c.started_at)}{c.started_by_name ? ` by ${c.started_by_name}` : ''} · {counted} of {c.total_lines} lines counted</div>
          <div style={{ height: 8, background: ds.border, borderRadius: 99, marginTop: 8 }}><div style={{ width: `${c.total_lines ? (100 * counted) / c.total_lines : 0}%`, height: 8, background: ds.teal, borderRadius: 99 }} /></div></div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, border: `2px solid ${ds.teal}`, borderRadius: 12, padding: '0 14px', minHeight: 52 }}>
          <ScanLine size={18} color={ds.tealDark} />
          <input ref={scan} autoFocus aria-label="Scan or search" placeholder="Scan a barcode to count it, or type a name" value={q} maxLength={100}
            onChange={(e) => { setQ(e.target.value); setMsg('') }} onKeyDown={onScan}
            style={{ border: 'none', outline: 'none', font: 'inherit', fontSize: 16, flex: 1, background: 'transparent' }} />
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {cameraScanSupported() && (
            <button type="button" style={btnG} onClick={() => setCam(true)}><Camera size={16} />Scan with the camera</button>
          )}
          <button type="button" style={btnG} onClick={() => printCountSheet(c)}><Printer size={16} />Print count sheet</button>
        </div>
        {cam && <CameraScanner title="Scan to count" onCode={countCode} onClose={() => setCam(false)} />}
        {msg && <div role="status" style={{ color: ds.gray, fontSize: 13.5 }}>{msg}</div>}
        {err && <div role="alert" style={errBox}>{err}</div>}
        <div style={{ overflowX: 'auto', border: `1.5px solid ${ds.border}`, borderRadius: 12 }}>
          <div style={{ display: 'flex', gap: 12, padding: '10px 16px', background: ds.light, color: ds.gray, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', minWidth: 560 }}>
            <div style={{ flex: 1 }}>Item</div><div style={{ width: 80, textAlign: 'center' }}>In system</div><div style={{ width: 100, textAlign: 'center' }}>Counted</div><div style={{ width: 100, textAlign: 'center' }}>Difference</div></div>
          {shown.map((l) => (
            <div key={l.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 16px', borderTop: `1px solid ${ds.border}`, minWidth: 560, fontSize: 14.5 }}>
              <div style={{ flex: 1 }}><b>{l.title}</b><div style={{ color: ds.gray, fontSize: 13 }}>{sizeText(l.variant)}{l.barcode ? ` · ${l.barcode}` : ''}</div></div>
              <div style={{ width: 80, textAlign: 'center' }}>{l.on_hand_now}</div>
              <div style={{ width: 100, textAlign: 'center' }}>
                <input aria-label={`Counted ${l.title} ${sizeText(l.variant)}`} inputMode="numeric" style={{ ...inp, width: 84, textAlign: 'center', minHeight: 40 }}
                  value={vals[l.id] ?? ''} onChange={(e) => setVals((v) => ({ ...v, [l.id]: e.target.value.replace(/\D/g, '') }))} /></div>
              <div style={{ width: 100, textAlign: 'center' }}>{pill(diffOf(l))}</div>
            </div>
          ))}
          {shown.length === 0 && <div style={{ padding: 16, color: ds.gray }}>Nothing matches.</div>}
        </div>
      </div>
      <div style={{ ...card, flex: '1 1 320px', maxWidth: 420, display: 'grid', gap: 12 }}>
        <div style={{ color: ds.gray, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px' }}>When you finish</div>
        {changes.length === 0 ? <div style={{ color: ds.gray, fontSize: 14 }}>No differences so far.</div> : (
          <div style={{ display: 'grid', gap: 8, fontSize: 14.5 }}>
            {changes.map((l) => <div key={l.id}>{pill(diffOf(l))} {l.title}{l.variant ? ` · ${l.variant}` : ''}</div>)}
          </div>)}
        <div style={{ background: ds.light, borderRadius: 10, padding: '12px 14px', fontSize: 14 }}>
          Opsra sets {changes.length} line{changes.length === 1 ? '' : 's'} to your count and records them in History as <b>Stock count</b>. Lines you have not counted stay as they are.
          Counts are compared with the stock as it is when you finish.</div>
        <button type="button" style={disabled({ ...btnP, minHeight: 54, fontSize: 16 }, busy || !counted)} disabled={busy || !counted} onClick={finish}>{busy ? 'Working…' : 'Finish and adjust stock'}</button>
        <button type="button" style={disabled(btnG, busy)} disabled={busy} onClick={later}>Save and carry on later</button>
        <button type="button" style={disabled({ ...btnG, color: ds.red }, busy)} disabled={busy} onClick={cancel}>Cancel this count</button>
      </div>
    </div>
  )
}
