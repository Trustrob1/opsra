/**
 * frontend/src/services/growth.service.js
 * Growth & Performance Dashboard API service — GPM-1B + GPM-1E (watermark).
 *
 * Pattern 50: axios + _h() only.
 * Pattern 11: JWT in Zustand memory only.
 */

import axios from 'axios'
import useAuthStore from '../store/authStore'

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

function _h() {
  const token = useAuthStore.getState().token
  return { headers: { Authorization: `Bearer ${token}` } }
}

function _params(p = {}) {
  const q = {}
  if (p.dateFrom) q.date_from = p.dateFrom
  if (p.dateTo)   q.date_to   = p.dateTo
  if (p.team)     q.team      = p.team
  return q
}

// ---------------------------------------------------------------------------
// Analytics endpoints
// ---------------------------------------------------------------------------

export async function getGrowthOverview(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/overview`, { ..._h(), params: _params(params) })
  return r.data.data
}

export async function getTeamPerformance(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/teams`, { ..._h(), params: _params(params) })
  return r.data.data
}

export async function getFunnelMetrics(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/funnel`, { ..._h(), params: _params(params) })
  return r.data.data
}

export async function getSalesRepMetrics(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/sales-reps`, { ..._h(), params: _params(params) })
  return r.data.data
}

export async function getChannelMetrics(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/channels`, { ..._h(), params: _params(params) })
  return r.data.data
}

export async function getLeadVelocity(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/velocity`, { ..._h(), params: _params(params) })
  return r.data.data
}

export async function getPipelineAtRisk(stuckDays = 7) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/pipeline-at-risk`, { ..._h(), params: { stuck_days: stuckDays } })
  return r.data.data
}

export async function getWinLoss(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/win-loss`, { ..._h(), params: _params(params) })
  return r.data.data
}

// ---------------------------------------------------------------------------
// Growth config — teams
// ---------------------------------------------------------------------------

export async function getGrowthTeams() {
  const r = await axios.get(`${BASE}/api/v1/growth/teams`, _h())
  return r.data.data
}

export async function createGrowthTeam(payload) {
  const r = await axios.post(`${BASE}/api/v1/growth/teams`, payload, _h())
  return r.data.data
}

export async function updateGrowthTeam(teamId, payload) {
  const r = await axios.patch(`${BASE}/api/v1/growth/teams/${teamId}`, payload, _h())
  return r.data.data
}

export async function deleteGrowthTeam(teamId) {
  const r = await axios.delete(`${BASE}/api/v1/growth/teams/${teamId}`, _h())
  return r.data
}

// ---------------------------------------------------------------------------
// Growth config — campaign spend
// ---------------------------------------------------------------------------

export async function getSpendEntries(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/growth/spend`, {
    ..._h(),
    params: {
      ...(params.periodStart ? { period_start: params.periodStart } : {}),
      ...(params.periodEnd   ? { period_end:   params.periodEnd   } : {}),
    },
  })
  return r.data.data
}

export async function createSpendEntry(payload) {
  const r = await axios.post(`${BASE}/api/v1/growth/spend`, payload, _h())
  return r.data.data
}

export async function deleteSpendEntry(spendId) {
  const r = await axios.delete(`${BASE}/api/v1/growth/spend/${spendId}`, _h())
  return r.data
}

// ---------------------------------------------------------------------------
// Growth config — direct sales
// ---------------------------------------------------------------------------

export async function getDirectSales(page = 1, pageSize = 20, filters = {}) {
  const r = await axios.get(`${BASE}/api/v1/growth/direct-sales`, {
    ..._h(),
    params: {
      page, page_size: pageSize,
      ...(filters.date_from ? { date_from: filters.date_from } : {}),
      ...(filters.date_to   ? { date_to:   filters.date_to   } : {}),
      ...(filters.rep_name  ? { rep_name:  filters.rep_name  } : {}),
      ...(filters.model     ? { model:     filters.model     } : {}),
      ...(filters.variant   ? { variant:   filters.variant   } : {}),
      ...(filters.region    ? { region:    filters.region    } : {}),   // SALES-REPORT-1
    },
  })
  return r.data.data
}

// REPORTS-DEPT-1 Phase 4c: distinct rep names + variants for the filter dropdowns
export async function getDirectSalesFilterOptions() {
  const r = await axios.get(`${BASE}/api/v1/growth/direct-sales/filter-options`, _h())
  return r.data.data
}

// SALES-SIZE-2: sales with no size whose product comes in sizes, with the sizes to pick from
export async function getSalesMissingSize(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/growth/direct-sales/missing-size`, { ...(_h()), params })
  return r.data.data
}

