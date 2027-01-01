/**
 * frontend/src/services/laundry.service.js
 * LAUNDRY-1 - a laundry's setup: services and prices, fees and delivery (backend: routers/laundry.py).
 * Money is naira. org_id is never sent.
 */
import api from './api'

const d = (res) => res.data?.data

export const laundryError = (e, fallback = 'Something went wrong. Please try again.') =>
  e?.response?.data?.error?.message ?? e?.response?.data?.detail?.error?.message
  ?? (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : null) ?? fallback

export const getLaundrySetup = () => api.get('/api/v1/laundry/setup').then(d)
export const saveLaundryServices = (services) => api.put('/api/v1/laundry/services', { services }).then(d)
export const saveLaundryFees = (body) => api.put('/api/v1/laundry/fees', body).then(d)
export const getLaundryPage = () => api.get('/api/v1/laundry/page').then(d)
export const setLaundryLive = (is_live) => api.put('/api/v1/laundry/page', { is_live }).then(d)
export const getLaundryOrders = (view) => api.get('/api/v1/laundry/orders', { params: { view } }).then(d)
export const findLaundryCustomer = (phone) => api.get('/api/v1/laundry/customer', { params: { phone } }).then(d)
export const createLaundryOrder = (body) => api.post('/api/v1/laundry/orders', body).then(d)
export const getLaundryOrder = (id) => api.get(`/api/v1/laundry/orders/${id}`).then(d)
export const saveLaundryItems = (id, body) => api.put(`/api/v1/laundry/orders/${id}/items`, body).then(d)
export const setLaundryStatus = (id, status) => api.put(`/api/v1/laundry/orders/${id}/status`, { status }).then(d)
export const setLaundryPayment = (id, paid, method) => api.put(`/api/v1/laundry/orders/${id}/payment`, { paid, method }).then(d)
export const setLaundryDiscount = (id, body) => api.put(`/api/v1/laundry/orders/${id}/discount`, body).then(d)
export const getLaundryDiscounts = () => api.get('/api/v1/laundry/discounts').then(d)
export const saveLaundryDiscounts = (body) => api.put('/api/v1/laundry/discounts', body).then(d)
export const getLaundryPayments = () => api.get('/api/v1/laundry/payments').then(d)
export const saveLaundryPayments = (body) => api.put('/api/v1/laundry/payments', body).then(d)
export const submitLaundryTemplates = () => api.post('/api/v1/laundry/payments/templates').then(d)
export const getLaundryReport = (params) => api.get('/api/v1/laundry/reports', { params }).then(d)
