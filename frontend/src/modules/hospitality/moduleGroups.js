/**
 * frontend/src/modules/hospitality/moduleGroups.js
 * PREP-2: Restaurant & Bar has two groups of tabs so the row stays short. "Orders" is everything about service (orders, tickets,
 * the Kitchen & bar board, order history, tables); "Kitchen setup" is what the kitchen sells and works from (menu, prep, requests, stock, reports).
 * People who only have tabs in one group see no switch at all.
 */
export const STOCK_TABS = ['prep', 'menu', 'requests', 'asked', 'stock', 'reports']
export const GROUP_LABEL = { orders: 'Orders', stock: 'Kitchen setup' }

export const groupOf = (tabId) => (STOCK_TABS.includes(tabId) ? 'stock' : 'orders')

/** tabs: [[id, label], ...]  ->  { groups: ['orders','stock'] that have tabs, byGroup: { orders: [...], stock: [...] } } */
export function splitTabs(tabs) {
  const byGroup = { orders: [], stock: [] }
  for (const t of tabs) byGroup[groupOf(t[0])].push(t)
  return { groups: ['orders', 'stock'].filter((g) => byGroup[g].length > 0), byGroup }
}

/** The tab to open when a group is chosen: the one last used in that group, else its first. */
export function tabFor(group, byGroup, last) {
  const list = byGroup[group] || []
  return (list.find((t) => t[0] === last?.[group]) || list[0] || [])[0] || ''
}
