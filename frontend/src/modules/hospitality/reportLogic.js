// REPORT-2: the small sums behind the hotel report.
import { SOURCE_KEYS, sourceLabel } from './sources'

// change against the period before; null when there is nothing to compare with
export function change(now, before, points = false) {
  if (before === null || before === undefined || (!points && !before)) return null
  const diff = points ? Math.round((now - before) * 10) / 10 : Math.round(100 * (now - before) / before)
  if (!diff) return { up: null, text: 'no change' }
  return { up: diff > 0, text: points ? `${Math.abs(diff)} point${Math.abs(diff) === 1 ? '' : 's'}` : `${Math.abs(diff)}%` }
}

// one decimal below 10%, so a small department never reads as 0%
export function share(amount, total) {
  if (!total || !amount) return '0%'
  const p = 100 * amount / total
  if (p < 0.1) return 'under 0.1%'
  return `${p < 10 || p > 99 ? Math.round(p * 10) / 10 : Math.round(p)}%`
}

export function channels(bySource) {
  const found = Object.fromEntries((bySource || []).map((x) => [x.source, x]))
  const max = Math.max(1, ...(bySource || []).map((x) => x.revenue_kobo))
  return SOURCE_KEYS.map((k) => ({ key: k, label: sourceLabel(k), nights: found[k]?.nights || 0, revenue_kobo: found[k]?.revenue_kobo || 0, width: Math.round(100 * (found[k]?.revenue_kobo || 0) / max) }))
    .sort((a, b) => b.revenue_kobo - a.revenue_kobo || b.nights - a.nights)
}
