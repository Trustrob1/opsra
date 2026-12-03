/**
 * frontend/src/modules/inventory/offerText.js
 * DISCOUNT-1 — a standing offer typed as text: "10%" is ten percent off, "50000" (or "₦50,000") is that many naira off, empty is none.
 */
export function parseOffer(text) {
  const t = String(text ?? '').replace(/[₦,\s]/g, '')
  if (!t) return { ok: true, kind: null, value: null }
  const percent = t.endsWith('%')
  const n = Number(percent ? t.slice(0, -1) : t)
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'Type a discount like 10% or 50000.' }
  if (percent && n >= 100) return { ok: false, error: 'A percentage discount must be under 100%.' }
  return { ok: true, kind: percent ? 'percent' : 'amount', value: Math.round(n * 100) / 100 }
}

export const offerText = (o) => (!o ? '' : o.kind === 'percent' ? `${Number(o.value)}%` : String(Number(o.value)))
export const offerPrice = (price, o) => {
  const p = Number(price) || 0
  if (!o || !p) return p
  return Math.max(0, o.kind === 'percent' ? p * (1 - Number(o.value) / 100) : p - Number(o.value))
}
