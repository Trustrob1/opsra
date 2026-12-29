/**
 * frontend/src/modules/hospitality/EditOpeningItem.jsx
 * SETUP-EDIT-3: the pencil on a line of the stock set-up screens, and what it opens - correct the name, or delete the item.
 */
import { useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, lab, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import { renameOpeningItem, deleteOpeningItem, hospError } from '../../services/hospitality.service'

export function EditIcon({ name, onClick }) {
  return (
    <button type="button" aria-label={`Edit ${name}`} title="Edit or delete" onClick={onClick}
      style={{ width: 44, height: 44, flex: '0 0 auto', border: 0, background: 'none', cursor: 'pointer', color: ds.tealDark, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <Pencil size={16} aria-hidden="true" />
    </button>)
}

const DELETE_NOTE = 'It leaves your lists and menu at every branch, and its count is removed. Its history is kept.'

export default function EditOpeningItem({ item, onData, onClose, rename: renameIt = renameOpeningItem, remove = deleteOpeningItem }) {
  const [name, setName] = useState(item.name)
  const [asking, setAsking] = useState(false)          // "are you sure" before deleting
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const red = '#9B2C2C'
  const run = async (fn) => {
    setBusy(true); setErr('')
    try { await onData(await fn()); onClose() } catch (e) { setErr(hospError(e)); setBusy(false) }
  }
  const rename = () => (name.trim() ? run(() => renameIt(item.product_id, name.trim())) : setErr('Type the item’s name.'))
  return (
    <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, margin: '8px 0', display: 'grid', gap: 10, maxWidth: 560 }}>
      {err && <div role="alert" style={{ ...errBox, marginBottom: 0 }}>{err}</div>}
      {asking ? (
        <>
          <div style={{ fontSize: 14, color: ds.dark, lineHeight: 1.45 }}><b>Delete {item.name}?</b> {DELETE_NOTE}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...disabled(btnP, busy), background: red, minHeight: 44 }} disabled={busy} onClick={() => run(() => remove(item.product_id))}>{busy ? 'Deleting…' : `Delete ${item.name}`}</button>
            <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={() => { setAsking(false); setErr('') }}>Keep it</button>
          </div>
        </>
      ) : (
        <>
          <label style={lab}>Item name<input style={{ ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box' }} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44 }} disabled={busy} onClick={rename}>{busy ? 'Saving…' : 'Save name'}</button>
            <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={onClose}>Cancel</button>
            <button type="button" style={{ ...btnG, minHeight: 44, color: red, marginLeft: 'auto', display: 'inline-flex', gap: 6, alignItems: 'center' }} disabled={busy} onClick={() => setAsking(true)}><Trash2 size={16} aria-hidden="true" />Delete item</button>
          </div>
        </>
      )}
    </div>
  )
}
