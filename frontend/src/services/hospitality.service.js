/**
 * frontend/src/services/hospitality.service.js
 * HOSP-1 — hotels and shortlets: properties, settings, room types, rates, rooms, onboarding
 * (backend: routers/hospitality.py). Uses the shared api instance (JWT). org_id is never sent.
 * Money travels as kobo (integer); the screens show naira.
 */
import api from './api'

const d = (res) => res.data?.data

export const isPlanBlocked = (e) => e?.response?.data?.detail?.code === 'PLAN_REQUIRED'
export const hospError = (e, fallback = 'Something went wrong. Please try again.') =>
  isPlanBlocked(e)
    ? 'Hotels and shortlets are not included in your plan. Open Billing to see the plans.'
    : (e?.response?.data?.error?.message ?? e?.response?.data?.detail?.error?.message ?? e?.response?.data?.detail?.message
      ?? (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : null) ?? fallback)
export const hospErrorField = (e) => e?.response?.data?.error?.field || null

export const toKobo = (naira) => Math.round(Number(naira || 0) * 100)
export const toNaira = (kobo) => Number(kobo || 0) / 100

export const getOverview       = () => api.get('/api/v1/hospitality/overview').then(d)
export const getProperties     = () => api.get('/api/v1/hospitality/properties').then(d)
// HOTEL-OPENING-1: guests already staying when a hotel starts on Opsra (owner only)
export const getOpening          = () => api.get('/api/v1/hospitality/opening').then(d)
export const addOpeningGuests    = (body) => api.post('/api/v1/hospitality/opening/guests', body).then(d)
export const removeOpeningGuest  = (rid) => api.delete(`/api/v1/hospitality/opening/guests/${rid}`).then(d)
export const closeOpening        = () => api.post('/api/v1/hospitality/opening/close').then(d)
// HOTEL-OPENING-STOCK-1: what the hotel has in stock when it starts (owner only)
export const getOpeningStock     = () => api.get('/api/v1/hospitality/opening/stock').then(d)
export const addOpeningItem      = (body) => api.post('/api/v1/hospitality/opening/item', body).then(d)
export const renameOpeningItem   = (id, name) => api.patch(`/api/v1/hospitality/opening/item/${id}`, { name }).then(d)
export const deleteOpeningItem   = (id) => api.delete(`/api/v1/hospitality/opening/item/${id}`).then(d)
export const addOpeningStock     = (lines, sales = [], changes = []) => api.post('/api/v1/hospitality/opening/stock', { lines, sales, changes }).then(d)
export const keepOpeningDraft    = (draft) => api.put('/api/v1/hospitality/opening/stock/draft', { draft }).then(d)
export const closeOpeningStock   = () => api.post('/api/v1/hospitality/opening/stock/close').then(d)
// HOTEL-CHECKS-1: what is checked before approval, and the practice booking and order
export const getHotelChecks      = () => api.get('/api/v1/hospitality/checks').then(d)
export const getPracticeData     = (propertyId) => api.get('/api/v1/hospitality/checks/practice', { params: propertyId ? { property_id: propertyId } : {} }).then(d)
export const getPracticeQuote    = (params) => api.get('/api/v1/hospitality/checks/quote', { params }).then(d)
export const savePractice        = (done) => api.post('/api/v1/hospitality/checks/practice', { done }).then(d)
export const getBranchesOverview = () => api.get('/api/v1/hospitality/branches/overview').then(d)   // BRANCHES-4a
export const getStaffBranches  = () => api.get('/api/v1/hospitality/staff-branches').then(d)                                   // BRANCHES-3a
export const setStaffBranches  = (userId, property_ids) => api.put(`/api/v1/hospitality/staff-branches/${userId}`, { property_ids }).then(d)
export const createProperty    = (body) => api.post('/api/v1/hospitality/properties', body).then(d)
export const updateProperty    = (id, body) => api.patch(`/api/v1/hospitality/properties/${id}`, body).then(d)
export const getHospSettings   = (id) => api.get(`/api/v1/hospitality/properties/${id}/settings`).then(d)
export const saveHospSettings  = (id, body) => api.put(`/api/v1/hospitality/properties/${id}/settings`, body).then(d)
export const getUnitTypes      = (id) => api.get(`/api/v1/hospitality/properties/${id}/unit-types`).then(d)
export const createUnitType    = (id, body) => api.post(`/api/v1/hospitality/properties/${id}/unit-types`, body).then(d)
export const updateUnitType    = (typeId, body) => api.patch(`/api/v1/hospitality/unit-types/${typeId}`, body).then(d)
export const getRates          = (typeId) => api.get(`/api/v1/hospitality/unit-types/${typeId}/rates`).then(d)
export const addRate           = (typeId, body) => api.post(`/api/v1/hospitality/unit-types/${typeId}/rates`, body).then(d)
export const deleteRate        = (rateId) => api.delete(`/api/v1/hospitality/rates/${rateId}`).then(d)
export const getUnits          = (id) => api.get(`/api/v1/hospitality/properties/${id}/units`).then(d)
export const createUnits       = (id, body) => api.post(`/api/v1/hospitality/properties/${id}/units`, body).then(d)
export const updateUnit        = (unitId, body) => api.patch(`/api/v1/hospitality/units/${unitId}`, body).then(d)
export const getOnboarding     = () => api.get('/api/v1/hospitality/onboarding').then(d)
export const saveOnboarding    = (step, answers) => api.put('/api/v1/hospitality/onboarding', { step, answers }).then(d)
export const applyOnboarding   = () => api.post('/api/v1/hospitality/onboarding/apply').then(d)

