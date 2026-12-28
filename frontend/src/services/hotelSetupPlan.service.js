/**
 * frontend/src/services/hotelSetupPlan.service.js
 * HOTEL-SETUP-PLAN-1 - the saved hotel set-up plan: read, save a section, create.
 */
import api from './api'

const unwrap = (p) => p.then((r) => r.data?.data ?? r.data)

export const getSetupPlan = () => unwrap(api.get('/api/v1/hospitality/setup-plan'))
export const saveSetupPlan = (changes) => unwrap(api.put('/api/v1/hospitality/setup-plan', changes))
export const getSetupTemplate = (section, format, mine = false) => api.get('/api/v1/hospitality/setup-plan/template', { params: { section, format, ...(mine ? { mine: true } : {}) }, responseType: 'blob' }).then((r) => r.data)
export const getSetupChanges = () => unwrap(api.get('/api/v1/hospitality/setup-plan/changes'))
export const updateFromSetupPlan = () => unwrap(api.post('/api/v1/hospitality/setup-plan/update', {}, { timeout: 120000 }))
export const readSetupFile = (section, file) => {
  const form = new FormData()
  form.append('file', file)
  return unwrap(api.post('/api/v1/hospitality/setup-plan/read', form, { params: { section }, headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 }))
}
export const createFromSetupPlan = () => unwrap(api.post('/api/v1/hospitality/setup-plan/apply', {}, { timeout: 120000 }))
