/**
 * frontend/src/services/admin.service.js
 * Admin Dashboard API service — Phase 8B
 *
 * Security (Technical Spec §11.1):
 *   - JWT read from Zustand store only — never localStorage (Pattern 11)
 *   - org_id never sent in any payload — derived from JWT server-side (Pattern 12)
 *
 * MIGRATION (Session 72.5):
 *   Migrated from raw axios + manual _h() header injection to the central api.js
 *   instance. This gives every admin call the full Supabase session refresh,
 *   the 4-second cold-start retry, and the request queue — matching all other
 *   service files. The _h() helper and BASE constant are no longer needed.
 *
 * Covers:
 *   User Management    — listUsers, createUser, updateUser, forceLogout
 *   Role Management    — listRoles, createRole, updateRole
 *   Role Overrides     — listUserOverrides, createUserOverride, deleteUserOverride
 *   Routing Rules      — listRoutingRules, createRoutingRule, updateRoutingRule, deleteRoutingRule
 *   Integration Status — getIntegrationStatus
 *   Commission Settings — getCommissionSettings, updateCommissionSettings
 *   Lead Scoring Rubric — getScoringRubric, updateScoringRubric
 *   Qualification Bot  — getQualificationBot, updateQualificationBot, getQualificationAiRecommendations
 *   Lead SLA Config    — getSlaConfig, updateSlaConfig  (M01-6)
 */
import api from './api'

// ── User Management ──────────────────────────────────────────────────────────

export async function listUsers() {
  const r = await api.get('/api/v1/admin/users')
  return r.data.data
}

export async function createUser(payload) {
  // payload: { email, full_name, password, role_id }
  const r = await api.post('/api/v1/admin/users', payload)
  return r.data.data
}

export async function updateUser(id, payload) {
  // payload: any subset of { full_name, role_id, is_active, is_out_of_office }
  const r = await api.patch(`/api/v1/admin/users/${id}`, payload)
  return r.data.data
}

export async function forceLogout(id) {
  const r = await api.post(`/api/v1/admin/users/${id}/force-logout`, {})
  return r.data.data
}

// ── Role Management ──────────────────────────────────────────────────────────

export async function listRoles() {
  const r = await api.get('/api/v1/admin/roles')
  return r.data.data
}

export async function createRole(payload) {
  // payload: { name, template, permissions }
  const r = await api.post('/api/v1/admin/roles', payload)
  return r.data.data
}

export async function updateRole(id, payload) {
  // payload: { name?, permissions? }
  const r = await api.patch(`/api/v1/admin/roles/${id}`, payload)
  return r.data.data
}

// ── Role User Overrides ──────────────────────────────────────────────────────

export async function listUserOverrides(roleId) {
  const r = await api.get(`/api/v1/admin/roles/${roleId}/overrides`)
  return r.data.data
}

export async function createUserOverride(roleId, payload) {
  // payload: { user_id, permission_key, granted }
  const r = await api.post(`/api/v1/admin/roles/${roleId}/overrides`, payload)
  return r.data.data
}

export async function deleteUserOverride(roleId, overrideId) {
  const r = await api.delete(`/api/v1/admin/roles/${roleId}/overrides/${overrideId}`)
  return r.data.data
}

// ── Routing Rules ────────────────────────────────────────────────────────────

export async function listRoutingRules() {
  const r = await api.get('/api/v1/admin/routing-rules')
  return r.data.data
}

export async function createRoutingRule(payload) {
  const r = await api.post('/api/v1/admin/routing-rules', payload)
  return r.data.data
}

export async function updateRoutingRule(id, payload) {
  const r = await api.patch(`/api/v1/admin/routing-rules/${id}`, payload)
  return r.data.data
}

export async function deleteRoutingRule(id) {
  const r = await api.delete(`/api/v1/admin/routing-rules/${id}`)
  return r.data.data
}

// ── Integration Status ───────────────────────────────────────────────────────

export async function getIntegrationStatus() {
  const r = await api.get('/api/v1/admin/integrations')
  return r.data.data
}

// ── Commission Settings ──────────────────────────────────────────────────────

export async function getCommissionSettings() {
  const r = await api.get('/api/v1/admin/commission-settings')
  return r.data.data
}

