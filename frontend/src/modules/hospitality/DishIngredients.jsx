/**
 * frontend/src/modules/hospitality/DishIngredients.jsx
 * HOTEL-SETUP-GAPS-1: "Add ingredients" from Finish setting up, one dish at a time.
 */
import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import Loading from '../../components/Loading'
import { inp, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import { getFinishRecipes, saveFinishRecipe, addFinishIngredient, renameFinishItem, deleteFinishItem, hospError } from '../../services/hospitality.service'
import FinishWindow from './FinishWindow'
import EditOpeningItem, { EditIcon } from './EditOpeningItem'   // SETUP-EDIT-5
import { platesText, UNITS_FOR } from './finishLogic'

const link = { border: 0, background: 'none', padding: 0, minHeight: 44, cursor: 'pointer', color: ds.tealDark, fontWeight: 700, fontSize: 14, fontFamily: ds.fontDm }
const field = { ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box', fontSize: 15 }
const KINDS = [['g', 'Weight (g, kg)'], ['ml', 'Liquid (ml, litres)'], ['pcs', 'Pieces']]
const blank = (n) => ({ key: n, product_id: '', quantity: '', unit: 'g' })
const savedRows = (d) => (d.lines?.length ? d.lines.map((l, n) => ({ key: n, ...l })) : [blank(0)])

export default function DishIngredients({ phone, onClose, edit }) {
  const [data, setData] = useState(null)
  const [at, setAt] = useState(0)          // skipped dishes stay behind this one
  const [done, setDone] = useState(0)
  const [rows, setRows] = useState([blank(0)])
  const [editing, setEditing] = useState(null)   // SETUP-EDIT-5: the line whose pencil is open
  const [own, setOwn] = useState(null)     // an ingredient that is not on the list, while it is typed
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    getFinishRecipes(edit).then((r) => {
      if (!r.dishes.length) return onClose()
      setData(r)
      if (edit) setRows(savedRows(r.dishes[0]))
    }).catch((e) => setErr(hospError(e)))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const dish = data?.dishes[at]
  const items = data?.ingredients || []
  const total = (data?.dishes.length || 0) + done
  const after = data?.dishes[at + 1]
  const set = (key, changes) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...changes } : r)))
  const clear = () => { setRows([blank(0)]); setOwn(null); setErr('') }
  const skip = () => { if (!after) return onClose(); clear(); setAt(at + 1); if (edit) setRows(savedRows(after)) }
  const pick = (n) => { clear(); setAt(n); setRows(savedRows(data.dishes[n])) }

  const send = async (body) => {
    setBusy(true); setErr('')
    try {
      await saveFinishRecipe({ dish: dish.key, ...body, ...(edit ? { edit: true } : {}) })
      if (edit) {          // SETUP-EDIT-1: the dish stays on the list, with what was just saved
        setData({ ...data, dishes: data.dishes.map((d) => (d.key === dish.key ? { ...d, lines: body.lines || [], differs: false } : d)) })
        setBusy(false)
        return skip()
      }
      const left = data.dishes.filter((d) => d.key !== dish.key)
      if (at >= left.length) return onClose()
      setData({ ...data, dishes: left }); setDone(done + 1); clear()
    } catch (e) { setErr(hospError(e)) }
    setBusy(false)
  }
  const save = () => {
    const used = rows.filter((r) => r.product_id || String(r.quantity).trim())
    if (!used.length) return setErr('Choose an ingredient, or “Takes nothing from stock”.')
    if (used.some((r) => !r.product_id)) return setErr('Choose the ingredient on each line.')
    if (used.some((r) => !String(r.quantity).trim())) return setErr('Type how much of each one plate uses.')
    return send({ lines: used.map(({ product_id, quantity, unit }) => ({ product_id, quantity, unit })) })
  }
  const addOwn = async () => {
    if (!own.name.trim()) return setErr('Type the ingredient’s name.')
    setBusy(true); setErr('')
    try {
      const made = await addFinishIngredient({ name: own.name.trim(), unit: own.unit })
      setData({ ...data, ingredients: [...items, made].sort((a, b) => a.name.localeCompare(b.name)) })
      const line = { product_id: made.product_id, unit: made.unit }
      setRows((all) => {
        const free = all.find((r) => !r.product_id)
        return free ? all.map((r) => (r === free ? { ...r, ...line } : r)) : [...all, { ...blank(Date.now()), ...line }]
      })
      setOwn(null)
    } catch (e) { setErr(hospError(e)) }
    setBusy(false)
  }

  // SETUP-EDIT-5: an ingredient was renamed or deleted; the amounts typed stay
  const itemChanged = async () => {
    const fresh = (await getFinishRecipes(edit)).ingredients
    setData((now) => ({ ...now, ingredients: fresh }))
    setRows((all) => all.map((r) => (r.product_id && !fresh.some((i) => i.product_id === r.product_id) ? { ...r, product_id: '' } : r)))
  }

  const plates = data ? platesText(rows, items) : ''
  return (
    <FinishWindow title={dish ? `What goes into ${dish.name}` : 'What goes into your dishes'} sub={dish ? `One plate · Dish ${at + done + 1} of ${total}` : ''} phone={phone} onClose={onClose}>
      {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
      {!dish ? (!err && <Loading icon="hotel" text="Opening…" />) : (
        <>
          <p style={{ margin: 0, fontSize: 14, color: ds.gray, lineHeight: 1.45 }}>Say how much of each item one plate uses. Opsra takes it out of the kitchen stock each time the dish is sold.</p>
          {edit && data.dishes.length > 1 && (
            <select aria-label="Dish to change" style={field} value={at} onChange={(e) => pick(Number(e.target.value))}>
              {data.dishes.map((d, n) => <option key={d.key} value={n}>{d.name}</option>)}
            </select>)}
          {dish.differs && <p style={{ margin: 0, fontSize: 14, color: '#8A5300' }}>Your branches do not match for this dish. Saving makes them the same.</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {rows.map((r, n) => {
              const item = items.find((i) => i.product_id === r.product_id)
              return (
                <div key={r.key} style={{ display: 'grid', gridTemplateColumns: phone ? '1fr 1fr 44px' : '1fr 110px 110px 44px', gap: 8, alignItems: 'center' }}>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', minWidth: 0, gridColumn: phone ? '1 / -1' : 'auto' }}>
                  <select aria-label={`Ingredient ${n + 1}`} style={{ ...field, flex: 1, minWidth: 0 }} value={r.product_id}
                    onChange={(e) => set(r.key, { product_id: e.target.value, unit: items.find((i) => i.product_id === e.target.value)?.unit || r.unit })}>
                    <option value="">Choose…</option>
                    {items.map((i) => <option key={i.product_id} value={i.product_id}>{i.name}</option>)}
                  </select>
                  {item && <EditIcon name={item.name} onClick={() => setEditing(editing === r.key ? null : r.key)} />}
                  </div>
                  <input aria-label={`Amount of ingredient ${n + 1}`} inputMode="decimal" placeholder="How much" style={field} value={r.quantity} onChange={(e) => set(r.key, { quantity: e.target.value })} />
                  <select aria-label={`Unit of ingredient ${n + 1}`} style={field} value={r.unit} onChange={(e) => set(r.key, { unit: e.target.value })}>
                    {UNITS_FOR[item?.unit || { kg: 'g', l: 'ml' }[r.unit] || r.unit].map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <button type="button" aria-label={`Remove ingredient ${n + 1}`} disabled={rows.length === 1} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
                    style={{ ...disabled(btnG, rows.length === 1), width: 44, minHeight: 44, padding: 0, justifyContent: 'center' }}><Trash2 size={16} aria-hidden="true" /></button>
                  {editing === r.key && item && <div style={{ gridColumn: '1 / -1' }}><EditOpeningItem item={item} rename={renameFinishItem} remove={deleteFinishItem} onData={itemChanged} onClose={() => setEditing(null)} /></div>}
                </div>)
            })}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => setRows((all) => [...all, blank(Date.now())])}><Plus size={16} aria-hidden="true" />Add ingredient</button>
            {!own && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => setOwn({ name: '', unit: 'g' })}><Plus size={16} aria-hidden="true" />It is not on my list</button>}
          </div>
          {own && (
            <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gridTemplateColumns: phone ? '1fr' : '1fr 170px auto auto', gap: 8, alignItems: 'center' }}>
              <input aria-label="New ingredient name" placeholder="Name of the ingredient" style={field} value={own.name} onChange={(e) => setOwn({ ...own, name: e.target.value })} />
              <select aria-label="Counted in" style={field} value={own.unit} onChange={(e) => setOwn({ ...own, unit: e.target.value })}>{KINDS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44, justifyContent: 'center' }} disabled={busy} onClick={addOwn}>Add it</button>
              <button type="button" style={link} onClick={() => setOwn(null)}>Cancel</button>
            </div>)}
          {plates && <div role="status" style={{ background: ds.mint, borderRadius: 10, padding: '12px 14px', fontSize: 14, lineHeight: 1.45, color: ds.dark }}>{plates}</div>}
          <button type="button" style={{ ...disabled(btnP, busy), minHeight: 52, justifyContent: 'center', alignSelf: phone ? 'stretch' : 'flex-end' }} disabled={busy} onClick={save}>
            {busy ? 'Saving…' : after ? `Save and go to ${after.name}` : 'Save'}</button>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <button type="button" style={link} disabled={busy} onClick={skip}>{!edit ? 'Skip for now' : after ? 'Next, without saving' : 'Close'}</button>
            <button type="button" style={link} disabled={busy} onClick={() => send({ nothing: true })}>Takes nothing from stock</button>
          </div>
        </>)}
    </FinishWindow>
  )
}
