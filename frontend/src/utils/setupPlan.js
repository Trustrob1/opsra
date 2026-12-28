// HOTEL-SETUP-PLAN-1: the money and row helpers of the set-up review screen. Nothing here ever invents a price.

/** "35,000" -> 3500000 kobo. Blank or unreadable -> null (still missing). */
export function toKoboOrNull(text) {
  const s = String(text ?? '').replace(/[₦,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  return Math.round(Number(s) * 100)
}

export const nairaText = (kobo) => (kobo === null || kobo === undefined ? '' : (kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 }))

/** "12" -> 12, anything else -> null. */
export function toCountOrNull(text) {
  const s = String(text ?? '').trim()
  return /^\d+$/.test(s) ? Number(s) : null
}

const MONEY = ['price_kobo', 'deposit_kobo', 'sell_price_kobo']
const COUNTS = ['count', 'start', 'max_guests']

/** Saved rows -> what the inputs hold (text). */
export const toDraft = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k,
  MONEY.includes(k) ? nairaText(v) : COUNTS.includes(k) ? (v ?? '').toString() : v]))

/** What the inputs hold -> what is saved. */
export const fromDraft = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k,
  MONEY.includes(k) ? toKoboOrNull(v) : COUNTS.includes(k) ? toCountOrNull(v) : v]))

/** A price that was typed but can't be read, so the owner is told instead of it being dropped. */
export const badMoney = (row) => MONEY.some((k) => String(row[k] ?? '').trim() !== '' && toKoboOrNull(row[k]) === null)

const nameKey = (r) => String(r.name ?? '').trim().toLowerCase()

/** Lines read from a file join the lines on screen: a same name updates that line (a blank cell changes nothing), and
 *  lines nobody typed into are dropped. */
export function mergeRows(current, incoming, blank) {
  const out = current.filter((r) => Object.keys(blank).some((k) => String(r[k] ?? '') !== String(blank[k])))
  for (const row of incoming.map(toDraft)) {
    const i = out.findIndex((r) => nameKey(r) && nameKey(r) === nameKey(row))
    if (i < 0) out.push({ ...blank, ...row })
    else out[i] = { ...out[i], ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== '' && v !== null)) }
  }
  return out
}

// ── HOTEL-SETUP-PLAN-3: branches ──

export const MAX_BRANCHES = 10

// HOTEL-SETUP-GAPS-1: the hotel settings asked in Rules. Money and numbers are text while they are typed.
const RULE_MONEY = ['ss_price_kobo', 'ss_extra_kobo', 'ss_caution_kobo', 'part_kobo']
const RULE_NUMBERS = ['ss_hours', 'part_pct', 'cancel_hours', 'stayover_days']
const RULE_PERCENTS = ['discount_limit_pct', 'vat_pct', 'service_pct']
export const RULE_KEYS = ['discount_limit_pct', 'require_clean', 'inspect', 'charges', 'vat_pct', 'service_pct', 'charges_inclusive', 'short_stay', 'ss_hours', 'ss_price_kobo',
  'ss_extra_kobo', 'ss_caution_kobo', 'part_type', 'part_pct', 'part_kobo', 'cancel_hours', 'refund_rule', 'kitchen_screen', 'guest_id', 'stayover_days']

export const toBranchDraft = (b) => ({
  ...b,
  ...Object.fromEntries(RULE_MONEY.map((k) => [k, nairaText(b[k])])),
  ...Object.fromEntries([...RULE_NUMBERS, ...RULE_PERCENTS].map((k) => [k, (b[k] ?? '').toString()])),
  room_types: (b.room_types || []).map(toDraft),
})

const percent = (text) => {
  const s = String(text ?? '').replace(/[%\s]/g, '')
  return /^\d+(\.\d{1,2})?$/.test(s) && Number(s) <= 100 ? Number(s) : null
}

export const fromBranchDraft = (b) => ({
  ...b,
  ...Object.fromEntries(RULE_MONEY.map((k) => [k, toKoboOrNull(b[k])])),
  ...Object.fromEntries(RULE_NUMBERS.map((k) => [k, toCountOrNull(b[k])])),
  ...Object.fromEntries(RULE_PERCENTS.map((k) => [k, percent(b[k])])),
  room_types: b.room_types.map(fromDraft),
})

const typed = (v) => String(v ?? '').trim() !== ''

/** A discount, VAT or service charge that was typed but can't be read. */
export const badPercent = (b) => RULE_PERCENTS.some((k) => typed(b[k]) && percent(b[k]) === null)

