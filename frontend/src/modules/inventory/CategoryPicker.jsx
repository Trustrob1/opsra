/**
 * frontend/src/modules/inventory/CategoryPicker.jsx
 * INV-CAT-1 — two optional drop-downs: a category and, under it, a sub-category. Neither is compulsory. A manager can make a new
 * one on the spot, so a business can set its categories up while it adds its first products. Shows nothing wrong if none exist yet.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { getCategoryTree, createCategory, stockError } from '../../services/inventory.service'
import { hint } from '../../utils/vertical'
import { lab, inp, btnG } from './stockUi'

export default function CategoryPicker({ value, onChange, canCreate = true }) {
  const [tree, setTree] = useState([])
  const [adding, setAdding] = useState('')        // '' | 'category' | 'sub'
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const { categoryId = '', subcategoryId = '' } = value || {}

  const load = useCallback(() => getCategoryTree().then((r) => setTree(r?.categories || [])).catch(() => setTree([])), [])
  useEffect(() => { load() }, [load])

  const current = tree.find((c) => c.id === categoryId)
  const subs = current?.children || []
  const pickCategory = (id) => onChange({ categoryId: id, subcategoryId: '' })
  const add = async () => {
    const n = name.trim()
    if (!n) { setErr('Enter a name.'); return }
    setBusy(true); setErr('')
    try {
      const made = await createCategory(n, adding === 'sub' ? categoryId : null)
      await load()
      onChange(adding === 'sub' ? { categoryId, subcategoryId: made.id } : { categoryId: made.id, subcategoryId: '' })
      setAdding(''); setName('')
    } catch (e) { setErr(stockError(e, 'Could not add that.')) } finally { setBusy(false) }
  }
  const link = { ...btnG, minHeight: 32, padding: '0 10px', fontSize: 13 }

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        <div>
          <label style={lab} htmlFor="cp-cat">Category (optional)</label>
          <select id="cp-cat" style={inp} value={categoryId} onChange={(e) => pickCategory(e.target.value)}>
            <option value="">No category</option>
            {tree.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label style={lab} htmlFor="cp-sub">Sub-category (optional)</label>
          <select id="cp-sub" style={inp} value={subcategoryId} disabled={!categoryId || subs.length === 0}
            onChange={(e) => onChange({ categoryId, subcategoryId: e.target.value })}>
            <option value="">{!categoryId ? 'Choose a category first' : subs.length ? 'No sub-category' : 'None under this category yet'}</option>
            {subs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      </div>
      {canCreate && !adding && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={link} onClick={() => { setAdding('category'); setName(''); setErr('') }}>New category</button>
          {categoryId && <button type="button" style={link} onClick={() => { setAdding('sub'); setName(''); setErr('') }}>New sub-category under {current?.name}</button>}
        </div>
      )}
      {adding && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input style={{ ...inp, flex: '1 1 200px' }} autoFocus maxLength={40} value={name} aria-label={adding === 'sub' ? 'New sub-category name' : 'New category name'}
            placeholder={adding === 'sub' ? `Sub-category of ${current?.name || ''}` : hint('e.g. Mattresses', 'e.g. Toiletries')} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!busy) add() } }} />
          <button type="button" style={{ ...link, background: ds.teal, color: '#fff', borderColor: ds.teal }} disabled={busy} onClick={add}>{busy ? 'Adding…' : 'Add'}</button>
          <button type="button" style={link} onClick={() => { setAdding(''); setErr('') }}>Cancel</button>
        </div>
      )}
      {err && <small role="alert" style={{ color: ds.red }}>{err}</small>}
    </div>
  )
}
