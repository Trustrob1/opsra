/**
 * frontend/src/modules/hospitality/ProblemsTab.jsx
 * MB-UI-1 - Housekeeping > Problems: a compact list, oldest first, that shows how long each one has been open (red after three days),
 * with "Report a problem" on the same screen. The server decides who may resolve or take a room out of sale.
 */
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Plus, Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getIssues, reportIssue, resolveIssue, hospError, hospErrorField, isoToday, addDays, niceDay } from '../../services/hospitality.service'
import { Drop, QuietTabs, Radios, Segmented } from './toolbarUi'
import { bar, HAIR } from './toolbarStyles'
import { Dialog } from './BookingScreenParts'
import { KINDS, OLD_AFTER_DAYS, ageOf, searchIssues } from './hkLogic'

const tap = { minHeight: 44 }
const TONE = { missing: ['#1B43B8', '#E8EEFD'], maintenance: ['#7A5300', '#FFF1D6'], damaged: ['#3B4254', '#EEF0F4'] }
const GRID = { display: 'grid', gridTemplateColumns: 'minmax(60px, 100px) 2.2fr 120px 1.2fr 110px 100px', gap: 14, alignItems: 'center', padding: '0 16px' }
const chip = (text, [fg, bg]) => <span style={{ background: bg, color: fg, borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>
const stamp = (v) => {
  const t = new Date(v)
  if (Number.isNaN(t.getTime())) return ''
  return t.toLocaleDateString('en-CA') === isoToday() ? `Today, ${t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : niceDay(t.toLocaleDateString('en-CA'))
}

function ReportForm({ units, canSign, onDone, onCancel }) {
  const [f, setF] = useState({ unit: '', kind: 'damaged', title: '', details: '', blocks_room: false, back_on: addDays(isoToday(), 1) })
  const [field, setField] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const off = busy || !f.unit || !f.title.trim()
  const rooms = [...units].sort((a, b) => String(a.number).localeCompare(String(b.number), undefined, { numeric: true }))
  const save = async () => {
    setBusy(true); setErr(''); setField('')
    try {
      await reportIssue(f.unit, { kind: f.kind, title: f.title.trim(), details: f.details.trim() || null, blocks_room: !!f.blocks_room, back_on: f.blocks_room ? f.back_on : null })
      onDone()
    } catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || '') } finally { setBusy(false) }
  }
  const full = { ...inp, ...tap, width: '100%', boxSizing: 'border-box' }
  const bad = (k) => (field === k ? { borderColor: '#C53030' } : {})
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div><label style={lab} htmlFor="pr-room">Room</label>
        <select id="pr-room" style={full} value={f.unit} onChange={(e) => set('unit', e.target.value)}>
          <option value="">Choose a room…</option>{rooms.map((u) => <option key={u.id} value={u.id}>{u.number}{u.type_name ? ` · ${u.type_name}` : ''}</option>)}</select></div>
      <div><div style={lab}>What kind of problem</div><Segmented label="What kind of problem" grow items={Object.entries(KINDS)} value={f.kind} onChange={(v) => set('kind', v)} /></div>
      <div><label style={lab} htmlFor="pr-title">What is wrong</label><input id="pr-title" style={{ ...full, ...bad('title') }} maxLength={120} placeholder="e.g. TV remote missing, tap leaking" value={f.title} onChange={(e) => set('title', e.target.value)} /></div>
      <div><label style={lab} htmlFor="pr-more">More detail (optional)</label><input id="pr-more" style={full} maxLength={1000} value={f.details} onChange={(e) => set('details', e.target.value)} /></div>
      {canSign && (<>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, color: ds.dark }}><input type="checkbox" checked={f.blocks_room} onChange={(e) => set('blocks_room', e.target.checked)} />Take this room out of sale</label>
        {f.blocks_room && <div><label style={lab} htmlFor="pr-back">Expected back in sale on</label><input id="pr-back" type="date" min={addDays(isoToday(), 1)} style={{ ...full, ...bad('back_on') }} value={f.back_on} onChange={(e) => set('back_on', e.target.value)} /></div>}
      </>)}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onCancel}>Cancel</button>
        <button type="button" style={disabled({ ...btnP, ...tap }, off)} disabled={off} onClick={save}>{busy ? 'Saving…' : 'Report problem'}</button>
      </div>
    </div>)
}

export default function ProblemsTab({ property, units, canSign, canReport, onChanged, toolSlot }) {
  const phone = useIsMobile(900)
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [show, setShow] = useState('open')
  const [kind, setKind] = useState('all')
  const [floor, setFloor] = useState('')
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => { getIssues(property.id).then((x) => { setRows(x); setErr('') }).catch((e) => setErr(hospError(e))) }, [property.id])
  useEffect(() => { load() }, [load])

  const resolve = async (id) => {
    setBusy(true); setErr('')
    try { await resolveIssue(id, note.trim()); setOpenId(''); setNote(''); load(); onChanged?.() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }

  const floorOf = Object.fromEntries(units.map((u) => [u.id, u.floor]))
  const floors = [...new Set(units.map((u) => u.floor).filter(Boolean))].sort()
  const pickedFloor = floors.includes(floor) ? floor : ''
  const here = (rows || []).filter((r) => (!pickedFloor || floorOf[r.unit_id] === pickedFloor) && (kind === 'all' || r.kind === kind))
  const open = here.filter((r) => r.status === 'open').sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  const done = here.filter((r) => r.status !== 'open').sort((a, b) => String(b.resolved_at).localeCompare(String(a.resolved_at)))
  const resolved = show === 'resolved'
  const shown = searchIssues(resolved ? done : open, q)

  const tools = (
    <>
      <label style={{ position: 'relative', flex: '1 1 160px', minWidth: 0, display: 'block' }}>
        <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: 13, color: ds.gray }} />
        <input aria-label="Search room or problem" placeholder="Search room or problem" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 42, boxSizing: 'border-box', paddingLeft: 36 }} />
      </label>
      {canReport && <button type="button" aria-label="Report a problem" style={{ ...btnP, minHeight: 42, ...(phone ? { width: 44, padding: 0, justifyContent: 'center' } : {}) }} onClick={() => setAdding(true)}><Plus size={18} aria-hidden="true" />{!phone && 'Report a problem'}</button>}
    </>)

  const age = (r) => { const a = ageOf(r.created_at); return <b style={{ color: a.old ? '#9B1C1C' : ds.dark }}>{a.text}</b> }
  const fixed = (r) => <span style={{ color: ds.gray, fontSize: 13 }}>{r.resolved_at ? stamp(r.resolved_at) : 'Fixed'}{r.resolve_note ? ` · ${r.resolve_note}` : ''}</span>
  const who = (r) => `${stamp(r.created_at)}${r.reported_by_name ? ` · ${r.reported_by_name}` : ''}`
  const out = (r) => r.blocks_room && r.status === 'open' && chip('Room out of sale', ['#9B1C1C', '#FBE4E4'])
  const resolveButton = (r) => r.status === 'open' && canSign && openId !== r.id && <button type="button" aria-label={`Resolve ${r.title}, room ${r.unit_number}`} style={{ ...btnG, minHeight: 40 }} onClick={() => { setOpenId(r.id); setNote('') }}>Resolve</button>
  const resolveBox = (r) => openId === r.id && (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: phone ? '10px 0 0' : '4px 16px 14px 130px' }}>
      <input autoFocus aria-label="What was done" style={{ ...inp, ...tap, flex: '1 1 220px', minWidth: 0 }} maxLength={500} placeholder="What was done (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={() => resolve(r.id)}>Mark resolved</button>
      <button type="button" style={{ ...btnG, ...tap }} onClick={() => setOpenId('')}>Cancel</button>
    </div>)

  return (
    <div style={{ fontFamily: ds.fontDm }}>
      {toolSlot && createPortal(tools, toolSlot)}
      <div style={bar(phone)}>
        <QuietTabs label="Show problems" phone={phone} items={[['open', 'Open', rows ? open.length : null], ['resolved', 'Resolved', rows ? done.length : null]]} value={show} onChange={(v) => { setShow(v); setOpenId('') }} />
        {!phone && <span style={{ color: ds.gray, fontSize: 13 }}>{resolved ? 'Latest first' : 'Oldest first'}</span>}
        <Drop label={kind === 'all' ? 'All types' : KINDS[kind]} active={kind !== 'all'} width={200}>{(close) => <Radios name="Type" items={[['all', 'All types'], ...Object.entries(KINDS)]} value={kind} onChange={(v) => { setKind(v); close() }} />}</Drop>
        {floors.length > 1 && (
          <select aria-label="Floor" value={pickedFloor} onChange={(e) => setFloor(e.target.value)} style={{ minHeight: 36, borderRadius: 9, border: `1px solid ${ds.border}`, padding: '0 8px', background: '#fff', color: ds.dark, fontSize: 13.5, fontWeight: 700, fontFamily: ds.fontDm }}>
            <option value="">All floors</option>{floors.map((f) => <option key={f} value={f}>{f}</option>)}</select>)}
      </div>
      {err && <div style={{ padding: '10px 14px 0' }}><div style={errBox} role="alert">{err}</div></div>}

      {!rows ? <div style={{ padding: 18, color: ds.gray }}>{err ? '' : 'Loading…'}</div>
        : shown.length === 0 ? <div style={{ padding: 18, color: ds.gray }}>{q || kind !== 'all' || pickedFloor ? 'No problems match.' : resolved ? 'Nothing resolved yet.' : 'No open problems.'}</div>
          : phone ? shown.map((r) => (
            <div key={r.id} style={{ padding: 12, borderBottom: `1px solid ${HAIR}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <b style={{ fontSize: 15, color: ds.dark }}>{r.unit_number} · {r.title}</b>
                {!resolved && <span style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{age(r)}</span>}
              </div>
              {r.details && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 3 }}>{r.details}</div>}
              <div style={{ color: ds.gray, fontSize: 13, marginTop: 3 }}>{who(r)}</div>
              {resolved && <div style={{ marginTop: 3 }}>{fixed(r)}</div>}
              {out(r) && <div style={{ marginTop: 6 }}>{out(r)}</div>}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, gap: 8 }}>{chip(KINDS[r.kind] || r.kind, TONE[r.kind] || TONE.damaged)}{resolveButton(r)}</div>
              {resolveBox(r)}
            </div>))
            : (
              <div>
                <div style={{ ...GRID, height: 38, borderBottom: `1px solid ${ds.border}`, fontSize: 12, fontWeight: 700, color: ds.gray }}><span>Room</span><span>Problem</span><span>Type</span><span>Reported</span><span>{resolved ? 'Fixed' : 'Open for'}</span><span /></div>
                {shown.map((r) => (
                  <div key={r.id} style={{ borderBottom: `1px solid ${HAIR}`, background: openId === r.id ? '#F5F8FE' : '#fff' }}>
                    <div style={{ ...GRID, minHeight: 62, fontSize: 14, color: ds.dark }}>
                      <b style={{ fontSize: 15, overflowWrap: 'anywhere' }}>{r.unit_number}</b>
                      <span style={{ minWidth: 0 }}><b style={{ display: 'block' }}>{r.title} {out(r)}</b>{r.details && <span style={{ color: ds.gray, fontSize: 13 }}>{r.details}</span>}</span>
                      <span>{chip(KINDS[r.kind] || r.kind, TONE[r.kind] || TONE.damaged)}</span>
                      <span style={{ color: ds.gray, fontSize: 13 }}>{who(r)}</span>
                      <span>{resolved ? fixed(r) : age(r)}</span>
                      <span style={{ textAlign: 'right' }}>{resolveButton(r)}</span>
                    </div>
                    {resolveBox(r)}
                  </div>))}
                {!resolved && <div style={{ padding: '10px 16px', fontSize: 13, color: ds.gray }}>Red means open for more than {OLD_AFTER_DAYS} days.</div>}
              </div>)}

      {adding && <Dialog title="Report a problem" phone={phone} width={480} onClose={() => setAdding(false)}>
        <ReportForm units={units} canSign={canSign} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); setShow('open'); load(); onChanged?.() }} />
      </Dialog>}
    </div>
  )
}
