/**
 * frontend/src/modules/hospitality/AddItemDialog.jsx
 * ADD-ITEM-1: one place to add anything new - a drink, shop item, dish, food ingredient, room supply, game or service.
 * It first looks for the item (by name or barcode) so nothing is added twice. A storekeeper only adds stock.
 */
import { useEffect, useState } from 'react'
import SearchPick from '../../components/SearchPick'
import { Check, Plus, Trash2, Upload } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { lab, inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { Dialog } from './BookingScreenParts'
import { UNIT_CHOICES, num } from './stockUnits'
import { KINDS, KIND_NAME, isPieces, isStock, looksScanned, baseOf, bought, boughtBody, sendTotal, sendsBody, shown, eachCost, toKoboN } from './addItemLogic'
import CategorySelect from './CategorySelect'                       // CATEGORY-1
import { matchCategory } from './categoryLogic'
import { getAddItemSetup, searchAddItem, createNewItem, addItemStock, restoreStockItem, getStockItems, getMenu, hospError, toNaira } from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const full = { ...inp, ...tap, width: '100%', boxSizing: 'border-box' }
const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 10, alignItems: 'end' }
const box = { border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: 12, marginTop: 14 }
const row = { display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between', borderTop: `1px solid ${ds.border}`, padding: '10px 0' }
const note = { color: ds.gray, fontSize: 13 }
const link = { border: 0, background: 'none', padding: 0, cursor: 'pointer', color: ds.tealDark, fontWeight: 700, fontSize: 13.5, fontFamily: ds.fontDm, minHeight: 32 }

function Field({ id, label, children }) { return <div><label style={lab} htmlFor={id}>{label}</label>{children}</div> }
function Amount({ id, label, value, onChange, dec = true, placeholder }) {
  return <Field id={id} label={label}><input id={id} inputMode="decimal" style={full} value={value} placeholder={placeholder} onChange={(e) => onChange(num(e.target.value, dec))} /></Field>
}

/** How many arrived, counted as cartons or pieces (drinks and shop items) or by weight and volume. */
function Bought({ f, set, pieces, units }) {
  const pack = f.counted === 'pack'
  const each = eachCost(f)
  return (
    <div>
      <div style={two}>
        <Amount id="ai-qty" label="How many" value={f.qty} onChange={(qty) => set({ qty })} placeholder="0" />
        {pieces ? (
          <Field id="ai-counted" label="Counted as">
            <select id="ai-counted" style={full} value={f.counted} onChange={(e) => set({ counted: e.target.value })}><option value="pack">Cartons</option><option value="pcs">Pieces</option></select></Field>
        ) : (
          <Field id="ai-unit" label="Counted as">
            <select id="ai-unit" style={full} value={f.unit} onChange={(e) => set({ unit: e.target.value })}>{units.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        )}
        {pieces && pack && <Amount id="ai-size" label="Pieces in one carton" value={f.packSize} dec={false} onChange={(packSize) => set({ packSize })} placeholder="e.g. 24" />}
        <Amount id="ai-cost" label={pieces ? (pack ? 'Cost per carton (₦)' : 'Cost each (₦)') : f.unit === 'pcs' ? 'Cost each (₦)' : 'Total cost (₦)'} value={f.cost} onChange={(cost) => set({ cost })} placeholder="optional" />
      </div>
      {pieces && pack && bought(f) > 0 && <div style={{ ...note, marginTop: 6 }}>{bought(f)} pieces{each !== null ? ` · ${naira(Math.round(each * 100) / 100)} each` : ''}</div>}
    </div>)
}

/** "Send to where it is sold": only when there is a main store. */
function Sends({ title, dests, store, have, unit, sends, setSends }) {
  const left = have - sendTotal(sends, unit)
  return (
    <div style={box}>
      <div style={{ fontWeight: 800, color: ds.dark, fontSize: 14.5 }}>{title}</div>
      <div style={note}>It arrives in {store} first. Leave a box empty to keep it there.</div>
      {dests.map((d) => (
        <div key={d.property_id} style={row}>
          <label htmlFor={`ai-to-${d.property_id}`} style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, fontSize: 14, color: ds.dark }}>{d.place}</span><span style={note}>{d.property}</span></label>
          <input id={`ai-to-${d.property_id}`} inputMode="decimal" style={{ ...inp, ...tap, width: 100 }} placeholder="0" value={sends[d.property_id] || ''} onChange={(e) => setSends({ ...sends, [d.property_id]: num(e.target.value, unit !== 'pcs') })} />
        </div>))}
      {left < 0
        ? <div style={{ ...errBox, marginTop: 6 }} role="alert">You have {shown(have, unit)}, but you are sending {shown(sendTotal(sends, unit), unit)}. Reduce a number to save.</div>
        : <div style={{ ...row, paddingBottom: 0, fontSize: 14 }}><span>Left in {store}</span><strong>{shown(left, unit)}</strong></div>}
    </div>)
}