// HOSP-2a: reservations (backend: routers/hospitality_reservations.py)
const P = (id) => `/api/v1/hospitality/properties/${id}`
export const getAvailability   = (id, check_in, check_out) => api.get(`${P(id)}/availability`, { params: { check_in, check_out } }).then(d)
export const getCalendar       = (id, start, days) => api.get(`${P(id)}/calendar`, { params: { start, days } }).then(d)
export const getGuests         = (params) => api.get('/api/v1/hospitality/guests', { params }).then(d)   // BRANCHES-3c
export const getToday          = (id) => api.get(`${P(id)}/today`).then(d)
export const getReservations   = (id, params = {}) => api.get(`${P(id)}/reservations`, { params }).then(d)
export const createReservation = (id, body) => api.post(`${P(id)}/reservations`, body).then(d)
export const getReservation    = (rid) => api.get(`/api/v1/hospitality/reservations/${rid}`).then(d)
export const moveReservation   = (rid, unit_id, keep_price = false) => api.post(`/api/v1/hospitality/reservations/${rid}/move`, { unit_id, keep_price }).then(d)
export const getRoomOptions    = (rid, params = {}) => api.get(`/api/v1/hospitality/reservations/${rid}/room-options`, { params }).then(d)
export const changeDates       = (rid, body) => api.post(`/api/v1/hospitality/reservations/${rid}/dates`, body).then(d)
// JOIN-STAY-1: the guest's other booked night, moved into the stay they are in
export const getNextNight      = (rid) => api.get(`/api/v1/hospitality/reservations/${rid}/next-night`).then(d)
export const addNextNight      = (rid, body) => api.post(`/api/v1/hospitality/reservations/${rid}/next-night`, body).then(d)
export const askNextNight      = (rid) => api.post(`/api/v1/hospitality/reservations/${rid}/next-night/ask`).then(d)
export const undoNextNight     = (rid) => api.post(`/api/v1/hospitality/reservations/${rid}/next-night/undo`).then(d)
export const cancelReservation = (rid, reason) => api.post(`/api/v1/hospitality/reservations/${rid}/cancel`, { reason }).then(d)
export const markNoShow        = (rid, reason) => api.post(`/api/v1/hospitality/reservations/${rid}/no-show`, { reason }).then(d)
// ROOMPIN-1: the room PIN. Reception never reads it: 'email' sends it to the booking's email, 'show' returns it once for the screen and the printed slip.
export const issueRoomPin      = (rid, mode) => api.post(`/api/v1/hospitality/reservations/${rid}/room-pin`, { mode }).then(d)
export const unlockRoomPin     = (rid) => api.post(`/api/v1/hospitality/reservations/${rid}/room-pin/unlock`).then(d)
export const getPinRequests    = () => api.get('/api/v1/hospitality/room-pin-requests').then(d)
export const approvePinRequest = (id, mode, checks) => api.post(`/api/v1/hospitality/room-pin-requests/${id}/approve`, { mode, checks }).then(d)
export const declinePinRequest = (id) => api.post(`/api/v1/hospitality/room-pin-requests/${id}/decline`).then(d)
export const checkInGuest      = (rid, body = {}) => api.post(`/api/v1/hospitality/reservations/${rid}/check-in`, body).then(d)
export const undoCheckOut      = (rid) => api.post(`/api/v1/hospitality/reservations/${rid}/undo-check-out`).then(d)
export const checkOutGuest     = (rid, override_reason, refund, extra) => api.post(`/api/v1/hospitality/reservations/${rid}/check-out`, { ...(override_reason ? { override_reason } : {}), ...(refund ? { refund } : {}), ...(extra || {}) }).then(d)
// REFUND-1: money owed to guests
// LONG-STAY-1
export const getCautionRules   = (pid) => api.get(`${P(pid)}/caution-rules`).then(d)   // CAUTION-1
export const saveCautionRules  = (pid, body) => api.put(`${P(pid)}/caution-rules`, body).then(d)
export const getCaution        = (rid) => api.get(`/api/v1/hospitality/reservations/${rid}/caution`).then(d)
export const takeCaution       = (rid, body) => api.post(`/api/v1/hospitality/reservations/${rid}/caution`, body).then(d)
export const askRoomCheck      = (rid) => api.post(`/api/v1/hospitality/reservations/${rid}/room-check`).then(d)
export const answerRoomCheck   = (rid, items) => api.post(`/api/v1/hospitality/reservations/${rid}/room-check/answer`, { items }).then(d)
export const approveDamage     = (rid, items) => api.post(`/api/v1/hospitality/reservations/${rid}/room-check/approve`, { items }).then(d)
export const getRoomChecks     = (pid) => api.get(`${P(pid)}/room-checks`).then(d)
export const getCautionReturns = (pid) => api.get(`${P(pid)}/caution-returns`).then(d)
export const cautionReturned   = (rid, body) => api.post(`/api/v1/hospitality/reservations/${rid}/caution-returned`, body).then(d)
export const getCautionSlip    = (rid, paper) => api.get(`/api/v1/hospitality/reservations/${rid}/caution-slip`, { params: { paper } }).then(d)
export const getMyDay            = (params) => api.get('/api/v1/hospitality/my-day', { params }).then(d)   // MY-DAY-1
export const getLongStayRules    = (pid) => api.get(`/api/v1/hospitality/properties/${pid}/long-stay-rules`).then(d)
export const saveLongStayRules   = (pid, body) => api.put(`/api/v1/hospitality/properties/${pid}/long-stay-rules`, body).then(d)
export const createLongStay      = (body) => api.post('/api/v1/hospitality/long-stays', body).then(d)
export const getLongStay         = (rid) => api.get(`/api/v1/hospitality/reservations/${rid}/long-stay`).then(d)
export const approveLongStay     = (rid, body) => api.post(`/api/v1/hospitality/reservations/${rid}/long-stay/approve`, body).then(d)
export const declineLongStay     = (rid, reason) => api.post(`/api/v1/hospitality/reservations/${rid}/long-stay/decline`, { reason }).then(d)
export const setLeavingDate      = (rid, date) => api.post(`/api/v1/hospitality/reservations/${rid}/long-stay/leaving-date`, { date }).then(d)

export const getRefunds        = (pid) => api.get(`/api/v1/hospitality/properties/${pid}/refunds`).then(d)
export const getRefundsWaiting = () => api.get('/api/v1/hospitality/refunds/waiting').then(d)
export const getRefundRequest  = (rid) => api.get(`/api/v1/hospitality/reservations/${rid}/refund-request`).then(d)
export const askRefund         = (rid, body) => api.post(`/api/v1/hospitality/reservations/${rid}/refund-request`, body).then(d)
export const refundDone        = (rid, body) => api.post(`/api/v1/hospitality/reservations/${rid}/refund-done`, body).then(d)
export const getBlocks         = (id) => api.get(`${P(id)}/blocks`).then(d)
export const createBlock       = (body) => api.post('/api/v1/hospitality/blocks', body).then(d)
export const deleteBlock       = (bid) => api.delete(`/api/v1/hospitality/blocks/${bid}`).then(d)
export const errorCode         = (e) => e?.response?.data?.error?.code || null

