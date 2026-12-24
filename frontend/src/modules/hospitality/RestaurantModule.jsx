/**
 * frontend/src/modules/hospitality/RestaurantModule.jsx
 * HOSP-6a — Restaurant & Bar set-up: the menu with recipes (MenuTab), prepared food (PrepTab), the kitchen / bar stock
 * (ingredients, drinks, supplies with units and cost each) and tables.
 * HOSP-6b adds Orders (take an order, send it, pay or charge to a room) and Kitchen (tickets). Managers, front desk and cashiers take
 * orders; kitchen staff see tickets. Managers change the menu and tables; managers and the storekeeper add stock.
 */
import { useBranch } from './branchStore'
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { readScreen, writeScreen } from '../../utils/screenCache'   // SCREEN-SPEED-1
import { Settings, Lock, UtensilsCrossed, MapPin, Table2, ShoppingBag, History, ChefHat, Package, BarChart3, CookingPot } from 'lucide-react'
import StockTab from './StockTab'
import LockedFeature from '../billing/LockedFeature'   // PLAN-HOTEL-3
import { StoreRequestsTab, AskedTab } from './StoreRequests'
import useStoreWaiting from './useStoreWaiting'
import MenuTab from './MenuTab'
import PrepTab from './PrepTab'
import SideMenu from '../../components/SideMenu'
import { groupOf } from './moduleGroups'
import { num } from './stockUnits'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { OrdersTab } from './OrdersModule'
import LiveOrders from './LiveOrders'
import TakeOrders from './TakeOrders'
import TableCodes from './TableCodes'
import GuestCalls from './GuestCalls'
import { useHotelHas } from '../../utils/hotelPlan'   // PLAN-HOTEL-1
import OrderHistory from './OrderHistory'
import usePending from './usePending'
import SetupShell from './SetupShell'
import SalesPoints from './SalesPoints'
import { peekNav, clearNav } from './hospNav'
import { StockReports } from './StockReports'
import {
  getOverview, getProperties, getTables, createTable, updateTable, getSections, hospError,
} from '../../services/hospitality.service'

const tap = { minHeight: 44 }

function Row({ children }) { return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>{children}</div> }