// REPORTS-DEPT-1 Phase 4b: commission-relevant sales (narrower fields,
// broader access — owner/ops_manager/sales_agent) for the Commissions tab.
export async function getDirectSalesSummary(filters = {}) {
  const r = await axios.get(`${BASE}/api/v1/growth/direct-sales/summary`, {
    ..._h(),
    params: {
      ...(filters.date_from ? { date_from: filters.date_from } : {}),
      ...(filters.date_to   ? { date_to:   filters.date_to   } : {}),
      ...(filters.rep_name  ? { rep_name:  filters.rep_name  } : {}),
      ...(filters.model     ? { model:     filters.model     } : {}),
      ...(filters.variant   ? { variant:   filters.variant   } : {}),
      ...(filters.region    ? { region:    filters.region    } : {}),   // SALES-REPORT-1
    },
  })
  return r.data.data
}

// SALES-REPORT-1: sales-only report for the Sales Record tab's current
// dates + filters. format: 'pdf' | 'xlsx'. compare mirrors the page's
// Compare toggle. Returns { blob, filename }.
export async function downloadSalesReport(format, filters = {}, compare = 'none') {
  const params = { format, compare }
  for (const k of ['date_from', 'date_to', 'rep_name', 'model', 'variant', 'region']) {
    if (filters[k]) params[k] = filters[k]
  }
  const r = await axios.get(`${BASE}/api/v1/growth/direct-sales/report`, {
    ..._h(), params, responseType: 'blob',
  })
  const cd = r.headers?.['content-disposition'] || ''
  const m = cd.match(/filename="?([^";]+)"?/)
  const filename = m ? m[1] : `Sales_Report.${format}`
  return { blob: r.data, filename }
}

export async function getCommissionSales(filters = {}) {
  const r = await axios.get(`${BASE}/api/v1/growth/direct-sales/commissions`, {
    ..._h(),
    params: {
      ...(filters.date_from ? { date_from: filters.date_from } : {}),
      ...(filters.date_to   ? { date_to:   filters.date_to   } : {}),
    },
  })
  return r.data.data
}

// REPORTS-DEPT-1 Phase 4b: commission rates — GET open to any
// authenticated org member, create/update/delete owner/ops_manager only
// (enforced server-side; UI also hides the edit controls for other roles).
export async function getCommissionRates() {
  const r = await axios.get(`${BASE}/api/v1/growth/commission-rates`, _h())
  return r.data.data
}

export async function createCommissionRate(payload) {
  const r = await axios.post(`${BASE}/api/v1/growth/commission-rates`, payload, _h())
  return r.data.data
}

export async function updateCommissionRate(rateId, payload) {
  const r = await axios.patch(`${BASE}/api/v1/growth/commission-rates/${rateId}`, payload, _h())
  return r.data.data
}

export async function deleteCommissionRate(rateId) {
  const r = await axios.delete(`${BASE}/api/v1/growth/commission-rates/${rateId}`, _h())
  return r.data.data
}

export async function createDirectSale(payload) {
  const r = await axios.post(`${BASE}/api/v1/growth/direct-sales`, payload, _h())
  return r.data.data
}

export async function updateDirectSale(saleId, payload) {
  const r = await axios.patch(`${BASE}/api/v1/growth/direct-sales/${saleId}`, payload, _h())
  return r.data.data
}

export async function deleteDirectSale(saleId) {
  const r = await axios.delete(`${BASE}/api/v1/growth/direct-sales/${saleId}`, _h())
  return r.data
}