export const isoToday = () => new Date().toLocaleDateString('en-CA')
export const addDays = (iso, n) => { const x = new Date(`${iso}T00:00:00`); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA') }
export const niceDay = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

// HOSP-2b: the guest's bill and payments (backend: routers/hospitality_folio.py)
const R = (id) => `/api/v1/hospitality/reservations/${id}`
export const getFolio          = (rid) => api.get(`${R(rid)}/folio`).then(d)
export const addCharge         = (rid, body) => api.post(`${R(rid)}/charges`, body).then(d)
export const takePayment       = (rid, body) => api.post(`${R(rid)}/payments`, body).then(d)
export const refundGuest       = (rid, body) => api.post(`${R(rid)}/refunds`, body).then(d)
export const keepMoney         = (rid, reason) => api.post(`${R(rid)}/keep-money`, { reason }).then(d)
export const getConfirmation   = (rid) => api.get(`${R(rid)}/confirmation`).then(d)
// LEDGER-2: the guest's statement
export const getStatementPdf   = (rid) => api.get(`${R(rid)}/statement.pdf`, { responseType: 'blob' }).then((r) => r.data)
export const getStatementShare = (rid) => api.get(`${R(rid)}/statement-share`).then(d)
export const emailStatement    = (rid, email) => api.post(`${R(rid)}/statement-email`, { email: email || null }).then(d)
export const voidEntry         = (eid, reason) => api.post(`/api/v1/hospitality/folio-entries/${eid}/void`, { reason }).then(d)
export const voidPayment       = (receiptId, reason) => api.post(`/api/v1/hospitality/payments/${receiptId}/void`, { reason }).then(d)

// HOSP-2c: bank accounts and POS terminals per property (backend: routers/hospitality_folio.py)
export const getPaymentAccounts    = (id, activeOnly = false) => api.get(`${P(id)}/payment-accounts`, { params: activeOnly ? { active: true } : {} }).then(d)
export const createPaymentAccount  = (id, body) => api.post(`${P(id)}/payment-accounts`, body).then(d)
export const updatePaymentAccount  = (aid, body) => api.patch(`/api/v1/hospitality/payment-accounts/${aid}`, body).then(d)

// HOSP-4a: housekeeping (backend: routers/hospitality_housekeeping.py)
const U = (id) => `/api/v1/hospitality/units/${id}`
export const getHousekeeping   = (id) => api.get(`${P(id)}/housekeeping`).then(d)
export const getIssues         = (id, status) => api.get(`${P(id)}/issues`, { params: status ? { status } : {} }).then(d)
export const markRoomDirty     = (uid) => api.post(`${U(uid)}/dirty`).then(d)
export const startCleaning     = (uid) => api.post(`${U(uid)}/start`).then(d)
export const tickChecklist     = (uid, index, done) => api.post(`${U(uid)}/checklist`, { index, done }).then(d)
export const finishCleaning    = (uid, note, supplies) => api.post(`${U(uid)}/finish`, { note: note || null, ...(supplies && supplies.length ? { supplies } : {}) }).then(d)
export const getSupplies       = (id) => api.get(`${P(id)}/supplies`).then(d)
export const createSupply      = (id, body) => api.post(`${P(id)}/supplies`, body).then(d)
export const receiveSupply     = (id, body) => api.post(`${P(id)}/supplies/receive`, body).then(d)
export const getHkStaff        = () => api.get('/api/v1/hospitality/housekeeping/staff').then(d)
export const assignRooms       = (items) => api.post('/api/v1/hospitality/housekeeping/assign-many', { items }).then(d)
export const assignRoom        = (uid, userId) => api.post(`${U(uid)}/assign`, { user_id: userId || null }).then(d)
export const approveRoom       = (uid) => api.post(`${U(uid)}/approve`).then(d)
export const sendRoomBack      = (uid, reason) => api.post(`${U(uid)}/reject`, { reason }).then(d)
export const markRoomClean     = (uid, reason) => api.post(`${U(uid)}/mark-clean`, { reason: reason || null }).then(d)
export const reportIssue       = (uid, body) => api.post(`${U(uid)}/issues`, body).then(d)
export const returnToService   = (uid, note) => api.post(`${U(uid)}/return-to-service`, { note: note || null }).then(d)
export const resolveIssue      = (iid, note) => api.post(`/api/v1/hospitality/issues/${iid}/resolve`, { note: note || null }).then(d)

// HOSP-6a: Restaurant & Bar set-up (backend: routers/hospitality_restaurant.py)
export const getStockItems     = (id, kind, archived = false, pointId = null) => api.get(`${P(id)}/stock-items`, { params: { ...(kind ? { kind } : {}), ...(archived ? { archived: true } : {}), ...(pointId ? { point_id: pointId } : {}) } }).then(d)
export const getAddItemSetup   = (id) => api.get(`${P(id)}/add-item/setup`).then(d)                                       // ADD-ITEM-1
export const searchAddItem     = (id, q) => api.get(`${P(id)}/add-item/search`, { params: { q } }).then(d)
export const createNewItem     = (id, body) => api.post(`${P(id)}/add-item`, body).then(d)
export const addItemStock      = (id, body) => api.post(`${P(id)}/add-item/stock`, body).then(d)
export const createStockItem   = (id, body) => api.post(`${P(id)}/stock-items`, body).then(d)
export const receiveStockItem  = (id, body) => api.post(`${P(id)}/stock-items/receive`, body).then(d)
export const updateStockItem   = (pid, body) => api.patch(`/api/v1/hospitality/stock-items/${pid}`, body).then(d)
export const archiveStockItem  = (pid) => api.post(`/api/v1/hospitality/stock-items/${pid}/archive`).then(d)
export const restoreStockItem  = (pid) => api.post(`/api/v1/hospitality/stock-items/${pid}/restore`).then(d)
// STOCK-IMPORT-1: spreadsheet import and low-stock levels by group
export const getStockTemplate  = (id, format = 'xlsx') => api.get(`${P(id)}/stock-import/template`, { params: { format }, responseType: 'blob' }).then((r) => r.data)
export const getStockExport    = (id, format = 'xlsx') => api.get(`${P(id)}/stock-import/export`, { params: { format }, responseType: 'blob' }).then((r) => r.data)   // STOCK-IMPORT-4
export const readStockFile     = (id, file) => { const form = new FormData(); form.append('file', file); return api.post(`${P(id)}/stock-import/read`, form).then(d) }
export const checkStockRows    = (id, rows, updateLevels = false) => api.post(`${P(id)}/stock-import/check`, { rows, update_levels: !!updateLevels }).then(d)
export const commitStockRows   = (id, rows, updateLevels = false, fileName = '') => api.post(`${P(id)}/stock-import/commit`, { rows, update_levels: !!updateLevels, file_name: fileName }).then(d)
export const getStockLevels    = (id) => api.get(`${P(id)}/stock-levels`).then(d)
export const setStockLevel     = (id, body) => api.put(`${P(id)}/stock-levels`, body).then(d)
export const setItemsLowLevel  = (body) => api.post('/api/v1/hospitality/stock-items/low-level', body).then(d)
// KITCHEN-1: prepared bases and cooked batches
export const getPrepared       = (id) => api.get(`${P(id)}/kitchen/prep`).then(d)
export const createPrepared    = (id, body) => api.post(`${P(id)}/kitchen/prep`, body).then(d)
export const updatePrepared    = (id, prepId, body) => api.patch(`${P(id)}/kitchen/prep/${prepId}`, body).then(d)
export const makePrepared      = (id, prepId, body) => api.post(`${P(id)}/kitchen/prep/${prepId}/make`, body).then(d)
export const throwPrepared     = (id, prepId, body) => api.post(`${P(id)}/kitchen/prep/${prepId}/throw`, body).then(d)
export const archivePrepared  = (id, prepId) => api.post(`${P(id)}/kitchen/prep/${prepId}/archive`).then(d)
export const getPrepLog        = (id, days = 31) => api.get(`${P(id)}/kitchen/prep-log`, { params: { days } }).then(d)
export const getMenu           = (id, all = false, sectionId = null) => api.get(`${P(id)}/menu`, { params: { ...(all ? { all: true } : {}), ...(sectionId ? { section_id: sectionId } : {}) } }).then(d)
export const createMenuItem    = (id, body) => api.post(`${P(id)}/menu`, body).then(d)
export const updateMenuItem    = (mid, body) => api.patch(`/api/v1/hospitality/menu/${mid}`, body).then(d)
export const getTables         = (id, all = false) => api.get(`${P(id)}/tables`, { params: all ? { all: true } : {} }).then(d)
export const getSections       = (id, all = false) => api.get(`${P(id)}/sections`, { params: all ? { all: true } : {} }).then(d)
export const createSection     = (id, body) => api.post(`${P(id)}/sections`, body).then(d)
export const updateSection     = (sid, body) => api.patch(`/api/v1/hospitality/sections/${sid}`, body).then(d)
export const addPointPerson    = (sid, body) => api.post(`/api/v1/hospitality/sales-points/${sid}/people`, body).then(d)   // SALES-LOGIN-1
export const setSectionPrices  = (mid, prices) => api.put(`/api/v1/hospitality/menu/${mid}/section-prices`, { prices }).then(d)
export const createTable       = (id, body) => api.post(`${P(id)}/tables`, body).then(d)
export const updateTable       = (tid, body) => api.patch(`/api/v1/hospitality/tables/${tid}`, body).then(d)

// HOSP-6b: orders, kitchen and bar tickets, settling (backend: routers/hospitality_orders.py)
export const getOpenOrders     = (id, params) => api.get(`${P(id)}/orders`, { params: { which: 'open', ...params } }).then(d)
export const createOrder       = (id, body) => api.post(`${P(id)}/orders`, body).then(d)
export const getOrder          = (oid) => api.get(`/api/v1/hospitality/orders/${oid}`).then(d)
export const getOrderTrail     = (oid) => api.get(`/api/v1/hospitality/orders/${oid}/trail`).then(d)   // TRAIL-1
export const addOrderLine      = (oid, body) => api.post(`/api/v1/hospitality/orders/${oid}/lines`, body).then(d)
export const setOrderLineQty   = (lid, quantity) => api.patch(`/api/v1/hospitality/order-lines/${lid}`, { quantity }).then(d)
export const voidOrderLine     = (lid, reason) => api.post(`/api/v1/hospitality/order-lines/${lid}/void`, { reason: reason || null }).then(d)
export const sendOrder         = (oid) => api.post(`/api/v1/hospitality/orders/${oid}/send`).then(d)
export const settleOrder       = (oid, body) => api.post(`/api/v1/hospitality/orders/${oid}/settle`, body).then(d)
export const voidOrder         = (oid, reason) => api.post(`/api/v1/hospitality/orders/${oid}/void`, { reason: reason || null }).then(d)
export const deleteOrder       = (oid) => api.delete(`/api/v1/hospitality/orders/${oid}`).then(d)
export const getKitchen        = (id, place = 'kitchen', pointId = null) => api.get(`${P(id)}/kitchen`, { params: { place, ...(pointId ? { point_id: pointId } : {}) } }).then(d)
// POS-1: sales points, where room orders are made, and moving stock to a point's own bar or kitchen
export const getFloor          = (id) => api.get(`${P(id)}/floor`).then(d)
export const getMyOrders       = (id) => api.get(`${P(id)}/my-orders`).then(d)
export const setOrderLineNote  = (lid, note) => api.patch(`/api/v1/hospitality/order-lines/${lid}`, { note }).then(d)
export const getSalesPoints    = (id) => api.get(`${P(id)}/sales-points`).then(d)
export const setRoomOrders     = (id, body) => api.put(`${P(id)}/room-orders`, body).then(d)
export const moveStock         = (id, body) => api.post(`${P(id)}/stock-moves`, body).then(d)
export const setLineStatus     = (lid, status) => api.post(`/api/v1/hospitality/order-lines/${lid}/status`, { status }).then(d)
export const getInHouse        = (id) => api.get(`${P(id)}/in-house`).then(d)

// HOSP-5a: expiry dates on hotel stock
export const getStockBatches   = (id, withinDays = null) => api.get(`${P(id)}/stock-batches`, { params: withinDays === null ? {} : { within_days: withinDays } }).then(d)
export const writeOffBatch     = (bid) => api.post(`/api/v1/hospitality/stock-batches/${bid}/write-off`).then(d)

// HOSP-5b: stock value, wastage, where an item went, stocktakes
export const getStockValue       = (id) => api.get(`${P(id)}/stock-report/value`).then(d)
export const getWastage          = (id, days = 30) => api.get(`${P(id)}/stock-report/wastage`, { params: { days } }).then(d)
export const getStockTrail       = (id, productId, from, to, location = '') => api.get(`${P(id)}/stock-report/trail`, { params: { product_id: productId, date_from: from, date_to: to, ...(location ? { location_id: location } : {}) } }).then(d)
export const getStocktakes       = (id) => api.get(`${P(id)}/stocktakes`).then(d)
export const startStocktake      = (id, kind, pointId = null) => api.post(`${P(id)}/stocktakes`, { kind, ...(pointId ? { point_id: pointId } : {}) }).then(d)
export const getStocktake        = (id, cid) => api.get(`${P(id)}/stocktakes/${cid}`).then(d)
export const saveStocktakeCounts = (id, cid, counts) => api.put(`${P(id)}/stocktakes/${cid}/counts`, { counts }).then(d)
export const finishStocktake     = (id, cid) => api.post(`${P(id)}/stocktakes/${cid}/finish`).then(d)
export const cancelStocktake     = (id, cid) => api.post(`${P(id)}/stocktakes/${cid}/cancel`).then(d)

// HOSP-7a: mini-bars and room service
export const deliverOrder       = (id) => api.post(`/api/v1/hospitality/orders/${id}/deliver`).then(d)
export const getMinibar         = (id) => api.get(`${P(id)}/minibar`).then(d)
export const saveMinibarItem    = (id, body) => api.put(`${P(id)}/minibar/items`, body).then(d)
export const removeMinibarItem  = (id, pid) => api.delete(`${P(id)}/minibar/items/${pid}`).then(d)
export const getMinibarRooms    = (id) => api.get(`${P(id)}/minibar/rooms`).then(d)
export const getMinibarUnbilled = (id) => api.get(`${P(id)}/minibar/not-billed`).then(d)
export const followUpMinibar    = (checkId) => api.post(`/api/v1/hospitality/minibar-checks/${checkId}/followed-up`).then(d)
export const restockMinibar     = (unitId) => api.post(`/api/v1/hospitality/units/${unitId}/minibar/restock`).then(d)
export const getMinibarCheck    = (rid) => api.get(`/api/v1/hospitality/reservations/${rid}/minibar-check`).then(d)
export const askMinibarCheck    = (rid) => api.post(`/api/v1/hospitality/reservations/${rid}/minibar-check`).then(d)
export const getMinibarAsked    = (id) => api.get(`${P(id)}/minibar/asked`).then(d)
export const checkMinibar       = (unitId, counts) => api.post(`/api/v1/hospitality/units/${unitId}/minibar/check`, { counts }).then(d)

// HOSP-7b: dashboard and reconciliation
export const getDashboard      = (id) => api.get(`${P(id)}/dashboard`).then(d)
export const getReconciliation = (id, day) => api.get(`${P(id)}/reconciliation`, { params: day ? { day } : {} }).then(d)

// HOSP-8a: the room board and in-house list
export const getBoard = (id, day) => api.get(`${P(id)}/board`, { params: day ? { day } : {} }).then(d)

// HOSP-7c: the hotel report (managers): numbers for the screen, PDF to download, and email it to the report recipients
export const getHotelReport = (id, start, end) => api.get(`${P(id)}/report`, { params: { start, end } }).then(d)
export const emailHotelReport = (id, start, end) => api.post(`${P(id)}/report/email`, { start, end }).then(d)
export async function downloadHotelReport(id, start, end) {
  const res = await api.get(`${P(id)}/report`, { params: { start, end, format: 'pdf' }, responseType: 'blob' })
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a')
  a.href = url
  a.download = /filename="([^"]+)"/.exec(res.headers?.['content-disposition'] || '')?.[1] || 'hotel-report.pdf'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