export async function updateCommissionSettings(payload) {
  const r = await api.patch('/api/v1/admin/commission-settings', payload)
  return r.data.data
}

// ── Lead Scoring Rubric — Feature 4 (Module 01 gaps) ────────────────────────

export async function getScoringRubric() {
  const r = await api.get('/api/v1/admin/scoring-rubric')
  return r.data.data
}

export async function updateScoringRubric(payload) {
  const r = await api.patch('/api/v1/admin/scoring-rubric', payload)
  return r.data.data
}

// ── Qualification Bot — M01-3 ─────────────────────────────────────────────────

export const getQualificationBot = () =>
  api.get('/api/v1/admin/qualification-bot')
    .then(r => r.data.data)

export const updateQualificationBot = (payload) =>
  api.patch('/api/v1/admin/qualification-bot', payload)
    .then(r => r.data.data)

export const getQualificationAiRecommendations = () =>
  api.post('/api/v1/admin/qualification-bot/ai-recommendations', {})
    .then(r => r.data.data)

// ── Lead SLA Config — M01-6 ──────────────────────────────────────────────────

export async function getSlaConfig() {
  const r = await api.get('/api/v1/admin/sla-config')
  return r.data.data
}

export async function updateSlaConfig(payload) {
  const r = await api.patch('/api/v1/admin/sla-config', payload)
  return r.data.data
}

// ── Nurture Config — M01-10a ──────────────────────────────────────────────────

export async function getNurtureConfig() {
  const r = await api.get('/api/v1/admin/nurture-config')
  return r.data.data
}

export async function updateNurtureConfig(payload) {
  const r = await api.patch('/api/v1/admin/nurture-config', payload)
  return r.data.data
}

// ── Triage Config — WH-0 ─────────────────────────────────────────────────────

export async function getTriageConfig() {
  const r = await api.get('/api/v1/admin/triage-config')
  return r.data.data
}

export async function updateTriageConfig(payload) {
  const r = await api.patch('/api/v1/admin/triage-config', payload)
  return r.data.data
}

// ── WH-1b: Qualification Flow ─────────────────────────────────────────────────

export const getQualificationFlow = () =>
  api.get('/api/v1/admin/qualification-flow')
    .then(r => r.data.data)

export const updateQualificationFlow = (payload) =>
  api.patch('/api/v1/admin/qualification-flow', payload)
    .then(r => r.data.data)

// ── Pipeline Stage Config — CONFIG-6 ─────────────────────────────────────────

export async function getPipelineStages() {
  const r = await api.get('/api/v1/admin/pipeline-stages')
  return r.data.data
}

export async function updatePipelineStages(payload) {
  // payload: { stages: [{ key, label, enabled }] }
  const r = await api.patch('/api/v1/admin/pipeline-stages', payload)
  return r.data.data
}

// ── Ticket/KB Category Config — CONFIG-1 ─────────────────────────────────────

export const getTicketCategories = () =>
  api.get('/api/v1/admin/ticket-categories')
    .then(r => r.data.data)

export const updateTicketCategories = (payload) =>
  api.patch('/api/v1/admin/ticket-categories', payload)
    .then(r => r.data.data)

export const getKBCategories = () =>
  api.get('/api/v1/admin/kb-categories')
    .then(r => r.data.data)

export const updateKBCategories = (payload) =>
  // payload: { categories: [{ key, label, enabled }] }
  api.patch('/api/v1/admin/kb-categories', payload)
    .then(r => r.data.data)

// ── Drip Business Types — CONFIG-2 ───────────────────────────────────────────

export const getDripBusinessTypes = () =>
  api.get('/api/v1/admin/drip-business-types')
    .then(r => r.data.data)

export const updateDripBusinessTypes = (payload) =>
  api.patch('/api/v1/admin/drip-business-types', payload)
    .then(r => r.data.data)

// ── SLA Business Hours — CONFIG-3 ────────────────────────────────────────────

export const getSlaBusinessHours = () =>
  api.get('/api/v1/admin/sla-business-hours')
    .then(r => r.data.data)

