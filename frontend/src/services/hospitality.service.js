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
    : (e?.response?.data?.error?.message ?? e?.response?.data?.detail?.message
      ?? (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : null) ?? fallback)
export const hospErrorField = (e) => e?.response?.data?.error?.field || null

export const toKobo = (naira) => Math.round(Number(naira || 0) * 100)
export const toNaira = (kobo) => Number(kobo || 0) / 100

export const getOverview       = () => api.get('/api/v1/hospitality/overview').then(d)
export const getProperties     = () => api.get('/api/v1/hospitality/properties').then(d)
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