// ── HOSP-3: online booking (staff settings) and the public booking page (no login) ──
export const getOnline      = (id) => api.get(`/api/v1/hospitality/properties/${id}/online`).then(d)
export const saveOnline     = (id, body) => api.patch(`/api/v1/hospitality/properties/${id}/online`, body).then(d)
// HOSP-BANK-1 - guest bank transfers waiting for the desk (confirm, reject, see the receipt photo)
export const getBankPayments    = (id) => api.get(`/api/v1/hospitality/properties/${id}/online/bank-payments`).then(d)
export const confirmBankPayment = (paymentId) => api.post(`/api/v1/hospitality/online/bank-payments/${paymentId}/confirm`).then(d)
export const rejectBankPayment  = (paymentId, reason) => api.post(`/api/v1/hospitality/online/bank-payments/${paymentId}/reject`, { reason }).then(d)
export const getBankProof       = (paymentId) => api.get(`/api/v1/hospitality/online/bank-payments/${paymentId}/proof`).then(d)
export const getTopups          = (id, tab = 'waiting', days = 30) => api.get(`/api/v1/hospitality/properties/${id}/online/topups`, { params: { tab, days } }).then(d)   // TOPUP-PANEL-1
export const getWaitlist    = (id) => api.get(`/api/v1/hospitality/properties/${id}/waitlist`).then(d)

