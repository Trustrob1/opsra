/**
 * frontend/src/services/laundryPublic.service.js
 * LAUNDRY-2 - the laundry booking page (/wash/<slug>) and order page (/wash/order/<token>). No login: plain axios.
 */
import axios from 'axios'
import { BASE } from './api'

const pub = axios.create({ baseURL: BASE })
const unwrap = (res) => res.data.data

export const getBookingPage = (slug) => pub.get(`/api/v1/public/laundry/${encodeURIComponent(slug)}`).then(unwrap)
export const placeLaundryOrder = (slug, body) => pub.post(`/api/v1/public/laundry/${encodeURIComponent(slug)}/orders`, body).then(unwrap)
export const getLaundryOrder = (token) => pub.get(`/api/v1/public/laundry/order/${encodeURIComponent(token)}`).then(unwrap)
export const checkPromo = (slug, code) => pub.post(`/api/v1/public/laundry/${encodeURIComponent(slug)}/promo`, { code }).then(unwrap)
export const publicError = (e, fallback = 'Something went wrong. Please try again.') =>
  e?.response?.data?.error?.message ?? fallback