export const updateSlaBusinessHours = (payload) =>
  api.patch('/api/v1/admin/sla-business-hours', payload)
    .then(r => r.data.data)

// ── SM-1: Sales Mode + Contact Menus ─────────────────────────────────────────

export const getSalesMode = () =>
  api.get('/api/v1/admin/sales-mode')
    .then(r => r.data)

export const updateSalesMode = (mode) =>
  api.patch('/api/v1/admin/sales-mode', { mode })
    .then(r => r.data)

export const getContactMenus = () =>
  api.get('/api/v1/admin/contact-menus')
    .then(r => r.data)

export const updateContactMenus = (payload) =>
  api.patch('/api/v1/admin/contact-menus', payload)
    .then(r => r.data)

// ── SHOP-1B: Shopify Integration ──────────────────────────────────────────────

export const getShopifyStatus = () =>
  api.get('/api/v1/admin/shopify/status')
    .then(r => r.data)

export const connectShopify = (payload) =>
  // payload: { shop_domain, client_id, client_secret, webhook_secret? }
  api.post('/api/v1/admin/shopify/connect', payload)
    .then(r => r.data)

export const disconnectShopify = () =>
  api.delete('/api/v1/admin/shopify/disconnect')
    .then(r => r.data)

export const triggerShopifySync = () =>
  api.post('/api/v1/admin/shopify/sync', {})
    .then(r => r.data)

// ── Direct Sales Query Source (Business Activities > Sales Record) ─────────
// Mutually exclusive with Shopify — see app/integrations/registry.py's
// SALES_CHANNEL_GROUPS. Connect may return 409 if Shopify is connected.

export const getDirectSalesStatus = () =>
  api.get('/api/v1/admin/integrations/direct-sales/status')
    .then(r => r.data.data)

export const connectDirectSales = () =>
  api.post('/api/v1/admin/integrations/direct-sales/connect', {})
    .then(r => r.data.data)

export const disconnectDirectSales = () =>
  api.delete('/api/v1/admin/integrations/direct-sales/disconnect')
    .then(r => r.data.data)

// ── PAY-LINK-1: Payment Link Config + Paystack Storefront ───────────────────

export const getPaymentLinkConfig = () =>
  api.get('/api/v1/admin/payment-link-config')
    .then(r => r.data.data)

export const updatePaymentLinkConfig = (payload) =>
  api.patch('/api/v1/admin/payment-link-config', payload)
    .then(r => r.data.data)

export const getPaystackStorefrontStatus = () =>
  api.get('/api/v1/admin/integrations/paystack-storefront/status')
    .then(r => r.data.data)

export const connectPaystackStorefront = (payload) =>
  // payload: { public_key, secret_key }
  api.post('/api/v1/admin/integrations/paystack-storefront/connect', payload)
    .then(r => r.data.data)

export const disconnectPaystackStorefront = () =>
  api.delete('/api/v1/admin/integrations/paystack-storefront/disconnect')
    .then(r => r.data.data)

// ── MULTI-ORG-WA-1: WhatsApp connection management ───────────────────────────

export const getWhatsAppStatus = () =>
  api.get('/api/v1/admin/whatsapp/status')
    .then(r => r.data.data)

export const connectWhatsApp = (payload) =>
  // payload: { whatsapp_phone_id, whatsapp_access_token, whatsapp_waba_id? }
  api.post('/api/v1/admin/whatsapp/connect', payload)
    .then(r => r.data.data)

export const disconnectWhatsApp = () =>
  api.delete('/api/v1/admin/whatsapp/disconnect')
    .then(r => r.data.data)

// ── COMM-1: Commerce Settings ─────────────────────────────────────────────────

export const getCommerceSettings = () =>
  api.get('/api/v1/admin/commerce/settings')
    .then(r => r.data.data)

export const updateCommerceSettings = (payload) =>
  // payload: { enabled?: boolean, checkout_message?: string }
  api.patch('/api/v1/admin/commerce/settings', payload)
    .then(r => r.data.data)

// ── 9E-D: Messaging Limits ───────────────────────────────────────────────────

export const getMessagingLimits = () =>
  api.get('/api/v1/admin/messaging-limits')
    .then(r => r.data.data)

