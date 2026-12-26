// MENU-1: in a hotel, each job sees only its own screens. The server enforces the same
// rules (backend/app/services/hotel_access.py), so hiding here is never the only protection.

const permsOf = (user) => user?.roles?.permissions || {}
const templateOf = (user) => (user?.roles?.template || '').toLowerCase()

// Owners, managers and admins keep the whole menu.
export function isHotelManager(user) {
  const p = permsOf(user)
  return ['owner', 'ops_manager', 'admin'].includes(templateOf(user)) || p.is_admin === true || p.manage_property_settings === true
}

export function canSeeAdmin(user) {
  const p = permsOf(user)
  return isHotelManager(user) || p.manage_users === true || p.manage_roles === true
}

const SCREENS_BY_JOB = {
  front_desk: ['hosp-quick', 'hosp-store', 'hosp-res', 'conversations', 'hosp-hk', 'hosp-rb', 'sales', 'invoices'],
  pos_cashier: ['hosp-quick', 'hosp-store', 'hosp-rb', 'sales', 'invoices'],
  order_taker: ['hosp-quick', 'hosp-rb'],
  kitchen: ['hosp-rb', 'hosp-store'],
  housekeeping: ['hosp-hk'],
  guest_services: ['hosp-res'],       // ROOM-REQ-1: laundry, taxi and other guest requests only
  hk_supervisor: ['hosp-hk'],
  storekeeper: ['hosp-rb', 'hosp-store', 'hosp-stock'],          // STOCK-ONE-1: one Stock screen in place of Inventory
}
const SCREENS_BY_TEMPLATE = { inventory_manager: ['inventory'], finance: ['invoices'] }

// Everyone has My work. Team, Accounts and Analytics keep their own permissions.
export function hotelScreens(user, { canHr = false, canAccounts = false, hasDepartment = false, pointOnly = false } = {}) {
  const p = permsOf(user)
  const out = new Set(['mywork', ...(SCREENS_BY_TEMPLATE[templateOf(user)] || [])])
  Object.entries(SCREENS_BY_JOB).forEach(([job, screens]) => { if (p[job] === true) screens.forEach((s) => out.add(s)) })
  if (canHr) out.add('hr')
  if (canAccounts) out.add('accounts')
  if (hasDepartment) out.add('reports')
  if (pointOnly) { out.delete('sales'); out.delete('invoices') }      // SALES-LOGIN-1: a cashier limited to their sales point
  return out
}

// The screen a staff member opens on.
export function hotelHome(screens, user) {
  const p = permsOf(user)
  // QUICK-1: the desk and cashiers open on Quick Sale; waiters keep opening on their orders
  if ((p.front_desk === true || p.pos_cashier === true) && screens.has('hosp-quick')) return 'hosp-quick'
  return ['hosp-res', 'hosp-hk', 'hosp-rb', 'hosp-stock', 'inventory'].find((s) => screens.has(s)) || 'mywork'
}

// Bottom bar before More: the three most used, then My work.
export function hotelTabs(screens) {
  const first = ['hosp-quick', 'hosp-res', 'hosp-store', 'conversations', 'hosp-hk', 'hosp-rb', 'sales', 'hosp-stock', 'inventory', 'hr'].filter((s) => screens.has(s)).slice(0, 3)
  return [...first, 'mywork']
}

export const HOTEL_TAB_SHORT = { 'hosp-quick': 'Quick Sale', 'hosp-store': 'Stock requests', sales: 'Sales', inventory: 'Inventory', 'hosp-stock': 'Stock', mywork: 'My work', hr: 'Team' }

// Which screen a tapped alert opens, or null to stay where you are.
export function screenForAlert(alert, { hotel = false, canHr = false } = {}) {
  const kind = alert?.resource_type || ''
  if (['hosp-res', 'hosp-rb', 'hosp-hk', 'hosp-store', 'hosp-stock', 'conversations'].includes(kind)) return kind
  if (kind === 'housekeeping') return 'hosp-hk'
  if (hotel && kind === 'refund_request') return 'hosp-refunds'        // REFUND-1
  if (hotel && kind === 'discount_request') return 'hosp-res'          // APPROVE-OPEN-1: the approvals wait on the front desk screen
  if (kind === 'hr') {
    const title = alert?.title || ''
    const forTheBoss = (title.includes(' asks ') && !title.includes('with you')) || title.includes('want to swap') || title.includes('found a problem')
    return canHr && forTheBoss ? 'hr' : 'mywork'
  }
  if (hotel && ['customer', 'lead', 'ticket'].includes(kind)) return 'conversations'
  return null
}
