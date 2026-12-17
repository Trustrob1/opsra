/**
 * frontend/src/modules/sites/SitesModule.jsx
 * SITE-1A part 2 — "Sites" (WhatsApp website builder). Spec: SITE-0_Spec.md §22.
 *
 * Tabs (spec §13): Overview · Hosting queue · Orders · Sites · Domains & renewals · Builders · Templates · Settings
 * Orders / Hosting queue / Domains & renewals are SITE-3 part 3. Approve, reject and record-refund
 * are owner-only (spec §17); everything else follows canEdit (owner / ops_manager).
 *
 * Pattern 26: tab panels stay mounted (display:none); each tab fetches only when
 *             isActive is true.
 * Roles: owner / ops_manager write; admin read-only (matches Event Funnels' convention).
 */
import { useCallback, useEffect, useState } from 'react'
import { LayoutDashboard, Globe, Users, LayoutTemplate, Settings, Server, ClipboardList, CalendarClock, Handshake, Layers } from 'lucide-react'
import SideMenu from '../../components/SideMenu'
import { getSiteSettings, getSitesOverview } from '../../services/sites.service'
import { Toast } from './sitesUi'
import { T, useSitesStyles, useToast } from './sitesKit'
import SitesOverviewTab from './SitesOverviewTab'
import SitesListTab from './SitesListTab'
import SitesBuildersTab from './SitesBuildersTab'
import SitesPartnersTab from './SitesPartnersTab'                         // PARTNER-1B
import SitesOptionsTab from './SitesOptionsTab'                           // SITE-OPTIONS OPT-2
import SitesTemplatesTab from './SitesTemplatesTab'
import SitesSettingsTab from './SitesSettingsTab'
import SitesOrdersTab from './SitesOrdersTab'
import SitesHostingTab from './SitesHostingTab'
import SitesDomainsTab from './SitesDomainsTab'

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'hosting', label: 'Hosting queue', icon: Server },
  { id: 'orders', label: 'Orders', icon: ClipboardList },
  { id: 'sites', label: 'Sites', icon: Globe },
  { id: 'domains', label: 'Domains & renewals', icon: CalendarClock },
  { id: 'builders', label: 'Builders', icon: Users },
  { id: 'options', label: 'Design options', icon: Layers },
  { id: 'partners', label: 'Partners', icon: Handshake },
  { id: 'templates', label: 'Templates', icon: LayoutTemplate },
  { id: 'settings', label: 'Settings', icon: Settings },
]

export default function SitesModule({ user }) {
  useSitesStyles()
  const role = user?.roles?.template ?? ''
  const canEdit = ['owner', 'ops_manager'].includes(role)
  const canApprove = role === 'owner' // spec §17 — approve / reject / record refund
  const [toast, showToast] = useToast()
  const [tab, setTab] = useState('overview')
  const [enabled, setEnabled] = useState(null)

  const loadEnabled = useCallback(async () => {
    try {
      const row = await getSiteSettings()
      setEnabled(!!row?.enabled)
    } catch (e) {
      setEnabled(false)
    }
  }, [])

  useEffect(() => { loadEnabled() }, [loadEnabled])

  // Small counts on the Orders / Hosting tabs — refreshed on every tab switch and after any action.
  const [counts, setCounts] = useState(null)
  const loadCounts = useCallback(() => getSitesOverview()
    .then((ov) => setCounts(ov?.orders ? {
      approval: ov.orders.orders_awaiting_approval || 0,
      refunds: ov.orders.orders_refund_pending || 0,
      jobs: ov.orders.hosting_jobs_open || 0,
      overdue: ov.orders.hosting_jobs_overdue || 0,
    } : null))
    .catch(() => setCounts(null)), []) // the pills are a convenience — never block the tabs on them
  useEffect(() => { if (enabled) loadCounts() }, [enabled, tab, loadCounts])

  const item = (id) => {
    const t = TABS.find((x) => x.id === id)
    const n = id === 'orders' ? (counts?.approval || 0) + (counts?.refunds || 0) : id === 'hosting' ? counts?.overdue || counts?.jobs || 0 : 0
    return { key: id, label: t.label, icon: t.icon, n }
  }
  const groups = [
    { label: 'Home', items: [item('overview')] },
    { label: 'Work to do', items: ['orders', 'hosting', 'domains'].map(item) },
    { label: 'Websites', items: ['sites', 'templates', 'options'].map(item) },
    { label: 'People', items: ['builders', 'partners'].map(item) },
    { label: 'Setup', items: [item('settings')] },
  ]

  return (
    <div className="sts" style={{ fontFamily: 'inherit' }}>
    <SideMenu title="Sites" icon={Globe} value={tab} onChange={setTab} groups={groups}>
      <Panel on={tab === 'overview'}>
        <SitesOverviewTab isActive={tab === 'overview'} enabled={!!enabled} onGoSettings={() => setTab('settings')} onGoTab={setTab} />
      </Panel>
      <Panel on={tab === 'hosting'}>
        <SitesHostingTab isActive={tab === 'hosting'} user={user} canEdit={canEdit} showToast={showToast}
          onGoOrders={() => setTab('orders')} onChanged={loadCounts} />
      </Panel>
      <Panel on={tab === 'orders'}>
        <SitesOrdersTab isActive={tab === 'orders'} canApprove={canApprove} canEdit={canEdit} showToast={showToast}
          onGoHosting={() => setTab('hosting')} onChanged={loadCounts} />
      </Panel>
      <Panel on={tab === 'sites'}>
        <SitesListTab isActive={tab === 'sites'} canEdit={canEdit} enabled={!!enabled} showToast={showToast} />
      </Panel>
      <Panel on={tab === 'domains'}>
        <SitesDomainsTab isActive={tab === 'domains'} canEdit={canEdit} showToast={showToast} />
      </Panel>
      <Panel on={tab === 'builders'}>
        <SitesBuildersTab isActive={tab === 'builders'} canEdit={canEdit} showToast={showToast} />
      </Panel>
      <Panel on={tab === 'options'}>
        {tab === 'options' && <SitesOptionsTab canEdit={canEdit} showToast={showToast} />}
      </Panel>
      <Panel on={tab === 'partners'}>
        <SitesPartnersTab isActive={tab === 'partners'} canEdit={canEdit} showToast={showToast} />
      </Panel>
      <Panel on={tab === 'templates'}>
        <SitesTemplatesTab isActive={tab === 'templates'} canEdit={canEdit} showToast={showToast} />
      </Panel>
      <Panel on={tab === 'settings'}>
        <SitesSettingsTab isActive={tab === 'settings'} canEdit={canEdit} isOwner={canApprove} showToast={showToast} onEnabledChange={setEnabled} />
      </Panel>
    </SideMenu>

      <Toast t={toast} />
    </div>
  )
}

function Panel({ on, children }) {
  return <div role="tabpanel" style={{ display: on ? 'block' : 'none' }}>{children}</div>
}
