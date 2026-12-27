/**
 * frontend/src/modules/hospitality/OpeningGuests.jsx
 * HOTEL-OPENING-1: the owner lists who is staying now, once, after Opsra approves the hotel. Money paid and deposits held
 * before Opsra are opening balances: they count on the guest's bill, never in today's sales or cash.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import { addOpeningGuests, closeOpening, removeOpeningGuest, hospError, toNaira } from '../../services/hospitality.service'
import { commas, owes, problem, used, toGuest } from './openingLogic'

const money = (k) => nairaShort(toNaira(k))
const shortDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
let nextKey = 1
const blank = () => ({ key: nextKey++, name: '', unit_id: '', arrived: '', leaves: '', rate: '', paid: '', deposit: '' })

export default function OpeningGuests({ data, phone, onData, onDone }) {
  const [branchId, setBranchId] = useState(data.branches[0]?.id || '')
  const [lists, setLists] = useState({})          // branch id -> typed lines, kept while switching branches
  const [errs, setErrs] = useState({})            // line key -> why it was not saved
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState('')

  const branch = data.branches.find((b) => b.id === branchId) || data.branches[0]
  if (!branch) return <div style={card}>Add your rooms first, then come back to this list.</div>
  const rows = lists[branch.id] || [blank()]
  if (!lists[branch.id]) setLists((x) => ({ ...x, [branch.id]: rows }))
  const setRows = (next) => setLists((x) => ({ ...x, [branch.id]: next }))
  const set = (key, patch) => { setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r))); setErrs((x) => ({ ...x, [key]: '' })); setSaved('') }
  const chooseRoom = (row, id) => {
    const room = branch.rooms.find((u) => u.id === id)
    set(row.key, { unit_id: id, rate: room?.rate_kobo ? commas(String(toNaira(room.rate_kobo))) : row.rate })
  }
  const filled = rows.filter(used)

  const save = async () => {
    const found = {}
    filled.forEach((r) => { const why = problem(r, branch.today); if (why) found[r.key] = why })
    setErrs(found); setErr(''); setSaved('')
    if (Object.keys(found).length) return
    setBusy(true)
    try {
      const out = await addOpeningGuests({ property_id: branch.id, guests: filled.map(toGuest) })
      const left = out.failed.map((x) => filled[x.index])
      setRows(left.length ? left : [blank()])
      setErrs(Object.fromEntries(out.failed.map((x) => [filled[x.index].key, x.why])))
      if (out.added) setSaved(`${out.added} guest${out.added === 1 ? '' : 's'} checked in.`)
      onData(out)
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const remove = async (g) => {
    if (!window.confirm(`Remove ${g.guest_name} from room ${g.room}? The booking and its opening balances are deleted.`)) return
    setBusy(true); setErr(''); setSaved('')
    try { onData(await removeOpeningGuest(g.reservation_id)) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const finish = async () => {
    if (filled.length && !window.confirm('The lines you typed are not checked in yet. Leave them?')) return
    setBusy(true); setErr('')
    try { await closeOpening(); onDone() } catch (e) { setErr(hospError(e)); setBusy(false) }
  }

  const anyAdded = data.branches.some((b) => b.added.length)
  const field = (row, id, text, extra) => (
    <div style={{ minWidth: 0 }}>
      <label style={phone ? lab : { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }} htmlFor={`${id}-${row.key}`}>{text}</label>
      {extra}
    </div>)
  const text = (row, id, label_, props) => field(row, id, label_, <input id={`${id}-${row.key}`} style={inp} value={row[id]} {...props} />)
  const amount = (row, id, label_) => text(row, id, label_, { inputMode: 'numeric', placeholder: '0', onChange: (e) => set(row.key, { [id]: commas(e.target.value) }) })
  const room = (row) => {
    const takenHere = new Set(rows.filter((r) => r.key !== row.key).map((r) => r.unit_id))
    return field(row, 'unit_id', 'Room', (
      <select id={`unit_id-${row.key}`} style={inp} value={row.unit_id} onChange={(e) => chooseRoom(row, e.target.value)}>
        <option value="">Choose…</option>
        {branch.rooms.filter((u) => !takenHere.has(u.id)).map((u) => <option key={u.id} value={u.id}>{u.number}{u.type ? ` · ${u.type}` : ''}</option>)}
      </select>))
  }
  const name = (row) => text(row, 'name', 'Guest name', { maxLength: 120, onChange: (e) => set(row.key, { name: e.target.value }) })
  const arrived = (row) => text(row, 'arrived', 'Arrived', { type: 'date', max: branch.today, onChange: (e) => set(row.key, { arrived: e.target.value }) })
  const leaves = (row) => field(row, 'leaves', 'Leaves', (
    <>
      <input id={`leaves-${row.key}`} style={inp} type="date" min={branch.today} value={row.leaves} onChange={(e) => set(row.key, { leaves: e.target.value })} />
      {!row.leaves && <div style={{ fontSize: 12, color: ds.gray }}>Not known</div>}
    </>))
  const due = (row) => {
    const k = row.arrived && row.rate ? owes(row, branch.today) : null
    return (
      <div style={{ minWidth: 0, fontSize: 15, fontWeight: 700, color: k > 0 ? '#9B1C1C' : ds.dark, whiteSpace: phone ? 'normal' : 'nowrap' }}>
        {phone && <div style={lab}>{k < 0 ? 'Paid ahead' : 'Owes'}</div>}
        {k === null ? '—' : k < 0 ? <>{money(-k)}{!phone && <div style={{ fontSize: 12, fontWeight: 500, color: ds.gray }}>paid ahead</div>}</> : money(k)}
      </div>)
  }
  const drop = (row) => rows.length > 1 && (
    <button type="button" style={{ ...btnG, minHeight: 40, padding: '0 10px' }} aria-label={`Remove line ${row.name || ''}`} onClick={() => setRows(rows.filter((r) => r.key !== row.key))}>✕</button>)
  const why = (row) => errs[row.key] && <div role="alert" style={{ color: '#9B1C1C', fontSize: 13.5 }}>{errs[row.key]}</div>
  const cols = { display: 'grid', gridTemplateColumns: 'minmax(130px,1.6fr) minmax(90px,1fr) 138px 138px 96px 108px 96px 96px 40px', columnGap: 8, alignItems: 'start' }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <h2 style={{ margin: 0, fontSize: phone ? 22 : 26, color: ds.dark }}>Guests already staying</h2>
      {!anyAdded && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 12, padding: '12px 14px', fontSize: 15, fontWeight: 600 }}>
        Opsra has approved your hotel. Add the guests who are staying right now, or skip.</div>}
      {data.branches.length > 1 && (
        <div role="tablist" aria-label="Branch" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {data.branches.map((b) => (
            <button key={b.id} type="button" role="tab" aria-selected={b.id === branch.id} onClick={() => { setBranchId(b.id); setSaved(''); setErr('') }}
              style={{ ...btnG, minHeight: 44, ...(b.id === branch.id ? { background: ds.mint, borderColor: ds.teal, fontWeight: 800 } : {}) }}>{b.name}</button>))}
        </div>)}
      {err && <div style={errBox} role="alert">{err}</div>}
      {saved && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 10, padding: '10px 14px', fontWeight: 700 }}>{saved}</div>}

      {branch.added.length > 0 && (
        <div style={{ ...card, display: 'grid', gap: 2 }}>
          <div style={{ ...lab, marginBottom: 4 }}>Already checked in from this list</div>
          {branch.added.map((g) => (
            <div key={g.reservation_id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', minHeight: 48, borderTop: `1px solid ${ds.border}` }}>
              <div style={{ minWidth: 0 }}>
                <b>{g.guest_name}</b> · room {g.room}
                <div style={{ fontSize: 13, color: ds.gray }}>{shortDay(g.arrived)} to {g.leaves ? shortDay(g.leaves) : 'not known'} · {g.owes_kobo < 0 ? `paid ahead ${money(-g.owes_kobo)}` : `owes ${money(g.owes_kobo)}`}{g.deposit_kobo ? ` · deposit ${money(g.deposit_kobo)}` : ''}</div>
              </div>
              <button type="button" style={{ ...btnG, minHeight: 40 }} disabled={busy} onClick={() => remove(g)}>Remove</button>
            </div>))}
        </div>)}

      {phone ? rows.map((row) => (
        <div key={row.key} style={{ ...card, display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'end' }}><div style={{ flex: 1, minWidth: 0 }}>{name(row)}</div>{drop(row)}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10 }}>
            {room(row)}{amount(row, 'rate', 'Per night (₦)')}{arrived(row)}{leaves(row)}{amount(row, 'paid', 'Paid before Opsra (₦)')}{due(row)}{amount(row, 'deposit', 'Deposit held (₦)')}
          </div>
          {why(row)}
        </div>)) : (
        <div style={{ ...card, overflowX: 'auto' }}>
          <div style={{ minWidth: 960, display: 'grid', gap: 8 }}>
            <div style={{ ...cols, fontSize: 12, fontWeight: 700, color: ds.gray }}>
              {['Guest name', 'Room', 'Arrived', 'Leaves', 'Per night (₦)', 'Paid before Opsra (₦)', 'Owes', 'Deposit held (₦)', ''].map((h, i) => <span key={i}>{h}</span>)}
            </div>
            {rows.map((row) => (
              <div key={row.key} style={{ display: 'grid', gap: 4, borderTop: `1px solid ${ds.border}`, paddingTop: 8 }}>
                <div style={cols}>{name(row)}{room(row)}{arrived(row)}{leaves(row)}{amount(row, 'rate', 'Per night (₦)')}{amount(row, 'paid', 'Paid before Opsra (₦)')}{due(row)}{amount(row, 'deposit', 'Deposit held (₦)')}<div>{drop(row)}</div></div>
                {why(row)}
              </div>))}
          </div>
        </div>)}

      <div><button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => setRows([...rows, blank()])}>+ Add a guest</button></div>
      <div style={{ background: '#FFF8EC', borderRadius: 12, padding: '12px 14px', fontSize: 14, color: '#6B4A00' }}>
        “Paid before Opsra” and “Deposit held” are saved as opening balances. They are not counted in today’s sales or cash. Leave the leaving date as “Not known” for a long stay.
      </div>
      <div style={{ display: 'flex', gap: 10, flexDirection: phone ? 'column' : 'row' }}>
        <button type="button" style={disabled({ ...btnP, minHeight: 52 }, busy || !filled.length)} disabled={busy || !filled.length} onClick={save}>
          {busy ? 'Saving…' : `Check in ${filled.length || ''} guest${filled.length === 1 ? '' : 's'}`.replace('  ', ' ')}</button>
        <button type="button" style={{ ...btnG, minHeight: 52 }} disabled={busy} onClick={finish}>{anyAdded ? 'Done' : 'Skip for now'}</button>
      </div>
    </div>
  )
}