export const updateMessagingLimits = (payload) =>
  // payload: { daily_customer_message_limit?, quiet_hours_start?,
  //            quiet_hours_end?, timezone? }
  api.patch('/api/v1/admin/messaging-limits', payload)
    .then(r => r.data.data)

// ── SHOP-3: Meta Commerce Catalog ID ─────────────────────────────────────────

export const updateMetaCatalogId = (payload) =>
  // payload: { meta_catalog_id: string | null }
  api.patch('/api/v1/admin/shopify/connect', payload)
    .then(r => r.data)

// ── ASSIGN-1: Lead Assignment Engine ─────────────────────────────────────────

export const getLeadAssignment = () =>
  api.get('/api/v1/admin/lead-assignment')
    .then(r => r.data.data)

// ── AD-Q-1: route the preset questions on a click-to-WhatsApp ad ─────────────

export const getAdQuestions = () =>
  api.get('/api/v1/admin/ad-questions')
    .then(r => r.data.data)

export const setAdQuestions = (rules) =>
  api.put('/api/v1/admin/ad-questions', { rules })
    .then(r => r.data.data)

// ── ORDER-GATE-1: only give a rep the leads that are ready to buy ───────────

export const getOrderGate = () =>
  api.get('/api/v1/admin/order-gate')
    .then(r => r.data.data)

export const setOrderGate = (enabled) =>
  api.put('/api/v1/admin/order-gate', { enabled })
    .then(r => r.data.data)

export const setAssignmentRoster = (department_id) =>
  api.put('/api/v1/admin/lead-assignment/roster', { department_id })
    .then(r => r.data.data)

export const updateAssignmentMode = (mode) =>
  api.put('/api/v1/admin/lead-assignment/mode', { mode })
    .then(r => r.data.data)

export const getAssignmentShifts = () =>
  api.get('/api/v1/admin/lead-assignment/shifts')
    .then(r => r.data.data)

export const createShift = (payload) =>
  api.post('/api/v1/admin/lead-assignment/shifts', payload)
    .then(r => r.data.data)

export const updateShift = (id, payload) =>
  api.patch(`/api/v1/admin/lead-assignment/shifts/${id}`, payload)
    .then(r => r.data.data)

export const deleteShift = (id) =>
  api.delete(`/api/v1/admin/lead-assignment/shifts/${id}`)
    .then(r => r.data.data)


export const getLeadFormConfig = () =>
  api.get('/api/v1/admin/lead-form-config')
    .then(r => r.data?.data)

export const updateLeadFormConfig = (payload) =>
  api.patch('/api/v1/admin/lead-form-config', payload)
    .then(r => r.data?.data)

export const getGrowthDashboardConfig = () =>
  api.get('/api/v1/admin/growth-dashboard-config')
    .then(r => r.data?.data)

export const updateGrowthDashboardConfig = (payload) =>
  api.patch('/api/v1/admin/growth-dashboard-config', payload)
    .then(r => r.data?.data)

export const getWASalesMode = () =>
  api.get('/api/v1/admin/whatsapp-sales-mode')
    .then(r => r.data.data)
 
export const updateWASalesMode = (mode) =>
  // mode: 'human' | 'bot' | 'ai_agent'
  api.patch('/api/v1/admin/whatsapp-sales-mode', { mode })
    .then(r => r.data.data)

// ── AI-AGENT-1C: AI Agent config + WhatsApp numbers (per-number mode) ───────

export const getAIAgentConfig = () =>
  api.get('/api/v1/admin/ai-agent-config')
    .then(r => r.data.data)

export const updateAIAgentConfig = (config) =>
  // config: any subset of { business_model, conversion_action, qualifying_criteria,
  //   disqualification_criteria, fields_to_extract, tone_instructions, escalation,
  //   max_turns_before_escalation }
  api.patch('/api/v1/admin/ai-agent-config', config)
    .then(r => r.data.data)

export const getWhatsAppNumbers = () =>
  api.get('/api/v1/admin/whatsapp-numbers')
    .then(r => r.data.data)

export const addWhatsAppNumber = (payload) =>
  // payload: { phone_id, access_token, waba_id, label, wa_sales_mode }
  api.post('/api/v1/admin/whatsapp-numbers', payload)
    .then(r => r.data.data)

