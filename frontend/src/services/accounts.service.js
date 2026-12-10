/**
 * frontend/src/services/accounts.service.js
 * ACCOUNTS-2 — petty cash, bank deposits and supplier bills (backend: routers/accounts.py). org_id is never sent.
 */
import api from './api'

const d = (res) => res.data?.data
const BASE = '/api/v1/accounts'

export const getCashBox        = (params) => api.get(`${BASE}/cash/box`, { params }).then(d)
export const getDeposits       = (params) => api.get(`${BASE}/cash/deposits`, { params }).then(d)
export const topUpBox          = (body) => api.post(`${BASE}/cash/topup`, body).then(d)
export const countBox          = (body) => api.post(`${BASE}/cash/count`, body).then(d)
export const recordDeposit     = (body) => api.post(`${BASE}/cash/deposit`, body).then(d)
export const cancelCashEntry   = (id, reason) => api.post(`${BASE}/cash/${id}/cancel`, { reason }).then(d)

export const listBills         = (params) => api.get(`${BASE}/bills`, { params }).then(d)
export const getBillOptions    = () => api.get(`${BASE}/bills/options`).then(d)
export const getBill           = (id) => api.get(`${BASE}/bills/${id}`).then(d)
export const createBill        = (body) => api.post(`${BASE}/bills`, body).then(d)
export const approveBill       = (id) => api.post(`${BASE}/bills/${id}/approve`).then(d)
export const rejectBill        = (id, reason) => api.post(`${BASE}/bills/${id}/reject`, { reason }).then(d)
export const payBill           = (id, body) => api.post(`${BASE}/bills/${id}/pay`, body).then(d)
export const cancelBill        = (id, reason) => api.post(`${BASE}/bills/${id}/cancel`, { reason }).then(d)
export const cancelBillPayment = (id, reason) => api.post(`${BASE}/bills/payments/${id}/cancel`, { reason }).then(d)

// REPORTS-4a — End of day, Sales, Money, Customers (routers/accounts_reports.py).
export const getReport         = (kind, params) => api.get(`${BASE}/reports/${kind}`, { params }).then(d)
export const getReportFile     = (kind, format, params) => api.get(`${BASE}/reports/${kind}/export`, { params: { ...params, format }, responseType: 'blob' }).then((r) => r.data)