// ── HOSP-3f: photos and a YouTube/Vimeo link for the property and each room type ──
export const getMedia        = (id) => api.get(`/api/v1/hospitality/properties/${id}/media`).then(d)
export const uploadMenuPhoto = (itemId, file) => {
  const form = new FormData()
  form.append('file', file)
  return api.post(`/api/v1/hospitality/menu/${itemId}/photo`, form).then(d)
}
export const removeMenuPhoto = (itemId) => api.delete(`/api/v1/hospitality/menu/${itemId}/photo`).then(d)
export const uploadPhoto     = (id, file, typeId) => {
  const form = new FormData()
  form.append('file', file)
  if (typeId) form.append('unit_type_id', typeId)
  return api.post(`/api/v1/hospitality/properties/${id}/media/photo`, form).then(d)
}
export const saveVideo       = (id, url, typeId) => api.put(`/api/v1/hospitality/properties/${id}/media/video`, { url, unit_type_id: typeId || null }).then(d)
export const orderPhotos     = (id, ids, typeId) => api.put(`/api/v1/hospitality/properties/${id}/media/order`, { ids, unit_type_id: typeId || null }).then(d)
export const deleteMedia     = (mediaId) => api.delete(`/api/v1/hospitality/media/${mediaId}`).then(d)

// ── HOSP-3h: the hotel's own look, share link, QR code and the website button or bar ──
export const getBranding   = (id) => api.get(`/api/v1/hospitality/properties/${id}/branding`).then(d)
export const saveBranding  = (id, body) => api.patch(`/api/v1/hospitality/properties/${id}/branding`, body).then(d)
export const uploadLogo    = (id, file) => { const form = new FormData(); form.append('file', file); return api.post(`/api/v1/hospitality/properties/${id}/branding/logo`, form).then(d) }
export const removeLogo    = (id) => api.delete(`/api/v1/hospitality/properties/${id}/branding/logo`).then(d)
export const getShare      = (id) => api.get(`/api/v1/hospitality/properties/${id}/share`).then(d)
export const emailShare    = (id, to_email, note) => api.post(`/api/v1/hospitality/properties/${id}/share/email`, { to_email, note: note || null }).then(d)
/** QR code as SVG text. Fetched with the login header, so it cannot be a plain <img src>. */
export const getShareQr    = async (id, source = 'qr', download = false) => {
  const r = await api.get(`/api/v1/hospitality/properties/${id}/share/qr.svg`, { params: { s: source, download: download ? 1 : undefined }, responseType: 'text', transformResponse: (x) => x })
  return r.data
}

