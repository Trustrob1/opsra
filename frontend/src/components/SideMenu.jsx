import { ChevronDown } from 'lucide-react'
import { ds } from '../utils/ds'

// Grouped side menu for screens with too many sections for a tab row. On narrower screens it becomes a dropdown.
//   groups: [{ label, items: [{ key, label, icon: Icon, n, show }] }]   (show: false hides an item)
const CSS = `
.ops-side{display:flex;gap:18px;align-items:flex-start}
.ops-side-nav{width:196px;flex:none;box-sizing:border-box;background:#fff;border:1px solid #E4E8F0;border-radius:14px;padding:12px 10px}
.ops-side-pick{display:none;position:relative;margin-bottom:14px}
.ops-side-main{flex:1;min-width:0}
.ops-side-item{display:flex;align-items:center;gap:10px;width:100%;min-height:36px;padding:0 10px;border:none;border-radius:9px;background:transparent;color:#1F2A3D;font-size:13.5px;font-weight:500;text-align:left;cursor:pointer}
.ops-side-item:hover{background:#F3F6FB}
.ops-side-item:focus-visible{outline:2px solid #2467E3;outline-offset:1px}
.ops-side-item[aria-current]{background:#E8F0FD;color:#2467E3;font-weight:600}
@media (max-width:1100px){
.ops-side{display:block}
.ops-side-nav{display:none}
.ops-side-pick{display:block}
}
`

export default function SideMenu({ groups, value, onChange, label, children }) {
  const shown = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => i.show !== false) }))
    .filter((g) => g.items.length)
  return (
    <div className="ops-side">
      <style>{CSS}</style>
      <nav className="ops-side-nav" aria-label={label}>
        {shown.map((g, gi) => (
          <div key={g.label} style={{ marginTop: gi ? 14 : 0 }}>
            <div style={{ fontSize: 11.5, color: ds.gray, padding: '0 10px 6px' }}>{g.label}</div>
            {g.items.map(({ key, label: text, icon: Icon, n }) => (
              <button key={key} type="button" className="ops-side-item" style={{ fontFamily: ds.fontDm }}
                aria-current={key === value ? 'page' : undefined}
                aria-label={n ? `${text}, ${n} waiting` : undefined}
                onClick={() => onChange(key)}>
                {Icon && <Icon size={17} aria-hidden="true" style={{ flex: 'none' }} />}
                <span style={{ flex: 1 }}>{text}</span>
                {n > 0 && <span aria-hidden="true" style={{ minWidth: 20, height: 20, padding: '0 6px', boxSizing: 'border-box', borderRadius: 999, background: '#D9480F', color: '#fff', fontSize: 11.5, fontWeight: 700, lineHeight: '20px', textAlign: 'center' }}>{n > 99 ? '99+' : n}</span>}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="ops-side-main">
        <div className="ops-side-pick">
          <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
            style={{ width: '100%', minHeight: 46, padding: '0 38px 0 14px', borderRadius: 12, border: `1.5px solid ${ds.teal}`, background: '#fff', color: ds.dark, fontSize: 16, fontWeight: 600, fontFamily: ds.fontDm, appearance: 'none', WebkitAppearance: 'none' }}>
            {shown.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.items.map((i) => <option key={i.key} value={i.key}>{i.n > 0 ? `${i.label} (${i.n})` : i.label}</option>)}
              </optgroup>
            ))}
          </select>
          <ChevronDown size={19} color={ds.teal} aria-hidden="true" style={{ position: 'absolute', right: 13, top: 14, pointerEvents: 'none' }} />
        </div>
        {children}
      </div>
    </div>
  )
}
