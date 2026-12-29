/**
 * frontend/src/modules/hospitality/RoomSupplies.jsx
 * HOTEL-SETUP-GAPS-1: "Set supplies" from Finish setting up: where they are kept, and what one room clean uses.
 */
import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { ds } from '../../utils/ds'
import Loading from '../../components/Loading'
import { inp, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import { getFinishSupplies, saveFinishSupplies, renameFinishItem, deleteFinishItem, hospError } from '../../services/hospitality.service'
import FinishWindow from './FinishWindow'
import EditPlaces from './EditPlaces'   // SETUP-EDIT-4
import EditOpeningItem, { EditIcon } from './EditOpeningItem'   // SETUP-EDIT-5
import { supplyRows, supplySummary, whole } from './finishLogic'

const link = { border: 0, background: 'none', padding: 0, minHeight: 44, cursor: 'pointer', color: ds.tealDark, fontWeight: 700, fontSize: 14, fontFamily: ds.fontDm }
const cell = { ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box', textAlign: 'center', fontSize: 15 }

function Step({ n, children }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
      <span style={{ width: 26, height: 26, borderRadius: 999, background: ds.teal, color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, flex: '0 0 auto' }}>{n}</span>
      <h3 style={{ margin: 0, fontSize: 16, color: ds.dark }}>{children}</h3>
    </div>)
}

const startPlace = (b) => b.location_id || b.locations.find((l) => /linen/i.test(l.name))?.id || b.locations[0]?.id || ''

export default function RoomSupplies({ start, phone, onClose }) {
  const [branches, setBranches] = useState(null)
  const [id, setId] = useState(start)
  const [place, setPlace] = useState('')
  const [rows, setRows] = useState([])
  const [also, setAlso] = useState([])
  const [editing, setEditing] = useState('')          // the item whose pencil is open
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const open = (list, pid) => {
    const b = list.find((x) => x.id === pid) || list.find((x) => !x.done) || list[0]
    setBranches(list); setId(b.id); setPlace(startPlace(b)); setRows(supplyRows(b)); setAlso([])
  }
  useEffect(() => {
    getFinishSupplies().then((r) => (r.branches.length ? open(r.branches, start) : onClose())).catch((e) => setErr(hospError(e)))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const branch = branches?.find((b) => b.id === id)
  // SETUP-EDIT-4: the places changed; keep what has been typed below, only refresh the dropdown (a new place is picked)
  const placesChanged = async (places, added) => {
    const next = (await getFinishSupplies()).branches   // a shared place changes for the other branches too
    setBranches(next)
    setPlace((now) => added || (places.some((l) => l.id === now) ? now : startPlace({ locations: places })))
  }
  const others = (branches || []).filter((b) => b.id !== id && !b.done)
  const set = (key, changes) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...changes } : r)))
  const summary = supplySummary(rows)
  // SETUP-EDIT-5: an item was renamed or deleted; the numbers typed on the other lines stay
  const itemChanged = async () => {
    const next = (await getFinishSupplies()).branches
    const names = new Map((next.find((b) => b.id === id)?.items || []).map((i) => [String(i.product_id), i.label]))
    setBranches(next)
    setRows((all) => all.filter((r) => !r.product_id || names.has(String(r.product_id))).map((r) => (r.product_id ? { ...r, name: names.get(String(r.product_id)) } : r)))
  }

  const send = async (body) => {
    setBusy(true); setErr('')
    try {
      await saveFinishSupplies({ property_id: id, also, ...body })
      const next = (await getFinishSupplies()).branches
      const left = next.find((b) => !b.done)
      if (!left) return onClose()
      open(next, left.id)
    } catch (e) { setErr(hospError(e)) }
    setBusy(false)
  }
  const save = () => {
    const used = rows.filter((r) => r.on)
    if (!used.length) return setErr('Tick at least one item, or choose “We do not track room supplies”.')
    const nameless = used.find((r) => !r.name.trim())
    if (nameless) return setErr('Give each new item a name.')
    const empty = used.find((r) => !whole(r.per))
    if (empty) return setErr(`${empty.name}: type how many one room uses.`)
    const bad = used.find((r) => r.have.trim() && whole(r.have) === null)
    if (bad) return setErr(`${bad.name}: write how many you have as a whole number.`)
    return send({ location_id: place, lines: used.map((r) => ({ product_id: r.product_id, name: r.product_id ? '' : r.name.trim(), per: r.per, have: r.counted ? '' : r.have })) })
  }

  const columns = '1fr 120px 120px'
  return (
    <FinishWindow title="What one room clean uses" sub={branches?.length > 1 ? branch?.name : ''} phone={phone} onClose={onClose}>
      {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
      {!branch ? (!err && <Loading icon="hotel" text="Opening…" />) : (
        <>
          <p style={{ margin: 0, fontSize: 14, color: ds.gray, lineHeight: 1.45 }}>Opsra takes these out of stock each time a room is cleaned. List only things that get used up. Leave out towels and sheets, because they come back from the wash.</p>
          {branches.length > 1 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {branches.map((b) => <button key={b.id} type="button" aria-pressed={b.id === id} disabled={busy} onClick={() => { setErr(''); open(branches, b.id) }}
                style={{ ...(b.id === id ? btnP : btnG), minHeight: 44 }}>{b.name}</button>)}
            </div>)}
          <Step n={1}>Where are they kept?</Step>
          <select aria-label="Where are they kept?" style={{ ...inp, minHeight: 44, width: '100%', fontSize: 15 }} value={place} onChange={(e) => setPlace(e.target.value)}>
            {branch.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <EditPlaces key={branch.id} propertyId={branch.id} places={branch.locations} onChanged={placesChanged} />
          <Step n={2}>What goes into one room?</Step>
          <div>
            {!phone && (
              <div aria-hidden="true" style={{ display: 'grid', gridTemplateColumns: columns, gap: 12, fontSize: 13, fontWeight: 700, color: ds.gray, paddingBottom: 6 }}>
                <span>Item</span><span style={{ textAlign: 'center' }}>In one room</span><span style={{ textAlign: 'center' }}>You have now</span>
              </div>)}
            {rows.map((r) => {
              const own = !r.product_id && r.custom
              const head = (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, minWidth: 0 }}>
                  <input type="checkbox" aria-label={`Use ${r.name || 'this item'}`} checked={r.on} onChange={(e) => set(r.key, { on: e.target.checked })} style={{ width: 20, height: 20, flex: '0 0 auto' }} />
                  {own
                    ? <input aria-label="Item name" placeholder="Item name" style={{ ...cell, textAlign: 'left' }} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} />
                    : <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontSize: 15, color: ds.dark }}>{r.name}</b>{r.product_id && <div style={{ fontSize: 13, color: ds.gray }}>From your list</div>}</div>}
                  {r.product_id && <EditIcon name={r.name} onClick={() => setEditing(editing === r.key ? '' : r.key)} />}
                </div>)
              const panel = editing === r.key && <EditOpeningItem item={r} rename={renameFinishItem} remove={deleteFinishItem} onData={itemChanged} onClose={() => setEditing('')} />
              if (!r.on) return <div key={r.key} style={{ borderTop: `1px solid ${ds.border}`, padding: '6px 0' }}>{head}{panel}</div>
              const per = <input aria-label={`${r.name}: used in one room`} inputMode="numeric" placeholder="Type number" style={cell} value={r.per} onChange={(e) => set(r.key, { per: e.target.value })} />
              const have = r.counted
                ? <input aria-label={`${r.name}: how many you have now`} readOnly style={{ ...cell, background: '#F7F8FA', color: ds.gray }} value={r.counted} />
                : <input aria-label={`${r.name}: how many you have now`} inputMode="numeric" placeholder="Type number" style={cell} value={r.have} onChange={(e) => set(r.key, { have: e.target.value })} />
              const word = { fontSize: 13, color: ds.gray, display: 'flex', flexDirection: 'column', gap: 4 }
              return phone ? (
                <div key={r.key} style={{ borderTop: `1px solid ${ds.border}`, padding: '6px 0 10px' }}>
                  {head}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 4 }}><label style={word}>In one room{per}</label><label style={word}>You have now{have}</label></div>
                  {panel}
                </div>
              ) : (
                <div key={r.key} style={{ borderTop: `1px solid ${ds.border}`, padding: '6px 0' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: columns, gap: 12, alignItems: 'center' }}>{head}{per}{have}</div>
                  {panel}
                </div>)
            })}
          </div>
          <button type="button" style={{ ...btnG, minHeight: 44, alignSelf: 'flex-start' }} onClick={() => setRows((all) => [...all, { key: `new-${all.length}`, product_id: '', name: '', on: true, per: '', have: '', counted: 0, custom: true }])}>
            <Plus size={16} aria-hidden="true" />Add another item</button>
          {summary && <div role="status" style={{ background: ds.mint, borderRadius: 10, padding: '12px 14px', fontSize: 14, lineHeight: 1.45, color: ds.dark }}>{summary}</div>}
          {others.map((b) => (
            <label key={b.id} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, fontSize: 15, color: ds.dark, cursor: 'pointer' }}>
              <input type="checkbox" checked={also.includes(b.id)} onChange={(e) => setAlso((a) => (e.target.checked ? [...a, b.id] : a.filter((x) => x !== b.id)))} style={{ width: 20, height: 20 }} />
              Use the same list for {b.name}</label>))}
          <div style={{ display: 'flex', flexDirection: phone ? 'column' : 'row-reverse', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <button type="button" style={{ ...disabled(btnP, busy), minHeight: phone ? 52 : 44, width: phone ? '100%' : 'auto', justifyContent: 'center' }} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save room supplies'}</button>
            <button type="button" style={link} disabled={busy} onClick={() => send({ none: true })}>We do not track room supplies</button>
          </div>
        </>)}
    </FinishWindow>
  )
}
