/**
 * PIN-1 — PIN sign-in. The sign-in calls carry this device's secret token instead of a login.
 */
import axios from 'axios'
import api, { BASE } from './api'

const KEY = 'opsra_pin_device'
const RESUME = 'opsra_pin_resume'      // Lock screen: whose PIN pad to reopen

export const pinDevice = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null } catch { return null } }
export const savePinDevice = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)) } catch {} }
export const forgetPinDevice = () => { try { localStorage.removeItem(KEY) } catch {} }
export const setPinResume = (userId) => { try { userId ? sessionStorage.setItem(RESUME, userId) : sessionStorage.removeItem(RESUME) } catch {} }
export const pinResume = () => { try { return sessionStorage.getItem(RESUME) } catch { return null } }

const open = (path, body) => axios.post(`${BASE}/api/v1/auth/pin/${path}`, { device_token: pinDevice()?.token, ...body }).then((r) => r.data.data)
export const pinPeople = () => open('people', {})
export const pinLogin = (user_id, pin) => open('login', { user_id, pin })
export const pinForgot = (user_id) => open('forgot', { user_id })
export const pinReset = (user_id, code, pin) => open('reset', { user_id, code, pin })

const d = (r) => r.data.data
export const pinOverview = () => api.get('/api/v1/auth/pin/overview').then(d)
export const approveDevice = (body) => api.post('/api/v1/auth/pin/devices', body).then(d)
export const removeDevice = (id) => api.delete(`/api/v1/auth/pin/devices/${id}`).then(d)
export const approveRequest = (id) => api.post(`/api/v1/auth/pin/requests/${id}/approve`).then(d)
export const cancelRequest = (id) => api.post(`/api/v1/auth/pin/requests/${id}/cancel`).then(d)
export const changeMyPin = (body) => api.post('/api/v1/auth/pin/mine', body).then(d)

export const pinError = (e) => {
  const data = e?.response?.data
  const x = data?.detail?.error || data?.error
  return { code: x?.code || '', message: x?.message || 'Unable to connect. Please try again.' }
}