// HOSP-3k - orders guests place from the QR code in their room, and the codes themselves
export const getGuestOrders    = (id) => api.get(`${P(id)}/guest-orders`).then(d)
export const confirmGuestOrder = (oid) => api.post(`/api/v1/hospitality/guest-orders/${oid}/confirm`).then(d)
export const declineGuestOrder = (oid, reason) => api.post(`/api/v1/hospitality/guest-orders/${oid}/decline`, { reason: reason || null }).then(d)
export const getRoomCodes      = (id) => api.get(`${P(id)}/room-codes`).then(d)
export const newRoomCode       = (unitId) => api.post(`/api/v1/hospitality/rooms/${unitId}/room-code/new`).then(d)
export const roomCodeQrUrl     = (id, unitId) => `${P(id)}/room-codes/${unitId}/qr.svg`
export const getRoomCodeQr     = (id, unitId) => api.get(roomCodeQrUrl(id, unitId), { responseType: 'text', transformResponse: (x) => x }).then((r) => r.data)

// HOSP-9a - QR codes for restaurant tables
export const getTableCodes     = (id) => api.get(`${P(id)}/table-codes`).then(d)
export const newTableCode      = (tableId) => api.post(`/api/v1/hospitality/tables/${tableId}/table-code/new`).then(d)
export const getTableCodeQr    = (id, tableId) => api.get(`${P(id)}/table-codes/${tableId}/qr.svg`, { responseType: 'text', transformResponse: (x) => x }).then((r) => r.data)

// HOSP-9b - the hotel's own services (laundry, car wash, other) and the requests guests make
export const getHotelServices     = (id) => api.get(`${P(id)}/services`).then(d)
export const createHotelService   = (id, body) => api.post(`${P(id)}/services`, body).then(d)
export const updateHotelService   = (sid, body) => api.patch(`/api/v1/hospitality/services/${sid}`, body).then(d)
// SERVICES-1 - laundry and services taken at the desk
export const getDeskForm          = (id) => api.get(`${P(id)}/guest-requests/form`).then(d)
export const addDeskRequest       = (id, body) => api.post(`${P(id)}/guest-requests`, body).then(d)
export const getGuestRequests     = (id, scope) => api.get(`${P(id)}/guest-requests`, { params: { scope } }).then(d)
export const confirmGuestRequest  = (rid) => api.post(`/api/v1/hospitality/guest-requests/${rid}/confirm`).then(d)
export const declineGuestRequest  = (rid, reason) => api.post(`/api/v1/hospitality/guest-requests/${rid}/decline`, { reason: reason || null }).then(d)
export const doneGuestRequest     = (rid, amountKobo, payMethod, receivedKobo, accountId) => api.post(`/api/v1/hospitality/guest-requests/${rid}/done`,
  { ...(amountKobo == null ? {} : { amount_kobo: amountKobo }), ...(payMethod ? { pay_method: payMethod } : {}), ...(receivedKobo == null ? {} : { received_kobo: receivedKobo }), ...(accountId ? { payment_account_id: accountId } : {}) }).then(d)
// ROOM-REQ-1 - the Requests tab, the All requests log, and the link that goes to an outside driver
export const getGuestRequestLog   = (id, params) => api.get(`${P(id)}/guest-requests/log`, { params }).then(d)
// SERVICE-BILL-1: a request's bill, its till slip and the payment for it
export const getRequestBill       = (rid) => api.get(`/api/v1/hospitality/guest-requests/${rid}/bill`).then(d)
export const getRequestSlip       = (rid, paper) => api.get(`/api/v1/hospitality/guest-requests/${rid}/bill-slip`, { params: { paper } }).then(d)
export const payGuestRequest      = (rid, body) => api.post(`/api/v1/hospitality/guest-requests/${rid}/pay`, body).then(d)
export const getStatementSlip     = (rid, paper) => api.get(`/api/v1/hospitality/reservations/${rid}/statement-slip`, { params: { paper } }).then(d)
export const sendProviderLink     = (rid) => api.post(`/api/v1/hospitality/guest-requests/${rid}/provider-link`).then(d)

// HOSP-9c - hotel info page, and guest calls (waiter, bill, reception)
export const getHotelInfo   = (pid) => api.get(`/api/v1/hospitality/properties/${pid}/hotel-info`).then(d)
export const saveHotelInfo  = (pid, body) => api.put(`/api/v1/hospitality/properties/${pid}/hotel-info`, body).then(d)
export const getGuestCalls  = (pid, scope) => api.get(`/api/v1/hospitality/properties/${pid}/guest-calls`, { params: { scope } }).then(d)
export const doneGuestCall  = (cid) => api.post(`/api/v1/hospitality/guest-calls/${cid}/done`).then(d)

// HOSP-9d - counts for tab badges and sound alerts, and the Order history list
export const getPending      = (pid) => api.get(`/api/v1/hospitality/properties/${pid}/pending`).then(d)

