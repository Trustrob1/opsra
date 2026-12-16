/**
 * frontend/src/modules/hospitality/moduleGroups.js
 * PREP-2: Restaurant & Bar has two groups of tabs so the row stays short. "Orders" is everything about service (orders, tickets,
 * live board, menu and tables for those who see them as tabs); "Stock & prep" is the back of house (prep, requests, stock, reports).
 * People who only have tabs in one group see no switch at all.
 */
export const STOCK_TABS = ['prep', 'requests', 'asked', 'stock', 'reports']
export const GROUP_LABEL = { orders: 'Orders', stock: 'Stock & prep' }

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
