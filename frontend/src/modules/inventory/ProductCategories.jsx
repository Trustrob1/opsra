/**
 * frontend/src/modules/inventory/ProductCategories.jsx
 * INV-CAT-1 — Inventory > Categories (owners and operations managers): make categories and sub-categories, rename or delete them,
 * and put products into them. All optional: a product with no category works exactly as before. Independent of the Catalog
 * and the storefront, so a business that only uses Opsra for stock and sales can organise its goods here.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getCategoryTree, getCategoryProducts, createCategory, renameCategory, deleteCategory, assignCategory, setCategorySale, setProductsSale, stockError } from '../../services/inventory.service'
import { hint } from '../../utils/vertical'
import { card, inp, btnP, btnG, btnDanger, disabled, errBox } from './stockUi'
import CategoryPicker from './CategoryPicker'

const small = { ...btnG, minHeight: 32, padding: '0 10px', fontSize: 13 }

export default function ProductCategories({ onChanged }) {
  const [tree, setTree] = useState(null)
  const [items, setItems] = useState(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState(null)         // { id, name, parent_id } being renamed, or { parent_id, name:'' } being added
  const [confirmDel, setConfirmDel] = useState(null)
  const [picked, setPicked] = useState(() => new Set())
  const [target, setTarget] = useState({ categoryId: '', subcategoryId: '' })

  const loadTree = useCallback(() => getCategoryTree().then((r) => setTree(r?.categories || [])).catch((e) => { setTree([]); setErr(stockError(e, 'Could not load your categories.')) }), [])
  const loadItems = useCallback(() => getCategoryProducts().then((r) => setItems(r?.items || [])).catch(() => setItems([])), [])
  useEffect(() => { loadTree(); loadItems() }, [loadTree, loadItems])

  const run = async (fn, done) => {
    setBusy(true); setErr(''); setMsg('')
    try { await fn(); if (done) setMsg(done); await Promise.all([loadTree(), loadItems()]); onChanged?.(); return true }
    catch (e) { setErr(stockError(e, 'That did not work. Please try again.')); return false } finally { setBusy(false) }
  }
  const save = async () => {
    const n = (edit?.name || '').trim()
    if (!n) { setErr('Enter a name.'); return }
    const ok = await run(() => (edit.id ? renameCategory(edit.id, n) : createCategory(n, edit.parent_id)), edit.id ? 'Renamed.' : `${n} was added.`)
    if (ok) setEdit(null)
  }
  const remove = async (c) => {
    let freed = 0
    const ok = await run(async () => { const r = await deleteCategory(c.id); freed = r?.products_without_category || 0 }, '')
    if (ok) { setConfirmDel(null); setMsg(`${c.name} was deleted.${freed ? ` ${freed} product${freed === 1 ? '' : 's'} no longer ${freed === 1 ? 'has' : 'have'} a category.` : ''}`) }
  }

  const shown = useMemo(() => (items || []).filter((p) => !q.trim() || `${p.title} ${p.category}`.toLowerCase().includes(q.trim().toLowerCase())), [items, q])
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allShown = shown.length > 0 && shown.every((p) => picked.has(p.id))
  const markSale = async (notForSale) => {
    const ids = [...picked]
    const ok = await run(async () => { const r = await setProductsSale(ids, notForSale); setMsg(`${r?.updated || 0} product${r?.updated === 1 ? '' : 's'} ${notForSale ? 'marked not for sale' : 'can be sold again'}.${r?.skipped_hotel_items ? ` ${r.skipped_hotel_items} hotel stock item${r.skipped_hotel_items === 1 ? ' is' : 's are'} never for sale, so ${r.skipped_hotel_items === 1 ? 'it was' : 'they were'} left as they are.` : ''}`) }, '')
    if (ok) setPicked(new Set())
  }
  const apply = async () => {
    const ids = [...picked]
    const none = !target.categoryId && !target.subcategoryId
    const ok = await run(() => assignCategory(ids, target.categoryId, target.subcategoryId),
      none ? `${ids.length} product${ids.length === 1 ? '' : 's'} taken out of their category.` : `${ids.length} product${ids.length === 1 ? '' : 's'} updated.`)
    if (ok) setPicked(new Set())
  }

  const form = (parentId) => edit && (edit.parent_id || null) === (parentId || null) && !edit.id && (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '6px 0' }}>
      <input style={{ ...inp, flex: '1 1 200px' }} autoFocus maxLength={40} aria-label={parentId ? 'New sub-category name' : 'New category name'} value={edit.name}
        placeholder={parentId ? 'Sub-category name' : hint('Category name, e.g. Mattresses', 'Category name, e.g. Toiletries')} onChange={(e) => setEdit({ ...edit, name: e.target.value })}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!busy) save() } }} />
      <button type="button" style={disabled(btnP, busy)} onClick={() => { if (!busy) save() }}>Add</button>
      <button type="button" style={btnG} onClick={() => setEdit(null)}>Cancel</button>
    </div>
  )
  const row = (c, isSub) => (
    <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '6px 0', marginLeft: isSub ? 22 : 0, borderBottom: `1px solid ${ds.border}` }}>
      {edit?.id === c.id ? (
        <>
          <input style={{ ...inp, flex: '1 1 180px' }} autoFocus maxLength={40} aria-label="New name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!busy) save() } }} />
          <button type="button" style={disabled(btnP, busy)} onClick={() => { if (!busy) save() }}>Save</button>
          <button type="button" style={btnG} onClick={() => setEdit(null)}>Cancel</button>
        </>
      ) : confirmDel === c.id ? (
        <>
          <span style={{ flex: '1 1 220px', color: ds.dark, fontSize: 14 }}>Delete {c.name}{!isSub && c.children?.length ? ' and its sub-categories' : ''}? Its products stay, with no category.</span>
          <button type="button" style={disabled(btnDanger, busy)} onClick={() => { if (!busy) remove(c) }}>Delete</button>
          <button type="button" style={btnG} onClick={() => setConfirmDel(null)}>Keep</button>
        </>
      ) : (
        <>
          <b style={{ color: ds.dark, flex: '1 1 160px', fontWeight: isSub ? 500 : 700 }}>{c.name} <span style={{ color: ds.gray, fontWeight: 400, fontSize: 13 }}>· {c.count} product{c.count === 1 ? '' : 's'}</span></b>
          {c.locked && <span style={{ background: '#E0E7FF', color: '#3730A3', borderRadius: 999, padding: '2px 10px', fontSize: 12.5, fontWeight: 600 }}>Built in</span>}
          {c.not_for_sale && <span style={{ background: '#FEF3C7', color: '#92400E', borderRadius: 999, padding: '2px 10px', fontSize: 12.5, fontWeight: 600 }}>Not for sale</span>}
          {!c.locked && <button type="button" style={small} aria-label={c.not_for_sale ? `Make ${c.name} sellable` : `Mark ${c.name} not for sale`} disabled={busy}
            onClick={() => run(async () => { const r = await setCategorySale(c.id, !c.not_for_sale); setMsg(!c.not_for_sale ? `${c.name} is now not for sale.${r?.products_hidden_from_website ? ` ${r.products_hidden_from_website} product${r.products_hidden_from_website === 1 ? ' was' : 's were'} also taken off your website.` : ''}` : `${c.name} can be sold again.`) }, '')}>
            {c.not_for_sale ? 'Make sellable' : 'Not for sale'}
          </button>}
          {!isSub && <button type="button" style={small} onClick={() => setEdit({ parent_id: c.id, name: '' })}><Plus size={14} />Sub-category</button>}
          <button type="button" style={small} aria-label={`Rename ${c.name}`} onClick={() => setEdit({ id: c.id, name: c.name, parent_id: c.parent_id })}><Pencil size={14} /></button>
          {!c.locked && <button type="button" style={small} aria-label={`Delete ${c.name}`} onClick={() => setConfirmDel(c.id)}><Trash2 size={14} /></button>}
        </>
      )}
    </div>
  )

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {msg && <div role="status" style={{ background: ds.mint, color: ds.tealDark, borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{msg}</div>}
      <div style={{ ...card, padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
          <div>
            <b style={{ color: ds.dark, fontSize: 16 }}>Categories</b>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>Optional. Group your goods, for example {hint('Mattresses with Hybrid and Foam', 'Toiletries with Soap and Shampoo')} inside. Products can have a category, a sub-category, both or neither.</div>
          </div>
          <button type="button" style={btnP} onClick={() => setEdit({ parent_id: null, name: '' })}><Plus size={16} />New category</button>
        </div>
        {form(null)}
        {tree === null && <div style={{ color: ds.gray }}><Loading list /></div>}
        {tree && tree.length === 0 && !edit && <div style={{ color: ds.gray, padding: '8px 0' }}>No categories yet. Add one to start, or skip this and add products without any.</div>}
        {(tree || []).map((c) => (
          <div key={c.id}>
            {row(c, false)}
            {(c.children || []).map((k) => row({ ...k, parent_id: c.id }, true))}
            {form(c.id)}
          </div>
        ))}
      </div>

      <div style={{ ...card, padding: 18, display: 'grid', gap: 12 }}>
        <div>
          <b style={{ color: ds.dark, fontSize: 16 }}>Put products in a category</b>
          <div style={{ color: ds.gray, fontSize: 13.5 }}>Tick the products, choose where they go, then apply. Choose “No category” to take them out.</div>
        </div>
        <input style={inp} aria-label="Search products" placeholder="Search products or categories" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
        {items === null && <div style={{ color: ds.gray }}><Loading list /></div>}
        {items && items.length === 0 && <div style={{ color: ds.gray }}>No products yet. Use Add product on the Stock tab.</div>}
        {shown.length > 0 && (
          <div style={{ maxHeight: 340, overflowY: 'auto', border: `1px solid ${ds.border}`, borderRadius: 10 }}>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 12px', borderBottom: `1px solid ${ds.border}`, fontWeight: 600, fontSize: 13.5, color: ds.dark, cursor: 'pointer' }}>
              <input type="checkbox" checked={allShown} onChange={() => setPicked((s) => { const n = new Set(s); shown.forEach((p) => (allShown ? n.delete(p.id) : n.add(p.id))); return n })} />
              Select all shown ({shown.length})
            </label>
            {shown.map((p) => (
              <label key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 12px', borderBottom: `1px solid ${ds.border}`, cursor: 'pointer', fontSize: 14 }}>
                <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
                <span style={{ flex: 1, color: ds.dark }}>{p.title}</span>
                {p.not_for_sale && <span style={{ background: '#FEF3C7', color: '#92400E', borderRadius: 999, padding: '1px 9px', fontSize: 12, fontWeight: 600 }}>{p.sale_note || 'Not for sale'}</span>}
                <span style={{ color: p.category ? ds.tealDark : ds.gray, fontSize: 13 }}>{p.category || 'No category'}</span>
              </label>
            ))}
          </div>
        )}
        {picked.size > 0 && (
          <div style={{ display: 'grid', gap: 10 }}>
            <CategoryPicker value={target} onChange={setTarget} canCreate />
            <div><button type="button" style={disabled(btnP, busy)} onClick={() => { if (!busy) apply() }}>{busy ? 'Saving…' : `Apply to ${picked.size} product${picked.size === 1 ? '' : 's'}`}</button></div>
            <div style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
              <div style={{ color: ds.gray, fontSize: 13.5, marginBottom: 6 }}>Things you use but never sell (soap, towels, tissues): mark them not for sale. They stay in stock and inventory but never show at the till, on invoices, on your website or to the AI and WhatsApp.</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={disabled(btnG, busy)} onClick={() => { if (!busy) markSale(true) }}>Mark not for sale</button>
                <button type="button" style={disabled(btnG, busy)} onClick={() => { if (!busy) markSale(false) }}>Make sellable</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