// STOREREQ-1: the kitchen and the bar ask the storekeeper for stock
// COINS-1: game coins as counted stock
export const getCoinDesk         = (id) => api.get(`${P(id)}/coins/desk`).then(d)
export const getCoins            = (id) => api.get(`${P(id)}/coins`).then(d)
export const setupCoins          = (id, body) => api.post(`${P(id)}/coins/setup`, body).then(d)
export const addCoins            = (id, quantity) => api.post(`${P(id)}/coins/add`, { quantity }).then(d)
export const removeCoins         = (id, body) => api.post(`${P(id)}/coins/remove`, body).then(d)
export const setCoinOffer        = (id, body) => api.post(`${P(id)}/coins/offer`, body).then(d)            // COINS-2
export const giveOwedCoin        = (id, orderId) => api.post(`${P(id)}/coins/free-given`, { order_id: orderId }).then(d)
export const getStoreStock       = (id) => api.get(`${P(id)}/store-stock`).then(d)
const storeChanged        = (r) => { if (typeof window !== 'undefined') window.dispatchEvent(new Event('opsra:store-changed')); return r }
export const askStore            = (id, body) => api.post(`${P(id)}/store-requests`, body).then(d).then(storeChanged)
export const getStoreRequests    = (id, scope = 'open', days = 14) => api.get(`${P(id)}/store-requests`, { params: { scope, days } }).then(d)
export const getApprovalBranch   = (rid) => api.get(`/api/v1/hospitality/approval-branch?request=${rid}`).then(d)   // APPROVE-OPEN-1
export const getStoreWaiting     = () => api.get('/api/v1/hospitality/store-requests/waiting').then(d)   // NAV-BADGE-1
export const giveStoreLine       = (id, line, body) => api.post(`${P(id)}/store-requests/lines/${line}/give`, body).then(d).then(storeChanged)
export const declineStoreLine    = (id, line, reason) => api.post(`${P(id)}/store-requests/lines/${line}/decline`, { reason }).then(d).then(storeChanged)
export const changeStoreLine     = (id, line, body) => api.post(`${P(id)}/store-requests/lines/${line}/change`, body).then(d).then(storeChanged)
export const cancelStoreLine     = (id, line) => api.post(`${P(id)}/store-requests/lines/${line}/cancel`).then(d).then(storeChanged)
export const getStoreReport      = (id, days = 7) => api.get(`${P(id)}/store-report`, { params: { days } }).then(d)
export const getStoreDeliveries  = (id) => api.get(`${P(id)}/store-deliveries`).then(d)
export const receiveStore        = (id, lines) => api.post(`${P(id)}/store-requests/receive`, { lines }).then(d)
export const settleShort         = (id, line, action) => api.post(`${P(id)}/store-requests/lines/${line}/settle-short`, { action }).then(d)   // SHORT-LEFT-1
export const getRepMoves         = (id) => api.get(`${P(id)}/rep-moves`).then(d)   // REP-MOVE-1
export const getRepMoveOptions   = (id) => api.get(`${P(id)}/rep-moves/options`).then(d)
export const sendRepMove         = (id, body) => api.post(`${P(id)}/rep-moves`, body).then(d)
export const acceptRepMove       = (id, body) => api.post(`${P(id)}/rep-moves/accept`, body).then(d)
export const takeBackRepMove     = (id, transfer_id) => api.post(`${P(id)}/rep-moves/take-back`, { transfer_id }).then(d)
export const getStoreMovement    = (id, days = 1, location = '') => api.get(`${P(id)}/store-movement`, { params: { days, ...(location ? { location_id: location } : {}) } }).then(d)
export const getStoreMovementFile = (id, days = 1, location = '') => api.get(`${P(id)}/store-movement.xlsx`, { params: { days, ...(location ? { location_id: location } : {}) }, responseType: 'blob' }).then((r) => r.data)
export const getStoreReportFile  = (id, days = 7) => api.get(`${P(id)}/store-report.xlsx`, { params: { days }, responseType: 'blob' }).then((r) => r.data)
// STOCK-SHEET-1: the daily stock sheet
const sheetParams = (from, to, location) => ({ ...(from ? { date_from: from } : {}), ...(to ? { date: to } : {}), ...(location ? { location_id: location } : {}) })
export const getStockSheet = (id, from = '', to = '', location = '') => api.get(`${P(id)}/stock-sheet`, { params: sheetParams(from, to, location) }).then(d)
export const getStockSheetFile = (id, from = '', to = '', location = '') => api.get(`${P(id)}/stock-sheet.xlsx`, { params: sheetParams(from, to, location), responseType: 'blob' }).then((r) => r.data)
// SHIFT-COUNT-1: the count at the end of a shift
export const getShiftCounts = (id, days = 7) => api.get(`${P(id)}/shift-counts`, { params: { days } }).then(d)
export const getShiftCount = (id, count) => api.get(`${P(id)}/shift-counts/${count}`).then(d)
export const startShiftCount = (id, location) => api.post(`${P(id)}/shift-counts`, { location_id: location }).then(d)
export const saveShiftLine = (id, count, body) => api.put(`${P(id)}/shift-counts/${count}/lines`, body).then(d)
export const sendShiftCount = (id, count) => api.post(`${P(id)}/shift-counts/${count}/send`).then(d)
export const acceptShiftCount = (id, count, note = '') => api.post(`${P(id)}/shift-counts/${count}/accept`, note ? { note } : {}).then(d)
export const getOrderHistory = (pid, params) => api.get(`/api/v1/hospitality/properties/${pid}/order-history`, { params }).then(d)

// BOOKING-FLOW-1: several rooms, payment, discount limit and manager approval (backend: routers/hospitality_booking_flow.py)
export const getBookingOptions   = (id) => api.get(`${P(id)}/booking-options`).then(d)
export const createBooking       = (id, body) => api.post(`${P(id)}/bookings`, body).then(d)
export const getBookingGroup     = (gid) => api.get(`/api/v1/hospitality/booking-groups/${gid}`).then(d)
export const payBookingGroup     = (gid, body) => api.post(`/api/v1/hospitality/booking-groups/${gid}/payments`, body).then(d)
export const askDiscount         = (rid, body) => api.post(`${R(rid)}/discount-requests`, body).then(d)
export const askGroupDiscount    = (gid, body) => api.post(`/api/v1/hospitality/booking-groups/${gid}/discount-requests`, body).then(d)
export const getBookingDiscountRequests = (rid) => api.get(`${R(rid)}/discount-requests`).then(d)
export const getDiscountRequests = (id, status = 'pending') => api.get(`${P(id)}/discount-requests`, { params: { status } }).then(d)
export const decideDiscount      = (qid, approve, note) => api.post(`/api/v1/hospitality/discount-requests/${qid}/decide`, { approve, note: note || null }).then(d)
// BOOKING-FLOW-2: each guest pays their own room; the hold deadline
export const getPaymentRequests  = (gid) => api.get(`/api/v1/hospitality/booking-groups/${gid}/payment-requests`).then(d)
export const markPaymentDetailsSent = (rid, via) => api.post(`${R(rid)}/payment-details-sent`, { via }).then(d)
export const extendGroupHold     = (gid, hours = 24) => api.post(`/api/v1/hospitality/booking-groups/${gid}/hold`, { hours }).then(d)
export const releaseUnpaidRooms  = (gid, reason) => api.post(`/api/v1/hospitality/booking-groups/${gid}/release-unpaid`, { reason }).then(d)
// BOOKING-FLOW-2b: all the groups, and what to do with a whole group
export const listBookingGroups  = (pid, view = 'open') => api.get(`${P(pid)}/booking-groups`, { params: { view } }).then(d)
export const cancelBookingGroup = (gid, reason) => api.post(`/api/v1/hospitality/booking-groups/${gid}/cancel`, { reason }).then(d)
export const changeGroupDates   = (gid, check_in, check_out) => api.post(`/api/v1/hospitality/booking-groups/${gid}/dates`, { check_in, check_out }).then(d)
export const addGroupRoom       = (gid, body) => api.post(`/api/v1/hospitality/booking-groups/${gid}/rooms`, body).then(d)
// BOOKING-FLOW-2c: booked guests who have not come and still hold a room
export const getLateArrivals     = (pid) => api.get(`${P(pid)}/late-arrivals`).then(d)
export const releaseLateArrivals = (pid, reservation_ids, reason) => api.post(`${P(pid)}/late-arrivals/release`, { reservation_ids, reason }).then(d)
// BOOKING-FLOW-2e: every room reserved for a guest who is not in yet
export const getReservedRooms     = (pid) => api.get(`${P(pid)}/reserved-rooms`).then(d)
export const releaseReservedRooms = (pid, reservation_ids, reason) => api.post(`${P(pid)}/reserved-rooms/release`, { reservation_ids, reason }).then(d)

