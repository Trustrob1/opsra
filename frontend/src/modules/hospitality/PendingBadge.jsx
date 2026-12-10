/**
 * frontend/src/modules/hospitality/PendingBadge.jsx
 * HOSP-9d - the little red number on a tab. (TOOLBAR-1: the sound switch now lives in the notifications drawer.)
 */
export function Badge({ n }) {
  if (!n) return null
  return <span aria-label={`${n} waiting`} style={{ background: '#D92D20', color: '#fff', borderRadius: 999, minWidth: 20, height: 20, padding: '0 6px', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, marginLeft: 8 }}>{n > 99 ? '99+' : n}</span>
}
