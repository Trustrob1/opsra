/**
 * frontend/src/services/inventory.service.js
 * STOCK-1 — stock per product + size + location (backend: routers/inventory.py).
 * Uses the shared api instance (JWT). org_id is never sent; the server takes it from the token.
 */
import api from './api'

const d = (res) => res.data?.data

export const isPlanBlocked = (e) => e?.response?.data?.detail?.code === 'PLAN_REQUIRED'
export const stockError = (e, fallback = 'Something went wrong. Please try again.') =>
  isPlanBlocked(e)
    ? 'Inventory is not included in your plan. Open Billing to see the plans.'
    : (e?.response?.data?.error?.message ?? e?.response?.data?.detail?.message
      ?? (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : null) ?? fallback)
export const errorField = (e) => e?.response?.data?.error?.field || null

export const getStock          = (params = {}) => api.get('/api/v1/inventory', { params }).then(d)
export const getStockSettings  = () => api.get('/api/v1/inventory/settings').then(d)
export const saveStockSettings = (body) => api.put('/api/v1/inventory/settings', body).then(d)
export const getLocations      = () => api.get('/api/v1/inventory/locations').then(d)
export const createLocation    = (body) => api.post('/api/v1/inventory/locations', body).then(d)
export const updateLocation    = (id, body) => api.patch(`/api/v1/inventory/locations/${id}`, body).then(d)
export const pickStockProducts = (q, limit, tracked) => api.get('/api/v1/inventory/products', { params: { ...(q ? { q } : {}), ...(limit ? { limit } : {}), ...(tracked ? { tracked: true } : {}) } }).then(d)
export const getStockHistory   = (params = {}) => api.get('/api/v1/inventory/history', { params }).then(d)
export const getProductHistory = (params = {}) => api.get('/api/v1/inventory/product-history', { params }).then(d)   // PRODUCT-HISTORY-1
export const getHistoryList = (params = {}) => api.get('/api/v1/inventory/history-list', { params }).then(d)   // HISTORY-LIST-1
export const getHistoryFeed = (params = {}) => api.get('/api/v1/inventory/history-feed', { params }).then(d)
export const downloadHistoryList = async (params) => {
  const res = await api.get('/api/v1/inventory/history-list', { params: { ...params, format: 'csv' }, responseType: 'blob' })
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a')
  a.href = url
  a.download = /filename="([^"]+)"/.exec(res.headers?.['content-disposition'] || '')?.[1] || 'history.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
export const downloadProductHistory = async (params) => {
  const res = await api.get('/api/v1/inventory/product-history', { params: { ...params, format: 'csv' }, responseType: 'blob' })
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a')
  a.href = url
  a.download = /filename="([^"]+)"/.exec(res.headers?.['content-disposition'] || '')?.[1] || 'product-history.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
export const receiveStock      = (body) => api.post('/api/v1/inventory/receive', body).then(d)
export const adjustStock       = (body) => api.post('/api/v1/inventory/adjust', body).then(d)
export const adjustMany        = (body) => api.post('/api/v1/inventory/adjust/many', body).then(d)   // ADJUST-MULTI-1
export const updateStockItem   = (body) => api.patch('/api/v1/inventory/items', body).then(d)

// STOCK-2: invoices holding stock, paid invoices still to deliver, and what is left per size at one location
export const getHeld         = (params = {}) => api.get('/api/v1/inventory/held', { params }).then(d)
export const getApprovals     = () => api.get('/api/v1/inventory/approvals').then(d)   // STOCK-2b
export const getToDeliver    = (params = {}) => api.get('/api/v1/inventory/to-deliver', { params }).then(d)
export const getAvailabilityDetail = (locationId, productIds) =>   // POS-3
  api.get('/api/v1/inventory/availability-detail', { params: { location_id: locationId, product_ids: productIds.join(',') } }).then(d)
export const getAvailability = (locationId, productIds) =>
  api.get('/api/v1/inventory/availability', { params: { location_id: locationId, product_ids: productIds.join(',') } }).then(d)

// STOCK-3: moving stock between locations
export const getTransfers     = (status) => api.get('/api/v1/inventory/transfers', { params: status ? { status } : {} }).then(d)
export const sendTransfer     = (body) => api.post('/api/v1/inventory/transfers', body).then(d)
export const receiveTransfer  = (id, body) => api.post(`/api/v1/inventory/transfers/${id}/receive`, body).then(d)
export const cancelTransfer   = (id) => api.post(`/api/v1/inventory/transfers/${id}/cancel`).then(d)

