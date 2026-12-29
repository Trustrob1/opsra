/**
 * frontend/src/modules/hospitality/HospitalityModule.jsx
 * HOSP-1 / DASH-2 — Home of a hotel / shortlet business (owners and managers): the dashboard, with Setup behind one button.
 * A business with no property yet (and no finished set-up) is taken to the set-up wizard.
 */
import { useBranch, useBranchStore } from './branchStore'
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Settings, Hotel, Globe, CreditCard, SlidersHorizontal, ChevronLeft, Plus, BedDouble, Boxes, ListChecks } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, btnG, errBox } from '../inventory/stockUi'
import { getOverview, getProperties, hospError, isoToday, niceDay, getOpening, getOpeningStock, setFinishListHidden } from '../../services/hospitality.service'
import HospitalityOnboarding from './HospitalityOnboarding'
import HospitalityRooms from './HospitalityRooms'
import HospitalitySettings from './HospitalitySettings'
import HospitalityAccounts from './HospitalityAccounts'   // HOSP-2c
import { HospitalityDashboard } from './HospitalityDashboard'   // HOSP-7b
import BranchesOverview from './BranchesOverview'   // BRANCHES-4a
import OnlineBooking from './OnlineBooking'
import LockedFeature from '../billing/LockedFeature'   // PLAN-HOTEL-1
import { useHotelHas, useHotelPlan } from '../../utils/hotelPlan'
import { readScreen, writeScreen } from '../../utils/screenCache'   // DASH-SPEED-1

import OpeningGuests from './OpeningGuests'   // HOTEL-OPENING-1
import HotelChecks from './HotelChecks'   // HOTEL-CHECKS-1
import { goHosp } from './hospNav'
import BankWarning from './BankWarning'   // HOTEL-BANK-1
import OpeningStock from './OpeningStock'   // HOTEL-OPENING-STOCK-1
import FinishSetup from './FinishSetup'     // HOTEL-OPENING-STOCK-2
import RoomSupplies from './RoomSupplies'   // HOTEL-SETUP-GAPS-1
import DishIngredients from './DishIngredients'
import ExtraGuide from './ExtraGuide'         // SETUP-EXTRAS-1
import { wantAccounts, accountsWanted, clearWanted } from './bankLogic'

const PLAN_NAMES = { hotel_starter: 'Starter', hotel_operations: 'Operations', hotel_complete: 'Complete' }

// UI-REDESIGN-3: everything that is set up once lives behind one Setup button.
const SETUP_GROUPS = [
  ['Property', [['rooms', 'Rooms and prices', Hotel]]],
  ['Booking', [['online', 'Online booking', Globe]]],
  ['Hotel settings', [['settings', 'Hotel settings', SlidersHorizontal], ['accounts', 'Payment accounts', CreditCard]]],
]

