/**
 * STOCK-ONE-1: one Stock screen for a hotel. Everything kept or sold is in one list with what each place holds; the everyday
 * jobs are four buttons; tapping an item changes its details, price and quantities. Every change goes through the same
 * forms and server rules as before.
 */
import { useCallback, useEffect, useState } from 'react'
import { Search, PackagePlus, ArrowRightLeft, Calculator, Plus, MoreHorizontal, ArrowLeft } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { lab, inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { getStock, stockError } from '../../services/inventory.service'
import { getStockItems, getStockTemplate, getMenu, getAddItemSetup, updateStockItem, archiveStockItem, updateMenuItem, getProperties, hospError, toNaira, toKobo } from '../../services/hospitality.service'
import { ReceiveStock, AdjustStock } from '../inventory/StockForms'
import { MoveStock } from '../inventory/StockTransfers'
import StockCount from '../inventory/StockCount'
import StockItemPanel from '../inventory/StockItemPanel'
import InventoryModule from '../inventory/InventoryModule'
import StockTab, { Receive } from './StockTab'
import AddItemDialog from './AddItemDialog'
import { SetupServices } from './ServiceDesk'
import StockImport from './StockImport'
import { LevelsDialog } from './StockLevels'
import { ExpiryPanel } from './StockExtras'
import { TrailPanel } from './StockReports'
import StockSheet from './StockSheet'
import ShiftCounts from './ShiftCounts'
import { Dialog } from './BookingScreenParts'
import { ListFrame, Pager, Dot } from './listUi'
import { headRow, bodyRow, clip } from './listStyles'
import { Drop } from './toolbarUi'
import { goHosp } from './hospNav'
import { useBranch } from './branchStore'
import { hubRows, filterRows, columns, qtyText, samePrice, KIND_LABEL } from './hubLogic'

const PAGE = 25
const tap = { minHeight: 44 }
const full = { ...inp, ...tap, width: '100%', boxSizing: 'border-box' }
const link = { border: 0, background: 'none', color: '#1A4FB5', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit', minHeight: 36, padding: 0 }
const chipStyle = (on) => ({ minHeight: 36, padding: '0 14px', borderRadius: 999, border: `1px solid ${on ? '#2467E3' : '#D5DCE9'}`, background: on ? '#E2ECFD' : '#fff', fontWeight: 700, fontSize: 13, color: ds.dark, cursor: 'pointer', fontFamily: 'inherit' })
const priceText = (p) => (!p.length ? '—' : samePrice(p) ? naira(toNaira(p[0].price_kobo)) : 'By branch')

function ItemPanel({ property, item, cols, canPrice, phone, onClose, onSaved, onAction, onDetails, setErr }) {
  const h = item.item
  const [f, setF] = useState({ name: item.title, category: item.category, kind: item.kind, low: h?.low_at ?? '' })
  const groups = !canPrice || !item.prices.length ? [] : samePrice(item.prices) ? [{ label: 'Selling price (₦)', list: item.prices }] : item.prices.map((p) => ({ label: `Price at ${p.branch} (₦)`, list: [p] }))
  const [price, setPrice] = useState(() => groups.map((g) => String(toNaira(g.list[0].price_kobo))))
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const [trail, setTrail] = useState(false)
  const [sure, setSure] = useState(false)
  const save = async () => {
    setBusy(true); setFail('')
    try {
      if (h) {
        await updateStockItem(item.product_id, { name: f.name.trim(), kind: f.kind, unit: item.unit,
          ...(f.category.trim() !== item.category ? { category: f.category.trim() } : {}),
          ...(String(f.low) !== String(h.low_at ?? '') ? { low_at: Number(f.low) > 0 ? f.low : '', low_unit: item.unit } : {}) })
      }
      if (canPrice && f.name.trim() !== item.title) {          // the menu entry that sells it takes the new name too
        for (const p of item.prices) if (p.name === item.title) await updateMenuItem(p.menu_id, { name: f.name.trim() })
      }
      for (let i = 0; i < groups.length; i += 1) {
        const kobo = toKobo(price[i])
        if (kobo > 0) for (const p of groups[i].list) if (kobo !== p.price_kobo) await updateMenuItem(p.menu_id, { price_kobo: kobo })
      }
      onSaved(`${f.name.trim()} saved.`)
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  const preset = (locationId) => ({ product_id: item.product_id, title: item.title, variant: item.variant, sizes: item.variant ? [item.variant] : [], location_id: locationId })
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  if (trail) return <Dialog title={item.name} onClose={() => setTrail(false)} phone={phone} width={760}><TrailPanel property={property} item={h} setErr={setErr} onClose={() => setTrail(false)} /></Dialog>
  return (
    <Dialog title={item.name} subtitle={KIND_LABEL[item.kind]} onClose={onClose} phone={phone} width={600}>
      {fail && <div role="alert" style={errBox}>{fail}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
        {h && <div style={{ gridColumn: '1 / -1' }}><label style={lab} htmlFor="hub-n">Name</label><input id="hub-n" style={full} maxLength={80} value={f.name} onChange={(e) => set('name', e.target.value)} /></div>}
        {h && <div><label style={lab} htmlFor="hub-c">Category</label><input id="hub-c" style={full} maxLength={40} value={f.category} onChange={(e) => set('category', e.target.value)} /></div>}
        {h && <div><label style={lab} htmlFor="hub-k">Type</label><select id="hub-k" style={full} value={f.kind} onChange={(e) => set('kind', e.target.value)}>
          {['drink', 'shop', 'ingredient', 'consumable'].map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></div>}
        {groups.map((g, i) => <div key={g.label}><label style={lab} htmlFor={`hub-p${i}`}>{g.label}</label><input id={`hub-p${i}`} style={full} inputMode="decimal" value={price[i]} onChange={(e) => setPrice((x) => x.map((v, n) => (n === i ? e.target.value.replace(/[^\d.]/g, '') : v)))} /></div>)}
        {h && <div><label style={lab} htmlFor="hub-l">Warn me at or below ({item.unit})</label><input id="hub-l" style={full} inputMode="numeric" value={f.low} onChange={(e) => set('low', e.target.value.replace(/\D/g, ''))} /></div>}
      </div>
      {!item.prices.length && ['drink', 'shop'].includes(item.kind) && <p style={{ color: ds.gray, fontSize: 13.5 }}>Not on sale yet. <button type="button" style={link} onClick={() => goHosp('hosp-rb', { tab: 'menu' })}>Add it to the Menu with a price</button></p>}
      <button type="button" style={{ ...disabled(btnP, busy || !f.name.trim()), ...tap, width: '100%', marginTop: 12 }} disabled={busy || !f.name.trim()} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
      {item.kind !== 'game' && (
        <div style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <b style={{ flex: 1, color: ds.dark }}>Where it is · {qtyText(item.total, item.unit)}{item.unit === 'pcs' ? ' pcs' : ''}</b>
            <button type="button" style={link} onClick={() => onAction('came', preset())}>+ Stock came in</button>
          </div>
          {cols.map((l) => (
            <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: `1px solid ${ds.border}` }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}>{l.name}</span>
              <b style={{ minWidth: 56, textAlign: 'right' }}>{qtyText(item.places[l.id], item.unit)}</b>
              <button type="button" style={{ ...btnG, minHeight: 36, padding: '0 12px' }} disabled={!(Number(item.places[l.id]) > 0)} onClick={() => onAction('move', preset(l.id))}>Move</button>
              <button type="button" style={{ ...btnG, minHeight: 36, padding: '0 12px' }} onClick={() => onAction('adjust', preset(l.id))}>Correct</button>
            </div>))}
          {!(item.total > 0) && <div style={{ color: ds.gray, fontSize: 13 }}>None anywhere at the moment.</div>}
        </div>)}
      {h && (
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 14 }}>
          <button type="button" style={link} onClick={() => setTrail(true)}>History</button>
          <button type="button" style={link} onClick={onDetails}>Cost price and barcode</button>
          <button type="button" style={{ ...link, color: '#9B2C2C' }} onClick={() => (sure ? archiveStockItem(item.product_id).then(() => onSaved(`${item.name} archived.`)).catch((e) => setFail(hospError(e))) : setSure(true))}>{sure ? 'Tap again to archive' : 'Archive'}</button>
        </div>)}
    </Dialog>
  )
}

export default function StockHub({ property }) {
  const phone = useIsMobile()
  const [view, setView] = useState('list')              // list | count | kitchen | tools | sheet | shift
  const [stock, setStock] = useState(null)
  const [items, setItems] = useState([])
  const [menus, setMenus] = useState([])
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [chip, setChip] = useState('all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [win, setWin] = useState(null)                  // { type, key?, preset?, row? }
  const [bump, setBump] = useState(0)
  const load = useCallback(() => {
    getStock().then((r) => { setStock(r); setErr('') }).catch((e) => { setErr(stockError(e, 'Could not load your stock. Please refresh.')); setStock((s) => s || { items: [], locations: [] }) })
    getStockItems(property.id).then(setItems).catch((e) => setErr(hospError(e)))
    getAddItemSetup(property.id).then((s) => Promise.all((s.branches || []).map((b) => getMenu(b.id, true).then((list) => ({ branch: b.name, items: list }))))).then(setMenus).catch(() => setMenus([]))
    setBump((n) => n + 1)
  }, [property.id])
  useEffect(() => { load() }, [load])

  const locations = stock?.locations || []
  const rows = hubRows(stock?.items, items, menus)
  const cols = columns(locations, rows)
  const shown = filterRows(rows, chip, q)
  const now = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE)))
  const part = shown.slice((now - 1) * PAGE, now * PAGE)
  const canSettings = !!stock?.can_settings
  const done = (text) => { setWin(null); setMsg(text); load() }
  const close = () => { setWin(null); load() }
  const act = (type, preset) => {
    const item = items.find((i) => i.product_id === preset?.product_id)
    setWin({ type: type === 'came' && item?.track_expiry ? 'expiry' : type, preset, item })
  }
  const template = () => getStockTemplate(property.id, 'xlsx').then((b) => {
    const url = URL.createObjectURL(b)
    const a = document.createElement('a')
    a.href = url; a.download = 'opsra-stock-template.xlsx'
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }).catch((e) => setErr(hospError(e)))

  const back = <button type="button" style={{ ...btnG, minHeight: 40, display: 'inline-flex', alignItems: 'center', gap: 6, justifySelf: 'start', marginBottom: 10 }} onClick={() => { setView('list'); load() }}><ArrowLeft size={16} aria-hidden="true" />Back to Stock</button>
  if (view !== 'list') {
    return (
      <div style={{ padding: phone ? 12 : 20 }}>
        {back}
        {err && <div role="alert" style={errBox}>{err}</div>}
        {view === 'count' && <StockCount locations={locations} onChanged={load} />}
        {view === 'sheet' && <StockSheet property={property} />}
        {view === 'shift' && <ShiftCounts property={property} />}
        {view === 'kitchen' && <StockTab property={property} canStock canManage={canSettings} setErr={setErr} onGoMenu={() => goHosp('hosp-rb', { tab: 'menu' })} />}
        {view === 'tools' && <InventoryModule />}
      </div>)
  }

  const big = (icon, title, sub, run, main) => (
    <button type="button" onClick={run} style={{ flex: phone ? '1 1 45%' : 1, textAlign: 'left', padding: '10px 14px', minHeight: 60, borderRadius: 12, border: `1px solid ${main ? '#2467E3' : '#D5DCE9'}`, background: main ? '#2467E3' : '#fff', color: main ? '#fff' : ds.dark, cursor: 'pointer', fontFamily: 'inherit' }}>
      <span style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 800, fontSize: 15 }}>{icon}{title}</span>
      {!phone && <span style={{ display: 'block', fontSize: 12.5, opacity: 0.8, marginTop: 2 }}>{sub}</span>}
    </button>)
  const chips = [['all', 'All'], ['drink', 'Drinks'], ['shop', 'Shop items'], ['ingredient', 'Ingredients'], ['consumable', 'Room supplies'], ['game', 'Games'], ['low', `Low or out · ${rows.filter((r) => r.low).length}`]]
    .filter(([id]) => id === 'all' || id === 'low' || rows.some((r) => r.kind === id))
  const grid = `minmax(170px,1.6fr) 100px 100px ${cols.map(() => 'minmax(90px,1fr)').join(' ')}`
  const lowDot = (r) => (r.low ? <Dot k={r.total <= 0 ? 'pay' : 'new'} text={r.total <= 0 ? 'Out' : 'Low'} /> : null)
  const openItem = win?.type === 'item' ? rows.find((r) => r.key === win.key) : null
  const more = [['Low-stock levels', () => setWin({ type: 'levels' })], ['Upload a spreadsheet', () => setWin({ type: 'import' })], ['Download template', template],
    ['Archived items and kitchen list', () => setView('kitchen')], ['Purchase orders, reports and more', () => setView('tools')]]

  return (
    <div style={{ padding: phone ? 12 : 20, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, fontSize: 20, color: ds.dark, flex: 1 }}>Stock</h1>
        <div style={{ position: 'relative', flex: phone ? '1 1 100%' : '0 1 300px' }}>
          <Search size={16} aria-hidden="true" color={ds.gray} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input aria-label="Find a stock item" placeholder="Find anything…" value={q} maxLength={60} onChange={(e) => { setQ(e.target.value); setPage(1) }} style={{ ...inp, width: '100%', boxSizing: 'border-box', paddingLeft: 36 }} />
        </div>
        <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => setView('sheet')}>Daily stock sheet</button>
        <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => setView('shift')}>Shift counts</button>
        <Drop label="More" icon={<MoreHorizontal size={15} aria-hidden="true" />} width={270}>
          {(shut) => <div style={{ display: 'grid' }}>{more.map(([t, run]) => <button key={t} type="button" style={{ ...link, color: ds.dark, textAlign: 'left', padding: '0 10px', minHeight: 42 }} onClick={() => { shut(); run() }}>{t}</button>)}</div>}
        </Drop>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {big(<PackagePlus size={17} aria-hidden="true" />, 'Stock came in', 'Record a delivery', () => setWin({ type: 'came' }), true)}
        {big(<ArrowRightLeft size={17} aria-hidden="true" />, 'Move stock', 'Store to front desk or kitchen', () => setWin({ type: 'move' }))}
        {big(<Calculator size={17} aria-hidden="true" />, 'Count stock', 'Fix what the system says', () => setView('count'))}
        {big(<Plus size={17} aria-hidden="true" />, 'New item', 'Drink, food, supply', () => setWin({ type: 'new' }))}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{chips.map(([id, t]) => <button key={id} type="button" aria-pressed={chip === id} style={chipStyle(chip === id)} onClick={() => { setChip(id); setPage(1) }}>{t}</button>)}</div>
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      {err && <div role="alert" style={errBox}>{err}</div>}
      {stock && stock.settings && !stock.settings.enabled && <div style={{ color: '#9A4B00', fontSize: 14 }}>Stock tracking is off. <button type="button" style={link} onClick={() => setView('tools')}>Turn it on in Settings</button></div>}
      <ExpiryPanel property={property} canStock setErr={setErr} refreshKey={bump} onChanged={load} />
      {!stock ? <div style={{ color: ds.gray }}><Loading list /></div> : (
        <ListFrame height={phone ? null : 'fill'}>
          <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
            {!phone && <div style={{ ...headRow(grid), position: 'sticky', top: 0, zIndex: 1, background: '#F6F8FC' }}><span>Item</span><span>Type</span><span style={{ textAlign: 'right' }}>Selling price</span>{cols.map((l) => <span key={l.id} title={l.name} style={{ ...clip, textAlign: 'right' }}>{l.name}</span>)}</div>}
            {shown.length === 0 && <p style={{ color: ds.gray, margin: 0, padding: 16 }}>{rows.length ? 'Nothing matches that.' : 'Nothing here yet. Tap New item, or upload a spreadsheet under More.'}</p>}
            {part.map((r) => (phone ? (
              <button key={r.key} type="button" onClick={() => setWin({ type: 'item', key: r.key })} style={{ display: 'flex', gap: 10, width: '100%', textAlign: 'left', padding: '10px 12px', border: 0, borderBottom: `1px solid ${ds.border}`, background: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
                <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', color: ds.dark, fontSize: 14 }}>{r.name}</b><span style={{ color: ds.gray, fontSize: 12.5 }}>{[KIND_LABEL[r.kind], r.prices.length ? priceText(r.prices) : ''].filter(Boolean).join(' · ')}</span></span>
                <span style={{ textAlign: 'right' }}><b style={{ color: ds.dark, fontSize: 14 }}>{r.total === null ? '' : qtyText(r.total, r.unit)}</b><span style={{ display: 'block' }}>{lowDot(r)}</span></span>
              </button>
            ) : (
              <button key={r.key} type="button" onClick={() => setWin({ type: 'item', key: r.key })} style={{ ...bodyRow(grid, 44), width: '100%', textAlign: 'left', border: 0, borderTop: `1px solid ${ds.border}`, background: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
                <span style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}><b style={clip}>{r.name}</b>{lowDot(r)}</span>
                <span style={{ color: ds.gray }}>{KIND_LABEL[r.kind]}</span>
                <span style={{ textAlign: 'right' }}>{priceText(r.prices)}</span>
                {cols.map((l) => <span key={l.id} style={{ textAlign: 'right', fontWeight: 700 }}>{Number(r.places[l.id]) ? qtyText(r.places[l.id], r.unit) : '—'}</span>)}
              </button>)))}
          </div>
          <Pager page={now} size={PAGE} total={shown.length} noun={shown.length === 1 ? 'item' : 'items'} onPage={setPage} numbers={!phone} />
        </ListFrame>)}

      {openItem && <ItemPanel key={openItem.key} property={property} item={openItem} cols={cols} canPrice={canSettings} phone={phone} setErr={setErr} onClose={() => setWin(null)} onSaved={done} onAction={act}
        onDetails={() => setWin({ type: 'details', row: openItem.row })} />}
      {win?.type === 'details' && <StockItemPanel row={win.row} locations={locations} canManage={!!stock?.can_manage} canPrice={false} onClose={() => setWin(null)} onChanged={load}
        onReceive={(preset) => act('came', preset)} onAdjust={(preset) => act('adjust', preset)} />}
      {win?.type === 'came' && <ReceiveStock locations={locations} preset={win.preset} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'expiry' && <Receive property={property} item={win.item} phone={phone} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'move' && <MoveStock locations={locations} sendTo={stock?.send_to || locations} isOwner={!!stock?.is_owner} isManager={canSettings} preset={win.preset} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'adjust' && <AdjustStock locations={locations} preset={win.preset} onClose={() => setWin(null)} onDone={done} />}
      {win?.type === 'new' && <AddItemDialog property={property} onClose={close} onDone={done} onUpload={() => setWin({ type: 'import' })} onService={(branches) => setWin({ type: 'services', branches })} onChange={() => close()} />}
      {win?.type === 'services' && <SetupServices property={property} properties={win.branches} onClose={() => setWin(null)} onDone={() => done('Services saved.')} />}
      {win?.type === 'import' && <StockImport property={property} phone={phone} onClose={(again) => { setWin(null); if (again) load() }} onDone={setMsg} />}
      {win?.type === 'levels' && <LevelsDialog property={property} phone={phone} onClose={close} onSaved={setMsg} />}
    </div>
  )
}

// The menu entry: the branch chosen in the header decides which branch's prices and low-stock levels open first.
export function StockHubModule() {
  const [properties, setProperties] = useState(null)
  const [fail, setFail] = useState('')
  const propertyId = useBranch(properties || [])
  useEffect(() => { getProperties().then(setProperties).catch((e) => setFail(hospError(e))) }, [])
  if (fail) return <div style={{ padding: 20 }}><div role="alert" style={errBox}>{fail}</div></div>
  if (!properties) return <div style={{ padding: 20, color: ds.gray }}><Loading list /></div>
  const property = properties.find((p) => p.id === propertyId)
  if (!property) return <div style={{ padding: 20, color: ds.gray }}>Set up your property first under Home.</div>
  return <StockHub key={property.id} property={property} />
}
