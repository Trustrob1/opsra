/** NAV-BADGE-1: the red number on a menu item. `corner` pins it to the top right of an icon. */
export default function NavCount({ n, corner = false }) {
  if (!n) return null
  return (
    <span aria-hidden="true" style={{
      minWidth: 20, height: 20, padding: '0 5px', boxSizing: 'border-box', borderRadius: 999, background: '#DC2626', color: '#fff',
      fontSize: 11.5, fontWeight: 700, lineHeight: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
      ...(corner ? { position: 'absolute', top: -4, right: -2 } : {}),
    }}>{n > 99 ? '99+' : n}</span>
  )
}
