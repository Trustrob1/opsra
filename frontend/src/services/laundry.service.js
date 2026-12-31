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