const freshForm = (name = '', barcode = '') => ({ name, barcode, qty: '', counted: 'pack', packSize: '', packName: 'carton', unit: 'pcs', cost: '', price: '', category: '', low: '', prices: {}, own: false, sellAt: null, recipe: [] })

function NewForm({ property, kind, start, setup, onSaved, onBack }) {
  const [f, setF] = useState(() => ({ ...start, ...(isPieces(kind) ? {} : { counted: 'pcs', unit: kind === 'ingredient' ? 'kg' : 'pcs' }) }))
  const [sends, setSends] = useState({})
  const [items, setItems] = useState([])
  const [dishCats, setDishCats] = useState([])                       // CATEGORY-1: the categories already on this branch's menu
  useEffect(() => { if (kind === 'dish') getMenu(property.id, true).then((all) => setDishCats(all.filter((m) => m.outlet !== 'games').map((m) => m.category).filter(Boolean))).catch(() => {}) }, [kind, property.id])
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const set = (p) => setF((x) => ({ ...x, ...p }))
  const pieces = isPieces(kind)
  const stock = isStock(kind)
  const unit = pieces ? 'pcs' : f.unit
  const units = [...UNIT_CHOICES.g, ...UNIT_CHOICES.ml, ...UNIT_CHOICES.pcs]
  const dests = setup.destinations[kind] || []
  const have = bought(f)
  const branches = setup.branches
  const sellAt = f.sellAt || branches.map((b) => b.id)
  const sells = pieces || kind === 'dish' || kind === 'game'
  useEffect(() => { if (kind === 'dish') getStockItems(property.id, 'ingredient').then(setItems).catch(() => setItems([])) }, [kind, property.id])

  const over = setup.store && stock && sendTotal(sends, unit) > have
  const off = busy || !f.name.trim() || over || (kind === 'dish' && !f.category.trim()) || (sells && !toKoboN(f.price)) || (sells && !sellAt.length) || (pieces && f.counted === 'pack' && Number(f.qty) > 0 && !(Number(f.packSize) >= 2))
  const save = async (again) => {
    setBusy(true); setFail('')
    const body = { kind, name: f.name.trim(), ...(f.category.trim() && kind !== 'game' ? { category: kind === 'dish' ? matchCategory(f.category, dishCats) : f.category.trim() } : {}) }
    if (stock) Object.assign(body, { base_unit: baseOf(unit), ...boughtBody({ ...f, unit, counted: pieces ? f.counted : 'pcs' }), ...(f.barcode.trim() ? { barcode: f.barcode.trim() } : {}),
      ...(Number(f.low) > 0 ? { low_at: baseOf(unit) === 'pcs' ? f.low : String(Math.round(Number(f.low) * (unit === 'kg' || unit === 'l' ? 1000 : 1))) } : {}), sends: setup.store ? sendsBody(sends, unit) : [] })
    if (sells) {
      body.price_kobo = toKoboN(f.price)
      body.sell_at = sellAt
      if (f.own) body.prices = Object.fromEntries(Object.entries(f.prices).filter(([, v]) => toKoboN(v) > 0).map(([k, v]) => [k, toKoboN(v)]))
    }
    if (kind === 'dish') body.recipe = f.recipe.filter((r) => r.product_id && Number(r.quantity) > 0).map(({ product_id, quantity, unit: u }) => ({ product_id, quantity, unit: u }))
    try {
      onSaved(await createNewItem(property.id, body), again)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  const line = (i, p) => set({ recipe: f.recipe.map((r, k) => (k === i ? { ...r, ...p } : r)) })
  return (
    <div>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      <Field id="ai-name" label="Name"><input id="ai-name" style={full} maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      {stock && <>
        <div style={{ fontWeight: 800, color: ds.dark, fontSize: 14.5, marginTop: 14 }}>What did you buy?</div>
        <Bought f={{ ...f, unit, counted: pieces ? f.counted : 'pcs' }} set={set} pieces={pieces} units={units} />
        {pieces && <div style={two}><Field id="ai-code" label="Barcode on one bottle or pack (optional)"><input id="ai-code" style={full} maxLength={100} value={f.barcode} placeholder="Scan or type" onChange={(e) => set({ barcode: e.target.value })} /></Field></div>}
      </>}
      {sells && (
        <div style={two}>
          <Amount id="ai-price" label={kind === 'game' ? 'Price per coin (₦)' : kind === 'dish' ? 'Price (₦)' : 'Selling price each (₦)'} value={f.price} onChange={(price) => set({ price })} />
          {kind === 'dish' && <Field id="ai-cat" label="Category"><CategorySelect id="ai-cat" style={full} required names={dishCats} value={f.category} onChange={(category) => set({ category })} /></Field>}
          {kind !== 'game' && kind !== 'dish' && <Field id="ai-cat" label="Category (optional)"><input id="ai-cat" list="ai-cats" style={full} maxLength={40} value={f.category} onChange={(e) => set({ category: e.target.value })} />
            <datalist id="ai-cats">{setup.categories.map((c) => <option key={c} value={c} />)}</datalist></Field>}
          {pieces && <Amount id="ai-low" label="Warn me at (pieces)" value={f.low} dec={false} onChange={(low) => set({ low })} placeholder="optional" />}
        </div>)}
      {!sells && (
        <div style={two}>
          <Field id="ai-cat" label="Category (optional)"><input id="ai-cat" list="ai-cats" style={full} maxLength={40} value={f.category} onChange={(e) => set({ category: e.target.value })} />
            <datalist id="ai-cats">{setup.categories.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Amount id="ai-low" label={`Warn me at (${unit === 'pcs' ? 'pieces' : unit})`} value={f.low} onChange={(low) => set({ low })} placeholder="optional" />
        </div>)}
      {sells && branches.length > 1 && (
        <div style={{ marginTop: 10 }}>
          {(kind === 'dish' || kind === 'game') && (
            <div role="group" aria-label="Sold at" style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 6 }}>
              {branches.map((b) => <label key={b.id} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 36, fontSize: 14 }}>
                <input type="checkbox" style={{ width: 18, height: 18 }} checked={sellAt.includes(b.id)} onChange={() => set({ sellAt: sellAt.includes(b.id) ? sellAt.filter((x) => x !== b.id) : [...sellAt, b.id] })} />{b.name}</label>)}
            </div>)}
          <button type="button" style={link} onClick={() => set({ own: !f.own })}>{f.own ? 'Use one price for all branches' : 'Same price at all branches. Set a different price for a branch'}</button>
          {f.own && <div style={two}>{branches.filter((b) => sellAt.includes(b.id)).map((b) => <Amount key={b.id} id={`ai-p-${b.id}`} label={`${b.name} (₦)`} value={f.prices[b.id] || ''} placeholder={f.price} onChange={(v) => set({ prices: { ...f.prices, [b.id]: v } })} />)}</div>}
        </div>)}
      {kind === 'dish' && (
        <div style={box}>
          <div style={{ fontWeight: 800, color: ds.dark, fontSize: 14.5 }}>Ingredients (optional)</div>
          <div style={note}>Without them the dish sells, but food stock is not reduced.</div>
          {f.recipe.map((r, i) => {
            const it = items.find((x) => x.product_id === r.product_id)
            return (
              <div key={r.key} style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <SearchPick ariaLabel="Ingredient" style={{ ...inp, ...tap }} wrapStyle={{ flex: '1 1 160px' }} value={r.product_id}
                  onChange={(v) => line(i, { product_id: v, unit: UNIT_CHOICES[items.find((x) => x.product_id === v)?.unit || 'g'][0][0] })}
                  placeholder="Type an ingredient" options={items.map((x) => ({ value: x.product_id, label: x.label }))} />
                <input aria-label="How much" inputMode="decimal" placeholder="How much" style={{ ...inp, ...tap, width: 90 }} value={r.quantity} onChange={(e) => line(i, { quantity: num(e.target.value, true) })} />
                <select aria-label="Unit" style={{ ...inp, ...tap, width: 90 }} value={r.unit} onChange={(e) => line(i, { unit: e.target.value })}>{UNIT_CHOICES[it?.unit || 'g'].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                <button type="button" aria-label="Remove ingredient" style={{ ...btnG, ...tap, minWidth: 44, padding: 0 }} onClick={() => set({ recipe: f.recipe.filter((_x, k) => k !== i) })}><Trash2 size={16} /></button>
              </div>)
          })}
          <button type="button" style={{ ...link, marginTop: 8 }} onClick={() => set({ recipe: [...f.recipe, { key: Date.now(), product_id: '', quantity: '', unit: 'g' }] })}>+ Add ingredient</button>
        </div>)}
      {stock && setup.store && dests.length > 0 && have > 0 && <Sends title={pieces ? 'Send to where it is sold' : 'Send to where it is used'} dests={dests} store={setup.store.name} have={have} unit={unit} sends={sends} setSends={setSends} />}
      {stock && !setup.store && <div style={{ ...note, marginTop: 10 }}>It goes straight into stock.</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, off)} disabled={off} onClick={() => save(false)}>Save item</button>
        <button type="button" style={disabled({ ...btnG, ...tap }, off)} disabled={off} onClick={() => save(true)}>Save and add another</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onBack}>Back</button>
      </div>
    </div>)
}