/** HOTEL-SETUP-PLAN-2: a waiting hotel with nothing yet goes to the review screen (where the banner button hides). */
function GoToSetup({ onSetup }) {
  useEffect(() => { onSetup() }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

export default function HospitalityModule({ signup, onSetup }) {
  const [saved] = useState(() => readScreen('hotel-home'))   // DASH-SPEED-1
  const [overview, setOverview] = useState(saved?.overview ?? null)
  const [properties, setProperties] = useState(saved?.properties ?? [])
  const propertyId = useBranch(properties)     // BRANCHES-3a: chosen in the header
  const all = useBranchStore((s) => s.all)     // BRANCHES-4a
  const [setup, setSetup] = useState(accountsWanted)       // true = the Setup page is showing
  const [setupTab, setSetupTab] = useState(() => (accountsWanted() ? 'accounts' : 'rooms'))
  const [fromWarning] = useState(accountsWanted)   // HOTEL-BANK-1: came here to add a bank account
  useEffect(() => { clearWanted() })
  const [wizard, setWizard] = useState(false)
  const [err, setErr] = useState('')
  const [opening, setOpening] = useState(null)     // HOTEL-OPENING-1: guests already staying (owner, first 30 days)
  const [showOpening, setShowOpening] = useState(false)
  const [stockStart, setStockStart] = useState(null)     // HOTEL-OPENING-STOCK-1: shown after the guests screen
  const [showStock, setShowStock] = useState(false)
  const [stockAt, setStockAt] = useState(null)           // HOTEL-OPENING-STOCK-2: which step and branch to open at
  const [done, setDone] = useState('')                   // what was just saved, said on Home
  const [guide, setGuide] = useState(null)               // HOTEL-SETUP-GAPS-1: the open "Finish setting up" window
  const [bankEdit, setBankEdit] = useState(false)        // SETUP-EDIT-1: the bank form opens filled in
  const isMobile = useIsMobile()
  const onlineOpen = useHotelHas('hotel_online_booking')   // PLAN-HOTEL-1
  const qrOpen = useHotelHas('hotel_guest_qr')
  const hotelPlan = useHotelPlan()
  const pad = { padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }

  const load = useCallback(() => {
    Promise.all([getOverview(), getProperties()])
      .then(([o, p]) => {
        setOverview(o); setProperties(p); setWizard(false)
        useBranchStore.getState().setProperties(p)     // BRANCHES-3a: a property just added shows in the header at once
        if (p.length) writeScreen('hotel-home', { overview: o, properties: p })
      })
      .catch((e) => setErr(hospError(e)))
  }, [])
  useEffect(() => { load() }, [load])
  const manages = !!overview?.can_manage && properties.length > 0
  useEffect(() => {
    if (!manages) return
    getOpening().then((o) => { setOpening(o); if (o?.banner && !fromWarning) setShowOpening(true) }).catch(() => {})
    getOpeningStock().then((s) => { setStockStart(s); if (s?.banner && !fromWarning) setShowStock(true) }).catch(() => {})
  }, [manages, fromWarning])

  if (err && !overview) return <div style={pad}><div style={errBox} role="alert">{err}</div></div>
  if (!overview) return <div style={{ ...pad, color: ds.gray }}><Loading icon="hotel" text="Opening your hotel…" /></div>

  const canManage = !!overview.can_manage
  const property = properties.find((p) => p.id === propertyId) || null
  const showAll = all && canManage && properties.length > 1 && !setup

  // HOTEL-SETUP-PLAN-1: a hotel that signed itself up and is waiting for approval sets up on the review screen, not the wizard
  if (!wizard && properties.length === 0 && canManage && (signup === null || signup?.approval === 'pending')) {
    if (signup === null) return <div style={{ ...pad, color: ds.gray }}><Loading icon="hotel" text="Opening your hotel…" /></div>
    return <GoToSetup onSetup={onSetup} />
  }

  if (wizard || (properties.length === 0 && !overview.onboarding?.completed)) {
    return (
      <div style={pad}>
        {canManage
          ? <HospitalityOnboarding onDone={load} taken={properties.map((p) => p.name)} onCancel={properties.length ? () => setWizard(false) : undefined} />
          : <div style={card}>Your property has not been set up yet. Ask the owner or a manager to finish the set-up.</div>}
      </div>
    )
  }

  const fix = (where) => {
    if (where === 'create') return onSetup()
    if (where === 'rooms' || where === 'accounts') { setSetupTab(where); setSetup(true); return }
    goHosp(where === 'menu' ? 'hosp-rb' : where === 'stock' ? 'hosp-stock' : 'admin')
  }

  // HOTEL-BANK-1: an approved hotel is warned until every branch has a bank account (a waiting one sees its checks)
  const addBank = (id) => {
    wantAccounts(); setShowOpening(false); setShowStock(false); setSetupTab('accounts'); setSetup(true)
    useBranchStore.getState().setBranch(id)
  }
  // HOTEL-OPENING-STOCK-2: the "Finish setting up" list
  const openStock = (at) => getOpeningStock().then((s) => { setStockStart(s); setStockAt(at || null); setDone(''); setShowStock(true) }).catch((e) => setErr(hospError(e)))
  const openGuests = () => getOpening().then((o) => { setOpening(o); setShowOpening(true) }).catch((e) => setErr(hospError(e)))
  const doNext = (t) => {
    window.scrollTo?.(0, 0)
    if (t.target === 'signup') return onSetup?.()      // SETUP-REOPEN-1
    // SETUP-EDIT-1: changing something already done opens the form it was filled in on
    if (t.done && t.target === 'accounts') { if (t.branch) useBranchStore.getState().setBranch(t.branch); setBankEdit(true); setSetupTab('accounts'); setSetup(true); return }
    if (t.done && t.target === 'stock') return openStock({ step: 0, branch: t.branch, edit: 'count' })
    if (t.done && t.target === 'prices') return openStock({ step: 1, edit: 'prices' })
    if (t.done && t.target === 'menu') return goHosp('hosp-rb', { tab: 'menu' })
    if (t.target === 'prices') return openStock({ step: 1 })
    if (t.target === 'count') return openStock({ step: 0, branch: t.branch })
    if (t.target === 'guests') return openGuests()
    if (t.target === 'accounts') return addBank(t.branch)
    if (t.target === 'supplies' || t.target === 'recipes') return setGuide(t)
    if (t.target === 'guide') return setGuide(t)      // SETUP-EXTRAS-1: each extra has its own short steps
    fix(t.target)
  }
  const plan = stockStart?.todo || []
  const planName = PLAN_NAMES[hotelPlan?.tier] || ''
  const hideList = (hidden) => setFinishListHidden(hidden).then(() => setStockStart((s) => ({ ...s, todo_hidden: hidden }))).catch((e) => setErr(hospError(e)))
  const closeGuide = () => { setGuide(null); getOpeningStock().then(setStockStart).catch(() => {}) }
  const bankWarning = canManage && signup !== null && signup?.approval !== 'pending' && properties.length > 0
    ? <BankWarning properties={properties} phone={isMobile} onAdd={addBank} /> : null

  if (showOpening && opening?.available) {
    const back = () => { setShowOpening(false); setOpening((o) => ({ ...o, banner: false })); load() }
    return (
      <div style={pad}>
        <button type="button" onClick={back} style={{ ...btnG, minHeight: 40, marginBottom: 12 }}><ChevronLeft size={16} aria-hidden="true" />Home</button>
        {bankWarning}
        <OpeningGuests data={opening} phone={isMobile} onData={setOpening} onDone={back} />
      </div>
    )
  }

  if (showStock && stockStart?.available) {
    const back = (message) => {
      setShowStock(false); setStockStart((s) => ({ ...s, banner: false })); setDone(typeof message === 'string' ? message : ''); load()
      getOpeningStock().then(setStockStart).catch(() => {})
    }
    return (
      <div style={pad}>
        <button type="button" onClick={() => back('')} style={{ ...btnG, minHeight: 40, marginBottom: 12 }}><ChevronLeft size={16} aria-hidden="true" />Home</button>
        {bankWarning}
        <OpeningStock data={stockStart} phone={isMobile} start={stockAt} onData={setStockStart} onDone={back} />
      </div>
    )
  }

  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>{showAll ? 'All branches' : property ? property.name : 'Hotel and shortlets'}</h1>
          {property && <div style={{ color: ds.gray, fontSize: 14, marginTop: 2 }}>{niceDay(isoToday())}{!showAll && property.city ? ` · ${property.city}` : ''}</div>}
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {opening?.available && !setup && <button type="button" style={btnG} onClick={openGuests}><BedDouble size={16} aria-hidden="true" />Guests already staying</button>}
          {stockStart?.waiting && !setup && <button type="button" style={btnG} onClick={() => openStock()}><Boxes size={16} aria-hidden="true" />Opening stock</button>}
          {/* SETUP-EXTRAS-3: a hidden set-up list is one press away on Home */}
          {canManage && !setup && signup?.approval !== 'pending' && stockStart?.todo_hidden && plan.length > 0 && (
            <button type="button" style={btnG} onClick={() => hideList(false)}><ListChecks size={16} aria-hidden="true" />Set-up list</button>)}
          {canManage && !setup && !showAll && <button type="button" style={btnG} onClick={() => setSetup(true)}><Settings size={16} aria-hidden="true" />Setup</button>}
          {canManage && !overview.limited && <button type="button" style={btnG} onClick={() => setWizard(true)}><Plus size={16} aria-hidden="true" />Add a property</button>}
        </div>
      </div>

      {!setup && bankWarning}
      {!setup && done && <div role="status" style={{ background: '#E5F4EA', color: '#1B7A43', borderRadius: 12, padding: '12px 14px', fontSize: 14, fontWeight: 700, marginBottom: 14 }}>{done}</div>}
      {!setup && canManage && signup?.approval !== 'pending' && plan.length > 0 && (
        <FinishSetup todo={plan} hidden={!!stockStart.todo_hidden} planName={planName} phone={isMobile} onGo={doNext} onHide={() => hideList(true)} />)}
      {guide?.target === 'supplies' && <RoomSupplies start={guide.branch} phone={isMobile} onClose={closeGuide} />}
      {guide?.target === 'recipes' && <DishIngredients edit={!!guide.done} phone={isMobile} onClose={closeGuide} />}
      {guide?.target === 'guide' && <ExtraGuide item={guide} properties={properties} phone={isMobile} onClose={closeGuide} />}

      {showAll ? <BranchesOverview /> : setup && canManage ? (
        <div>
          <div style={{ marginBottom: 14 }}>
            <button type="button" onClick={() => { setSetup(false); setBankEdit(false) }} style={{ ...btnG, minHeight: 40 }}><ChevronLeft size={16} aria-hidden="true" />Back to {property ? property.name : 'hotel'}</button>
          </div>
          <h2 style={{ margin: '0 0 12px', fontSize: 20, color: ds.dark }}>Setup</h2>
          <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', flexDirection: isMobile ? 'column' : 'row' }}>
            <nav aria-label="Setup sections" style={{ ...(isMobile ? { width: '100%' } : { flex: '0 0 230px' }), ...card, padding: 8, boxSizing: 'border-box' }}>
              {SETUP_GROUPS.map(([group, items]) => (
                <div key={group}>
                  <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.7, textTransform: 'uppercase', color: ds.gray, padding: '12px 12px 4px' }}>{group}</div>
                  {items.map(([id, label, Icon]) => (
                    <button key={id} type="button" aria-current={setupTab === id ? 'page' : undefined} onClick={() => setSetupTab(id)}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', minHeight: 44, padding: '0 12px', border: 0, borderRadius: 10, cursor: 'pointer', fontFamily: ds.fontDm,
                        background: setupTab === id ? ds.mint : 'transparent', fontSize: 15, fontWeight: setupTab === id ? 700 : 500, color: ds.dark }}>{Icon && <Icon size={18} aria-hidden="true" style={{ flex: '0 0 auto', color: setupTab === id ? ds.tealDark : ds.gray }} />}{label}</button>))}
                </div>))}
              {stockStart?.todo_hidden && plan.length > 0 && (
                <button type="button" onClick={() => { hideList(false); setSetup(false) }} style={{ ...btnG, width: '100%', minHeight: 44, marginTop: 10 }}>Show the set-up list</button>)}
            </nav>
            <div style={{ flex: 1, minWidth: 0, width: isMobile ? '100%' : undefined }}>
              {!property && <div style={card}>No property yet. Use “Add a property” to start.</div>}
              {property && setupTab === 'rooms' && <HospitalityRooms key={property.id} property={property} canManage={canManage} />}
              {property && setupTab === 'settings' && <HospitalitySettings key={property.id} property={property} canManage={canManage} />}
              {property && setupTab === 'online' && !onlineOpen && !qrOpen && <LockedFeature feature="hotel_online_booking" />}
              {property && setupTab === 'online' && (onlineOpen || qrOpen) && <OnlineBooking key={property.id} property={property} canManage={canManage} />}
              {property && setupTab === 'accounts' && <HospitalityAccounts key={property.id} property={property} canManage={canManage} editFirst={bankEdit}
                onSaved={bankEdit ? () => { setBankEdit(false); setSetup(false); setDone('Bank account saved.'); load() } : undefined} />}
            </div>
          </div>
        </div>
      ) : (
        <>
          {!property && <div style={card}>No property yet. {canManage ? 'Use “Add a property” to start.' : ''}</div>}

          {/* HOTEL-CHECKS-1: a waiting hotel has no daily work to show yet: it sees its checks instead */}
          {property && canManage && signup?.approval === 'pending' && <HotelChecks phone={isMobile} onFix={fix} />}
          {property && !(canManage && signup?.approval === 'pending') && <HospitalityDashboard key={property.id} property={property} />}
        </>
      )}
    </div>
  )
}
