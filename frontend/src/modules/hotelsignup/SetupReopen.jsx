/**
 * frontend/src/modules/hotelsignup/SetupReopen.jsx
 * SETUP-REOPEN-1 (screens 109-112) - "Your hotel setup" after approval: the sign-up sections filled with what the hotel
 * has now. Nothing changes until the owner checks the list and presses Update my hotel.
 */
import { useState } from 'react'
import { ChevronLeft, ChevronRight, CircleCheck, Pencil } from 'lucide-react'
import { Tile, Pill } from './IconTile'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { hospError } from '../../services/hospitality.service'
import { getSetupLive, saveSetupLive, discardSetupLive, getSetupLiveChanges, updateFromSetupLive } from '../../services/hotelSetupPlan.service'
import { Editor, Reading, ICONS, noteFor } from './SetupPlan'

const SAVED_KEYS = ['branches', 'menu', 'place_prices', 'stock', 'staff']
const TONES = { New: 'ok', Changed: 'warn', Removed: 'none' }
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`

export default function SetupReopen({ start, onDone }) {
  const phone = useIsMobile()
  const [data, setData] = useState(start)
  const [open, setOpen] = useState(null)
  const [editing, setEditing] = useState(false)
  const [addFirst, setAddFirst] = useState(false)
  const [tab, setTab] = useState(null)
  const [changes, setChanges] = useState(null)      // the "Check what changed" screen
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const { plan, jobs, sections, locked, waiting } = data
  const list = sections.map((s) => ({ ...s, problems: [] }))
  const current = list.find((s) => s.key === open) || (phone ? null : list.find((s) => s.changes) || list[1])
  const run = (promise, then) => { setBusy(true); setErr(''); return promise.then(then).catch((e) => setErr(hospError(e))).finally(() => setBusy(false)) }
  const pick = (key) => { setOpen(key); setEditing(false); setAddFirst(false); setErr('') }
  const save = (values) => run(saveSetupLive(Object.fromEntries(Object.entries(values).filter(([k]) => SAVED_KEYS.includes(k)))),
    (d) => { setData(d); setOpen(phone ? null : current.key); setEditing(false) })
  const check = () => run(getSetupLiveChanges(), (r) => { setChanges(r.changes); window.scrollTo?.(0, 0) })
  const update = () => run(updateFromSetupLive(), (r) => getSetupLive().then((d) => { setData(d); setResult(r); setChanges(null) }))
  const discard = () => run(discardSetupLive(), (d) => { setData(d); setEditing(false); setOpen(null) })
  const wide = { minHeight: phone ? 52 : 44, width: phone ? '100%' : 'auto', justifyContent: 'center' }
  const error = err && <div style={errBox} role="alert">{err}</div>

  if (result) {
    return (
      <div style={{ ...card, maxWidth: 560, margin: '0 auto' }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 19, color: ds.dark }}>{many(result.updated, 'change')} made to your hotel</h2>
        {result.failed.length > 0 && <>
          <p style={{ fontSize: 14, color: ds.gray }}>These were not made:</p>
          <ul style={{ paddingLeft: 20, color: '#9B2C2C', fontSize: 14 }}>{result.failed.map((f, i) => <li key={i}><b>{f.item}</b>: {f.why}</li>)}</ul></>}
        {result.notes.map((n) => <p key={n} style={{ fontSize: 14, color: '#8A5300' }}>{n}</p>)}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <button type="button" style={{ ...btnP, ...wide }} onClick={onDone}>Go to my hotel</button>
          <button type="button" style={{ ...btnG, ...wide }} onClick={() => setResult(null)}>Back to setup</button>
        </div>
      </div>)
  }

  if (changes) {
    const good = changes.filter((c) => !c.blocked).length
    return (
      <div>
        <h1 style={{ margin: 0, fontSize: phone ? 22 : 26, color: ds.dark }}>Check what changed</h1>
        <p style={{ fontSize: 15, color: ds.gray, marginTop: 4 }}>Only {changes.length === 1 ? 'this thing' : `these ${changes.length} things`} will change. Everything else stays as it is.</p>
        {error}
        <div style={card}>
          {changes.map((c, i) => (
            <div key={i} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderTop: i ? `1px solid ${ds.border}` : 0 }}>
              <div style={{ flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}>
                <div style={{ fontSize: 13, color: ds.gray }}>{c.title}</div>
                <div style={{ fontSize: 15, color: ds.dark }}>{c.text}</div>
                {c.blocked && <div style={{ fontSize: 14, color: '#9B2C2C', fontWeight: 700 }}>Cannot be made: {c.blocked}</div>}
              </div>
              <Pill tone={c.blocked ? 'warn' : TONES[c.tag]}>{c.blocked ? 'Left out' : c.tag}</Pill>
            </div>))}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
            <button type="button" style={{ ...disabled(btnP, busy || !good), ...wide }} disabled={busy || !good} onClick={update}><CircleCheck size={16} aria-hidden="true" />{busy ? 'Updating… this can take a minute' : 'Update my hotel'}</button>
            <button type="button" style={{ ...btnG, ...wide }} disabled={busy} onClick={() => setChanges(null)}>Back to setup</button>
          </div>
        </div>
        <p style={{ fontSize: 14, color: ds.gray }}>Stock counts are not changed here. Use Count stock for that.</p>
      </div>)
  }

  const heading = (
    <div style={{ marginBottom: 18 }}>
      <button type="button" onClick={onDone} style={{ border: 0, background: 'none', padding: 0, marginBottom: 6, minHeight: 44, fontSize: 15, fontFamily: ds.fontDm, color: ds.tealDark, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}><ChevronLeft size={16} aria-hidden="true" />Back to Home</button>
      <h1 style={{ margin: 0, fontSize: phone ? 22 : 26, color: ds.dark }}>Your hotel setup</h1>
      <div style={{ fontSize: 15, color: ds.gray, marginTop: 4 }}>This is what you have now. Change what you need. Nothing changes until you check it and press Update my hotel.</div>
    </div>)

  const footer = waiting > 0 && (
    <div style={{ ...card, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginTop: 18 }}>
      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
        <b style={{ color: ds.dark }}>{many(waiting, 'change')} waiting</b>
        <div style={{ fontSize: 14, color: ds.gray }}>You can leave and come back; your changes are kept.</div>
      </div>
      <button type="button" style={{ ...btnG, ...wide }} disabled={busy} onClick={discard}>Discard changes</button>
      <button type="button" style={{ ...disabled(btnP, busy), ...wide }} disabled={busy} onClick={check}>Check what changed</button>
    </div>)

  const rowStyle = (on) => ({ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', width: '100%', minHeight: 52, padding: '0 14px', borderRadius: 10, border: 0, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, textAlign: 'left', color: ds.dark, background: on ? ds.mint : 'transparent', fontWeight: on ? 700 : 500 })
  const sectionList = (
    <nav aria-label="Setup sections" style={{ ...card, padding: 8, ...(phone ? {} : { flex: '0 0 320px' }) }}>
      {list.map((s) => (
        <button key={s.key} type="button" aria-current={!phone && current.key === s.key ? 'page' : undefined} style={rowStyle(!phone && current.key === s.key)} onClick={() => pick(s.key)}>
          <Tile icon={ICONS[s.key]} on={!phone && current.key === s.key} />
          <span style={{ flex: 1, minWidth: 0 }}>{s.title}</span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{s.changes > 0 && <Pill tone="warn">{many(s.changes, 'change')}</Pill>}{phone && <ChevronRight size={16} aria-hidden="true" />}</span>
        </button>))}
    </nav>)

  const shared = { plan, jobs, tab, onTab: setTab, onSave: save, onRooms: () => pick('rooms'), onGo: pick, live: true, locked }

  if (phone) {
    if (!current) return <div>{heading}{error}{sectionList}{footer}</div>
    return (
      <div>
        <button type="button" onClick={() => pick(null)} style={{ border: 0, background: 'none', padding: 0, minHeight: 44, fontSize: 15, color: ds.tealDark, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}><ChevronLeft size={16} aria-hidden="true" />All sections</button>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', margin: '4px 0 12px' }}><Tile icon={ICONS[current.key]} /><h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>{current.title}</h1></div>
        {error}
        <Editor key={current.key} {...shared} sectionKey={current.key} phone busy={busy} />
      </div>)
  }

  return (
    <div>
      {heading}
      <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start' }}>
        {sectionList}
        <div style={{ ...card, padding: 0, flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: `1px solid ${ds.border}` }}>
            <h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{current.title}</h2>
            {!editing && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setOpen(current.key); setAddFirst(false); setEditing(true) }}><Pencil size={15} aria-hidden="true" />Edit</button>}
          </div>
          {err && <div style={{ ...errBox, margin: '12px 20px 0' }} role="alert">{err}</div>}
          {editing
            ? <Editor key={current.key} {...shared} sectionKey={current.key} phone={false} busy={busy} addFirst={addFirst} onCancel={() => setEditing(false)} />
            : <>
                <Reading section={current} plan={plan} phone={false} tab={tab} onTab={setTab} live onRooms={() => pick('rooms')} onAdd={() => { setOpen(current.key); setAddFirst(true); setEditing(true) }} />
                {noteFor(current.key, true) && <div style={{ padding: '16px 20px', fontSize: 14, color: ds.gray }}>{noteFor(current.key, true)}</div>}</>}
        </div>
      </div>
      {footer}
    </div>)
}
