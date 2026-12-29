/**
 * frontend/src/modules/hospitality/ShiftCounts.jsx
 * SHIFT-COUNT-1 - count at the end of a shift. A rep counts their own place (the system figure shows only after their
 * number), sends it, and the next rep accepts. Managers, the owner and the storekeeper see every count.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { pill } from './tabPill'
import { getShiftCounts, getShiftCount, startShiftCount, saveShiftLine, sendShiftCount, acceptShiftCount, hospError } from '../../services/hospitality.service'
import { diffText, resultText, typed, stamp, STATUS } from './shiftCountLogic'
import { level } from './stockSheetLogic'

const tap = { minHeight: 44 }
const chip = (bg, color) => ({ display: 'inline-block', padding: '3px 10px', borderRadius: 999, fontSize: 12.5, fontWeight: 700, background: bg, color, whiteSpace: 'nowrap' })
const diffChip = (d) => (d === null || d === undefined ? chip('#EEF0F4', ds.gray) : d === 0 ? chip('#E3F4E8', '#1A7A40') : d < 0 ? chip('#FBE4E4', '#8A1C1C') : chip('#FFF1DC', '#9A4B00'))

function CountSheet({ property, id, onBack }) {
  const phone = useIsMobile()
  const [data, setData] = useState(null)
  const [vals, setVals] = useState({})
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const queue = useRef(Promise.resolve())            // saves go one after the other

  const load = useCallback(() => getShiftCount(property.id, id).then((d) => {
    setData(d); setVals(Object.fromEntries(d.lines.map((l) => [l.id, l.counted === null ? '' : String(l.counted)]))); setErr('')
  }).catch((e) => setErr(hospError(e))), [property.id, id])
  useEffect(() => { load() }, [load])

  const put = (line, body) => {
    queue.current = queue.current.then(() => saveShiftLine(property.id, id, { line_id: line.id, ...body })
      .then((l) => { setData((d) => ({ ...d, lines: d.lines.map((x) => (x.id === l.id ? l : x)) })); setErr('') })
      .catch((e) => setErr(hospError(e))))
  }
  const leave = (line) => {
    const n = typed(vals[line.id])
    if (n !== null && n !== line.counted) put(line, { counted: n })
    if (n === null && line.counted !== null) setVals((v) => ({ ...v, [line.id]: String(line.counted) }))
  }
  const act = async (run) => {
    setBusy(true); setErr('')
    try { await queue.current; await run(); await load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }

  if (!data) return <div>{err ? <div role="alert" style={errBox}>{err}</div> : <Loading list />}</div>
  const counting = data.status === 'counting' && data.mine
  const done = data.lines.filter((l) => l.counted !== null).length
  const all = done === data.lines.length

  const box = (l) => (counting
    ? <input aria-label={`You count ${l.label}`} inputMode="numeric" maxLength={7} value={vals[l.id] ?? ''} data-count="1"
        onChange={(e) => setVals((v) => ({ ...v, [l.id]: e.target.value.replace(/\D/g, '') }))} onBlur={() => leave(l)}
        onKeyDown={(e) => { if (e.key !== 'Enter') return; const boxes = [...document.querySelectorAll('input[data-count]')]; const next = boxes[boxes.indexOf(e.target) + 1]; if (next) next.focus(); else e.target.blur() }}
        style={{ ...inp, ...tap, width: 84, boxSizing: 'border-box', textAlign: 'center', fontSize: 17, fontWeight: 700 }} />
    : <b style={{ fontSize: 17 }}>{l.counted === null ? '—' : level(l.counted, l.unit)}</b>)
  const extra = (l) => (
    <>
      {l.changed_from !== null && l.changed_from !== undefined && <span style={{ display: 'block', fontSize: 12.5, color: '#9A4B00' }}>Changed from {level(l.changed_from, l.unit)} after seeing the system figure</span>}
      {l.difference ? (counting
        ? <input aria-label={`Note about ${l.label}`} placeholder="Add a note (optional)" defaultValue={l.note || ''} maxLength={200} onBlur={(e) => { if (e.target.value.trim() !== (l.note || '')) put(l, { note: e.target.value }) }} style={{ ...inp, display: 'block', marginTop: 6, width: '100%', maxWidth: 360, boxSizing: 'border-box' }} />
        : l.note && <span style={{ display: 'block', fontSize: 13, color: ds.gray }}>Note: {l.note}</span>) : null}
    </>)

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <button type="button" style={{ ...btnG, ...tap, display: 'inline-flex', alignItems: 'center', gap: 6, justifySelf: 'start' }} onClick={async () => { await queue.current; onBack() }}><ArrowLeft size={16} aria-hidden="true" />{counting ? 'Save for later' : 'All counts'}</button>
      <div>
        <h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>{counting ? 'Count your shift' : `Count by ${data.counted_by_name}`}</h2>
        <div style={{ fontSize: 13.5, color: ds.gray }}>{data.place_name} · {stamp(data.sent_at || data.started_at)} · {done} of {data.items} counted · {STATUS[data.status]}{data.accepted_by_name ? ` by ${data.accepted_by_name}, ${stamp(data.accepted_at)}` : ''}</div>
        {data.accept_note && <div style={{ fontSize: 13.5, color: ds.dark, marginTop: 4 }}>Note from {data.accepted_by_name}: {data.accept_note}</div>}
      </div>
      {counting && <div style={{ fontSize: 13.5, color: ds.gray }}>Count what is on the shelf. The system figure appears only after you type yours.</div>}
      {err && <div role="alert" style={errBox}>{err}</div>}
      <div style={{ ...card, padding: '4px 14px' }}>
        {!phone && <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 100px 90px 130px', gap: 10, padding: '10px 0', fontSize: 12, fontWeight: 700, color: ds.gray }}><span>Item</span><span>{counting ? 'You count' : 'Counted'}</span><span>System</span><span>Difference</span></div>}
        {data.lines.map((l) => (phone ? (
          <div key={l.id} style={{ borderTop: `1px solid ${ds.border}`, padding: '10px 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', color: ds.dark }}>{l.label}</b><span style={diffChip(l.difference)}>{diffText(l.difference, l.unit)}</span>{l.system !== null && <span style={{ fontSize: 13, color: ds.gray }}> · system {level(l.system, l.unit)}</span>}</span>
              {box(l)}
            </div>
            {extra(l)}
          </div>
        ) : (
          <div key={l.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 100px 90px 130px', gap: 10, alignItems: 'center', borderTop: `1px solid ${ds.border}`, padding: '6px 0', minHeight: 44 }}>
            <span style={{ minWidth: 0 }}><b style={{ color: ds.dark }}>{l.label}</b>{extra(l)}</span>
            <span>{box(l)}</span>
            <span style={{ fontWeight: 700, color: ds.gray }}>{l.system === null ? '—' : level(l.system, l.unit)}</span>
            <span><span style={diffChip(l.difference)}>{diffText(l.difference, l.unit)}</span></span>
          </div>)))}
      </div>
      {counting && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" style={{ ...disabled(btnP, busy || !all), ...tap }} disabled={busy || !all} onClick={() => act(() => sendShiftCount(property.id, id))}>Send to next rep</button>
          {!all && <span style={{ fontSize: 13.5, color: ds.gray }}>{data.lines.length - done} still to count. Enter 0 if there is none.</span>}
        </div>)}
      {data.can_accept && (
        <div style={{ ...card, display: 'grid', gap: 8 }}>
          <b style={{ color: ds.dark }}>Check the shelf, then accept</b>
          <input aria-label="Note with your acceptance" placeholder="Note (optional), for example what you found different" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} style={{ ...inp, ...tap }} />
          <button type="button" style={{ ...disabled(btnP, busy), ...tap, justifySelf: 'start' }} disabled={busy} onClick={() => act(() => acceptShiftCount(property.id, id, note))}>Accept this count</button>
        </div>)}
    </div>)
}

export default function ShiftCounts({ property, onChanged }) {
  const phone = useIsMobile()
  const [data, setData] = useState(null)
  const [days, setDays] = useState(7)
  const [only, setOnly] = useState(false)
  const [open, setOpen] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => getShiftCounts(property.id, days).then((d) => { setData(d); setErr('') }).catch((e) => setErr(hospError(e))), [property.id, days])
  useEffect(() => { load() }, [load])

  if (open) return <CountSheet property={property} id={open} onBack={() => { setOpen(''); load(); onChanged?.() }} />
  const start = async (loc) => {
    setBusy(true); setErr('')
    try { setOpen((await startShiftCount(property.id, loc)).id) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const rows = (data?.counts || []).filter((c) => !only || c.short || c.over)
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>Shift counts</h2>
        <div style={{ fontSize: 13.5, color: ds.gray }}>Count at the end of your shift. The next rep checks and accepts it.</div>
      </div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {!data ? (!err && <Loading list />) : (
        <>
          {data.places.length > 0 && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {data.places.map((p) => {
                const mine = data.counts.some((c) => c.mine && c.status === 'counting' && c.location_id === p.id)
                return <button key={p.id} type="button" style={{ ...disabled(btnP, busy), ...tap }} disabled={busy} onClick={() => start(p.id)}>{mine ? 'Continue counting' : 'Count'} · {p.name}</button>
              })}
            </div>)}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {[[1, 'Today'], [7, '7 days'], [30, '30 days']].map(([d, l]) => <button key={d} type="button" aria-pressed={days === d} style={pill(days === d)} onClick={() => setDays(d)}>{l}</button>)}
            <button type="button" aria-pressed={only} style={pill(only)} onClick={() => setOnly((v) => !v)}>Only differences</button>
          </div>
          {!rows.length ? <div style={{ ...card, color: ds.gray }}>{only ? 'No count with a difference in this period.' : 'No count in this period.'}</div>
            : rows.map((c) => (
              <button key={c.id} type="button" onClick={() => setOpen(c.id)} style={{ ...card, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', width: '100%', border: c.to_accept ? '2px solid #2467E3' : `1px solid ${ds.border}` }}>
                <span style={{ flex: phone ? '1 1 100%' : 1, minWidth: 0 }}>
                  <b style={{ display: 'block', color: ds.dark, fontSize: 15 }}>{c.place_name}{data.can_see_all && c.branch ? ` · ${c.branch}` : ''}</b>
                  <span style={{ fontSize: 13, color: ds.gray }}>{stamp(c.sent_at || c.started_at)} · counted by {c.counted_by_name}{c.accepted_by_name ? ` · accepted by ${c.accepted_by_name}` : ''}{c.changed ? ` · ${c.changed} changed after seeing` : ''}</span>
                </span>
                <span style={chip(c.short ? '#FBE4E4' : c.status === 'counting' ? '#EEF0F4' : c.over ? '#FFF1DC' : '#E3F4E8', c.short ? '#8A1C1C' : c.status === 'counting' ? ds.gray : c.over ? '#9A4B00' : '#1A7A40')}>{resultText(c)}</span>
                <span style={chip(c.status === 'accepted' ? '#E3F4E8' : '#E2ECFD', c.status === 'accepted' ? '#1A7A40' : '#1A4FB5')}>{c.to_accept ? 'Accept now' : STATUS[c.status]}</span>
              </button>))}
        </>)}
    </div>)
}