// ---------------------------------------------------------------------------
// Growth config — bulk import  (GPM-1E)
// ---------------------------------------------------------------------------

/**
 * Upload Excel/CSV for bulk sales import.
 * @param {FormData} formData        — must contain field "file"
 * @param {boolean}  confirm         — false = preview, true = insert
 * @param {number[]} selectedIndices — indices of valid_rows to insert (null = all)
 * @param {boolean}  fromBeginning   — ignore watermark
 */
export async function importSalesExcel(formData, confirm = false, selectedIndices = null, fromBeginning = false) {
  const params = new URLSearchParams({ confirm })
  if (fromBeginning) params.append('from_beginning', 'true')
  if (selectedIndices && selectedIndices.length > 0) {
    params.append('selected_indices', selectedIndices.join(','))
  }
  const r = await axios.post(
    `${BASE}/api/v1/growth/direct-sales/import/excel?${params.toString()}`,
    formData,
    {
      headers: {
        ...(_h().headers),
        'Content-Type': 'multipart/form-data',
      },
    }
  )
  return r.data.data
}

/**
 * Pull a publicly shared Google Sheet and import sales.
 * @param {string}   url              — full Google Sheets URL
 * @param {boolean}  confirm          — false = preview, true = insert
 * @param {number[]} selectedIndices  — indices of valid_rows to insert (null = all)
 * @param {boolean}  fromBeginning    — ignore watermark
 */
export async function importSalesSheets(url, confirm = false, selectedIndices = null, fromBeginning = false) {
  const r = await axios.post(
    `${BASE}/api/v1/growth/direct-sales/import/sheets`,
    {
      url,
      confirm,
      from_beginning:   fromBeginning,
      selected_indices: selectedIndices,
    },
    _h()
  )
  return r.data.data
}

/**
 * REPORTS-DEPT-1 Phase 4: upload a daily-aggregate sales sheet (one row
 * per day per rep — Date/Sales Rep/Mattress Revenue/Pillow Revenue —
 * not the named-customer shape importSalesExcel expects).
 * @param {FormData} formData        — must contain field "file"
 * @param {boolean}  confirm         — false = preview, true = insert
 * @param {number[]} selectedIndices — indices of valid_rows to insert (null = all)
 * @param {boolean}  fromBeginning   — ignore watermark
 */
export async function importDailyAggregateExcel(formData, confirm = false, selectedIndices = null, fromBeginning = false) {
  const params = new URLSearchParams({ confirm })
  if (fromBeginning) params.append('from_beginning', 'true')
  if (selectedIndices && selectedIndices.length > 0) {
    params.append('selected_indices', selectedIndices.join(','))
  }
  const r = await axios.post(
    `${BASE}/api/v1/growth/direct-sales/import/daily-aggregate/excel?${params.toString()}`,
    formData,
    {
      headers: {
        ...(_h().headers),
        'Content-Type': 'multipart/form-data',
      },
    }
  )
  return r.data.data
}

/**
 * REPORTS-DEPT-1 Phase 4: same as importDailyAggregateExcel, pulling from
 * a publicly shared Google Sheet instead.
 * @param {string}   url              — full Google Sheets URL
 * @param {boolean}  confirm          — false = preview, true = insert
 * @param {number[]} selectedIndices  — indices of valid_rows to insert (null = all)
 * @param {boolean}  fromBeginning    — ignore watermark
 */
export async function importDailyAggregateSheets(url, confirm = false, selectedIndices = null, fromBeginning = false) {
  const r = await axios.post(
    `${BASE}/api/v1/growth/direct-sales/import/daily-aggregate/sheets`,
    {
      url,
      confirm,
      from_beginning:   fromBeginning,
      selected_indices: selectedIndices,
    },
    _h()
  )
  return r.data.data
}

/**
 * REPORTS-DEPT-1 Phase 4b: upload a multi-sheet transaction workbook
 * (one tab per region, e.g. Lagos/Abuja) — feeds Sales Record and
 * Commissions. File upload only — no Google Sheet URL variant, since a
 * live Sheet's CSV export only pulls one tab at a time.
 * @param {FormData} formData — must contain field "file"
 * @param {boolean}  confirm  — false = preview, true = insert
 * @param {boolean}  fromBeginning — ignore watermark
 */
