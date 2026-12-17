import {
  BarChart3, Bed, Briefcase, Calendar, FileText, LifeBuoy, ListChecks, Loader,
  MessageCircle, Package, Receipt, Settings, ShoppingCart, Truck, UserPlus, Users, Wallet,
} from 'lucide-react'

const ICONS = {
  accounts: Wallet, bill: Receipt, admin: Settings, booking: Calendar, deliveries: Truck,
  hotel: Bed, hr: Users, inventory: Package, invoices: FileText, leads: UserPlus,
  ops: Briefcase, reports: BarChart3, sales: ShoppingCart, support: LifeBuoy,
  tasks: ListChecks, chat: MessageCircle, default: Loader,
}

const CSS = `
.ops-ld{opacity:0;animation:opsLdIn .2s ease .15s forwards}
.ops-ld-b{display:block;background:#E8EDF6;border-radius:6px;animation:opsLdPulse 1.3s ease-in-out infinite}
.ops-ld-ring{position:absolute;inset:0;border-radius:50%;border:3px solid #E3ECFC;border-top-color:#2467E3;animation:opsLdSpin .9s linear infinite}
@keyframes opsLdIn{to{opacity:1}}
@keyframes opsLdPulse{50%{opacity:.4}}
@keyframes opsLdSpin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.ops-ld{opacity:1;animation:none}.ops-ld-b,.ops-ld-ring{animation:none}}
`

const hidden = {
  position: 'absolute', width: 1, height: 1, overflow: 'hidden',
  clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap',
}
const WIDTHS = [[62, 38], [48, 30], [70, 42], [54, 34], [66, 36]]

// Shared loading state. Spans only, so it is valid inside <p>, <div> and <td>.
//   <Loading list />                          skeleton rows, for lists and tables
//   <Loading icon="bill" text="Getting…" />   spinner with icon, for everything else
export default function Loading({ list = false, rows = 4, icon = 'default', text = 'Loading…' }) {
  if (list) {
    return (
      <span className="ops-ld" role="status" style={{ display: 'block', position: 'relative', width: '100%' }}>
        <style>{CSS}</style>
        <span style={hidden}>Loading…</span>
        {Array.from({ length: rows }, (_, i) => (
          <span key={i} aria-hidden="true" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 2px', borderBottom: i < rows - 1 ? '1px solid #F0F2F7' : 'none' }}>
            <span className="ops-ld-b" style={{ width: 32, height: 32, borderRadius: 9, flex: 'none' }} />
            <span style={{ flex: 1, display: 'grid', gap: 7 }}>
              <span className="ops-ld-b" style={{ height: 10, width: `${WIDTHS[i % 5][0]}%` }} />
              <span className="ops-ld-b" style={{ height: 8, width: `${WIDTHS[i % 5][1]}%` }} />
            </span>
            <span className="ops-ld-b" style={{ height: 10, width: 58, flex: 'none' }} />
          </span>
        ))}
      </span>
    )
  }
  const Icon = ICONS[icon] || Loader
  return (
    <span className="ops-ld" role="status" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: '40px 12px', width: '100%', boxSizing: 'border-box' }}>
      <style>{CSS}</style>
      <span style={{ position: 'relative', width: 58, height: 58, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span className="ops-ld-ring" />
        <Icon size={23} color="#2467E3" aria-hidden="true" />
      </span>
      <span style={{ fontSize: 13.5, color: '#667085', fontWeight: 400, textAlign: 'center' }}>{text}</span>
    </span>
  )
}
