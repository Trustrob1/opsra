/**
 * frontend/src/services/expenses.service.js
 * ACCOUNTS-1 — expenses (backend: routers/expenses.py). Uses the shared api instance (JWT); org_id is never sent.
 */
import api from './api'

const d = (res) => res.data?.data

export const expError = (e, fallback = 'Something went wrong. Please try again.') =>
  e?.response?.data?.error?.message ?? e?.response?.data?.detail?.message
  ?? (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : null) ?? fallback
export const expCode = (e) => e?.response?.data?.error?.code || null
export const expField = (e) => e?.response?.data?.error?.field || null

export const getExpenseSetup    = () => api.get('/api/v1/expenses/setup').then(d)
export const listExpenses       = (params) => api.get('/api/v1/expenses', { params }).then(d)
export const getExpense         = (id) => api.get(`/api/v1/expenses/${id}`).then(d)
export const createExpense      = (body) => api.post('/api/v1/expenses', body).then(d)
export const uploadReceipt      = (file) => { const f = new FormData(); f.append('file', file); return api.post('/api/v1/expenses/receipts', f).then(d) }
export const approveExpense     = (id) => api.post(`/api/v1/expenses/${id}/approve`).then(d)
export const rejectExpense      = (id, reason) => api.post(`/api/v1/expenses/${id}/reject`, { reason }).then(d)
export const payExpense         = (id, body) => api.post(`/api/v1/expenses/${id}/pay`, body).then(d)
export const cancelExpense      = (id, reason) => api.post(`/api/v1/expenses/${id}/cancel`, { reason }).then(d)
export const saveExpenseSettings = (body) => api.put('/api/v1/expenses/settings', body).then(d)
export const addExpenseCategory  = (body) => api.post('/api/v1/expenses/categories', body).then(d)
export const editExpenseCategory = (id, body) => api.patch(`/api/v1/expenses/categories/${id}`, body).then(d)

// ACCOUNTS-3 — repeating expenses and the Excel download of the list
export const listRecurring   = () => api.get('/api/v1/expenses/recurring').then(d)
export const saveRecurring   = (body, id) => (id ? api.put(`/api/v1/expenses/recurring/${id}`, body) : api.post('/api/v1/expenses/recurring', body)).then(d)
export const recurringAction = (id, action) => api.post(`/api/v1/expenses/recurring/${id}/${action}`).then(d)
export const exportExpenses  = (params) => api.get('/api/v1/expenses/export', { params, responseType: 'blob' }).then((r) => r.data)