// REPORT-1: the inventory report (admins) and its PDF / CSV download
export const getInventoryReport      = (params = {}) => api.get('/api/v1/inventory/report', { params }).then(d)
export const downloadInventoryReport = async (params, format) => {
  const res = await api.get('/api/v1/inventory/report', { params: { ...params, format }, responseType: 'blob' })
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a')
  a.href = url
  a.download = /filename="([^"]+)"/.exec(res.headers?.['content-disposition'] || '')?.[1] || `inventory-report.${format}`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

// STOCK-4: the owner's approval before stock leaves a warehouse, deliveries from the Inventory page, movement records
export const getMoveRequests   = (status) => api.get('/api/v1/inventory/requests', { params: status ? { status } : {} }).then(d)
export const approveMove       = (id, note) => api.post(`/api/v1/inventory/requests/${id}/approve`, { note: note || null }).then(d)
export const rejectMove        = (id, note) => api.post(`/api/v1/inventory/requests/${id}/reject`, { note: note || null }).then(d)
export const sendApprovedMove  = (id) => api.post(`/api/v1/inventory/requests/${id}/send`).then(d)
export const cancelMoveRequest = (id) => api.post(`/api/v1/inventory/requests/${id}/cancel`).then(d)
export const askToDeliver      = (invoiceId, body = {}) => api.post(`/api/v1/inventory/deliveries/${invoiceId}/request`, body).then(d)
export const deliverFromStock  = (invoiceId, body) => api.post(`/api/v1/inventory/deliveries/${invoiceId}`, body).then(d)
export const getMoveRecords    = (params = {}) => api.get('/api/v1/inventory/records', { params }).then(d)

// ─── DELIVERY-1: deliveries board ───────────────────────────────────────────
export const stockErrorCode   = (e) => e?.response?.data?.error?.code || null
export const getDeliveries    = (params = {}) => api.get('/api/v1/inventory/trips', { params }).then(d)
export const getDrivers       = () => api.get('/api/v1/inventory/trips/drivers').then(d)
// DELIVERY-3: the delivery report and its CSV
export const getDeliveryReport      = (params = {}) => api.get('/api/v1/inventory/trips/report', { params }).then(d)
export const downloadDeliveryReport = async (params) => {
  const res = await api.get('/api/v1/inventory/trips/report', { params: { ...params, format: 'csv' }, responseType: 'blob' })
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a')
  a.href = url
  a.download = /filename="([^"]+)"/.exec(res.headers?.['content-disposition'] || '')?.[1] || 'deliveries.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
export const scheduleDelivery = (body) => api.post('/api/v1/inventory/trips', body).then(d)
export const updateDelivery   = (id, body) => api.patch(`/api/v1/inventory/trips/${id}`, body).then(d)
export const deliveryOut      = (id) => api.post(`/api/v1/inventory/trips/${id}/out`).then(d)
export const deliveryDone     = (id, body = {}) => api.post(`/api/v1/inventory/trips/${id}/delivered`, body).then(d)
export const deliveryFailed   = (id, reason) => api.post(`/api/v1/inventory/trips/${id}/failed`, { reason }).then(d)
export const deliveryCancel   = (id) => api.post(`/api/v1/inventory/trips/${id}/cancel`).then(d)
export const getMyDeliveries  = () => api.get('/api/v1/inventory/trips/mine').then(d)              // DELIVERY-2
export const uploadProof      = (id, file) => { const f = new FormData(); f.append('file', file); return api.post(`/api/v1/inventory/trips/${id}/proof`, f, { headers: { 'Content-Type': 'multipart/form-data' } }).then(d) }
export const getProof         = (id) => api.get(`/api/v1/inventory/trips/${id}/proof`).then(d)
export async function openProof(id, onError) {
  // Open the tab first so phone browsers don't block it, then point it at the short-lived link.
  const w = window.open('', '_blank')
  try {
    const r = await getProof(id)
    if (w) w.location.href = r.url
    else window.location.href = r.url
  } catch (e) {
    if (w) w.close()
    onError(stockError(e, 'Could not open the photo. Please try again.'))
  }
}
export const getHolds         = (params = {}) => api.get('/api/v1/inventory/holds', { params }).then(d)   // HOLDS-1

// COUNT-1 — stock counts and barcode look-up
export const lookupCode       = (code) => api.get('/api/v1/inventory/lookup', { params: { code } }).then(d)
export const listCounts       = () => api.get('/api/v1/inventory/counts').then(d)
export const startCount       = (location_id) => api.post('/api/v1/inventory/counts', { location_id }).then(d)
export const getCount         = (id) => api.get(`/api/v1/inventory/counts/${id}`).then(d)
export const saveCountLines   = (id, counts) => api.put(`/api/v1/inventory/counts/${id}/lines`, { counts }).then(d)
export const finishCount      = (id) => api.post(`/api/v1/inventory/counts/${id}/finish`).then(d)
export const cancelCount      = (id) => api.post(`/api/v1/inventory/counts/${id}/cancel`).then(d)