function MoreForm({ property, item, setup, onSaved, onBack }) {
  const pieces = isPieces(item.kind)
  const [f, setF] = useState(() => ({ ...freshForm(), counted: pieces && item.pack_size ? 'pack' : 'pcs', packSize: item.pack_size ? String(item.pack_size) : '', unit: pieces ? 'pcs' : UNIT_CHOICES[item.unit][0][0], expiry: '' }))
  const [sends, setSends] = useState({})
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const set = (p) => setF((x) => ({ ...x, ...p }))
  const unit = pieces ? 'pcs' : f.unit
  const dests = setup.destinations[item.kind] || []
  const arrived = bought({ ...f, unit, counted: pieces ? f.counted : 'pcs' })
  const have = arrived + (item.in_store || 0)
  const off = busy || !arrived || (setup.store && sendTotal(sends, unit) > have) || (item.track_expiry && !f.expiry)
  const save = async () => {
    setBusy(true); setFail('')
    try {
      onSaved(await addItemStock(property.id, { product_id: item.product_id, ...boughtBody({ ...f, unit, counted: pieces ? f.counted : 'pcs' }), ...(f.expiry ? { expiry_date: f.expiry } : {}), sends: setup.store ? sendsBody(sends, unit) : [] }))
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <div>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      <Bought f={{ ...f, unit }} set={set} pieces={pieces} units={UNIT_CHOICES[item.unit]} />
      {item.track_expiry && <div style={two}><Field id="ai-exp" label="Expiry date"><input id="ai-exp" type="date" style={full} value={f.expiry} onChange={(e) => set({ expiry: e.target.value })} /></Field></div>}
      {setup.store && dests.length > 0 && have > 0 && <Sends title={pieces ? 'Send to where it is sold' : 'Send to where it is used'} dests={dests} store={setup.store.name} have={have} unit={unit} sends={sends} setSends={setSends} />}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, off)} disabled={off} onClick={save}>Save</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onBack}>Back</button>
      </div>
    </div>)
}