/* ------------------------------------------------------------------ tables */
function TablesTab({ property, canManage, setErr }) {
  const [rows, setRows] = useState(() => readScreen(`rb-tables:${property.id}`))
  const [f, setF] = useState({ name: '', area: '', section_id: '', seats: '' })
  const [sections, setSections] = useState([])
  const [busy, setBusy] = useState(false)
  const qrOpen = useHotelHas('hotel_guest_qr')      // PLAN-HOTEL-1: table QR codes (was used here without being defined, which crashed Tables)
  useEffect(() => { getSections(property.id).then(setSections).catch(() => setSections([])) }, [property.id])
  const load = useCallback(() => { getTables(property.id, true).then((x) => { setRows(x); writeScreen(`rb-tables:${property.id}`, x) }).catch((e) => setErr(hospError(e))) }, [property.id, setErr])
  useEffect(() => { load() }, [load])
  const run = async (fn, done) => { setBusy(true); setErr(''); try { await fn(); if (done) done(); load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  if (!rows) return <div style={{ color: ds.gray }}><Loading list /></div>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {canManage && (
        <div style={{ ...card, padding: 14 }}>
          <div style={{ ...lab, marginBottom: 8 }}>New table</div>
          <Row>
            <div style={{ width: 130 }}><label style={lab} htmlFor="tb-name">Name</label><input id="tb-name" style={{ ...inp, ...tap }} maxLength={40} placeholder="T1" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            {sections.length > 0
              ? <div style={{ flex: 1, minWidth: 140 }}><label style={lab} htmlFor="tb-section">Sales point (optional)</label>
                <select id="tb-section" style={{ ...inp, ...tap }} value={f.section_id} onChange={(e) => setF({ ...f, section_id: e.target.value })}>
                  <option value="">None</option>{sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
              : <div style={{ flex: 1, minWidth: 140 }}><label style={lab} htmlFor="tb-area">Area (optional)</label><input id="tb-area" style={{ ...inp, ...tap }} maxLength={40} placeholder="Terrace, Bar" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} /></div>}
            <div style={{ width: 100 }}><label style={lab} htmlFor="tb-seats">Seats</label><input id="tb-seats" inputMode="numeric" style={{ ...inp, ...tap }} value={f.seats} onChange={(e) => setF({ ...f, seats: num(e.target.value) })} /></div>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !f.name.trim())} disabled={busy || !f.name.trim()}
              onClick={() => run(() => createTable(property.id, { name: f.name.trim(), ...(f.section_id ? { section_id: f.section_id } : { area: f.area.trim() || null }), seats: f.seats ? Number(f.seats) : null }), () => setF({ name: '', area: '', section_id: '', seats: '' }))}>Add table</button>
          </Row>
        </div>)}
      {rows.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No tables yet.</p>}
      {rows.map((t) => (
        <div key={t.id} style={{ ...card, padding: 14, opacity: t.is_active ? 1 : 0.55, display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div><strong style={{ color: ds.dark }}>{t.name}</strong><span style={{ color: ds.gray, fontSize: 13.5 }}>{t.section_name ? ` · ${t.section_name}` : ''}{t.seats ? ` · ${t.seats} seats` : ''}{!t.is_active ? ' · Hidden' : ''}</span></div>
          {canManage && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {sections.length > 0 && <select aria-label={`Sales point for ${t.name}`} style={{ ...inp, minHeight: 40, width: 'auto' }} value={t.section_id || ''} onChange={(e) => run(() => updateTable(t.id, { section_id: e.target.value || null }))}>
              <option value="">No sales point</option>{sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
            <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => run(() => updateTable(t.id, { is_active: !t.is_active }))}>{t.is_active ? 'Hide' : 'Show'}</button></div>}
        </div>))}
      {canManage && qrOpen && rows.length > 0 && <TableCodes property={property} setErr={setErr} />}
    </div>
  )
}

const TAB_ICON = { take: ShoppingBag, orders: ShoppingBag, history: History, kitchen: ChefHat, menu: UtensilsCrossed, prep: CookingPot, stock: Package, reports: BarChart3, tables: Table2, requests: Package, asked: Package }

export default function RestaurantModule() {
  const isMobile = useIsMobile()
  const pad = { padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }
  const [home] = useState(() => readScreen('hotel-home'))   // SCREEN-SPEED-1
  const [overview, setOverview] = useState(home?.overview ?? null)
  const [properties, setProperties] = useState(home?.properties ?? [])
  const propertyId = useBranch(properties)     // BRANCHES-3a: chosen in the header
  const [nav, setNav] = useState(() => peekNav('hosp-rb'))     // QUICK-1: opened from Quick actions to start a sale or see an order
  const [tab, setTab] = useState(() => (nav?.sell ? (nav.taker ? 'take' : 'orders') : nav?.order ? 'orders' : nav?.tab || ''))
  useEffect(() => { clearNav() }, [])
  const [lastTab, setLastTab] = useState({})          // PREP-2: the tab last used in each group
  const pick = (id) => { setNav(null); setTab(id); setLastTab((l) => ({ ...l, [groupOf(id)]: id })); setErr('') }
  const [setup, setSetup] = useState(false)
  const [setupTab, setSetupTab] = useState('points')
  const [err, setErr] = useState('')
  const kitchenOpen = useHotelHas('hotel_kitchen_screen')   // PLAN-HOTEL-1
  const counts = usePending(propertyId, ['guest_orders', 'table_calls', 'kitchen', 'bar'])
  const [waitingStore, setWaitingStore] = useStoreWaiting(propertyId, !!overview && (!!overview.can_manage || useAuthStore.getState().hasPermission('storekeeper')))   // STOREREQ-1: requests waiting for the store
  useEffect(() => { Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p); if (p.length) writeScreen('hotel-home', { overview: o, properties: p }) }).catch((e) => setErr(hospError(e))) }, [])
  if (!overview) return <div style={{ ...pad, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading…'}</div>
  const property = properties.find((p) => p.id === propertyId)
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>
  const has = (k) => useAuthStore.getState().hasPermission(k)
  const canManage = !!overview.can_manage
  const canStock = canManage || has('storekeeper')
  const canMoney = canManage || has('front_desk') || has('pos_cashier')
  const taker = !canMoney && has('order_taker')                       // waiters and housekeepers: take and carry, no money
  const canKitchen = canMoney || has('kitchen')
  const canAsk = !canStock && (has('kitchen') || has('pos_cashier') || has('front_desk'))     // STOREREQ-1/2: the kitchen, cashiers and front desk ask the store; managers and the storekeeper answer
  // UI-REDESIGN-3: for owners and managers the menu, sections and tables are one-off setup, so they sit behind a Setup button.
  // Everyone else keeps seeing them as tabs, exactly as before.
  const setupGroups = [['Seating', [['points', 'Sales points', MapPin], ['tables', 'Tables', Table2]]]]      // PREP-3: Menu moved out to the Kitchen setup group
  const takerOnly = taker && !has('kitchen') && !has('storekeeper')
  // KITCHEN-MERGE-1: Kitchen & bar is the one board for everything not served yet (it took over Live orders); All orders is now Order history
  const canWork = has('kitchen') && !canManage                       // only kitchen and bar staff press Start and Ready; everyone else sees the board read only
  const allTabs = takerOnly ? [['take', 'Take orders'], ['kitchen', 'Kitchen & bar']] : [...(canMoney ? [['orders', 'Orders']] : []), ...(taker ? [['take', 'Take orders']] : []), ...(canKitchen || taker ? [['kitchen', 'Kitchen & bar']] : []),
    ...(canMoney ? [['history', 'Order history']] : []),
    ['stock', 'Stock'], ...(canStock || has('kitchen') ? [['prep', 'Prep']] : []), ['menu', 'Menu'],
    ...(canStock ? [['requests', 'Requests']] : []), ...(canAsk ? [['asked', 'My requests']] : []), ...(canStock ? [['reports', 'Stock reports']] : []), ...(canManage ? [] : [['tables', 'Tables']])]
  // PLAN-HOTEL-1: no kitchen screen on Starter. PLAN-HOTEL-3: no Prep either - managers see it with a padlock, staff don't see it.
  const pointOnly = !!overview.point_only && !canManage        // SALES-LOGIN-1: a cashier limited to their sales point: orders, the kitchen board and history only
  const tabs = allTabs.filter(([id]) => (id !== 'kitchen' || kitchenOpen) && (id !== 'prep' || kitchenOpen || canManage) && (!pointOnly || ['orders', 'take', 'kitchen', 'history', 'asked'].includes(id)))
  const active = (tabs.some(([id]) => id === tab) && tab) || tabs[0]?.[0]
  const badge = { orders: (counts.guest_orders || 0) + (counts.table_calls || 0), kitchen: (counts.kitchen || 0) + (counts.bar || 0), requests: waitingStore }
  const quiet = { border: 0, background: 'none', cursor: 'pointer', fontFamily: ds.fontDm, display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, whiteSpace: 'nowrap', padding: 0 }
  const setupButton = canManage && !setup && <button type="button" style={{ ...quiet, color: ds.gray, fontSize: 13.5, fontWeight: 700 }} onClick={() => { setSetup(true); setErr('') }}><Settings size={15} aria-hidden="true" />Setup</button>
  const item = (id) => { const t = tabs.find((x) => x[0] === id); return t ? [{ key: id, label: t[1], icon: TAB_ICON[id] || UtensilsCrossed, n: badge[id] || 0, locked: id === 'prep' && !kitchenOpen }] : [] }
  const menuGroups = [
    { label: 'Service', items: ['orders', 'take', 'kitchen', 'history'].flatMap(item) },
    { label: 'Kitchen and stock', items: ['stock', 'prep', 'requests', 'asked', 'reports'].flatMap(item) },
    { label: 'Setup', items: ['menu', 'tables'].flatMap(item) },
  ]
  return (
    <SideMenu title="Restaurant & Bar" icon={UtensilsCrossed} value={active} groups={menuGroups}
      onChange={(id) => { setSetup(false); pick(id) }}
      actions={<>
        {setupButton}
      </>}>
      {setup && canManage ? (
        <>
          {err && <div style={errBox} role="alert">{err}</div>}
          <SetupShell backLabel="Restaurant & Bar" groups={setupGroups} active={setupTab} onPick={(id) => { setSetupTab(id); setErr('') }} onBack={() => setSetup(false)}>
            {setupTab === 'points' && <SalesPoints key={property.id} property={property} setErr={setErr} onPrices={() => { setSetup(false); pick('menu') }} />}
            {setupTab === 'tables' && <TablesTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
          </SetupShell>
        </>
      ) : (
      <>
      {err && <div style={errBox} role="alert">{err}</div>}
      {(canMoney || taker) && <GuestCalls key={`calls-${property.id}`} property={property} scope="restaurant" setErr={setErr} signal={counts.table_calls} style={{ marginBottom: 12 }} />}
      {active === 'orders' && <OrdersTab key={property.id} property={property} setErr={setErr} counts={counts} canManage={canManage} start={nav?.sell} openId={nav?.order} />}
      {active === 'history' && <OrderHistory key={property.id} property={property} setErr={setErr} />}
      {active === 'take' && <TakeOrders key={property.id} property={property} setErr={setErr} start={nav?.sell} />}
      {active === 'kitchen' && <LiveOrders key={property.id} property={property} setErr={setErr} canOpen={canMoney} canWork={canWork} />}
      {active === 'prep' && !kitchenOpen && <LockedFeature feature="hotel_kitchen_prep" />}
      {active === 'prep' && kitchenOpen && <PrepTab key={property.id} property={property} canManage={canManage} setErr={setErr} onGoStock={() => pick('stock')} onOpenMenu={canManage ? () => pick('menu') : null} />}
      {active === 'menu' && <MenuTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
      {active === 'requests' && canStock && <StoreRequestsTab key={property.id} property={property} setErr={setErr} onCount={setWaitingStore} />}
      {active === 'asked' && canAsk && <AskedTab key={property.id} property={property} setErr={setErr} place={has('kitchen') ? 'kitchen' : 'bar'} canBoth={has('kitchen') && (has('pos_cashier') || has('front_desk'))} />}
      {active === 'stock' && <StockTab key={property.id} property={property} canStock={canStock} canManage={canManage} onGoMenu={() => pick('menu')} canAsk={canAsk} setErr={setErr} />}
      {active === 'reports' && canStock && <StockReports key={property.id} property={property} setErr={setErr} />}
      {active === 'tables' && <TablesTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
      </>
      )}
    </SideMenu>
  )
}
