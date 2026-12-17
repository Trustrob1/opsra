/**
 * frontend/src/modules/hospitality/RestaurantModule.jsx
 * HOSP-6a — Restaurant & Bar set-up: the menu with recipes (MenuTab), prepared food (PrepTab), the kitchen / bar stock
 * (ingredients, drinks, supplies with units and cost each) and tables.
 * HOSP-6b adds Orders (take an order, send it, pay or charge to a room) and Kitchen (tickets). Managers, front desk and cashiers take
 * orders; kitchen staff see tickets. Managers change the menu and tables; managers and the storekeeper add stock.
 */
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
import { Segmented } from './toolbarUi'
import { GROUP_LABEL, groupOf, splitTabs, tabFor } from './moduleGroups'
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
function TabIcon({ id }) { const Icon = TAB_ICON[id]; return Icon ? <Icon size={15} aria-hidden="true" /> : null }

export default function RestaurantModule() {
  const isMobile = useIsMobile()
  const pad = { padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }
  const [home] = useState(() => readScreen('hotel-home'))   // SCREEN-SPEED-1
  const [overview, setOverview] = useState(home?.overview ?? null)
  const [properties, setProperties] = useState(home?.properties ?? [])
  const [propertyId, setPropertyId] = useState(home?.properties?.[0]?.id || '')
  const [tab, setTab] = useState('')
  const [lastTab, setLastTab] = useState({})          // PREP-2: the tab last used in each group
  const pick = (id) => { setTab(id); setLastTab((l) => ({ ...l, [groupOf(id)]: id })); setErr('') }
  const [setup, setSetup] = useState(false)
  const [setupTab, setSetupTab] = useState('points')
  const [err, setErr] = useState('')
  const kitchenOpen = useHotelHas('hotel_kitchen_screen')   // PLAN-HOTEL-1
  const counts = usePending(propertyId, ['guest_orders', 'table_calls', 'kitchen', 'bar'])
  const [waitingStore, setWaitingStore] = useStoreWaiting(propertyId, !!overview && (!!overview.can_manage || useAuthStore.getState().hasPermission('storekeeper')))   // STOREREQ-1: requests waiting for the store
  useEffect(() => { Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p); setPropertyId((cur) => (p.some((x) => x.id === cur) ? cur : p[0]?.id || '')); if (p.length) writeScreen('hotel-home', { overview: o, properties: p }) }).catch((e) => setErr(hospError(e))) }, [])
  if (!overview) return <div style={{ ...pad, color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading…'}</div>
  const property = properties.find((p) => p.id === propertyId)
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>
  const has = (k) => useAuthStore.getState().hasPermission(k)
  const canManage = !!overview.can_manage
  const canStock = canManage || has('storekeeper')
  const canMoney = canManage || has('front_desk') || has('pos_cashier')
  const taker = !canMoney && has('order_taker')                       // waiters and housekeepers: take and carry, no money
  const canKitchen = canMoney || has('kitchen')
  const canAsk = !canStock && (has('kitchen') || has('pos_cashier'))     // STOREREQ-1: the kitchen and bar ask the store; managers and the storekeeper answer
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
  const tabs = allTabs.filter(([id]) => (id !== 'kitchen' || kitchenOpen) && (id !== 'prep' || kitchenOpen || canManage))
  const active = (tabs.some(([id]) => id === tab) && tab) || tabs[0]?.[0]
  // PREP-2: two groups of tabs (Orders, Kitchen setup) so the row stays short; one group only means no switch
  const { groups, byGroup } = splitTabs(tabs)
  const group = groupOf(active)
  const shownTabs = groups.length > 1 ? byGroup[group] || tabs : tabs
  const badge = { orders: (counts.guest_orders || 0) + (counts.table_calls || 0), kitchen: (counts.kitchen || 0) + (counts.bar || 0), requests: waitingStore }
  const quiet = { border: 0, background: 'none', cursor: 'pointer', fontFamily: ds.fontDm, display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, whiteSpace: 'nowrap', padding: 0 }
  const setupButton = canManage && !setup && <button type="button" style={{ ...quiet, color: ds.gray, fontSize: 13.5, fontWeight: 700 }} onClick={() => { setSetup(true); setErr('') }}><Settings size={15} aria-hidden="true" />Setup</button>
  return (
    <div style={{ ...pad, paddingTop: isMobile ? 10 : 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', columnGap: 22, flexWrap: 'wrap', marginBottom: 14, borderBottom: setup ? 0 : `1px solid ${ds.border}` }}>
        <h1 style={{ margin: 0, fontSize: 19, color: ds.dark, whiteSpace: 'nowrap', minHeight: 44, display: 'flex', alignItems: 'center', ...(isMobile ? { flex: 1 } : {}) }}>Restaurant &amp; Bar</h1>
        {isMobile && setupButton}
        {!setup && groups.length > 1 && (
          <div style={{ ...(isMobile ? { flex: '1 1 100%' } : { minWidth: 260 }), padding: isMobile ? '0 0 6px' : 0 }}>
            <Segmented label="Part of Restaurant & Bar" grow={isMobile} value={group}
              items={groups.map((g) => [g, GROUP_LABEL[g], byGroup[g].reduce((n, t) => n + (badge[t[0]] || 0), 0) > 0
                ? <span aria-label="something waiting" style={{ marginLeft: 6, fontSize: 12, color: '#B42318', fontWeight: 800 }}>{byGroup[g].reduce((n, t) => n + (badge[t[0]] || 0), 0)}</span> : null])}
              onChange={(g) => pick(tabFor(g, byGroup, lastTab))} />
          </div>)}
        {!setup && shownTabs.length > 1 && (
          <div role="tablist" style={{ display: 'flex', gap: 20, overflowX: 'auto', overflowY: 'hidden', maxWidth: '100%', ...(isMobile ? { flex: '1 1 100%' } : {}) }}>
            {shownTabs.map(([id, label]) => {
              const on = active === id
              return (
                <button key={id} type="button" role="tab" aria-selected={on} onClick={() => pick(id)}
                  style={{ ...quiet, flex: 'none', color: on ? ds.dark : ds.gray, fontSize: 14, fontWeight: on ? 800 : 600, borderBottom: `2px solid ${on ? ds.teal : 'transparent'}`, marginBottom: -1 }}>
                  <TabIcon id={id} />{label}{id === 'prep' && !kitchenOpen && <Lock size={13} aria-label="Not in your plan" style={{ opacity: 0.75 }} />}{badge[id] > 0 && <span aria-label={`${badge[id]} waiting`} style={{ fontSize: 12, color: '#B42318', fontWeight: 800 }}>{badge[id] > 99 ? '99+' : badge[id]}</span>}</button>)
            })}
          </div>)}
        <span style={{ flex: 1 }} />
        {properties.length > 1 && (
          <select aria-label="Property" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} style={{ minHeight: 36, borderRadius: 9, border: `1px solid ${ds.border}`, padding: '0 10px', fontSize: 13.5, background: '#fff' }}>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
        {!isMobile && setupButton}
      </div>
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
      {active === 'orders' && <OrdersTab key={property.id} property={property} setErr={setErr} counts={counts} canManage={canManage} />}
      {active === 'history' && <OrderHistory key={property.id} property={property} setErr={setErr} />}
      {active === 'take' && <TakeOrders key={property.id} property={property} setErr={setErr} />}
      {active === 'kitchen' && <LiveOrders key={property.id} property={property} setErr={setErr} canOpen={canMoney} canWork={canWork} />}
      {active === 'prep' && !kitchenOpen && <LockedFeature feature="hotel_kitchen_prep" />}
      {active === 'prep' && kitchenOpen && <PrepTab key={property.id} property={property} canManage={canManage} setErr={setErr} onGoStock={() => pick('stock')} onOpenMenu={canManage ? () => pick('menu') : null} />}
      {active === 'menu' && <MenuTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
      {active === 'requests' && canStock && <StoreRequestsTab key={property.id} property={property} setErr={setErr} onCount={setWaitingStore} />}
      {active === 'asked' && canAsk && <AskedTab key={property.id} property={property} setErr={setErr} place={has('kitchen') ? 'kitchen' : 'bar'} canBoth={has('kitchen') && has('pos_cashier')} />}
      {active === 'stock' && <StockTab key={property.id} property={property} canStock={canStock} canAsk={canAsk} setErr={setErr} />}
      {active === 'reports' && canStock && <StockReports key={property.id} property={property} setErr={setErr} />}
      {active === 'tables' && <TablesTab key={property.id} property={property} canManage={canManage} setErr={setErr} />}
      </>
      )}
    </div>
  )
}