function Saved({ out, onChange, onAgain, onDone }) {
  const unit = out.unit === 'g' ? 'kg' : out.unit === 'ml' ? 'l' : 'pcs'
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', color: ds.tealDark, fontWeight: 800 }} role="status"><Check size={20} aria-hidden="true" />{out.name} is saved.</div>
      {out.product_id && (
        <div style={box}>
          {out.placed.map((p) => <div key={p.place} style={row}><span>{p.place}</span><strong>{shown(p.quantity, unit)}</strong></div>)}
          {out.in_store !== null && <div style={row}><span>{out.store}</span><strong>{shown(out.in_store, unit)}</strong></div>}
          <div style={{ ...row, paddingBottom: 0 }}><span>{out.price_kobo ? `Sells at ${naira(toNaira(out.price_kobo))}` : 'Added now'}</span><strong>{shown(out.total, unit)}</strong></div>
        </div>)}
      {!out.product_id && <p style={note}>It is on the menu at {naira(toNaira(out.price_kobo))}.</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
        <button type="button" style={{ ...btnP, ...tap }} onClick={onDone}>Done</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onAgain}>Add another item</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onChange}>Change price or details</button>
      </div>
    </div>)
}

export default function AddItemDialog({ property, onClose, onDone, onChange, onUpload, onService }) {
  const phone = useIsMobile()
  const [setup, setSetup] = useState(null)
  const [step, setStep] = useState('name')       // name | form | more | saved
  const [q, setQ] = useState('')
  const [found, setFound] = useState(null)       // {q, matches, exact}
  const [kind, setKind] = useState('')
  const [item, setItem] = useState(null)
  const [out, setOut] = useState(null)
  const [turn, setTurn] = useState(0)
  const [fail, setFail] = useState('')
  const load = () => getAddItemSetup(property.id).then(setSetup).catch((e) => setFail(hospError(e)))
  useEffect(() => { load() }, [property.id])
  useEffect(() => {
    const text = q.trim()
    if (text.length < 2) { setFound(null); return undefined }
    let live = true
    const t = setTimeout(() => searchAddItem(property.id, text).then((r) => { if (live) setFound({ q: text, ...r }) }).catch((e) => { if (live) setFail(hospError(e)) }), 300)
    return () => { live = false; clearTimeout(t) }
  }, [q, property.id, turn])

  const canCreate = !!setup?.can_create
  const current = found && found.q === q.trim() ? found : null
  const restart = () => { setStep('name'); setQ(''); setFound(null); setKind(''); setItem(null); setOut(null); setFail(''); setTurn((x) => x + 1); load() }
  const more = (m) => { setItem(m); setStep('more') }
  const bringBack = (m) => restoreStockItem(m.product_id).then(() => more({ ...m, removed: false })).catch((e) => setFail(hospError(e)))
  const next = () => { if (kind === 'service') onService(setup.branches); else setStep('form') }
  const start = looksScanned(q) ? freshForm('', q.trim()) : freshForm(q.trim())
  const title = setup && !setup.can_create ? 'Add stock' : step === 'form' ? `New ${KIND_NAME[kind].toLowerCase()}` : 'Add new item'
  return (
    <Dialog title={step === 'more' ? `Add stock: ${item.name}` : title} onClose={out ? () => onDone(`${out.name} saved.`) : onClose} phone={phone} width={600}>
      {fail && <div style={{ ...errBox, marginBottom: 10 }} role="alert">{fail}</div>}
      {!setup && !fail && <Loading list />}
      {setup && step === 'name' && (
        <div>
          <Field id="ai-q" label={canCreate ? 'What is it called? Or scan its barcode' : 'Which item arrived? Type its name or scan its barcode'}>
            <input id="ai-q" style={full} maxLength={100} autoFocus value={q} onChange={(e) => { setQ(e.target.value); setFail('') }} /></Field>
          {current && current.matches.length === 0 && <div style={{ ...note, marginTop: 6 }}>No item with this name yet.</div>}
          {current && current.matches.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={note}>Already there:</div>
              {current.matches.map((m, i) => (
                <div key={`${m.type}-${m.product_id || m.name}-${i}`} style={row}>
                  <span style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, color: ds.dark, fontSize: 14 }}>{m.name}</span>
                    <span style={note}>{[KIND_NAME[m.kind] || 'Room supply', m.price_kobo ? `sells at ${naira(toNaira(m.price_kobo))}` : '', m.removed ? 'removed earlier' : ''].filter(Boolean).join(' · ')}</span></span>
                  {m.type === 'stock' && !m.removed && <button type="button" style={{ ...btnP, ...tap, flex: 'none' }} onClick={() => more(m)}>Add more stock</button>}
                  {m.type === 'stock' && m.removed && <button type="button" style={{ ...btnG, ...tap, flex: 'none' }} onClick={() => bringBack(m)}>Bring it back</button>}
                  {m.type !== 'stock' && <span style={{ ...note, flex: 'none' }}>{m.type === 'service' ? 'Already a service' : 'Already on the menu'}</span>}
                </div>))}
            </div>)}
          {!canCreate && <p style={note}>Only the owner or a manager can add a new item.</p>}
          {canCreate && current && !current.exact && (
            <>
              <div style={{ fontWeight: 800, color: ds.dark, fontSize: 14.5, marginTop: 14 }}>{current.matches.length ? 'A different item? What is it?' : 'What is it?'}</div>
              <div role="radiogroup" aria-label="What is it" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, marginTop: 8 }}>
                {KINDS.map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                  style={{ ...tap, borderRadius: 10, cursor: 'pointer', fontFamily: ds.fontDm, fontWeight: 700, fontSize: 14, border: `1.5px solid ${kind === k ? ds.teal : ds.border}`, background: kind === k ? ds.mint : '#fff', color: ds.dark }}>{label}</button>)}
              </div>
              <button type="button" style={{ ...disabled({ ...btnP, ...tap }, !kind), marginTop: 12 }} disabled={!kind} onClick={next}>Continue</button>
            </>)}
          {onUpload && <div style={{ borderTop: `1px solid ${ds.border}`, marginTop: 14, paddingTop: 10 }}><button type="button" style={{ ...link, display: 'inline-flex', gap: 6, alignItems: 'center' }} onClick={onUpload}><Upload size={15} aria-hidden="true" />Many items at once? Upload a spreadsheet</button></div>}
        </div>)}
      {setup && step === 'form' && <NewForm key={turn} property={property} kind={kind} start={start} setup={setup} onBack={() => setStep('name')} onSaved={(r, again) => { if (again) restart(); else { setOut(r); setStep('saved') } }} />}
      {setup && step === 'more' && <MoreForm property={property} item={item} setup={setup} onBack={() => setStep('name')} onSaved={(r) => { setOut(r); setStep('saved') }} />}
      {step === 'saved' && out && <Saved out={out} onAgain={restart} onDone={() => onDone(`${out.name} saved.`)} onChange={() => onChange(out)} />}
    </Dialog>)
}
