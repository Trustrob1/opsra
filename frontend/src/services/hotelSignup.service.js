/**
 * frontend/src/services/hotelSignup.service.js
 * HOTEL-SIGNUP-1 - public hotel sign-up, and the signed-in approval / free trial status.
 */
import axios from 'axios'
import api from './api'

const BASE = import.meta.env.VITE_API_URL || ''
const unwrap = (p) => p.then((r) => r.data?.data ?? r.data)

export const getHotelSignupInfo = () => unwrap(axios.get(`${BASE}/api/v1/hotel-signup/info`))
export const getPartnerOffer = (code) => unwrap(axios.get(`${BASE}/api/v1/hotel-signup/partner/${encodeURIComponent(code)}`))   // PARTNER-SIGNUP-1
export const startHotelSignup = (payload) => unwrap(axios.post(`${BASE}/api/v1/hotel-signup/start`, payload))
export const verifyHotelSignup = (requestId, code, password) => unwrap(axios.post(`${BASE}/api/v1/hotel-signup/verify`, { request_id: requestId, code, password }))
export const getHotelSignupStatus = () => unwrap(api.get('/api/v1/hotel-signup/status'))
