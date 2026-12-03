/**
 * frontend/src/services/stay.service.js
 * HOSP-3 - the public booking page for a hotel or shortlet (backend: routers/public_hotel.py). No login, no JWT.
 * Money travels as kobo.
 */
import axios from 'axios'
import { BASE } from './api'

const pub = axios.create({ baseURL: BASE, timeout: 30000 })
const unwrap = (res) => res.data?.data
export const stayError = (e, fallback = 'Something went wrong. Please try again.') =>
  e?.response?.data?.error?.message ?? e?.response?.data?.detail?.message ?? fallback
export const stayErrorField = (e) => e?.response?.data?.error?.field || null

export const getStay        = (slug) => pub.get(`/api/v1/public/stay/${encodeURIComponent(slug)}`).then(unwrap)
export const searchStay     = (slug, p) => pub.get(`/api/v1/public/stay/${encodeURIComponent(slug)}/search`, { params: p }).then(unwrap)
export const holdStay       = (slug, body) => pub.post(`/api/v1/public/stay/${encodeURIComponent(slug)}/hold`, body).then(unwrap)
export const joinStayWaitlist = (slug, body) => pub.post(`/api/v1/public/stay/${encodeURIComponent(slug)}/waitlist`, body).then(unwrap)
export const getStayBooking = (token) => pub.get(`/api/v1/public/stay/manage/${token}`).then(unwrap)
export const cancelStayBooking = (token) => pub.post(`/api/v1/public/stay/manage/${token}/cancel`).then(unwrap)
