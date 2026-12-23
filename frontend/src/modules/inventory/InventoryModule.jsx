/**
 * frontend/src/modules/inventory/InventoryModule.jsx
 * STOCK-1 — the Inventory page: stock per product + size (all locations or one), low-stock filter, Receive stock and
 * Adjust (managers), each product's panel, the full history, and (managers) the settings and locations.
 * Shown to every product mode, like Invoices.
 * STOCK-3 — Moves tab and Move stock (managers): stock sent between locations, received when it arrives.
 * REPORT-1 — Report tab (owners and admins): the inventory report with PDF / CSV downloads.
 * STOCK-4 — Requests tab (stock leaving a warehouse waits for the owner) and Records tab (approved movements by week,
 * month or dates). The Inventory Manager works the stock (receive, adjust, move, deliver); settings stay with managers.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { readScreen, writeScreen } from '../../utils/screenCache'   // SCREEN-SPEED-1
import {
  ArrowLeftRight, BarChart3, Barcode, Boxes, Calculator, CheckCheck, Columns3, FileText, Hand, History, Inbox, PackageCheck,
  PackagePlus, PauseCircle, Percent, Plus, Search, Settings, ShoppingCart, SlidersHorizontal, Tags, Truck, Upload,
} from 'lucide-react'
import SideMenu from '../../components/SideMenu'   // INV-NAV-1
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { getStock, getHolds, getAttention, stockError, isPlanBlocked } from '../../services/inventory.service'
import { card, inp, btnP, btnG, units, nairaShort, sizeText, th, td } from './stockUi'
import { ReceiveStock, AdjustStock } from './StockForms'
import StockItemPanel from './StockItemPanel'
import HistoryPage from './HistoryPage'                    // HISTORY-LIST-1
import ProductHistory from './ProductHistory'               // PRODUCT-HISTORY-1
import InventorySettings from './InventorySettings'
import InvoiceStockList from './InvoiceStockList'   // STOCK-2
import StockApprovals from './StockApprovals'       // STOCK-2b
import StockTransfers, { MoveStock } from './StockTransfers'   // STOCK-3
import InventoryReport from './InventoryReport'                 // REPORT-1
import StockRequests from './StockRequests'                     // STOCK-4
import MoveRecords from './MoveRecords'                         // STOCK-4
import OnHold, { CheckLine } from './OnHold'                    // HOLDS-1
import StockModal from './StockModal'
import AddProduct from './AddProduct'                           // TRACE-1
import InventoryImport from './InventoryImport'                 // INV-IMPORT-1
import StockCount from './StockCount'                           // COUNT-1
import PurchaseOrders from './PurchaseOrders'                   // PO-1
import BarcodeLabels from './BarcodeLabels'                     // BARCODE-1
import ProductCategories from './ProductCategories'             // INV-CAT-1
import ProductOffers from './ProductOffers'                     // DISCOUNT-1
import CompareLocations from './CompareLocations'                 // COMPARE-LOC-1

export default function InventoryModule() {
  const isMobile = useIsMobile()
  const isAdmin = useAuthStore((st) => st.hasPermission)('is_admin')   // owners count as admins
  const [tab, setTab] = useState('stock')
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [locationId, setLocationId] = useState('')
  const [low, setLow] = useState(false)
  const [data, setData] = useState(() => readScreen('inv-stock'))   // SCREEN-SPEED-1
  const [err, setErr] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [panel, setPanel] = useState(null)        // a row
  const [form, setForm] = useState(null)          // { kind: 'receive' | 'adjust', preset }
  const [note, setNote] = useState('')
  const [moved, setMoved] = useState(0)           // bumps the Moves list after Move stock
  const [check, setCheck] = useState(null)        // HOLDS-1: on hand = available + held + to deliver
  const [att, setAtt] = useState({})              // ATTN-1: numbers on the tab pills
  const [holdOf, setHoldOf] = useState(null)      // HOLDS-1: { filter, reason } behind a Held / To deliver number
  const [historyOf, setHistoryOf] = useState(null)   // PRODUCT-HISTORY-1: { product_id, variant, title } open on the History tab

  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(t) }, [q])
  const load = useCallback(() => getStock({ ...(dq ? { q: dq } : {}), ...(locationId ? { location_id: locationId } : {}), ...(low ? { low: true } : {}) })
    .then((r) => {
      setData(r); setErr('')
      if (!dq && !locationId && !low) writeScreen('inv-stock', r)
      if (r?.settings?.enabled) getHolds(locationId ? { location_id: locationId } : {}).then((h) => setCheck(h?.check || null)).catch(() => setCheck(null))
    })
    .catch((e) => {
      if (isPlanBlocked(e)) setBlocked(true)
      setErr(stockError(e, 'Could not load your stock. Please refresh.'))
      setData((d) => d || { items: [], locations: [], settings: {}, summary: {} })
    }), [dq, locationId, low])
  useEffect(() => { load() }, [load])
  const loadAtt = useCallback(() => getAttention().then((a) => setAtt(a || {})).catch(() => {}), [])   // a failed badge is just no badge
  useEffect(() => {
    loadAtt()
    const t = setInterval(() => { if (!document.hidden) loadAtt() }, 90000)
    return () => clearInterval(t)
  }, [loadAtt, tab, moved])

  if (blocked) {
    return (
      <div style={{ padding: isMobile ? 16 : 28 }}>
        <div style={{ ...card, maxWidth: 560 }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 19, color: ds.dark }}>Inventory</h2>
          <p style={{ color: ds.gray, margin: 0 }}>{err}</p>
        </div>
      </div>
    )
  }

  const canManage = !!data?.can_manage          // STOCK-4: managers and the Inventory Manager
  const canSettings = !!data?.can_settings
  const isOwner = !!data?.is_owner
  const waiting = data?.requests?.pending || 0
  const toSend = data?.requests?.approved || 0
  const enabled = !!data?.settings?.enabled
  const locations = data?.locations || []
  const sendTo = data?.send_to || locations   // BRANCHES-3b: stock can be sent to any branch
  const canMove = locations.some((l) => l.is_active) && sendTo.filter((l) => l.is_active).length > 1
  const s = data?.summary || {}
  const chip = (active, text, onClick, n = 0) => (
    <button key={text} type="button" onClick={onClick} aria-pressed={active} aria-label={n ? `${text}, ${n} waiting` : undefined}
      style={{ padding: '0 14px', minHeight: 36, borderRadius: 999, border: `1.5px solid ${active ? ds.teal : ds.border}`, background: active ? ds.mint : '#fff', color: ds.dark, fontWeight: 600, fontSize: 13.5, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
      {text}
      {n > 0 && <span aria-hidden="true" style={{ minWidth: 20, height: 20, padding: '0 6px', borderRadius: 999, background: '#D9480F', color: '#fff', fontSize: 11.5, fontWeight: 700, lineHeight: '20px', textAlign: 'center' }}>{n > 99 ? '99+' : n}</span>}
    </button>
  )
  const tile = (label, value, sub, tone) => (
    <div style={{ ...card, padding: '14px 16px', flex: '1 1 160px' }}>
      <div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: tone || ds.dark, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 12.5, color: ds.gray, marginTop: 2 }}>{sub}</div>}
    </div>
  )
  const lowBadge = <span style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 999, background: '#FFF3E0', color: '#C05A00', fontSize: 12, fontWeight: 700 }}>Low</span>
  const done = (text) => { setForm(null); setPanel(null); setNote(text); setMoved((n) => n + 1); load() }
  const filtered = !!(dq || locationId || low)
  const holdLink = (r, reason, n) => (   // HOLDS-1: the number opens what is holding it
    <button type="button" aria-label={`See what is holding ${n} of ${r.title} ${sizeText(r.variant)}`}
      onClick={(e) => { e.stopPropagation(); setHoldOf({ filter: { product_id: r.product_id, variant: r.variant, title: `${r.title} · ${sizeText(r.variant)}` }, reason: reason === 'held' ? '' : reason }) }}
      onKeyDown={(e) => e.stopPropagation()}
      style={{ border: 'none', background: 'none', padding: 0, color: ds.teal, fontWeight: 700, fontSize: 14, cursor: 'pointer', textDecoration: 'underline', fontFamily: ds.fontDm }}>{units(n)}</button>
  )

  const groups = [
    { label: 'Stock', items: [
      { key: 'stock', label: 'Stock', icon: Boxes },
      { key: 'compare', label: 'Compare', icon: Columns3, show: enabled && locations.filter((l) => l.is_active).length > 1 },   // COMPARE-LOC-1
      { key: 'held', label: 'Held', icon: Hand, show: enabled },
      { key: 'hold', label: 'On hold', icon: PauseCircle, show: enabled },
      { key: 'moves', label: 'Moves', icon: ArrowLeftRight, n: att.moves || 0, show: enabled && sendTo.length > 1 },
    ] },
    { label: 'Work to do', items: [
      { key: 'deliver', label: 'To deliver', icon: PackageCheck, n: att.to_deliver || 0, show: enabled },
      { key: 'requests', label: 'Requests', icon: Inbox, n: isOwner ? waiting : toSend, show: enabled && (canManage || isOwner) },
      { key: 'approvals', label: 'Approvals', icon: CheckCheck, n: att.approvals || 0, show: enabled && canSettings },
      { key: 'count', label: 'Count', icon: Calculator, n: att.counts || 0, show: enabled && canManage },
      { key: 'orders', label: 'Orders', icon: ShoppingCart, n: att.orders || 0, show: enabled && canManage },
    ] },
    { label: 'Products', items: [
      { key: 'categories', label: 'Categories', icon: Tags, show: canSettings },
      { key: 'offers', label: 'Offers', icon: Percent, show: canSettings },
      { key: 'barcodes', label: 'Barcodes', icon: Barcode, show: enabled && canManage },
    ] },
    { label: 'Look back', items: [
      { key: 'history', label: 'History', icon: History, show: enabled },
      { key: 'records', label: 'Records', icon: FileText, show: enabled && (canManage || isOwner) },
      { key: 'report', label: 'Report', icon: BarChart3, show: enabled && isAdmin },
    ] },
    { label: 'Setup', items: [
      { key: 'settings', label: 'Settings', icon: Settings, show: canSettings },
    ] },
  ]

  return (
    <>
      <SideMenu title="Inventory" icon={Boxes} value={tab} onChange={(k) => { setHistoryOf(null); setTab(k) }} groups={groups} actions={<>
        {canSettings && <button type="button" style={btnG} onClick={() => setForm({ kind: 'product' })}><Plus size={16} />Add product</button>}
        {canSettings && <button type="button" style={btnG} onClick={() => setForm({ kind: 'upload' })}><Upload size={16} />Upload a spreadsheet</button>}
        {canManage && enabled && <>
          <button type="button" style={btnG} onClick={() => setForm({ kind: 'adjust' })}><SlidersHorizontal size={16} />Adjust</button>
          {canMove && <button type="button" style={btnG} onClick={() => setForm({ kind: 'move' })}><Truck size={16} />Move stock</button>}
          <button type="button" style={btnP} onClick={() => setForm({ kind: 'receive' })}><PackagePlus size={16} />Receive stock</button>
        </>}
      </>}>
      {enabled && isOwner && waiting > 0 && tab !== 'requests' && (
        <button type="button" onClick={() => setTab('requests')}
          style={{ ...card, width: '100%', textAlign: 'left', cursor: 'pointer', marginBottom: 14, padding: '12px 16px', background: '#FFF8EE', borderColor: '#F3D2A6', color: '#8A4B00', fontWeight: 600, fontSize: 14, fontFamily: ds.fontDm }}>
          {waiting} stock request{waiting === 1 ? '' : 's'} waiting for your approval. Open Requests
        </button>
      )}
      {note && <div role="status" style={{ background: '#EEF9F1', border: '1px solid #BFE5CB', color: '#1A7A40', borderRadius: 10, padding: '10px 14px', marginBottom: 14, fontSize: 14, display: 'flex', gap: 10 }}>
        <span style={{ flex: 1 }}>{note}</span><button type="button" onClick={() => setNote('')} style={{ border: 'none', background: 'none', color: '#1A7A40', cursor: 'pointer', fontWeight: 600 }}>Close</button></div>}

      {tab === 'settings' && canSettings ? <InventorySettings onChanged={load} />
        : tab === 'compare' && enabled ? <CompareLocations onBack={() => setTab('stock')} />
        : tab === 'requests' && enabled ? <StockRequests onChanged={load} reloadKey={moved} />
        : tab === 'count' && enabled && canManage ? <StockCount locations={locations} onChanged={load} />
        : tab === 'orders' && enabled && canManage ? <PurchaseOrders locations={locations} onChanged={load} />
        : tab === 'barcodes' && enabled && canManage ? <BarcodeLabels onChanged={load} />
        : tab === 'categories' && canSettings ? <ProductCategories onChanged={load} />
        : tab === 'offers' && canSettings ? <ProductOffers />
        : tab === 'records' && enabled ? <MoveRecords locations={locations} />
        : tab === 'history' && enabled ? (
          <>
            {historyOf && <ProductHistory key={`${historyOf.product_id}|${historyOf.variant}`} product={historyOf} locations={locations} onBack={() => setHistoryOf(null)} />}
            <div style={{ display: historyOf ? 'none' : 'block' }}><HistoryPage locations={locations} onOpen={setHistoryOf} /></div>
          </>
        )
        : tab === 'report' && enabled && isAdmin ? <InventoryReport locations={locations} />
        : tab === 'approvals' && enabled && canSettings ? <StockApprovals onChanged={load} />
        : tab === 'moves' && enabled ? <StockTransfers canManage={canManage} onChanged={load} reloadKey={moved} />
        : tab === 'hold' && enabled ? <OnHold locations={locations} onChanged={load} />
        : (tab === 'deliver' || tab === 'held') && enabled ? <InvoiceStockList key={tab} kind={tab} locations={locations} onChanged={load} />
        : data && !enabled ? (
          <div style={{ ...card, maxWidth: 620 }}>
            <Boxes size={30} color={ds.teal} />
            <h2 style={{ margin: '10px 0 6px', fontSize: 18, color: ds.dark }}>Keep your stock in Opsra</h2>
            <p style={{ color: ds.gray, margin: '0 0 14px' }}>Track stock per store or warehouse, receive deliveries, record damage and stock counts, and see what is running low.
              {canSettings ? ' Turn it on in Settings; today\'s numbers are copied in for you.' : ' Ask your business owner or operations manager to turn it on.'}</p>
            {canSettings && <button type="button" style={btnP} onClick={() => setTab('settings')}>Set up stock</button>}
          </div>
        ) : (
        <>
          {data && <CheckLine check={check} onShow={() => setTab('hold')} />}
          {data && (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
              {tile('Available to sell', units(s.units_available), `${units(s.units_on_hand)} on hand`)}
              {tile('Low stock', units(s.low), `product size${s.low === 1 ? '' : 's'} at or below the level`, s.low ? '#C05A00' : undefined)}
              {canManage && s.stock_value !== undefined && tile('Stock value', nairaShort(s.stock_value), s.missing_cost ? `${units(s.missing_cost)} without a cost price` : 'at cost price')}
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ position: 'relative', flex: '1 1 240px' }}>
              <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 12, top: 13 }} />
              <input style={{ ...inp, paddingLeft: 34 }} placeholder="Search product, size or SKU" aria-label="Search product, size or SKU" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
            </div>
            <select aria-label="Location" style={{ ...inp, width: 'auto', minWidth: 180 }} value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">All locations</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}{l.is_active ? '' : ' (off)'}</option>)}
            </select>
            {chip(low, 'Low stock only', () => setLow((v) => !v))}
            {enabled && locations.filter((l) => l.is_active).length > 1 && chip(false, 'Compare locations', () => setTab('compare'))}
          </div>

          {err && <p role="alert" style={{ color: ds.red }}>{err}</p>}
          {!data && <p style={{ color: ds.gray }}><Loading list /></p>}
          {data && data.items.length === 0 && !err && (
            <div style={{ ...card, textAlign: 'center', padding: 36 }}>
              <Boxes size={30} color={ds.teal} />
              <p style={{ color: ds.dark, fontWeight: 600, margin: '10px 0 4px' }}>{filtered ? 'Nothing matches these filters' : 'No products yet'}</p>
              <p style={{ color: ds.gray, margin: 0 }}>{filtered ? 'Try another filter or clear the search.' : 'Add products to your catalogue first, then receive stock for them.'}</p>
            </div>
          )}
          {data && data.items.length > 0 && (isMobile ? (
            <div style={{ display: 'grid', gap: 10 }}>
              {data.items.map((r) => (
                <button key={`${r.product_id}|${r.variant}`} type="button" onClick={() => setPanel(r)}
                  style={{ ...card, padding: 14, textAlign: 'left', cursor: 'pointer', display: 'grid', gap: 6, fontFamily: ds.fontDm }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <b style={{ color: ds.dark }}>{r.title}</b>
                    <span style={{ whiteSpace: 'nowrap' }}><b style={{ color: ds.dark }}>{units(r.available)}</b>{r.low && lowBadge}</span>
                  </div>
                  <div style={{ color: ds.gray, fontSize: 13.5 }}>{sizeText(r.variant)} · {units(r.on_hand)} on hand{r.held ? ` · ${units(r.held)} held` : ''}{r.sold_pending ? ` · ${units(r.sold_pending)} to deliver` : ''}{r.in_transit_in ? ` · ${units(r.in_transit_in)} on the way` : ''}</div>
                </button>
              ))}
            </div>
          ) : (
            <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: ds.light, color: ds.gray, textAlign: 'left' }}>
                    <th style={th}>Product</th><th style={th}>Size</th><th style={th}>SKU</th>
                    {['On hand', 'Held', 'To deliver', 'Available', 'Low at'].map((h) => <th key={h} style={{ ...th, textAlign: 'right' }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((r) => (
                    <tr key={`${r.product_id}|${r.variant}`} onClick={() => setPanel(r)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setPanel(r) }}
                      style={{ borderTop: `1px solid ${ds.border}`, cursor: 'pointer' }}>
                      <td style={{ ...td, fontWeight: 600, color: ds.dark }}>{r.title}{!r.product_active && <span style={{ color: ds.gray, fontWeight: 400 }}> (archived)</span>}{r.category && <div style={{ color: ds.gray, fontWeight: 400, fontSize: 12 }}>{r.category}</div>}</td>
                      <td style={td}>{sizeText(r.variant)}{r.old_size && <span style={{ color: ds.gray }}> (old size)</span>}</td>
                      <td style={{ ...td, color: ds.gray }}>{r.sku || '—'}</td>
                      <td style={{ ...td, textAlign: 'right' }}>{units(r.on_hand)}{r.in_transit_in ? <div style={{ color: ds.gray, fontSize: 12 }}>+{units(r.in_transit_in)} on the way</div> : null}</td>
                      <td style={{ ...td, textAlign: 'right', color: r.held ? ds.dark : ds.gray }}>{r.held ? holdLink(r, 'held', r.held) : units(r.held)}</td>
                      <td style={{ ...td, textAlign: 'right', color: r.sold_pending ? ds.dark : ds.gray }}>{r.sold_pending ? holdLink(r, 'to_deliver', r.sold_pending) : units(r.sold_pending)}</td>
                      <td style={{ ...td, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{units(r.available)}{r.low && lowBadge}</td>
                      <td style={{ ...td, textAlign: 'right', color: ds.gray }}>{units(r.reorder_level)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}
      </SideMenu>

      {holdOf && (
        <StockModal title={`On hold · ${holdOf.filter.title}`} onClose={() => setHoldOf(null)} width={760}>
          <OnHold locations={locations} filter={holdOf.filter} reason={holdOf.reason} compact onChanged={load} />
        </StockModal>
      )}
      {panel && <StockItemPanel row={panel} locations={locations} canManage={canManage && enabled} canPrice={canSettings} onClose={() => setPanel(null)} onChanged={load}
        onHistory={enabled ? (p) => { setPanel(null); setHistoryOf(p); setTab('history') } : undefined}
        onReceive={(preset) => { setPanel(null); setForm({ kind: 'receive', preset }) }}
        onAdjust={(preset) => { setPanel(null); setForm({ kind: 'adjust', preset }) }} />}
      {form?.kind === 'product' && <AddProduct onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === 'upload' && <InventoryImport onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === 'receive' && <ReceiveStock locations={locations} preset={form.preset} onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === 'move' && <MoveStock locations={locations} sendTo={sendTo} isOwner={isOwner} isManager={canSettings} onClose={() => setForm(null)} onDone={(text, asked) => { done(text); setTab(asked ? 'requests' : 'moves') }} />}
      {form?.kind === 'adjust' && <AdjustStock locations={locations} preset={form.preset} onClose={() => setForm(null)} onDone={done} />}
    </>
  )
}
