// REFUND-1: kobo as naira.
export const money = (kobo) => `${kobo < 0 ? '-' : ''}₦${(Math.abs(kobo || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
