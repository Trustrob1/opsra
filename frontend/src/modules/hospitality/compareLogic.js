// BRANCHES-4b: adds hotel reports together. Percentages and averages are worked out from the sums, never averaged.
export function totalOf(reports) {
  const sum = (pick) => reports.reduce((n, r) => n + (pick(r) || 0), 0)
  return {
    revenue: sum((r) => r.revenue.total_kobo),
    roomRevenue: sum((r) => r.rooms.revenue_kobo),          // room nights only
    sold: sum((r) => r.rooms.sold_nights),
    available: sum((r) => r.rooms.available_nights),
    shortStays: sum((r) => r.rooms.short_stays),
    shortRevenue: sum((r) => r.rooms.short_stay_revenue_kobo),
  }
}
