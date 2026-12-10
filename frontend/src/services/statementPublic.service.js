/**
 * frontend/src/services/statementPublic.service.js
 * LEDGER-2 — the guest's statement page (/st/<token>). No login: plain axios; the private link is the key.
 */
import axios from 'axios'
import { BASE } from './api'

const pub = axios.create({ baseURL: BASE })

export const getPublicStatement = (token) => pub.get(`/api/v1/public/statements/${token}`).then((res) => res.data.data)
export const statementPdfUrl = (token) => `${BASE}/api/v1/public/statements/${token}/pdf`
