// frontend/src/services/superadmin.service.js
// SA-2A — SD7: SUPERADMIN_SECRET removed from frontend.
// Auth is now backend-proxied: POST /superadmin/auth/login → JWT stored in memory only.
// Pattern 50: axios + _h() only, never fetch.
// Pattern 11: JWT in Zustand memory only, never localStorage/sessionStorage.
import axios from "axios";

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

// ---------------------------------------------------------------------------
// In-memory JWT store — never touches localStorage or sessionStorage (Pattern 11)
// ---------------------------------------------------------------------------
let _saToken = null;

export function setSuperadminToken(token) {
  _saToken = token;
}
export function getSuperadminToken() {
  return _saToken;
}
export function clearSuperadminToken() {
  _saToken = null;
}
export function isSuperadminLoggedIn() {
  return !!_saToken;
}

function _h() {
  return { Authorization: `Bearer ${_saToken}` };
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export async function superadminLogin(secret) {
  const res = await axios.post(`${BASE}/api/v1/superadmin/auth/login`, { secret });
  const token = res.data?.data?.token;
  if (token) setSuperadminToken(token);
  return res.data;
}

// ---------------------------------------------------------------------------
// Org provisioning (previously used X-Superadmin-Secret — now uses JWT)
// ---------------------------------------------------------------------------

export async function createOrganisation(payload) {
  const res = await axios.post(
    `${BASE}/api/v1/superadmin/organisations`,
    payload,
    { headers: _h() }
  );
  return res.data;
}

// ---------------------------------------------------------------------------
// Health routes — SA-2A
// ---------------------------------------------------------------------------

export async function getHealthSummary(params = {}) {
  const res = await axios.get(`${BASE}/api/v1/superadmin/health/summary`, {
    headers: _h(),
    params,
  });
  return res.data;
}

export async function getHealthIntegrations() {
  const res = await axios.get(`${BASE}/api/v1/superadmin/health/integrations`, {
    headers: _h(),
  });
  return res.data;
}

export async function getHealthErrors(params = {}) {
  const res = await axios.get(`${BASE}/api/v1/superadmin/health/errors`, {
    headers: _h(),
    params,
  });
  return res.data;
}

export async function getHealthJobs(params = {}) {
  const res = await axios.get(`${BASE}/api/v1/superadmin/health/jobs`, {
    headers: _h(),
    params,
  });
  return res.data;
}

export async function getHealthClaudeUsage(params = {}) {
  const res = await axios.get(`${BASE}/api/v1/superadmin/health/claude-usage`, {
    headers: _h(),
    params,
  });
  return res.data;
}

export async function getHealthWebhooks(params = {}) {
  const res = await axios.get(`${BASE}/api/v1/superadmin/health/webhooks`, {
    headers: _h(),
    params,
  });
  return res.data;
}

export async function getHealthOrgs(params = {}) {
  const res = await axios.get(`${BASE}/api/v1/superadmin/health/orgs`, {
    headers: _h(),
    params,
  });
  return res.data;
}

// ---------------------------------------------------------------------------
// Credits — CREDITS-3
// ---------------------------------------------------------------------------

const CR = `${BASE}/api/v1/superadmin/credits`;

export async function getCreditOrgs() {
  const res = await axios.get(`${CR}/orgs`, { headers: _h() });
  return res.data.data;
}

export async function getCreditMargin(days = 30) {
  const res = await axios.get(`${CR}/margin`, { headers: _h(), params: { days } });
  return res.data.data;
}

export async function getCreditReconcile() {
  const res = await axios.get(`${CR}/reconcile`, { headers: _h() });
  return res.data.data;
}

export async function setCreditMetering(orgId, enabled) {
  const res = await axios.patch(`${CR}/orgs/${orgId}/wallet`, { metering_enabled: enabled }, { headers: _h() });
  return res.data.data;
}

export async function adjustCredit(orgId, payload) {
  const res = await axios.post(`${CR}/orgs/${orgId}/adjust`, payload, { headers: _h() });
  return res.data.data;
}

// ---------------------------------------------------------------------------
// Account plans — ACCOUNT-PLANS AP-3 (routes from AP-1)
// ---------------------------------------------------------------------------

const AP = `${BASE}/api/v1/superadmin/plans`;

export async function getPlanOrgs() {
  const res = await axios.get(`${AP}/orgs`, { headers: _h() });
  return res.data.data;
}

export async function grantOrgPlan(orgId, payload) {
  const res = await axios.post(`${AP}/orgs/${orgId}/grant`, payload, { headers: _h() });
  return res.data.data;
}

export async function setOrgPlanStatus(orgId, payload) {
  const res = await axios.post(`${AP}/orgs/${orgId}/status`, payload, { headers: _h() });
  return res.data.data;
}

export async function setOrgVertical(orgId, vertical) {   // HOSP-1: general | hospitality
  const res = await axios.patch(`${BASE}/api/v1/superadmin/organisations/${orgId}/vertical`, { vertical }, { headers: _h() });
  return res.data;
}

export async function setOrgEnforced(orgId, enforced) {
  const res = await axios.patch(`${AP}/orgs/${orgId}/enforce`, { enforced }, { headers: _h() });
  return res.data.data;
}


// ---------------------------------------------------------------------------
// Opsra Pricing — ACCOUNT-PLANS AP-8 (plan prices, ticks, seat price, discount codes). Superadmin JWT only.
// ---------------------------------------------------------------------------
const PR = `${BASE}/api/v1/superadmin/pricing`;
const _d = (p) => p.then((r) => r.data?.data ?? r.data);

export const getPricingContext = () => _d(axios.get(`${PR}/context`, { headers: _h() }));
export const getPricingSettings = () => _d(axios.get(`${PR}/settings`, { headers: _h() }));
export const savePricingSettings = (payload) => _d(axios.patch(`${PR}/settings`, payload, { headers: _h() }));
export const getPricingCatalog = () => _d(axios.get(`${PR}/catalog`, { headers: _h() }));
export const listPricingCodes = () => _d(axios.get(`${PR}/discount-codes`, { headers: _h() }));
export const createPricingCode = (payload) => _d(axios.post(`${PR}/discount-codes`, payload, { headers: _h() }));
export const updatePricingCode = (id, payload) => _d(axios.patch(`${PR}/discount-codes/${id}`, payload, { headers: _h() }));
export const deletePricingCode = (id) => _d(axios.delete(`${PR}/discount-codes/${id}`, { headers: _h() }));

// WA-AUTO-5 - switches for the public WhatsApp sign-up
export async function getWaSignupSettings() {
  const res = await axios.get(`${BASE}/api/v1/superadmin/wa-signup/settings`, { headers: _h() });
  return res.data.data;
}

export async function saveWaSignupSettings(payload) {
  const res = await axios.put(`${BASE}/api/v1/superadmin/wa-signup/settings`, payload, { headers: _h() });
  return res.data.data;
}

// WEB-ONLY-1b - switches for the public Chioma sign-up (/start/chat)
export async function getChatSignupSettings() {
  const res = await axios.get(`${BASE}/api/v1/superadmin/chat-signup/settings`, { headers: _h() });
  return res.data.data;
}

export async function saveChatSignupSettings(payload) {
  const res = await axios.put(`${BASE}/api/v1/superadmin/chat-signup/settings`, payload, { headers: _h() });
  return res.data.data;
}

export async function getWaSetupRequests() {
  const res = await axios.get(`${BASE}/api/v1/superadmin/wa-signup/setup-requests`, { headers: _h() });
  return res.data.data;
}

export async function markWaSetupDone(orgId) {
  const res = await axios.post(`${BASE}/api/v1/superadmin/wa-signup/setup-requests/${orgId}/done`, {}, { headers: _h() });
  return res.data.data;
}

// HOTEL-SIGNUP-1
const HS = `${BASE}/api/v1/superadmin/hotel-signup`;
export const getHotelSignupSettings = () => _d(axios.get(`${HS}/settings`, { headers: _h() }));
export const saveHotelSignupSettings = (payload) => _d(axios.put(`${HS}/settings`,
  { is_open: !!payload.is_open, trial_days: payload.trial_days, daily_cap: payload.daily_cap }, { headers: _h() }));
export const getWaitingHotels = () => _d(axios.get(`${HS}/waiting`, { headers: _h() }));
export const approveHotel = (orgId) => _d(axios.post(`${HS}/${orgId}/approve`, {}, { headers: _h() }));

// PARTNER-SIGNUP-1: partners who hand out the Setup Pack
const HP = `${BASE}/api/v1/superadmin/hotel-partners`;
const _hp = (p) => p.then((r) => r.data.data);
export const getHotelPartners = () => _hp(axios.get(HP, { headers: _h() }));
export const addHotelPartner = (payload) => _hp(axios.post(HP, payload, { headers: _h() }));
export const saveHotelPartnerTerms = (payload) => _hp(axios.put(`${HP}/terms`, payload, { headers: _h() }));
export const setHotelPartnerActive = (id, active) => _hp(axios.patch(`${HP}/${id}`, { active }, { headers: _h() }));
export const getHotelPartnerQr = (id) => _hp(axios.get(`${HP}/${id}/qr`, { headers: _h() }));            // PARTNER-SIGNUP-3
export const payHotelPartner = (id, payload) => _hp(axios.post(`${HP}/${id}/payouts`, payload, { headers: _h() }));

// PARTNER-SIGNUP-2: setup consultants and the hotels that asked for one
const SA = `${BASE}/api/v1/superadmin`;
export const getConsultants = () => _hp(axios.get(`${SA}/hotel-consultants`, { headers: _h() }));
export const addConsultant = (payload) => _hp(axios.post(`${SA}/hotel-consultants`, payload, { headers: _h() }));
export const changeConsultant = (id, payload) => _hp(axios.patch(`${SA}/hotel-consultants/${id}`, payload, { headers: _h() }));
export const getHotelSetups = () => _hp(axios.get(`${SA}/hotel-setups`, { headers: _h() }));
export const introduceConsultant = (orgId, consultantId) => _hp(axios.post(`${SA}/hotel-setups/${orgId}/introduce`, { consultant_id: consultantId }, { headers: _h() }));
export const setSetupStatus = (orgId, status) => _hp(axios.post(`${SA}/hotel-setups/${orgId}/status`, { status }, { headers: _h() }));
