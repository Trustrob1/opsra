/**
 * frontend/src/modules/hospitality/MinibarTab.jsx
 * HOSP-7a, redesigned in MB-UI-1 - Housekeeping > Mini-bar. One list of rooms, the ones needing work first. Cleaners and front desk
 * restock a room (the drinks leave the bar's stock) and count it with - and + (what is missing goes on the checked-in guest's bill).
 * Managers set the item list in a side panel and clear losses they have followed up.
 */
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { List, Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, btnP, btnG, disabled, naira, errBox } from '../inventory/stockUi'
import {
  getMinibar, getMinibarRooms, getMinibarUnbilled, restockMinibar, checkMinibar, followUpMinibar, hospError, toNaira, niceDay,
} from '../../services/hospitality.service'
import { QuietTabs } from './toolbarUi'
import { bar, HAIR } from './toolbarStyles'
import { Dialog } from './BookingScreenParts'
import MinibarItems from './MinibarItems'
import { MB_FILTERS, countCharge, groupRooms, searchRooms, shortItems, stockPlan, stockState } from './hkLogic'

const money = (k) => naira(toNaira(k))
const when = (v) => { const t = new Date(v); return v && !Number.isNaN(t.getTime()) ? t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Never' }
const rowBtn = { ...btnG, minHeight: 40 }
const GRID = { display: 'grid', gridTemplateColumns: 'minmax(80px, 130px) 1.2fr 2fr 1fr minmax(170px, auto)', gap: 14, alignItems: 'center', padding: '0 16px' }
const CHIP = { empty: ['Not stocked', '#3B4254', '#EEF0F4'], short: ['Needs restock', '#7A5300', '#FFF1D6'], full: ['Full', '#136B3A', '#E3F4EA'] }

function State({ room }) {
  const [text, fg, bg] = CHIP[stockState(room)]
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <span style={{ background: bg, color: fg, borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>
      {stockState(room) === 'short' && <b style={{ color: '#7A5300' }}>{shortItems(room).join(', ')} short</b>}
    </span>)
}

/** Counting a room: tap - for each one that is gone, and see the charge before saving. */
function CountPanel({ room, prices, busy, onSave, onCancel }) {
  const [vals, setVals] = useState({})
  const items = room.items.filter((i) => i.qty !== null && i.qty !== undefined)
  const charge = countCharge(room, vals, prices)
  const step = (i, by) => setVals((v) => ({ ...v, [i.product_id]: Math.min(i.qty, Math.max(0, (v[i.product_id] ?? i.qty) + by)) }))
  const round = { ...btnG, width: 44, height: 44, padding: 0, justifyContent: 'center', fontSize: 20 }
  return (
    <div style={{ display: 'grid', gap: 10, maxWidth: 440 }}>
      <div style={{ color: ds.gray, fontSize: 13.5 }}>Tap − for each one that is gone.</div>
      {items.map((i) => {
        const now = vals[i.product_id] ?? i.qty
        return (
          <div key={i.product_id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ flex: 1, minWidth: 0, color: ds.dark, fontWeight: 600 }}>{i.label} <span style={{ color: ds.gray, fontWeight: 400 }}>of {i.qty}</span>{now < i.qty && <b style={{ color: '#7A5300' }}> · {i.qty - now} used</b>}</span>
            <button type="button" aria-label={`One fewer ${i.label}`} style={disabled(round, now <= 0)} disabled={now <= 0} onClick={() => step(i, -1)}>−</button>
            <output aria-label={`${i.label} left`} style={{ width: 28, textAlign: 'center', fontSize: 16, fontWeight: 800, color: ds.dark }}>{now}</output>
            <button type="button" aria-label={`One more ${i.label}`} style={disabled(round, now >= i.qty)} disabled={now >= i.qty} onClick={() => step(i, 1)}>+</button>
          </div>)
      })}
      <div role="status" style={{ fontSize: 14, color: ds.dark }}>
        {!charge ? 'Nothing used so far.' : room.guest_name
          ? <>The guest will be charged <b style={{ color: '#9B1C1C' }}>{money(charge)}</b> on their bill.</>
          : <>No guest is checked in, so <b style={{ color: '#9B1C1C' }}>{money(charge)}</b> will be saved as not billed.</>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={disabled({ ...btnP, minHeight: 44 }, busy)} disabled={busy} onClick={() => onSave(items.map((i) => ({ product_id: i.product_id, present: vals[i.product_id] ?? i.qty })))}>{busy ? 'Saving…' : 'Save count'}</button>
        <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={onCancel}>Cancel</button>
      </div>
    </div>)
}

export function MinibarTab({ property, canManage, toolSlot }) {
  const phone = useIsMobile(900)
  const [setup, setSetup] = useState(null)
  const [rooms, setRooms] = useState(null)
  const [unbilled, setUnbilled] = useState([])
  const [allLost, setAllLost] = useState(false)
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [floor, setFloor] = useState('')
  const [openId, setOpenId] = useState('')
  const [busyId, setBusyId] = useState('')
  const [panel, setPanel] = useState(false)
  const [asking, setAsking] = useState(false)
  const [progress, setProgress] = useState('')

  const load = useCallback(() => {
    getMinibar(property.id).then(setSetup).catch((e) => setErr(hospError(e)))
    getMinibarRooms(property.id).then(setRooms).catch((e) => setErr(hospError(e)))
    if (canManage) getMinibarUnbilled(property.id).then(setUnbilled).catch(() => setUnbilled([]))
  }, [property.id, canManage])
  useEffect(() => { load() }, [load])

  if (!setup || !rooms) return <div style={{ padding: 18, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading…'}</div>

  const floors = [...new Set(rooms.map((r) => r.floor).filter(Boolean))].sort()
  const pickedFloor = floors.includes(floor) ? floor : ''
  const here = rooms.filter((r) => !pickedFloor || r.floor === pickedFloor)
  const shown = searchRooms(here.filter(MB_FILTERS.find((f) => f[0] === filter)[2]), q)
  const groups = groupRooms(shown)
  const plan = stockPlan(here, setup.items)
  const prices = Object.fromEntries(setup.items.map((i) => [i.product_id, i.price_kobo]))
  const hasItems = setup.items.length > 0

  const act = async (id, fn, done) => {
    setBusyId(id); setErr(''); setNote('')
    try { const r = await fn(); done?.(r); load() } catch (e) { setErr(hospError(e)) } finally { setBusyId('') }
  }
  const restock = (room) => act(room.unit_id, () => restockMinibar(room.unit_id),
    (r) => setNote(r.added.length ? `Room ${r.number} restocked: ${r.added.map((a) => `${a.quantity} × ${a.label}`).join(', ')}.` : r.message))
  const save = (room, counts) => act(room.unit_id, () => checkMinibar(room.unit_id, counts), (r) => {
    setNote(`Room ${room.number}: ${r.message}${r.total_kobo ? ` (${money(r.total_kobo)}: ${r.lines.map((l) => `${l.quantity} × ${l.label}`).join(', ')})` : ''}`); setOpenId('')
  })
  const followUp = (u) => act(u.id, () => followUpMinibar(u.id), () => setUnbilled((list) => list.filter((x) => x.id !== u.id)))
  const stockAll = async () => {
    setErr(''); setNote('')
    let done = 0
    try {
      for (const room of plan.fill) { setProgress(`Stocking ${done + 1} of ${plan.fill.length}…`); await restockMinibar(room.unit_id); done += 1 }
      setNote(`${done} room${done === 1 ? '' : 's'} stocked.`)
    } catch (e) { setErr(`Stopped after ${done} of ${plan.fill.length} rooms. ${hospError(e)}`) } finally { setProgress(''); setAsking(false); load() }
  }

  const actions = (room) => {
    const busy = busyId === room.unit_id
    const state = stockState(room)
    if (openId === room.unit_id) return <button type="button" style={rowBtn} onClick={() => setOpenId('')}>Close count</button>
    return (<>
      {room.stocked && <button type="button" style={rowBtn} aria-label={`Count room ${room.number}`} onClick={() => { setOpenId(room.unit_id); setNote('') }}>Count</button>}
      {state !== 'full' && hasItems && <button type="button" aria-label={`${room.stocked ? 'Restock' : 'Stock'} room ${room.number}`} style={disabled({ ...rowBtn, ...(state === 'short' ? { color: ds.teal, borderColor: ds.teal } : {}) }, busy)} disabled={busy} onClick={() => restock(room)}>{room.stocked ? 'Restock' : phone ? 'Stock' : 'Stock room'}</button>}
    </>)
  }
  const countPanel = (room) => <CountPanel key={`${room.unit_id}-${room.last_checked}`} room={room} prices={prices} busy={busyId === room.unit_id} onSave={(c) => save(room, c)} onCancel={() => setOpenId('')} />
  const counting = rooms.find((r) => r.unit_id === openId)
  const groupHead = (title, n) => <div style={{ padding: '8px 16px', background: '#FAFBFC', borderBottom: `1px solid ${HAIR}`, fontSize: 12, fontWeight: 700, color: ds.gray, textTransform: 'uppercase', letterSpacing: '.04em' }}>{title} · {n}</div>

  const tools = (
    <>
      <label style={{ position: 'relative', flex: '1 1 160px', minWidth: 0, display: 'block' }}>
        <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: 13, color: ds.gray }} />
        <input aria-label="Search room or guest" placeholder="Search room or guest" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...inp, width: '100%', minHeight: 42, boxSizing: 'border-box', paddingLeft: 36 }} />
      </label>
      {canManage && (phone
        ? <button type="button" aria-label="Mini-bar items" title="Mini-bar items" style={{ ...btnG, width: 44, height: 42, padding: 0, justifyContent: 'center' }} onClick={() => setPanel(true)}><List size={18} aria-hidden="true" /></button>
        : <button type="button" style={{ ...btnG, minHeight: 42 }} onClick={() => setPanel(true)}>Mini-bar items</button>)}
    </>)

  return (
    <div style={{ fontFamily: ds.fontDm }}>
      {toolSlot && createPortal(tools, toolSlot)}
      <div style={bar(phone)}>
        <QuietTabs label="Show rooms" phone={phone} items={MB_FILTERS.map(([k, v, test]) => [k, v, here.filter(test).length])} value={filter} onChange={(k) => { setFilter(k); setOpenId('') }} />
        {floors.length > 1 && (
          <select aria-label="Floor" value={pickedFloor} onChange={(e) => setFloor(e.target.value)} style={{ minHeight: 36, borderRadius: 9, border: `1px solid ${ds.border}`, padding: '0 8px', background: '#fff', color: ds.dark, fontSize: 13.5, fontWeight: 700, fontFamily: ds.fontDm }}>
            <option value="">All floors</option>{floors.map((f) => <option key={f} value={f}>{f}</option>)}</select>)}
        {hasItems && plan.todo.length > 1 && <button type="button" style={disabled({ ...btnP, minHeight: phone ? 44 : 36, ...(phone ? { flex: '1 1 100%', justifyContent: 'center' } : {}) }, !setup.bar_set)} disabled={!setup.bar_set} onClick={() => setAsking(true)}>Stock {plan.todo.length} rooms</button>}
      </div>

      {canManage && unbilled.length > 0 && (
        <div style={{ background: '#FFF7E6', borderBottom: `1px solid ${ds.border}`, padding: '6px 16px' }}>
          {(allLost ? unbilled : unbilled.slice(0, 2)).map((u, n) => (
            <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13.5, color: ds.dark, padding: '4px 0' }}>
              {n === 0 && <b style={{ color: '#7A5300' }}>Missing after check-out, not billed</b>}
              <span>Room {u.room} · {u.lines.map((l) => `${l.quantity} ${l.label}`).join(', ')} · {niceDay(u.checked_at)}</span>
              <b style={{ color: '#9B1C1C' }}>{money(u.total_kobo)}</b>
              <button type="button" style={disabled({ ...btnG, minHeight: 34, marginLeft: 'auto', fontSize: 13 }, busyId === u.id)} disabled={busyId === u.id} onClick={() => followUp(u)}>Mark as followed up</button>
            </div>))}
          {unbilled.length > 2 && <button type="button" onClick={() => setAllLost((v) => !v)} style={{ border: 0, background: 'none', color: ds.teal, fontWeight: 700, fontSize: 13, cursor: 'pointer', minHeight: 30, padding: 0 }}>{allLost ? 'Show fewer' : `Show all ${unbilled.length}`}</button>}
        </div>)}

      {err && <div style={{ padding: '10px 14px 0' }}><div style={errBox} role="alert">{err}</div></div>}
      {note && <div role="status" style={{ padding: '10px 16px', borderBottom: `1px solid ${ds.border}`, background: '#E8F6EE', color: '#136B3A', fontSize: 14, fontWeight: 600 }}>{note}</div>}

      {!hasItems ? <div style={{ padding: 18, color: ds.gray }}>{canManage ? 'Choose what every room should hold under Mini-bar items, then rooms can be stocked.' : 'The mini-bar list has not been set up yet. Ask a manager.'}</div>
        : shown.length === 0 ? <div style={{ padding: 18, color: ds.gray }}>No rooms match.</div>
          : (
            <div>
              {!phone && <div style={{ ...GRID, height: 38, borderBottom: `1px solid ${ds.border}`, fontSize: 12, fontWeight: 700, color: ds.gray }}><span>Room</span><span>Guest</span><span>Mini-bar</span><span>Last counted</span><span /></div>}
              {groups.map(([key, title, list]) => (
                <section key={key} aria-label={title}>
                  {groupHead(title, list.length)}
                  {list.map((r) => {
                    const open = openId === r.unit_id
                    if (phone) return (
                      <div key={r.unit_id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderBottom: `1px solid ${HAIR}` }}>
                        <b style={{ minWidth: 38, maxWidth: 90, color: ds.dark, overflowWrap: 'anywhere' }}>{r.number}</b>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: r.guest_name ? ds.dark : '#98A2B3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.guest_name || 'No guest'}</span>
                          <span style={{ fontSize: 12.5, color: stockState(r) === 'short' ? '#7A5300' : ds.gray, fontWeight: stockState(r) === 'short' ? 700 : 400 }}>{stockState(r) === 'short' ? `${shortItems(r).join(', ')} short` : CHIP[stockState(r)][0]}</span>
                        </span>
                        <span style={{ display: 'flex', gap: 6, flex: 'none' }}>{actions(r)}</span>
                      </div>)
                    return (
                      <div key={r.unit_id} style={{ borderBottom: `1px solid ${HAIR}`, background: open ? '#F5F8FE' : '#fff' }}>
                        <div style={{ ...GRID, minHeight: 52, fontSize: 14, color: ds.dark }}>
                          <b style={{ fontSize: 15 }}>{r.number}</b>
                          <span style={{ color: r.guest_name ? ds.dark : '#98A2B3' }}>{r.guest_name || '—'}</span>
                          <State room={r} />
                          <span style={{ color: ds.gray, fontSize: 13 }}>{when(r.last_checked)}</span>
                          <span style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>{actions(r)}</span>
                        </div>
                        {open && <div style={{ padding: '4px 16px 16px 160px' }}>{countPanel(r)}</div>}
                      </div>)
                  })}
                </section>))}
            </div>)}

      {phone && counting && <Dialog title={`Count room ${counting.number}`} subtitle={counting.guest_name || 'No guest checked in'} phone onClose={() => setOpenId('')}>{countPanel(counting)}</Dialog>}
      {panel && <MinibarItems property={property} setup={setup} phone={phone} onChanged={load} onClose={() => setPanel(false)} />}
      {asking && (
        <Dialog title={`Stock ${plan.todo.length} rooms?`} subtitle={`This takes drinks out of ${setup.bar_name || 'the drinks stock'}.`} phone={phone} width={480} onClose={() => !progress && setAsking(false)}>
          {plan.lines.map((l) => (
            <div key={l.product_id} style={{ display: 'flex', gap: 10, padding: '9px 0', borderBottom: `1px solid ${HAIR}`, fontSize: 14, color: ds.dark }}>
              <b style={{ flex: 1 }}>{l.label}</b><span style={{ color: ds.gray }}>{l.needed} needed</span>
              <span style={{ minWidth: 100, textAlign: 'right', fontWeight: 700, color: l.short ? '#7A5300' : ds.dark }}>{l.in_bar} in stock</span>
            </div>))}
          {plan.fill.length < plan.todo.length && <div style={{ background: '#FFF7E6', color: '#7A5300', borderRadius: 10, padding: '10px 12px', fontSize: 13.5, fontWeight: 600, marginTop: 10 }}>
            {plan.fill.length ? `There is enough to fill ${plan.fill.length} room${plan.fill.length === 1 ? '' : 's'} completely. Rooms with guests are filled first.` : `There is not enough to fill any room completely. Restock ${setup.bar_name || 'the drinks stock'} first.`}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14, flexWrap: 'wrap' }}>
            <button type="button" style={disabled({ ...btnG, minHeight: 44 }, Boolean(progress))} disabled={Boolean(progress)} onClick={() => setAsking(false)}>Cancel</button>
            <button type="button" style={disabled({ ...btnP, minHeight: 44 }, Boolean(progress) || !plan.fill.length)} disabled={Boolean(progress) || !plan.fill.length} onClick={stockAll}>{progress || `Stock ${plan.fill.length} room${plan.fill.length === 1 ? '' : 's'}`}</button>
          </div>
        </Dialog>)}
    </div>
  )
}