export const updateWhatsAppNumber = (numberId, payload) =>
  // payload: any subset of { label, wa_sales_mode }
  api.patch(`/api/v1/admin/whatsapp-numbers/${numberId}`, payload)
    .then(r => r.data.data)

// ── AUTH-RESET-1: Admin password reset + email update ────────────────────────

export async function adminResetPassword(userId) {
  // Sends reset link to user's registered email.
  // Also returns reset_link as a fallback the admin can share directly.
  const r = await api.post(`/api/v1/admin/users/${userId}/reset-password`, {})
  return r.data.data  // { sent, email, reset_link }
}

export async function adminUpdateEmail(userId, newEmail) {
  // Force-updates a staff member's email — bypasses confirmation.
  const r = await api.patch(`/api/v1/admin/users/${userId}/email`, { new_email: newEmail })
  return r.data.data  // { updated, email }
}

// ── DEMO-TMPL ─────────────────────────────────────────────────────────────────

export async function getDemoSettings() {
  const r = await api.get('/api/v1/admin/demo-settings')
  return r.data.data
}

export async function updateDemoSettings(payload) {
  const r = await api.patch('/api/v1/admin/demo-settings', payload)
  return r.data
}

// ── Conversion template config ────────────────────────────────────────────────

export const getConversionTemplate = () =>
  api.get('/api/v1/admin/conversion-template')

export const updateConversionTemplate = (templateName) =>
  api.patch('/api/v1/admin/conversion-template', { template_name: templateName || null })

// ── CATALOG-2B: Catalog Admin ─────────────────────────────────────────────────

export const getCatalogConfig = () =>
  api.get('/api/v1/catalog/config')
    .then(r => r.data.catalog_config)

export const updateCatalogConfig = (payload) =>
  api.patch('/api/v1/catalog/config', payload)
    .then(r => r.data.catalog_config)

export const getCatalogItems = (params = {}) => {
  const query = new URLSearchParams()
  if (params.visible_only)   query.set('visible_only',   'true')
  if (params.available_only) query.set('available_only', 'true')
  if (params.search)         query.set('search', params.search)
  const qs = query.toString()
  return api.get(`/api/v1/catalog/items${qs ? '?' + qs : ''}`)
    .then(r => r.data.items)
}

export const getCatalogItem = (itemId) =>
  api.get(`/api/v1/catalog/items/${itemId}`)
    .then(r => r.data.item)

export const updateCatalogItem = (itemId, payload) =>
  api.patch(`/api/v1/catalog/items/${itemId}`, payload)
    .then(r => r.data.item)

export const uploadCatalogImage = (itemId, formData) =>
  api.post(`/api/v1/catalog/items/${itemId}/images`, formData)
    .then(r => r.data)

export const deleteCatalogImage = (itemId, imageIndex) =>
  api.delete(`/api/v1/catalog/items/${itemId}/images/${imageIndex}`)
    .then(r => r.data)

export const createCatalogItem = (payload) =>
  api.post('/api/v1/catalog/items', payload)
    .then(r => r.data.item)

export const uploadExtraCatalogImage = (itemId, formData) =>
  api.post(`/api/v1/catalog/items/${itemId}/extra-images`, formData)
    .then(r => r.data)

export const deleteExtraCatalogImage = (itemId, imageIndex) =>
  api.delete(`/api/v1/catalog/items/${itemId}/extra-images/${imageIndex}`)
    .then(r => r.data)

// ── Teams Config — OPS-1 ─────────────────────────────────────────────────────

export const getTeams = () =>
  api.get('/api/v1/admin/teams')
    .then(r => r.data.data)

export const updateTeams = (teams) =>
  api.patch('/api/v1/admin/teams', { teams })
    .then(r => r.data.data)

export const updateUserTeam = (userId, team) =>
  api.patch(`/api/v1/admin/users/${userId}`, { team })
    .then(r => r.data.data)

// ── Team Metrics — REPORTS-DEPT-1 Phase 5 ────────────────────────────────────

export const getTeamMetrics = (teamId) =>
  api.get('/api/v1/admin/team-metrics', { params: teamId ? { team_id: teamId } : {} })
    .then(r => r.data.data)

