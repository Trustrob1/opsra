// REPORT-2: lets one hotel screen open another with a filter already set (the screens do not know each other).
let pending = null
export function goHosp(view, params = null) {
  pending = params ? { view, ...params } : null
  window.dispatchEvent(new CustomEvent('opsra:goto', { detail: view }))
}
export const peekNav = (view) => (pending && pending.view === view ? pending : null)
export const clearNav = () => { pending = null }