/** A rule amount or whole number that was typed but can't be read. */
export const badRuleNumber = (b) => RULE_MONEY.some((k) => typed(b[k]) && toKoboOrNull(b[k]) === null) || RULE_NUMBERS.some((k) => typed(b[k]) && toCountOrNull(b[k]) === null)

export function newBranch(all) {
  let n = 1
  while (all.some((b) => b.id === `b${n}`)) n += 1
  return { id: `b${n}`, name: '', city: '', phone: '', address: '', kitchen: false, bar: false, minibars: false, points: [], stock_point: '', check_in_time: '14:00',
    check_out_time: '12:00', bank_name: '', account_number: '', account_name: '', discount_limit_pct: '', require_clean: true, inspect: true,
    charges: false, vat_pct: '', service_pct: '', charges_inclusive: false, short_stay: false, ss_hours: '2', ss_price_kobo: '', ss_extra_kobo: '', ss_caution_kobo: '',
    part_type: '', part_pct: '', part_kobo: '', cancel_hours: '24', refund_rule: 'full_before_cutoff', kitchen_screen: true, guest_id: '', stayover_days: '0', room_types: [] }
}

// ── HOTEL-SELL-POINTS-1: sales points and the prices that differ at one ──

export const MAX_POINTS = 10
export const POINT_NAMES = ['Front desk', 'Lounge', 'Bar', 'Restaurant', 'Poolside', 'Rooftop']
const SELLER_JOBS = ['Front desk', 'Cashier', 'Waiter', 'Kitchen']

/** Staff who can be chosen to sell at a branch's places. */
export const sellersFor = (plan, branchId) => (plan.staff || []).filter((p) => p.email && SELLER_JOBS.includes(p.job) && (!p.branch || p.branch === branchId))

export const priceKey = (branch, point, item) => `${branch}|${point.toLowerCase()}|${item.toLowerCase()}`

export const toPriceMap = (rows) => Object.fromEntries((rows || []).map((r) => [priceKey(r.branch, r.point, r.item),
  { branch: r.branch, point: r.point, item: r.item, price: nairaText(r.price_kobo), not_sold: !!r.not_sold }]))

export const fromPriceMap = (map) => Object.values(map)
  .map((r) => ({ branch: r.branch, point: r.point, item: r.item, price_kobo: r.not_sold ? null : toKoboOrNull(r.price), not_sold: !!r.not_sold }))
  .filter((r) => r.price_kobo || r.not_sold)

export const badPlacePrice = (map) => Object.values(map).some((r) => !r.not_sold && String(r.price).trim() !== '' && !toKoboOrNull(r.price))

// ── HOTEL-SETUP-EXCEL-1 ──

/** Place prices read from a file join what is there: the same place and item is replaced, everything else stays. */
export const mergePlacePrices = (map, rows) => ({ ...map, ...toPriceMap(rows) })

/** Everything a place can charge for: the menu, then drinks and shop items given a selling price in the stock list. */
export function sellable(plan) {
  const menu = (plan.menu || []).filter((m) => m.name)
  const listed = new Set(menu.map((m) => m.name.toLowerCase()))
  return [...menu, ...(plan.stock || []).filter((s) => s.name && s.sell_price_kobo && ['drink', 'shop'].includes(s.kind) && !listed.has(s.name.toLowerCase()))
    .map((s) => ({ name: s.name, price_kobo: s.sell_price_kobo }))]
}

/** One line of "Check what changed". */
export function changeText(c) {
  const money = (k) => (k ? `₦${nairaText(k)}` : 'no price')
  const at = c.branch ? ` (${c.branch})` : ''
  if (c.kind === 'new') return `${c.item}${at}: new on the menu, ${money(c.new_kobo)}`
  if (c.kind === 'price') return `${c.item}${at}: ${money(c.old_kobo)} becomes ${money(c.new_kobo)}`
  if (c.kind === 'place') return `${c.item} at ${c.place}${at}: ${c.not_sold ? 'not sold there' : `${money(c.new_kobo)}`}`
  if (c.kind === 'point') return `${c.item}${at}: new sales point`
  if (c.kind === 'branch') return `${c.item}: new branch`
  if (c.kind === 'staff') return `${c.item}: new staff member, gets an invite`
  if (c.kind === 'room_type') return `${c.item}${at}: new room type`
  if (c.kind === 'rooms') return `${c.item}${at}: ${c.old_count} rooms becomes ${c.new_count}`
  if (['rules', 'bank', 'deposit'].includes(c.kind)) return `${c.item}${at}: to be added`
  return `${c.item}: new stock item`
}

/** A hotel with one branch needs no branch name of its own. */
export const branchTitle = (plan, i) => plan.branches[i].name || (plan.branches.length === 1 && plan.hotel.name) || `Branch ${i + 1}`