export const createTeamMetric = (payload) =>
  api.post('/api/v1/admin/team-metrics', payload)
    .then(r => r.data.data)

export const updateTeamMetric = (metricId, payload) =>
  api.patch(`/api/v1/admin/team-metrics/${metricId}`, payload)
    .then(r => r.data.data)

export const deleteTeamMetric = (metricId) =>
  api.delete(`/api/v1/admin/team-metrics/${metricId}`)
    .then(r => r.data.data)

// ── Departments Config — REPORTS-DEPT-1 Phase 1 ─────────────────────────────

export const getDepartments = () =>
  api.get('/api/v1/admin/departments')
    .then(r => r.data.data)

export const createDepartment = (payload) =>
  api.post('/api/v1/admin/departments', payload)
    .then(r => r.data.data)

export const updateDepartment = (departmentId, payload) =>
  api.patch(`/api/v1/admin/departments/${departmentId}`, payload)
    .then(r => r.data.data)

export const deleteDepartment = (departmentId) =>
  api.delete(`/api/v1/admin/departments/${departmentId}`)
    .then(r => r.data.data)

export const getInternalIssueCategories = () =>
  api.get('/api/v1/admin/internal-issue-categories')
    .then(r => r.data.data)

export const updateInternalIssueCategories = (payload) =>
  api.patch('/api/v1/admin/internal-issue-categories', payload)
    .then(r => r.data.data)
// ── STORE-6: Storefront look + product categories ─────────────────────────────
// Full config response: { catalog_config, storefront_allowed } (getCatalogConfig above returns only the config).
export const getCatalogConfigFull = () =>
  api.get('/api/v1/catalog/config').then(r => r.data)

// STOREFRONT-2: kind is 'logo' or 'hero' (banner photo). Both save straight away and return { catalog_config, storefront_allowed }.
export const uploadCatalogLookImage = (kind, file) => {
  const form = new FormData()
  form.append('file', file)
  return api.post(`/api/v1/catalog/look/${kind}`, form).then(r => r.data)
}
export const removeCatalogLookImage = (kind) =>
  api.delete(`/api/v1/catalog/look/${kind}`).then(r => r.data)

export const getCatalogCategories = () =>
  api.get('/api/v1/catalog/categories').then(r => r.data)

// categories: [{ name, was? }] in order; showInMenu: boolean | undefined
export const saveCatalogCategories = (categories, showInMenu) =>
  api.put('/api/v1/catalog/categories', { categories, show_in_menu: showInMenu }).then(r => r.data)

export const addCatalogCategory = (name) =>
  api.post('/api/v1/catalog/categories', { name }).then(r => r.data)

export const setCatalogCategoryItems = (name, itemIds) =>
  api.put(`/api/v1/catalog/categories/${encodeURIComponent(name)}/items`, { item_ids: itemIds }).then(r => r.data)

// STORE-5: share links and QR code for the public catalog
// STORE-5b: with { item, variant, src } these are for one product instead of the whole store
export const getCatalogShare = (params = {}) => api.get('/api/v1/catalog/share', { params }).then(r => r.data)
export const getCatalogQr = (src, extra = {}) =>
  api.get('/api/v1/catalog/qr.svg', { params: { ...(src ? { src } : {}), ...extra }, responseType: 'text', transformResponse: (d) => d }).then(r => r.data)

// ── STORE-10: add products from a spreadsheet, photos from links ─────────────
const _fileForm = (file) => { const f = new FormData(); f.append('file', file); return f }
export const previewCatalogImport = (file) =>
  api.post('/api/v1/catalog/import/preview', _fileForm(file)).then(r => r.data)
export const importCatalogProducts = (file) =>
  api.post('/api/v1/catalog/import', _fileForm(file)).then(r => r.data)
export const getCatalogImportTemplate = () =>
  api.get('/api/v1/catalog/import/template.csv', { responseType: 'text', transformResponse: (d) => d }).then(r => r.data)
export const addCatalogImageFromUrl = (itemId, url) =>
  api.post(`/api/v1/catalog/items/${itemId}/image-from-url`, { url }).then(r => r.data)