export async function importTransactionSalesExcel(formData, confirm = false, fromBeginning = false) {
  const params = new URLSearchParams({ confirm })
  if (fromBeginning) params.append('from_beginning', 'true')
  const r = await axios.post(
    `${BASE}/api/v1/growth/direct-sales/import/transactions/excel?${params.toString()}`,
    formData,
    {
      headers: {
        ...(_h().headers),
        'Content-Type': 'multipart/form-data',
      },
    }
  )
  return r.data.data
}

/**
 * REPORTS-DEPT-1 Phase 4b — live Sheets sync: fetch the saved sheet
 * source config (sheet URL + region/tab GID mapping) for the
 * transaction-level (multi-region) importer. Returns { source: null }
 * shape if nothing has been saved yet.
 */
export async function getTransactionSheetSource() {
  const r = await axios.get(`${BASE}/api/v1/growth/direct-sales/sheet-source`, _h())
  return r.data.data
}

/**
 * Save/update the sheet URL + region/tab GID mapping for the
 * transaction-level (multi-region) importer.
 * @param {string} sheetUrl
 * @param {Array<{name: string, gid: string}>} regions
 */
export async function saveTransactionSheetSource(sheetUrl, regions) {
  const r = await axios.put(
    `${BASE}/api/v1/growth/direct-sales/sheet-source`,
    { sheet_url: sheetUrl, regions },
    _h()
  )
  return r.data.data
}

/**
 * Sync the transaction-level (multi-region) sales from the saved live
 * Google Sheet source. Manual "Sync now" trigger only — no
 * background/periodic schedule.
 * @param {boolean} confirm        — false = preview, true = insert
 * @param {boolean} fromBeginning  — ignore watermark
 */
export async function syncTransactionSalesSheets(confirm = false, fromBeginning = false) {
  const r = await axios.post(
    `${BASE}/api/v1/growth/direct-sales/import/transactions/sheets`,
    { confirm, from_beginning: fromBeginning },
    _h()
  )
  return r.data.data
}

/**
 * Reset the import watermark for a source so the next import starts from scratch.
 * @param {string}      sourceType — 'excel' | 'sheets'
 * @param {string|null} sheetUrl   — required for sheets, null for excel
 */
export async function clearImportedSales(importSource) {
  const r = await axios.delete(`${BASE}/api/v1/growth/direct-sales/import/${importSource}/clear`, _h())
  return r.data
}

export async function resetImportWatermark(sourceType, sheetUrl = null) {
  const r = await axios.delete(
    `${BASE}/api/v1/growth/direct-sales/import/watermark`,
    { ..._h(), data: { source_type: sourceType, sheet_url: sheetUrl } }
  )
  return r.data
}

// ---------------------------------------------------------------------------
// GPM-2: AI Insight endpoints
// ---------------------------------------------------------------------------

export async function getInsightSections(dateFrom, dateTo) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/insights/sections`, {
    ..._h(),
    params: {
      ...(dateFrom ? { date_from: dateFrom } : {}),
      ...(dateTo   ? { date_to:   dateTo   } : {}),
    },
  })
  return r.data.data
}

export async function getInsightPanel(dateFrom, dateTo) {
  const r = await axios.post(
    `${BASE}/api/v1/analytics/growth/insights/panel`,
    {},
    {
      ..._h(),
      params: {
        ...(dateFrom ? { date_from: dateFrom } : {}),
        ...(dateTo   ? { date_to:   dateTo   } : {}),
      },
    },
  )
  return r.data.data
}

export async function getInsightAnomalies() {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/insights/anomalies`, _h())
  return r.data.data
}

export async function clearInsightCache() {
  const r = await axios.delete(`${BASE}/api/v1/analytics/growth/insights/sections/cache`, _h())
  return r.data
}

export async function getCampaignMetrics(params = {}) {
  const r = await axios.get(`${BASE}/api/v1/analytics/growth/campaigns`, { ..._h(), params: _params(params) })
  return r.data.data
}