// ORDER-DISC-1 — a discount on a food or drink order
export const setOrderDiscount    = (oid, body) => api.post(`/api/v1/hospitality/orders/${oid}/discount`, body).then(d)
export const askOrderCorrection  = (oid, body) => api.post(`/api/v1/hospitality/orders/${oid}/correction`, body).then(d)   // ORDER-CORR-1
export const getOrderCorrections = (id) => api.get(`${P(id)}/order-corrections`).then(d)
export const decideOrderCorrection = (cid, approve, note) => api.post(`/api/v1/hospitality/order-corrections/${cid}/decide`, { approve, note: note || null }).then(d)
export const removeOrderDiscount = (oid) => api.delete(`/api/v1/hospitality/orders/${oid}/discount`).then(d)

// REPORTS-4a — complimentary food, drinks and room nights (routers/hospitality_comp.py)
export const askOrderComp        = (oid, body) => api.post(`/api/v1/hospitality/orders/${oid}/complimentary`, body).then(d)
export const getOrderComp        = (oid) => api.get(`/api/v1/hospitality/orders/${oid}/complimentary`).then(d)
export const getRoomComp         = (rid) => api.get(`${R(rid)}/complimentary`).then(d)
export const askRoomComp         = (rid, body) => api.post(`${R(rid)}/complimentary`, body).then(d)
export const getCompRequests     = (id) => api.get(`${P(id)}/complimentary`).then(d)
export const decideComp          = (qid, approve, note) => api.post(`/api/v1/hospitality/complimentary/${qid}/decide`, { approve, note: note || null }).then(d)

// LIVE-1: every order not served yet, with its stage and wait (backend: routers/hospitality_activity.py)
export const getLiveOrders = (id, place = 'all', pointId = null) => api.get(`${P(id)}/live-orders`, { params: { place, ...(pointId ? { point_id: pointId } : {}) } }).then(d)

// STAYOVER-1: the guest does not want the room cleaned today (backend: routers/hospitality_housekeeping.py)
export const declineStayover = (uid, note) => api.post(`/api/v1/hospitality/units/${uid}/declined`, { note: note || null }).then(d)

// SHORT-STAY-2: rooms sold by the hour (backend: routers/hospitality_short_stay.py)
export const getShortStay          = (id) => api.get(`${P(id)}/short-stay`).then(d)
export const saveShortStaySettings = (id, body) => api.put(`${P(id)}/short-stay/settings`, body).then(d)
export const copyShortStayPlans    = (id, to_property_id) => api.post(`${P(id)}/short-stay/copy`, { to_property_id }).then(d)
export const createShortStayPlan   = (id, body) => api.post(`${P(id)}/short-stay/plans`, body).then(d)
export const updateShortStayPlan   = (planId, body) => api.patch(`/api/v1/hospitality/short-stay/plans/${planId}`, body).then(d)
export const removeShortStayPlan   = (planId) => api.delete(`/api/v1/hospitality/short-stay/plans/${planId}`).then(d)
export const setShortStayPrices    = (planId, prices) => api.put(`/api/v1/hospitality/short-stay/plans/${planId}/prices`, { prices }).then(d)
export const getShortStayToday     = (id) => api.get(`${P(id)}/short-stay/today`).then(d)
export const getShortStayRooms     = (id, params) => api.get(`${P(id)}/short-stay/availability`, { params }).then(d)
export const createShortStay       = (id, body) => api.post(`${P(id)}/short-stay/bookings`, body).then(d)
export const addShortStayTime      = (rid, hours) => api.post(`/api/v1/hospitality/reservations/${rid}/add-time`, { hours }).then(d)
// HOTEL-SETUP-GAPS-1: the two guided windows of "Finish setting up" (owner or manager)
export const setFinishListHidden = (hidden) => api.post('/api/v1/hospitality/finish/list', { hidden }).then(d)
export const markFinishExtra     = (key) => api.post('/api/v1/hospitality/finish/extra', { key }).then(d)   // SETUP-EXTRAS-1
// SETUP-COUNT-XL-1: the count of one branch by spreadsheet
export const getOpeningSheet     = (property_id, edit) => api.get('/api/v1/hospitality/opening/stock/sheet', { params: { property_id, ...(edit ? { edit: true } : {}) }, responseType: 'blob' }).then((r) => r.data)
export const readOpeningSheet    = (property_id, file, edit) => { const form = new FormData(); form.append('file', file); return api.post('/api/v1/hospitality/opening/stock/sheet/read', form, { params: { property_id, ...(edit ? { edit: true } : {}) } }).then(d) }
export const getFinishSupplies   = () => api.get('/api/v1/hospitality/finish/supplies').then(d)
export const saveFinishSupplies  = (body) => api.post('/api/v1/hospitality/finish/supplies', body).then(d)
export const addFinishPlace      = (property_id, name) => api.post('/api/v1/hospitality/finish/place', { property_id, name }).then(d)
export const renameFinishPlace   = (property_id, id, name) => api.patch(`/api/v1/hospitality/finish/place/${id}`, { property_id, name }).then(d)
export const removeFinishPlace   = (property_id, id) => api.delete(`/api/v1/hospitality/finish/place/${id}`, { params: { property_id } }).then(d)
export const renameFinishItem    = (id, name) => api.patch(`/api/v1/hospitality/finish/item/${id}`, { name }).then(d)
export const deleteFinishItem    = (id) => api.delete(`/api/v1/hospitality/finish/item/${id}`).then(d)
export const getFinishRecipes    = (edit = false) => api.get('/api/v1/hospitality/finish/recipes', { params: edit ? { edit: true } : {} }).then(d)
export const saveFinishRecipe    = (body) => api.post('/api/v1/hospitality/finish/recipes', body).then(d)
export const addFinishIngredient = (body) => api.post('/api/v1/hospitality/finish/ingredient', body).then(d)
