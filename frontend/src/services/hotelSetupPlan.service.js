/**
 * frontend/src/services/hotelSetupPlan.service.js
 * HOTEL-SETUP-PLAN-1 - the saved hotel set-up plan: read, save a section, create.
 */
import api from './api'

const unwrap = (p) => p.then((r) => r.data?.data ?? r.data)

export const getSetupPlan = () => unwrap(api.get('/api/v1/hospitality/setup-plan'))
export const saveSetupPlan = (changes) => unwrap(api.put('/api/v1/hospitality/setup-plan', changes))
export const createFromSetupPlan = () => unwrap(api.post('/api/v1/hospitality/setup-plan/apply', {}, { timeout: 120000 }))
