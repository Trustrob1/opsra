/**
 * frontend/src/modules/hospitality/EditPlaces.jsx
 * SETUP-EDIT-4: add, rename or remove a branch's stock places, where one is picked during set-up.
 * SETUP-EDIT-5: also the selling places (`actions` says what saves them), and rename only (no add or remove).
 */
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import { addFinishPlace, renameFinishPlace, removeFinishPlace, hospError } from '../../services/hospitality.service'

const icon = { width: 44, height: 44, flex: '0 0 auto', border: 0, background: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }
const field = { ...inp, flex: '1 1 160px', minWidth: 0, minHeight: 44, boxSizing: 'border-box', fontSize: 15 }
const red = '#9B2C2C'

const STOCK = { add: addFinishPlace, rename: renameFinishPlace, remove: removeFinishPlace }

export default function EditPlaces({ propertyId, places, onChanged, actions = STOCK, title = 'Add, rename or remove a place', renameOnly = false }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState(null)       // {id, type: 'rename'|'remove'}
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async (fn, after) => {
    setBusy(true); setErr('')
    try { const r = await fn(); await onChanged(r?.places, r?.added); setMode(null); if (after) after() }
    catch (e) { setErr(hospError(e)) }
    setBusy(false)
  }
  const add = () => (fresh.trim() ? run(() => actions.add(propertyId, fresh.trim()), () => setFresh('')) : setErr('Type the name of the new place.'))
  const rename = () => (name.trim() ? run(() => actions.rename(propertyId, mode.id, name.trim())) : setErr('Type the place’s name.'))
  if (!open) {
    return <button type="button" style={{ ...btnG, minHeight: 44, alignSelf: 'flex-start' }} onClick={() => setOpen(true)}><Pencil size={16} aria-hidden="true" />{title}</button>
  }
  return (
    <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 8 }}>
      {err && <div role="alert" style={{ ...errBox, marginBottom: 0 }}>{err}</div>}
      {places.map((p) => {
        const on = mode?.id === p.id ? mode.type : ''
        return (
          <div key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderBottom: `1px solid ${ds.border}`, paddingBottom: 6 }}>
            {on === 'rename' ? (
              <>
                <input aria-label={`New name for ${p.name}`} style={field} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
                <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44 }} disabled={busy} onClick={rename}>Save name</button>
                <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={() => { setMode(null); setErr('') }}>Cancel</button>
              </>
            ) : on === 'remove' ? (
              <>
                <span style={{ flex: '1 1 160px', fontSize: 14, color: ds.dark }}><b>Remove {p.name}?</b> It will no longer be offered as a place.</span>
                <button type="button" style={{ ...disabled(btnP, busy), background: red, minHeight: 44 }} disabled={busy} onClick={() => run(() => actions.remove(propertyId, p.id))}>Remove {p.name}</button>
                <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={() => { setMode(null); setErr('') }}>Keep it</button>
              </>
            ) : (
              <>
                <span style={{ flex: 1, minWidth: 0, fontSize: 15, color: ds.dark, overflowWrap: 'anywhere' }}>{p.name}</span>
                <button type="button" aria-label={`Rename ${p.name}`} title="Rename" style={{ ...icon, color: ds.tealDark }} onClick={() => { setErr(''); setName(p.name); setMode({ id: p.id, type: 'rename' }) }}><Pencil size={16} aria-hidden="true" /></button>
                {!renameOnly && <button type="button" aria-label={`Remove ${p.name}`} title="Remove" style={{ ...icon, color: red }} onClick={() => { setErr(''); setMode({ id: p.id, type: 'remove' }) }}><Trash2 size={16} aria-hidden="true" /></button>}
              </>
            )}
          </div>)
      })}
      {!renameOnly && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input aria-label="Name of a new place" placeholder="Name of a new place" style={field} maxLength={100} value={fresh} onChange={(e) => setFresh(e.target.value)} />
        <button type="button" style={{ ...disabled(btnG, busy), minHeight: 44 }} disabled={busy} onClick={add}><Plus size={16} aria-hidden="true" />Add place</button>
      </div>}
      <button type="button" style={{ ...btnG, minHeight: 44, justifySelf: 'start' }} disabled={busy} onClick={() => { setOpen(false); setMode(null); setErr('') }}>Done</button>
    </div>
  )
}
