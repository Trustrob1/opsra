/**
 * frontend/src/modules/hospitality/MenuTab.jsx
 * Restaurant & Bar > Menu (HOSP-6a, moved out of RestaurantModule). KITCHEN-1: one table with what each plate costs to cook,
 * what you make on it and the cost as a share of the price (owners and managers only), with search, filters and pages.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { readScreen, writeScreen } from '../../utils/screenCache'   // SCREEN-SPEED-1
import { Plus, Search, ChevronDown, ChevronUp } from 'lucide-react'
import { UNIT_CHOICES, num } from './stockUnits'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, disabled, naira } from '../inventory/stockUi'
import { QuietTabs, Drop, Radios } from './toolbarUi'
import { Pager, ListFrame } from './listUi'
import { headRow, bodyRow, clip } from './listStyles'
import CategorySelect from './CategorySelect'                       // CATEGORY-1
import { matchCategory } from './categoryLogic'
import { MENU_CHIPS, amount, dishSums, listed, menuShown, suggestNeedsPrep } from './kitchenLogic'
import {
  uploadMenuPhoto, removeMenuPhoto, getStockItems, getMenu, createMenuItem, updateMenuItem,
  getSections, setSectionPrices, hospError, hospErrorField, toKobo, toNaira,
} from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const OUTLET_LABEL = { restaurant: 'Restaurant', bar: 'Bar', room_service: 'Room service' }
const PAGE = 25
const small = { ...btnG, minHeight: 36, padding: '0 12px', fontSize: 13.5 }

function Row({ children }) { return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>{children}</div> }
const pill = (bg, color, text) => <span style={{ background: bg, color, borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>

function RecipeEditor({ lines, setLines, options }) {
  const [pick, setPick] = useState('')
  const left = options.filter((o) => !lines.some((l) => l.product_id === o.product_id))
  const setL = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const add = () => {
    const o = options.find((x) => x.product_id === pick)
    if (!o) return
    setLines([...lines, { product_id: o.product_id, label: o.label, kind: o.kind, base: o.unit, prepared: o.prepared, quantity: '', unit: UNIT_CHOICES[o.unit][0][0] }])
    setPick('')
  }
  const units = (l) => (l.base === 'pcs' && l.prepared ? [['pcs', 'portions']] : UNIT_CHOICES[l.base])
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {lines.map((l, i) => (
        <div key={l.product_id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1, color: ds.dark, fontSize: 15 }}>{l.label}</span>
          <input aria-label={`Amount of ${l.label}`} inputMode="decimal" style={{ ...inp, ...tap, width: 90, textAlign: 'right' }} value={l.quantity} onChange={(e) => setL(i, 'quantity', num(e.target.value, true))} />
          <select aria-label={`Unit for ${l.label}`} style={{ ...inp, ...tap, width: 100 }} value={l.unit} onChange={(e) => setL(i, 'unit', e.target.value)}>{units(l).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          <button type="button" aria-label={`Remove ${l.label}`} style={{ ...btnG, ...tap }} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button>
        </div>))}
      {lines.length === 0 && <span style={{ color: ds.gray, fontSize: 14 }}>No ingredients. Without any, the dish takes nothing out of stock.</span>}
      {options.length === 0 ? <span style={{ color: ds.gray, fontSize: 14 }}>Add ingredients or drinks on the Stock tab first.</span> : left.length > 0 && (
        <div style={{ display: 'flex', gap: 8 }}>
          <select aria-label="Add an ingredient" style={{ ...inp, ...tap, flex: 1 }} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Add an ingredient, base or drink…</option>{left.map((o) => <option key={o.product_id} value={o.product_id}>{o.label}{o.prepared ? ' (prepared)' : ''}</option>)}</select>
          <button type="button" style={{ ...btnG, ...tap }} disabled={!pick} onClick={add}>Add</button>
        </div>)}
    </div>
  )
}

function MenuForm({ property, item, options, categories, onDone, onCancel, setErr }) {
  const [f, setF] = useState(() => ({
    name: item?.name || '', category: item?.category || '', outlet: item?.outlet || 'restaurant', price: item ? String(toNaira(item.price_kobo)) : '',
    prep: item ? item.needs_prep !== false : null,                  // PREP-3: null = not chosen yet, so it follows the recipe
    lines: (item?.recipe || []).map((r) => ({ product_id: r.product_id, label: r.label, base: r.unit, prepared: r.prepared, quantity: r.unit === 'pcs' ? String(r.quantity) : String(r.quantity / (r.quantity >= 1000 ? 1000 : 1)), unit: r.unit === 'pcs' ? 'pcs' : r.quantity >= 1000 ? (r.unit === 'g' ? 'kg' : 'l') : r.unit })),
  }))
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const auto = suggestNeedsPrep(f.lines)
  const needsPrep = f.prep === null ? auto : f.prep
  const needCat = f.outlet !== 'bar' && !f.category.trim()      // CATEGORY-1: a dish must sit under a tab on the order screen
  const save = async () => {
    setBusy(true); setErr(''); setField('')
    const body = { name: f.name.trim(), category: matchCategory(f.category, categories) || null, outlet: f.outlet, price_kobo: toKobo(f.price), ...(f.prep === null ? {} : { needs_prep: f.prep }),
      recipe: f.lines.filter((l) => Number(l.quantity) > 0).map((l) => ({ product_id: l.product_id, quantity: l.quantity, unit: l.unit })) }
    try { if (item) await updateMenuItem(item.id, body); else await createMenuItem(property.id, body); onDone() } catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || '') } finally { setBusy(false) }
  }
  return (
    <div style={{ ...card, padding: 14, display: 'grid', gap: 10 }}>
      <div style={lab}>{item ? 'Edit menu item' : 'New menu item'}</div>
      <Row>
        <div style={{ flex: 2, minWidth: 170 }}><label style={lab} htmlFor="mi-name">Name</label>
          <input id="mi-name" style={{ ...inp, ...tap, ...(field === 'name' ? { borderColor: '#C53030' } : {}) }} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div style={{ minWidth: 150 }}><label style={lab} htmlFor="mi-out">Sold at</label>
          <select id="mi-out" style={{ ...inp, ...tap }} value={f.outlet} onChange={(e) => setF({ ...f, outlet: e.target.value })}>{Object.entries(OUTLET_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      </Row>
      <Row>
        <div style={{ flex: 1, minWidth: 150 }}><label style={lab} htmlFor="mi-cat">{f.outlet === 'bar' ? 'Category (optional)' : 'Category'}</label>
          <CategorySelect id="mi-cat" style={{ ...inp, ...tap, width: '100%', boxSizing: 'border-box' }} required={f.outlet !== 'bar'} names={categories} value={f.category} onChange={(category) => setF((x) => ({ ...x, category }))} /></div>
        <div style={{ width: 160 }}><label style={lab} htmlFor="mi-price">Price (₦)</label>
          <input id="mi-price" inputMode="decimal" style={{ ...inp, ...tap }} value={f.price} onChange={(e) => setF({ ...f, price: num(e.target.value, true) })} /></div>
      </Row>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, border: `1px solid ${ds.border}`, borderRadius: 12, padding: '12px 14px', background: '#fff' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div id="mi-prep-l" style={{ fontSize: 15, fontWeight: 800, color: ds.dark }}>Needs preparing</div>
          <div style={{ fontSize: 13, color: ds.gray, lineHeight: 1.45, marginTop: 2 }}>{needsPrep
            ? 'The bar or kitchen makes it before it is served. It shows on Kitchen & bar, where Start and Ready are pressed.'
            : 'Nothing to make. It goes to the waiter as ready the moment the order is sent. Right for bottled and canned drinks.'}</div>
        </div>
        <button type="button" role="switch" aria-checked={needsPrep} aria-labelledby="mi-prep-l" onClick={() => setF({ ...f, prep: !needsPrep })}
          style={{ flex: 'none', width: 46, height: 28, borderRadius: 999, border: 0, padding: 0, cursor: 'pointer', position: 'relative', background: needsPrep ? ds.teal : '#C9CFDA' }}>
          <span style={{ position: 'absolute', top: 3, [needsPrep ? 'right' : 'left']: 3, width: 22, height: 22, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.3)' }} /></button>
      </div>
      {f.prep === null && f.lines.length > 0 && !needsPrep && <div style={{ fontSize: 13, color: ds.gray, marginTop: -4 }}>Set automatically because this drink is counted in pieces. Change it if the bar pours or mixes it.</div>}
      <div><div style={{ ...lab, marginBottom: 6 }}>What one portion uses</div>
        <RecipeEditor lines={f.lines} setLines={(lines) => setF({ ...f, lines })} options={options} /></div>
      <Row>
        <button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.name.trim() || needCat)} disabled={busy || !f.name.trim() || needCat} onClick={save}>{busy ? 'Saving…' : item ? 'Save changes' : 'Add to menu'}</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onCancel}>Back</button>
      </Row>
    </div>
  )
}

function stockLine(m) {
  if (m.recipe.length === 0) return { text: 'No recipe yet', color: '#8A5600' }      // PREP-2: sells without taking anything from stock
  if (m.stock_status === 'untracked') return { text: 'stock not tracked' }
  if (m.stock_status === 'out') return { text: `out of ${m.limited_by || 'stock'}`, color: '#9B2C2C' }
  if (m.stock_status === 'low') return { text: `only ${m.portions} left (${m.limited_by})`, color: '#8A5600' }
  return { text: `${m.portions} portions possible` }
}

export default function MenuTab({ property, canManage, setErr }) {
  const phone = useIsMobile()
  const [menu, setMenu] = useState(() => readScreen(`rb-menu:${property.id}`))
  const [options, setOptions] = useState([])
  const [edit, setEdit] = useState(null)   // null | 'new' | item
  const [sections, setSections] = useState([])
  const [priceFor, setPriceFor] = useState('')
  const [draft, setDraft] = useState({})
  const [busy, setBusy] = useState(false)
  const [chip, setChip] = useState('all')
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState('')
  const load = useCallback(() => {
    getSections(property.id).then(setSections).catch(() => setSections([]))
    getMenu(property.id, true).then((all) => { const x = all.filter((m) => m.outlet !== 'games');    // GAMES-1: games are priced on the Games screen
      setMenu(x); writeScreen(`rb-menu:${property.id}`, x) }).catch((e) => setErr(hospError(e)))
    getStockItems(property.id).then((r) => setOptions(r.filter((i) => i.kind !== 'consumable'))).catch(() => {})
  }, [property.id, setErr])
  useEffect(() => { load() }, [load])
  if (!menu) return <div style={{ color: ds.gray }}><Loading list /></div>
  if (edit) return <MenuForm key={edit.id || 'new'} property={property} item={edit === 'new' ? null : edit} options={options} categories={menu.map((m) => m.category).filter(Boolean)} setErr={setErr} onCancel={() => setEdit(null)} onDone={() => { setEdit(null); load() }} />
  const hide = (m) => updateMenuItem(m.id, { is_active: !m.is_active }).then(load).catch((e) => setErr(hospError(e)))
  const money = canManage
  const categories = [...new Set(menu.map((m) => m.category).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const shown = menuShown(menu, money ? chip : 'all', q, category)
  const now = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE)))
  const part = shown.slice((now - 1) * PAGE, now * PAGE)
  const grid = money ? 'minmax(170px,2.2fr) 100px 100px 100px minmax(110px,1fr) 34px' : 'minmax(170px,2.2fr) 110px 34px'
  const change = (fn) => (v) => { fn(v); setPage(1); setOpen('') }

  const costPill = (m) => {
    const sums = dishSums(m)
    if (sums && sums.percent !== null) return pill(sums.high ? '#FFF1D6' : '#E3F4EA', sums.high ? '#7A5300' : '#136B3A', `${sums.percent}%`)
    const why = (m.cost_missing || []).length ? `No cost for ${listed(m.cost_missing.slice(0, 2))}${m.cost_missing.length > 2 ? ` +${m.cost_missing.length - 2}` : ''}` : m.recipe.length === 0 ? 'No recipe' : '—'
    return pill('#EEF0F4', '#3B4254', why)
  }
  const sub = (m) => {
    const s = stockLine(m)
    return <>{m.category || OUTLET_LABEL[m.outlet]}{m.category && m.outlet !== 'restaurant' ? ` · ${OUTLET_LABEL[m.outlet]}` : ''} · <span style={{ color: s.color }}>{s.text}</span>{m.needs_prep === false ? ' · Ready at once' : ''}{!m.is_active ? ' · Hidden' : ''}</>
  }
  const thumb = (m) => (m.photo ? <img src={m.photo} alt="" loading="lazy" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 8, flex: 'none' }} /> : null)

  const detail = (m) => {
    const cols = money ? 'minmax(0,2fr) 110px 90px' : 'minmax(0,2fr) 110px'
    return (
      <div style={{ padding: phone ? '10px 12px 14px' : '10px 16px 14px', background: '#F5F8FE', borderBottom: `1px solid ${ds.border}`, display: 'grid', gap: 10 }}>
        {m.recipe.length === 0 ? <div style={{ color: ds.gray, fontSize: 13.5 }}>No ingredients yet, so this dish takes nothing out of stock.</div> : (
          <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, overflow: 'hidden' }}>
            <div style={{ ...headRow(cols), minHeight: 32, padding: '0 12px' }}><span>What goes into one plate</span><span>Amount</span>{money && <span>Cost</span>}</div>
            {m.recipe.map((r) => (
              <div key={r.product_id} style={{ ...bodyRow(cols, 36), padding: '0 12px' }}>
                <span style={{ minWidth: 0 }}><b>{r.label}</b> {r.prepared && pill('#EEF0F4', '#3B4254', 'prepared')}</span>
                <span>{amount(r.quantity, r.unit, r.prepared)}</span>
                {money && <span>{r.cost === null || r.cost === undefined ? <span style={{ color: ds.gray }}>no cost yet</span> : naira(r.cost)}</span>}
              </div>))}
          </div>)}
        {sections.some((x) => m.section_prices?.[x.id]) && <div style={{ color: ds.gray, fontSize: 13.5 }}>
          {sections.filter((x) => m.section_prices?.[x.id]).map((x) => `${x.name}: ${m.section_prices[x.id].not_sold ? 'not sold' : naira(toNaira(m.section_prices[x.id].price_kobo))}`).join(' · ')}</div>}
        {canManage && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={small} onClick={() => setEdit(m)}>Edit dish and recipe</button>
          {sections.length > 0 && <button type="button" style={small} onClick={() => {
            setPriceFor(priceFor === m.id ? '' : m.id)
            setDraft(Object.fromEntries(sections.map((x) => { const o = m.section_prices?.[x.id]; return [x.id, { price: o && !o.not_sold && o.price_kobo != null ? String(toNaira(o.price_kobo)) : '', notSold: !!o?.not_sold }] })))
          }}>Prices by sales point</button>}
          <button type="button" style={small} onClick={() => hide(m)}>{m.is_active ? 'Hide' : 'Show'}</button>
          <label style={{ ...small, display: 'inline-flex', alignItems: 'center', position: 'relative', cursor: busy ? 'wait' : 'pointer' }}>
            {m.photo ? 'Change photo' : 'Add photo'}
            <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
              onChange={async (e) => {
                const f = e.target.files?.[0]; e.target.value = ''
                if (!f) return
                setBusy(true); setErr('')
                try { await uploadMenuPhoto(m.id, f); load() } catch (er) { setErr(hospError(er)) } finally { setBusy(false) }
              }} />
          </label>
          {m.photo && <button type="button" style={small} disabled={busy} onClick={() => { setBusy(true); removeMenuPhoto(m.id).then(load).catch((er) => setErr(hospError(er))).finally(() => setBusy(false)) }}>Remove photo</button>}
        </div>}
        {canManage && priceFor === m.id && (
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>Leave a price empty to use the normal price ({naira(toNaira(m.price_kobo))}).</div>
            {sections.map((x) => (
              <div key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ width: 130, color: ds.dark }}>{x.name}</span>
                <input aria-label={`${m.name} price in ${x.name}`} inputMode="decimal" style={{ ...inp, ...tap, width: 150 }} placeholder="Normal price" disabled={draft[x.id]?.notSold}
                  value={draft[x.id]?.price || ''} onChange={(e) => setDraft({ ...draft, [x.id]: { ...draft[x.id], price: e.target.value.replace(/[^0-9.]/g, '') } })} />
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, color: ds.dark }}>
                  <input type="checkbox" checked={!!draft[x.id]?.notSold} onChange={(e) => setDraft({ ...draft, [x.id]: { ...draft[x.id], notSold: e.target.checked } })} />Not sold here</label>
              </div>))}
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy}
                onClick={async () => {
                  setBusy(true); setErr('')
                  try {
                    await setSectionPrices(m.id, sections.map((x) => ({ section_id: x.id, price_kobo: draft[x.id]?.notSold || !draft[x.id]?.price ? null : toKobo(draft[x.id].price), not_sold: !!draft[x.id]?.notSold })))
                    setPriceFor(''); load()
                  } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
                }}>Save prices</button>
              <button type="button" style={{ ...btnG, ...tap }} onClick={() => setPriceFor('')}>Cancel</button>
            </div>
          </div>)}
      </div>)
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}>
          <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input aria-label="Search dish" placeholder="Search dish" value={q} maxLength={60} onChange={(e) => change(setQ)(e.target.value)} style={{ ...inp, width: '100%', minHeight: 38, boxSizing: 'border-box', paddingLeft: 36 }} />
        </div>
        {categories.length > 0 && (
          <Drop label={category || 'All categories'} active={!!category} width={220}>
            {(close) => <Radios name="Category" value={category} items={[['', 'All categories'], ...categories.map((c) => [c, c])]} onChange={(v) => { change(setCategory)(v); close() }} />}
          </Drop>)}
        {canManage && <button type="button" style={{ ...btnP, minHeight: 36, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setEdit('new')}><Plus size={16} aria-hidden="true" />New dish</button>}
      </div>
      {money && (() => {
        const bare = menu.filter((m) => m.is_active && m.recipe.length === 0).length
        return bare > 0 ? (
          <div role="note" style={{ background: '#FFF6E0', borderRadius: 10, padding: '10px 12px', fontSize: 13.5, lineHeight: 1.45, color: '#7A5300', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ flex: '1 1 260px' }}>{bare} of your {menu.filter((m) => m.is_active).length} dishes have no recipe yet. Until they have one, selling them takes nothing out of stock, so stock and cost figures are too low.</span>
            {chip !== 'norecipe' && <button type="button" onClick={() => { setChip('norecipe'); setPage(1) }} style={{ border: 0, background: 'none', padding: 0, color: '#7A5300', fontWeight: 800, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Show them</button>}
          </div>) : null
      })()}
      {money && menu.some((m) => m.needs_prep === false) && chip === 'all' && !q && (
        <div role="note" style={{ background: '#F5F8FE', borderRadius: 10, padding: '10px 12px', fontSize: 13.5, lineHeight: 1.45, color: '#1F3C88' }}>
          {menu.filter((m) => m.needs_prep === false).length} items are <b>Ready at once</b>: they go straight to the waiter and never show on Kitchen &amp; bar. Open <b>Edit dish and recipe</b> and turn on <b>Needs preparing</b> for anything the bar pours or mixes.</div>)}
      {money && <QuietTabs label="Filter" items={MENU_CHIPS.map(([id, label]) => [id, label, menuShown(menu, id, '', '').length])} value={chip} onChange={change(setChip)} phone={phone} />}
      <ListFrame height={phone ? null : 'max(420px, calc(100dvh - 330px))'}>
        {!phone && <div style={headRow(grid)}><span>Dish</span><span>Price</span>{money && <><span>Food cost</span><span>You make</span><span>Cost of price</span></>}<span /></div>}
        <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
          {shown.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>{menu.length === 0 ? 'The menu is empty.' : 'Nothing matches that.'}</p>}
          {part.map((m) => {
            const sums = money ? dishSums(m) : null
            const isOpen = open === m.id
            const toggle = () => { setOpen(isOpen ? '' : m.id); setPriceFor('') }
            const chevron = <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? 'Close' : 'Open'} ${m.name}`} onClick={(e) => { e.stopPropagation(); toggle() }}
              style={{ ...btnG, width: 34, minHeight: 34, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>{isOpen ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}</button>
            return (
              <div key={m.id} style={{ opacity: m.is_active ? 1 : 0.6 }}>
                {phone ? (
                  <div onClick={toggle} style={{ padding: '10px 12px', borderBottom: `1px solid ${ds.border}`, display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer' }}>
                    {thumb(m)}
                    <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 14.5 }}>{m.name}</b>
                      <div style={{ fontSize: 12.5, color: ds.gray }}>{sub(m)}</div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 4, fontSize: 13.5 }}><b>{naira(toNaira(m.price_kobo))}</b>
                        {money && sums && <span style={{ color: ds.gray }}>you make {naira(sums.make)}</span>}{money && costPill(m)}</div></div>
                    {chevron}
                  </div>
                ) : (
                  <div onClick={toggle} style={{ ...bodyRow(grid, 56), cursor: 'pointer', background: isOpen ? '#F5F8FE' : '#fff' }}>
                    <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>{thumb(m)}<span style={{ minWidth: 0 }}>
                      <span style={{ ...clip, display: 'block', fontWeight: 700 }}>{m.name}</span><span style={{ ...clip, display: 'block', fontSize: 12, color: ds.gray }}>{sub(m)}</span></span></span>
                    <span>{naira(toNaira(m.price_kobo))}</span>
                    {money && <><span>{sums ? naira(sums.food) : <span style={{ color: ds.gray }}>—</span>}</span>
                      <span style={{ fontWeight: 700, color: sums && sums.make < 0 ? '#C0392B' : ds.dark }}>{sums ? naira(sums.make) : <span style={{ color: ds.gray, fontWeight: 400 }}>—</span>}</span>
                      <span style={{ minWidth: 0, overflow: 'hidden' }}>{costPill(m)}</span></>}
                    {chevron}
                  </div>)}
                {isOpen && detail(m)}
              </div>)
          })}
        </div>
        <Pager page={now} size={PAGE} total={shown.length} noun={shown.length === 1 ? 'dish' : 'dishes'} onPage={(p) => { setPage(p); setOpen('') }} numbers={!phone} />
      </ListFrame>
    </div>
  )
}
