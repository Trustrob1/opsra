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
// An "I have paid" with no receipt photo sends no body at all. An empty multipart body is refused by the server's upload reader
// (python-multipart 0.0.9: "Did not find CR at end of boundary"), which showed the guest "Something went wrong".
const proof = (file) => { if (!file) return undefined; const fd = new FormData(); fd.append('file', file); return fd }
export const stayErrorField = (e) => e?.response?.data?.error?.field || null

export const getStay        = (slug) => pub.get(`/api/v1/public/stay/${encodeURIComponent(slug)}`).then(unwrap)
export const searchStay     = (slug, p) => pub.get(`/api/v1/public/stay/${encodeURIComponent(slug)}/search`, { params: p }).then(unwrap)
export const holdStay       = (slug, body) => pub.post(`/api/v1/public/stay/${encodeURIComponent(slug)}/hold`, body).then(unwrap)
export const joinStayWaitlist = (slug, body) => pub.post(`/api/v1/public/stay/${encodeURIComponent(slug)}/waitlist`, body).then(unwrap)
export const getStayBooking = (token) => pub.get(`/api/v1/public/stay/manage/${token}`).then(unwrap)
// HOSP-BANK-1 - "I have paid" after a bank transfer; the receipt photo is optional
export const claimStayPaid = (token, file) => {
  return pub.post(`/api/v1/public/stay/manage/${token}/paid`, proof(file)).then(unwrap)
}
export const cancelStayBooking = (token) => pub.post(`/api/v1/public/stay/manage/${token}/cancel`).then(unwrap)

// ONLINE-GROUP-1 - several rooms in one booking: hold them, the booker's page, "I have paid" for the one transfer, cancel all or remove one room
export const holdStayGroup = (slug, body) => pub.post(`/api/v1/public/stay/${encodeURIComponent(slug)}/hold-group`, body).then(unwrap)
export const getStayGroup = (token) => pub.get(`/api/v1/public/stay/group/${token}`).then(unwrap)
export const claimStayGroupPaid = (token, file) => {
  return pub.post(`/api/v1/public/stay/group/${token}/paid`, proof(file)).then(unwrap)
}
export const cancelStayGroup = (token) => pub.post(`/api/v1/public/stay/group/${token}/cancel`).then(unwrap)
export const removeStayGroupRoom = (token, n) => pub.post(`/api/v1/public/stay/group/${token}/rooms/${n}/cancel`).then(unwrap)

// HOSP-3k - room service from the QR code in the room
export const getRoomMenu    = (token) => pub.get(`/api/v1/public/room/${token}`).then(unwrap)
export const placeRoomOrder = (token, body) => pub.post(`/api/v1/public/room/${token}/order`, body).then(unwrap)
export const getRoomOrder   = (otoken) => pub.get(`/api/v1/public/room/order/${otoken}`).then(unwrap)

// HOSP-9a - cancel an order before the team confirms it, and the menu from the QR code on a restaurant table
export const cancelRoomOrder = (otoken) => pub.post(`/api/v1/public/room/order/${otoken}/cancel`).then(unwrap)
export const getTableMenu    = (token) => pub.get(`/api/v1/public/table/${token}`).then(unwrap)
export const placeTableOrder = (token, body) => pub.post(`/api/v1/public/table/${token}/order`, body).then(unwrap)

// HOSP-9b - laundry, car wash, housekeeping requests and problem reports from the room QR code
export const placeGuestRequest  = (token, body) => pub.post(`/api/v1/public/room/${token}/request`, body).then(unwrap)
export const getGuestRequest    = (rtoken) => pub.get(`/api/v1/public/room/request/${rtoken}`).then(unwrap)
export const cancelGuestRequest = (rtoken) => pub.post(`/api/v1/public/room/request/${rtoken}/cancel`).then(unwrap)

// HOSP-9c - call a waiter from a table, call reception from a room
export const callWaiter    = (token, body) => pub.post(`/api/v1/public/table/${token}/call`, body).then(unwrap)
export const callReception = (token, body) => pub.post(`/api/v1/public/room/${token}/call`, body).then(unwrap)

// ONLINE-TOPUP-1 - add spending money to a booked stay: start it, "I have paid" for a transfer, or change your mind
export const addStayMoney = (token, body) => pub.post(`/api/v1/public/stay/manage/${token}/topup`, body).then(unwrap)
export const claimStayTopupPaid = (token, reference, file) => {
  return pub.post(`/api/v1/public/stay/manage/${token}/topup/${encodeURIComponent(reference)}/paid`, proof(file)).then(unwrap)
}
export const cancelStayTopup = (token, reference) => pub.post(`/api/v1/public/stay/manage/${token}/topup/${encodeURIComponent(reference)}/cancel`).then(unwrap)

// ROOMPIN-1 - "I forgot my PIN", and the room guest's answer when a visitor asks to charge an order to their room
export const askNewPin     = (token) => pub.post(`/api/v1/public/room/${token}/pin-request`).then(unwrap)
export const getApproval   = (atoken) => pub.get(`/api/v1/public/room/approve/${atoken}`).then(unwrap)
export const decideApproval = (atoken, approve) => pub.post(`/api/v1/public/room/approve/${atoken}`, { approve }).then(unwrap)

// ROOM-GATE-1 - the room QR code: the room PIN (or a session) opens the guest's page; spending money from the room page
export const enterRoom        = (token, body) => pub.post(`/api/v1/public/room/${token}/enter`, body).then(unwrap)
export const roomStayAgain    = (token, session) => pub.post(`/api/v1/public/room/${token}/stay`, { session }).then(unwrap)
export const addRoomMoney     = (token, session, body) => pub.post(`/api/v1/public/room/${token}/topup`, { session, ...body }).then(unwrap)
export const claimRoomTopupPaid = (token, session, reference, file) => {
  const fd = new FormData()
  fd.append('session', session)
  if (file) fd.append('file', file)
  return pub.post(`/api/v1/public/room/${token}/topup/${encodeURIComponent(reference)}/paid`, fd).then(unwrap)
}
export const cancelRoomTopup  = (token, session, reference) => pub.post(`/api/v1/public/room/${token}/topup/${encodeURIComponent(reference)}/cancel`, { session }).then(unwrap)

// ROOM-REQ-1 - paying for a room-page service by transfer, and the driver's no-login trip page
export const claimRequestPaid = (rtoken, file) => {
  return pub.post(`/api/v1/public/room/request/${rtoken}/paid`, proof(file)).then(unwrap)
}
export const getTrip = (token) => pub.get(`/api/v1/public/trip/${token}`).then(unwrap)
export const tripAct = (token, action, fareKobo) => pub.post(`/api/v1/public/trip/${token}/status`, { action, ...(fareKobo != null ? { fare_kobo: fareKobo } : {}) }).then(unwrap)
