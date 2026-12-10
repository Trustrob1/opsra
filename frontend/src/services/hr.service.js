/**
 * frontend/src/services/hr.service.js
 * HR-1 — departments and staff records (backend: routers/hr.py). Uses the shared api instance (JWT); org_id is never sent.
 */
import api from './api'

const d = (res) => res.data?.data

export const hrError = (e, fallback = 'Something went wrong. Please try again.') =>
  e?.response?.data?.error?.message ?? e?.response?.data?.detail?.message
  ?? (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : null) ?? fallback

export const getHrSetup       = () => api.get('/api/v1/hr/setup').then(d)
export const listStaff        = (params) => api.get('/api/v1/hr/staff', { params }).then(d)
export const getStaff         = (id) => api.get(`/api/v1/hr/staff/${id}`).then(d)
export const createStaff      = (body) => api.post('/api/v1/hr/staff', body).then(d)
export const updateStaff      = (id, body) => api.patch(`/api/v1/hr/staff/${id}`, body).then(d)
export const removeStaff      = (id) => api.delete(`/api/v1/hr/staff/${id}`).then(d)
export const linkStaffLogin   = (id, userId) => api.post(`/api/v1/hr/staff/${id}/login`, { user_id: userId }).then(d)
export const deactivateStaff  = (id, body) => api.post(`/api/v1/hr/staff/${id}/deactivate`, body).then(d)
export const reactivateStaff  = (id) => api.post(`/api/v1/hr/staff/${id}/reactivate`, {}).then(d)
export const addStaffRecord   = (id, body) => api.post(`/api/v1/hr/staff/${id}/records`, body).then(d)
export const returnItem       = (id) => api.post(`/api/v1/hr/records/${id}/returned`).then(d)
export const removeRecord     = (id) => api.delete(`/api/v1/hr/records/${id}`).then(d)
export const getRecordFile    = (id) => api.get(`/api/v1/hr/records/${id}/file`).then(d)
export const uploadHrFile     = (file) => { const f = new FormData(); f.append('file', file); return api.post('/api/v1/hr/files', f).then(d) }
export const saveDepartment   = (id, body) => (id ? api.patch(`/api/v1/hr/departments/${id}`, body) : api.post('/api/v1/hr/departments', body)).then(d)
export const addUsualDepartments = () => api.post('/api/v1/hr/departments/usual').then(d)