// PO-1: suppliers and purchase orders
export const getSuppliers          = () => api.get('/api/v1/inventory/suppliers').then(d)
export const createSupplier        = (body) => api.post('/api/v1/inventory/suppliers', body).then(d)
export const updateSupplier        = (id, body) => api.patch(`/api/v1/inventory/suppliers/${id}`, body).then(d)
export const getPurchaseOrders     = (status) => api.get('/api/v1/inventory/purchase-orders', { params: status ? { status } : {} }).then(d)
export const getPurchaseOrder      = (id) => api.get(`/api/v1/inventory/purchase-orders/${id}`).then(d)
export const createPurchaseOrder   = (body) => api.post('/api/v1/inventory/purchase-orders', body).then(d)
export const updatePurchaseOrder   = (id, body) => api.put(`/api/v1/inventory/purchase-orders/${id}`, body).then(d)
export const orderPurchaseOrder    = (id) => api.post(`/api/v1/inventory/purchase-orders/${id}/order`).then(d)
export const receivePurchaseOrder  = (id, body) => api.post(`/api/v1/inventory/purchase-orders/${id}/receive`, body).then(d)
export const closePurchaseOrder    = (id) => api.post(`/api/v1/inventory/purchase-orders/${id}/close`).then(d)
export const cancelPurchaseOrder   = (id) => api.post(`/api/v1/inventory/purchase-orders/${id}/cancel`).then(d)
export const makeBarcodes          = (productIds) => api.post('/api/v1/inventory/barcodes/generate', productIds?.length ? { product_ids: productIds } : {}).then(d)   // BARCODE-1
export const getAttention          = () => api.get('/api/v1/inventory/attention').then(d)   // ATTN-1
export const getReorderSuggestions = (locationId) => api.get('/api/v1/inventory/reorder-suggestions', { params: { location_id: locationId } }).then(d)   // PO-2
export const getOffers            = (q) => api.get('/api/v1/inventory/offers', { params: q ? { q } : {} }).then(d)   // DISCOUNT-1
export const setOffer             = (productId, variant, kind, value) => api.put('/api/v1/inventory/offers', { product_id: productId, variant: variant || '', kind: kind || null, value: value ?? null }).then(d)
export const getCategoryTree      = () => api.get('/api/v1/inventory/categories').then(d)   // INV-CAT-1
export const getCategoryProducts  = (q) => api.get('/api/v1/inventory/categories/products', { params: q ? { q } : {} }).then(d)
export const createCategory       = (name, parentId) => api.post('/api/v1/inventory/categories', { name, ...(parentId ? { parent_id: parentId } : {}) }).then(d)
export const renameCategory       = (id, name) => api.patch(`/api/v1/inventory/categories/${id}`, { name }).then(d)
export const deleteCategory       = (id) => api.delete(`/api/v1/inventory/categories/${id}`).then(d)
export const assignCategory       = (productIds, categoryId, subcategoryId) => api.post('/api/v1/inventory/categories/assign', { product_ids: productIds, category_id: categoryId || null, subcategory_id: subcategoryId || null }).then(d)
export const setCategorySale      = (id, notForSale) => api.patch(`/api/v1/inventory/categories/${id}/sale`, { not_for_sale: !!notForSale }).then(d)   // not-for-sale switch
export const setProductsSale      = (productIds, notForSale) => api.post('/api/v1/inventory/categories/products/sale', { product_ids: productIds, not_for_sale: !!notForSale }).then(d)
export const importBarcodes        = (rows, replace) => api.post('/api/v1/inventory/barcodes/import', { rows, replace: !!replace }).then(d)   // BARCODE-2
// INV-IMPORT-1: products and opening stock from a spreadsheet
export const getImportTemplate = (format = 'xlsx') => api.get('/api/v1/inventory/import/template', { params: { format }, responseType: 'blob' }).then((r) => r.data)
export const readImportFile    = (file) => { const form = new FormData(); form.append('file', file); return api.post('/api/v1/inventory/import/read', form).then(d) }
export const checkImportRows   = (rows) => api.post('/api/v1/inventory/import/check', { rows }).then(d)
export const commitImportRows  = (rows, fileName = '') => api.post('/api/v1/inventory/import/commit', { rows, file_name: fileName }).then(d)
