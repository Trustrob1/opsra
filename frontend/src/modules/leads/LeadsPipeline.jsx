/**
 * LeadsPipeline — Kanban board + paginated List view
 *
 * PWA-1 (P4) additions:
 *   - useIsMobile: on mobile, defaults to List view (Kanban is desktop-first)
 *   - Mobile header collapses to single row with stacked controls
 *   - Stage filter pills (horizontal scroll) on mobile instead of dropdown
 *   - Filter bar stacks vertically on mobile
 *   - Kanban hidden on mobile (list is the primary mobile view)
 *   - 44px minimum tap targets on all interactive elements
 *
 * Phase 9B:
 *   - affiliate_partner users see a read-only board
 *
 * M01-7a additions:
 *   - "{meetingLabel} Queue" button in header
 *
 * M01-9b additions:
 *   - View toggle: ⊞ Kanban | ☰ List (pill switcher in header)
 *   - Pattern 26: both panels stay mounted after first activation
 *
 * GPM-1B additions:
 *   - Deal value pill on Kanban card and list view column
 *   - Deal Value modal on drag-to-converted
 *
 * UI-LABEL update:
 *   - meetingLabel derived from pipelineStages (meeting_done stage label).
 *   - Queue button and mobile Demos button now use meetingLabel.
 *   - demoEnabled derived from meetingStage find (same logical result as before).
 *
 * ATTRIB-1 Session 2:
 *   - handleDealValueConfirm: detects pending_attribution response from convertLead.
 *     Refreshes board and shows an info banner directing manager to open the lead
 *     for the full attribution review. Does NOT redirect or open the lead automatically
 *     (kanban context — user may be managing multiple leads).
 *
 * KANBAN-SCALE-1:
 *   - Kanban no longer fetches the entire org's lead list. Each pipeline stage is its
 *     own independently-paginated column, reusing the same listLeads() endpoint the
 *     List view already uses (stage + score + source + search + page + page_size).
 *   - Column header counts are real server-side totals per stage — accurate regardless
 *     of org size or any upstream row cap.
 *   - "Load 30 more" button per column. KANBAN_PAGE_SIZE = 30.
 *   - 60s auto-refresh per column is merge-by-id: new leads not yet loaded are
 *     prepended to the top, existing loaded leads are updated in place, nothing
 *     already-loaded is ever removed by auto-refresh.
 *   - Drag-and-drop (and the two modal-driven moves: convert, mark lost/not_ready)
 *     are deterministic local events — on success, the lead is removed immediately
 *     from its source column, and the destination column is refreshed-and-merged
 *     from the server (so we get the real post-move record, e.g. deal_value).
 *   - Filter changes (search/score/source) reset every column to page 1 and refetch.
 *   - CSV import can land leads in any stage, so it refreshes-and-merges every column.
 *   - The old single-fetch useLeads({}, 3000) hook is no longer used by this component.
 */
import Loading from '../../components/Loading'
import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import {
  LayoutGrid, List, Calendar, Leaf, Upload, Plus,
  MessageSquare, Ticket, DollarSign, Clock, AlertTriangle, X,
} from 'lucide-react'
import {
  moveStage, convertLead, getLeadAttentionSummary, listLeads, updateLead,
} from '../../services/leads.service'
import { ds, STAGES, SCORE_STYLE, SOURCE_SHORT } from '../../utils/ds'
import { getPipelineStages } from '../../services/admin.service'
import useAuthStore       from '../../store/authStore'
import { useIsMobile }    from '../../hooks/useIsMobile'
import LeadCreateModal    from './LeadCreateModal'
import LeadImportModal    from './LeadImportModal'
import MarkLostModal      from './MarkLostModal'
import NurtureQueue       from './NurtureQueue'
import UpcomingBookings   from './UpcomingBookings'   // BOOKINGS-VIEW-1
import { getNewBookingsCount, markBookingsSeen } from '../../services/booking.service'   // BOOKINGS-BADGE-1
import Pagination         from '../../shared/Pagination'

const LIST_PAGE_SIZE   = 20
const KANBAN_PAGE_SIZE  = 30

const SOURCE_LABELS = {
  facebook_ad:       'Facebook Ad',
  instagram_ad:      'Instagram Ad',
  landing_page:      'Landing Page',
  whatsapp_inbound:  'WhatsApp',
  manual_phone:      'Manual (Phone)',
  manual_referral:   'Manual (Referral)',
  import:            'Import',
}

const STAGE_DOT_FALLBACK = {
  new: '#7A9BAD', contacted: '#3b82f6', meeting_done: '#8b5cf6',
  proposal_sent: '#f59e0b', converted: '#10b981',
  lost: '#ef4444', not_ready: '#6b7280',
}

function StageBadge({ stageKey, stages }) {
  const lookup = stages || STAGES
  const stage = lookup.find(s => s.key === stageKey)
  const label = stage?.label || stageKey?.replace(/_/g, ' ')
  const dot   = stage?.dot   || STAGE_DOT_FALLBACK[stageKey] || '#7A9BAD'
  if (!label) return <span style={{ fontSize: 11, color: ds.gray }}>—</span>
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: dot, flexShrink: 0 }} />
      <span style={{ fontSize: 11, fontWeight: 600, color: ds.dark }}>{label}</span>
    </span>
  )
}

function ScoreBadge({ score }) {
  const s = SCORE_STYLE[score] ?? SCORE_STYLE.unscored
  return (
    <span style={{ background: s.bg, color: s.color, padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 700, fontFamily: ds.fontSyne }}>
      {s.label}
    </span>
  )
}

// ── Deal Value Modal (GPM-1B) ─────────────────────────────────────────────────

function DealValueModal({ leadName, onConfirm, onSkip, loading }) {
  const [value, setValue] = useState('')
  function handleConfirm() {
    const num = parseFloat(value.replace(/,/g, ''))
    onConfirm(isNaN(num) || num <= 0 ? null : num)
  }
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '16px' }}>
      <div style={{ background: 'white', borderRadius: ds.radius.xl, padding: '28px 28px 24px', width: '100%', maxWidth: 420, boxShadow: '0 8px 32px rgba(0,0,0,0.18)' }}>
        
        <h3 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 17, color: ds.dark, margin: '0 0 6px', textAlign: 'center' }}>Deal Closed!</h3>
        <p style={{ fontSize: 13.5, color: ds.gray, margin: '0 0 20px', lineHeight: 1.5, textAlign: 'center' }}>
          Converting <strong>{leadName}</strong> to a customer. What was the deal value?
        </p>
        <div style={{ marginBottom: 20 }}>
          <label style={{ fontSize: 11, fontWeight: 600, color: ds.gray, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 6 }}>Deal Value (optional)</label>
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 13.5, color: ds.gray, fontFamily: ds.fontDm, pointerEvents: 'none' }}>₦</span>
            <input type="text" value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleConfirm()} placeholder="0.00" autoFocus
              style={{ width: '100%', boxSizing: 'border-box', border: `1.5px solid ${ds.border}`, borderRadius: ds.radius.md, padding: '10px 12px 10px 28px', fontSize: 15, fontFamily: ds.fontDm, color: ds.dark }} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button onClick={onSkip} disabled={loading} style={{ padding: '9px 18px', borderRadius: ds.radius.md, border: `1.5px solid ${ds.border}`, background: 'white', color: ds.gray, fontSize: 13, fontWeight: 600, fontFamily: ds.fontSyne, cursor: 'pointer' }}>Skip</button>
          <button onClick={handleConfirm} disabled={loading} style={{ padding: '9px 20px', borderRadius: ds.radius.md, border: 'none', background: ds.teal, color: 'white', fontSize: 13, fontWeight: 600, fontFamily: ds.fontSyne, cursor: loading ? 'not-allowed' : 'pointer', opacity: loading ? 0.7 : 1 }}>
            {loading ? '…' : 'Convert'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Mobile lead card (replaces table row on mobile list view) ─────────────────

function MobileLeadCard({ lead, onOpenLead, pipelineStages, attention, demoEnabled }) {
  const scoreStyle = SCORE_STYLE[lead.score] ?? SCORE_STYLE.unscored
  const stage = pipelineStages.find(s => s.key === lead.stage)
  const badges = []
  if (attention) {
    if ((attention.unread_messages ?? 0) > 0) badges.push({ key: 'msg', label: attention.unread_messages, icon: 'msg', bg: '#E53E3E', color: 'white', title: `${attention.unread_messages} unread` })
    if (demoEnabled && (attention.pending_demos ?? 0) > 0) badges.push({ key: 'demo', label: null, icon: 'demo', bg: '#D97706', color: 'white', title: 'Visit awaiting confirmation' })
    if ((attention.open_tickets ?? 0) > 0) badges.push({ key: 'ticket', label: attention.open_tickets, icon: 'ticket', bg: '#ED8936', color: 'white', title: `${attention.open_tickets} open tickets` })
  }
  return (
    <div
      onClick={() => onOpenLead(lead.id)}
      style={{
        background: 'white',
        border: `1px solid ${badges.length > 0 ? '#FED7AA' : ds.border}`,
        borderRadius: ds.radius.lg,
        padding: '14px 16px', marginBottom: 10, cursor: 'pointer',
        boxShadow: ds.cardShadow, transition: 'box-shadow 0.15s',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: ds.dark, marginBottom: 2 }}>{lead.full_name}</div>
          {lead.business_name && <div style={{ fontSize: 12, color: ds.gray }}>{lead.business_name}</div>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {badges.map(b => (
            <span key={b.key} title={b.title} style={{ background: b.bg, color: b.color, borderRadius: 20, padding: '1px 6px', fontSize: 10, fontWeight: 700, lineHeight: '16px', display:'inline-flex', alignItems:'center', gap:3 }}>
              {b.icon === 'msg' && <MessageSquare size={9} strokeWidth={2.5} />}
              {b.icon === 'demo' && <Calendar size={9} strokeWidth={2.5} />}
              {b.icon === 'ticket' && <Ticket size={9} strokeWidth={2.5} />}
              {b.label != null && b.label}
            </span>
          ))}
          <span style={{ background: scoreStyle.bg, color: scoreStyle.color, padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 700, fontFamily: ds.fontSyne }}>{scoreStyle.label}</span>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {stage && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: stage.dot }} />
            <span style={{ fontSize: 11, fontWeight: 600, color: ds.dark }}>{stage.label}</span>
          </span>
        )}
        {lead.phone && <span style={{ fontSize: 12, color: ds.gray }}>{lead.phone}</span>}
        {lead.deal_value != null && (
          <span style={{ fontSize: 11, fontWeight: 700, color: '#16a34a', display:'inline-flex', alignItems:'center', gap:3 }}><DollarSign size={10} strokeWidth={2.5} />₦{Number(lead.deal_value).toLocaleString()}</span>
        )}
      </div>
    </div>
  )
}

// ── List view ─────────────────────────────────────────────────────────────────

function LeadListView({ filterScore, filterSource, filterSearch, onOpenLead, pipelineStages, isMobile, attentionMap = {}, demoEnabled = false }) {
  const [filterStage, setFilterStage] = useState('')
  const [page,        setPage]        = useState(1)
  const [rawLeads,    setRawLeads]    = useState([])
  const [total,       setTotal]       = useState(0)
  const [loading,     setLoading]     = useState(true)
  const [error,       setError]       = useState(null)

  const fetchPage = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const params = { page, page_size: LIST_PAGE_SIZE }
      if (filterStage)  params.stage  = filterStage
      if (filterScore)  params.score  = filterScore
      if (filterSource) params.source = filterSource
      if (filterSearch) params.search = filterSearch
      const res = await listLeads(params)
      if (res.success) { setRawLeads(res.data?.items ?? []); setTotal(res.data?.total ?? 0) }
      else setError(res.error ?? 'Failed to load leads')
    } catch (err) { setError(err?.response?.data?.error ?? 'Failed to load leads') }
    finally { setLoading(false) }
  }, [page, filterStage, filterScore, filterSource, filterSearch])

  useEffect(() => { fetchPage() }, [fetchPage])
  useEffect(() => { setPage(1) }, [filterStage, filterScore, filterSource, filterSearch])

  const stageOptions = pipelineStages.filter(s => !['converted','lost','not_ready'].includes(s.key))

  if (isMobile) {
    return (
      <div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, overflowX: 'auto', WebkitOverflowScrolling: 'touch', paddingBottom: 4 }}>
          <button onClick={() => setFilterStage('')} style={{ padding: '6px 12px', borderRadius: 20, border: `1.5px solid ${!filterStage ? ds.teal : ds.border}`, background: !filterStage ? ds.mint : 'white', color: !filterStage ? ds.teal : ds.gray, fontSize: 11, fontWeight: 600, fontFamily: ds.fontSyne, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>All</button>
          {stageOptions.map(s => (
            <button key={s.key} onClick={() => setFilterStage(filterStage === s.key ? '' : s.key)} style={{ padding: '6px 12px', borderRadius: 20, border: `1.5px solid ${filterStage === s.key ? ds.teal : ds.border}`, background: filterStage === s.key ? ds.mint : 'white', color: filterStage === s.key ? ds.teal : ds.gray, fontSize: 11, fontWeight: 600, fontFamily: ds.fontSyne, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>{s.label}</button>
          ))}
        </div>
        {loading && <p style={{ textAlign: 'center', color: ds.gray, fontSize: 13, padding: '20px 0' }}><Loading list /></p>}
        {error   && <p style={{ color: ds.red, fontSize: 13 }}>{error}</p>}
        {!loading && rawLeads.map(lead => (
          <MobileLeadCard key={lead.id} lead={lead} onOpenLead={onOpenLead} pipelineStages={pipelineStages} attention={attentionMap[lead.id] ?? null} demoEnabled={demoEnabled} />
        ))}
        {!loading && rawLeads.length === 0 && <p style={{ textAlign: 'center', color: ds.gray, fontSize: 13, padding: '32px 0' }}>No leads found.</p>}
        {total > LIST_PAGE_SIZE && <Pagination page={page} total={total} pageSize={LIST_PAGE_SIZE} onPageChange={setPage} />}
      </div>
    )
  }

  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <select value={filterStage} onChange={e => setFilterStage(e.target.value)} style={{ border: `1.5px solid ${ds.border}`, borderRadius: ds.radius.md, padding: '7px 12px', fontSize: 13, color: ds.dark, fontFamily: ds.fontDm, background: 'white', cursor: 'pointer' }}>
          <option value="">All Stages</option>
          {pipelineStages.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </div>
      {error && <p style={{ color: ds.red, fontSize: 13, marginBottom: 12 }}>{error}</p>}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: `2px solid ${ds.border}` }}>
              {['Stage', 'Name', 'Score', 'Deal Value', 'Source', 'Phone', 'Assigned To', 'Created'].map(h => (
                <th key={h} style={{ textAlign: 'left', padding: '8px 12px', fontFamily: ds.fontSyne, fontWeight: 600, fontSize: 11, color: ds.gray, textTransform: 'uppercase', letterSpacing: '0.5px', whiteSpace: 'nowrap' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr><td colSpan={8} style={{ textAlign: 'center', padding: '32px', color: ds.gray }}><Loading list /></td></tr>
            )}
            {!loading && rawLeads.length === 0 && (
              <tr><td colSpan={8} style={{ textAlign: 'center', padding: '32px', color: ds.gray }}>No leads found.</td></tr>
            )}
            {rawLeads.map(lead => {
              const attn = attentionMap[lead.id] ?? {}
              const hasBadge = (attn.unread_messages > 0) || (demoEnabled && attn.pending_demos > 0) || (attn.open_tickets > 0)
              return (
                <tr key={lead.id} onClick={() => onOpenLead(lead.id)} style={{ borderBottom: `1px solid ${ds.border}`, cursor: 'pointer', background: hasBadge ? '#FFFDF0' : 'white' }}
                  onMouseEnter={e => e.currentTarget.style.background = ds.light}
                  onMouseLeave={e => e.currentTarget.style.background = hasBadge ? '#FFFDF0' : 'white'}>
                  <td style={{ padding: '10px 12px', fontWeight: 600, color: ds.dark, whiteSpace: 'nowrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {lead.full_name}
                      {(attn.unread_messages > 0) && <span style={{ background: '#E53E3E', color: 'white', borderRadius: 20, padding: '1px 5px', fontSize: 9, fontWeight: 700, display:'inline-flex', alignItems:'center', gap:2 }}><MessageSquare size={9} strokeWidth={2.5} />{attn.unread_messages}</span>}
                      {demoEnabled && (attn.pending_demos > 0) && <span style={{ background: '#D97706', color: 'white', borderRadius: 20, padding: '1px 5px', fontSize: 9, fontWeight: 700, display:'inline-flex', alignItems:'center' }}><Calendar size={9} strokeWidth={2.5} /></span>}
                      {(attn.open_tickets > 0) && <span style={{ background: '#ED8936', color: 'white', borderRadius: 20, padding: '1px 5px', fontSize: 9, fontWeight: 700, display:'inline-flex', alignItems:'center' }}><Ticket size={9} strokeWidth={2.5} /></span>}
                    </span>
                  </td>
                  <td style={{ padding: '10px 12px', color: ds.gray }}>{lead.business_name || '—'}</td>
                  <td style={{ padding: '10px 12px' }}><StageBadge stageKey={lead.stage} stages={pipelineStages} /></td>
                  <td style={{ padding: '10px 12px' }}><ScoreBadge score={lead.score} /></td>
                  <td style={{ padding: '10px 12px', color: ds.gray, fontSize: 12 }}>{SOURCE_LABELS[lead.source] ?? lead.source ?? '—'}</td>
                  <td style={{ padding: '10px 12px', color: lead.deal_value != null ? '#16a34a' : ds.gray, fontWeight: lead.deal_value != null ? 600 : 400 }}>
                    {lead.deal_value != null ? `₦${Number(lead.deal_value).toLocaleString()}` : '—'}
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 12 }}>{lead.phone ?? '—'}</td>
                  <td style={{ padding: '10px 12px', color: ds.gray, fontSize: 12 }}>{lead.assigned_user?.full_name ?? '—'}</td>
                  <td style={{ padding: '10px 12px', color: ds.gray, fontSize: 12, whiteSpace: 'nowrap' }}>
                    {lead.created_at ? new Date(lead.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {total > LIST_PAGE_SIZE && <div style={{ marginTop: 16 }}><Pagination page={page} total={total} pageSize={LIST_PAGE_SIZE} onPageChange={setPage} /></div>}
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export default function LeadsPipeline({ onOpenLead, onOpenDemoQueue }) {
  const isMobile = useIsMobile()

  const [pipelineStages, setPipelineStages] = useState(STAGES)
  useEffect(() => {
    getPipelineStages().then(data => {
      const cfg = data?.stages
      if (Array.isArray(cfg) && cfg.length > 0) {
        const DOT = { new: '#7A9BAD', contacted: '#3b82f6', meeting_done: '#8b5cf6', proposal_sent: '#f59e0b', converted: '#10b981', lost: '#ef4444', not_ready: '#6b7280' }
        const enabled = cfg.filter(s => s.enabled !== false).map(s => ({ key: s.key, label: s.label, dot: DOT[s.key] || '#7A9BAD' }))
        enabled.push({ key: 'lost', label: 'Lost', dot: '#ef4444' }, { key: 'not_ready', label: 'Not Ready', dot: '#6b7280' })
        setPipelineStages(enabled)
      }
    }).catch(() => {})
  }, [])

  const [attentionMap, setAttentionMap] = useState({})
  const refreshAttentionMap = useCallback(() => {
    getLeadAttentionSummary().then(res => { if (res.success) setAttentionMap(res.data ?? {}) }).catch(() => {})
  }, [])
  useEffect(() => { refreshAttentionMap() }, [])

  // Auto-refresh badges every 30s
  useEffect(() => {
    const attId = setInterval(refreshAttentionMap, 30_000)
    return () => clearInterval(attId)
  }, [refreshAttentionMap])

  useEffect(() => {
    const handler = (e) => {
      const { leadId } = e.detail ?? {}
      if (!leadId) return
      setAttentionMap(prev => ({ ...prev, [leadId]: { ...(prev[leadId] ?? {}), unread_messages: 0 } }))
    }
    window.addEventListener('lead-messages-viewed', handler)
    return () => window.removeEventListener('lead-messages-viewed', handler)
  }, [])

  const roleTemplate = useAuthStore.getState().getRoleTemplate()
  const isAffiliate  = roleTemplate === 'affiliate_partner'
  const isManager    = ['owner', 'admin', 'ops_manager'].includes(roleTemplate)

  const [draggedId,  setDraggedId]  = useState(null)
  const [dragTarget, setDragTarget] = useState(null)
  const [movingId,   setMovingId]   = useState(null)
  const [moveError,  setMoveError]  = useState(null)

  // ATTRIB-1: info message shown when attribution review is triggered from kanban
  const [attributionInfo, setAttributionInfo] = useState(null)

  const [showCreate,   setShowCreate]   = useState(false)
  const [showImport,   setShowImport]   = useState(false)
  const [markLostCtx,  setMarkLostCtx]  = useState(null)
  const [dealValueCtx, setDealValueCtx] = useState(null)

  const [filterScore,  setFilterScore]  = useState('')
  const [filterSource, setFilterSource] = useState('')
  const [filterSearch, setFilterSearch] = useState('')

  // PWA-1: default to 'list' on mobile
  const [viewMode,       setViewMode]       = useState(isMobile ? 'list' : 'kanban')
  const [listMounted,    setListMounted]    = useState(isMobile)
  const [nurtureMounted, setNurtureMounted] = useState(false)
  const [bookingsMounted, setBookingsMounted] = useState(false)   // BOOKINGS-VIEW-1
  const [newBookings, setNewBookings] = useState(0)               // BOOKINGS-BADGE-1

  // Keep viewMode in sync when screen rotates between mobile/desktop
  useEffect(() => {
    if (isMobile && viewMode === 'kanban') {
      setViewMode('list')
      setListMounted(true)
    }
  }, [isMobile])

  // BOOKINGS-BADGE-1: count of bookings made since this user last opened Upcoming Bookings
  useEffect(() => {
    if (viewMode === 'bookings') { setNewBookings(0); return undefined }
    let alive = true
    const poll = () => getNewBookingsCount().then((r) => { if (alive) setNewBookings(r?.count || 0) }).catch(() => {})
    poll()
    const t = setInterval(poll, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [viewMode])

  const handleViewToggle = useCallback((mode) => {
    setViewMode(mode)
    if (mode === 'list')    setListMounted(true)
    if (mode === 'nurture') setNurtureMounted(true)
    if (mode === 'bookings') {
      setBookingsMounted(true); setNewBookings(0)
      markBookingsSeen().catch(() => {})
    }
  }, [])

  // ── KANBAN-SCALE-1: per-stage column state ───────────────────────────────
  // columns[stageKey] = { cards: Lead[], total: number, page: number, loading: bool, error: string|null }
  const [columns, setColumns] = useState({})
  const columnsRef = useRef(columns)
  columnsRef.current = columns

  const fetchColumn = useCallback(async (stageKey, mode = 'initial') => {
    setColumns(prev => ({
      ...prev,
      [stageKey]: { ...(prev[stageKey] ?? { cards: [], total: 0, page: 1 }), loading: true, error: null },
    }))
    try {
      const params = { stage: stageKey, page: 1, page_size: KANBAN_PAGE_SIZE }
      if (filterScore)  params.score  = filterScore
      if (filterSource) params.source = filterSource
      if (filterSearch) params.search = filterSearch

      if (mode === 'loadMore') {
        const current = columnsRef.current[stageKey] ?? { cards: [], total: 0, page: 1 }
        params.page = current.page + 1
        const res = await listLeads(params)
        if (res.success) {
          setColumns(prev => {
            const prevCol = prev[stageKey] ?? { cards: [], total: 0, page: 1 }
            const existingIds = new Set(prevCol.cards.map(c => c.id))
            const fresh = (res.data?.items ?? []).filter(l => !existingIds.has(l.id))
            return { ...prev, [stageKey]: { cards: [...prevCol.cards, ...fresh], total: res.data?.total ?? prevCol.total, page: params.page, loading: false, error: null } }
          })
        } else {
          setColumns(prev => ({ ...prev, [stageKey]: { ...prev[stageKey], loading: false, error: res.error ?? 'Failed to load leads' } }))
        }
        return
      }

      // 'initial' and 'refreshMerge' both fetch page 1
      const res = await listLeads(params)
      if (!res.success) {
        setColumns(prev => ({ ...prev, [stageKey]: { ...(prev[stageKey] ?? { cards: [], total: 0, page: 1 }), loading: false, error: res.error ?? 'Failed to load leads' } }))
        return
      }
      const fetchedItems = res.data?.items ?? []
      const fetchedTotal = res.data?.total ?? 0

      if (mode === 'initial') {
        setColumns(prev => ({ ...prev, [stageKey]: { cards: fetchedItems, total: fetchedTotal, page: 1, loading: false, error: null } }))
        return
      }

      // refreshMerge: prepend genuinely new leads, update existing in place, never remove
      setColumns(prev => {
        const prevCol = prev[stageKey] ?? { cards: [], total: 0, page: 1 }
        const byId = new Map(prevCol.cards.map(c => [c.id, c]))
        const newOnes = []
        fetchedItems.forEach(l => {
          if (byId.has(l.id)) byId.set(l.id, { ...byId.get(l.id), ...l })
          else newOnes.push(l)
        })
        const merged = [...newOnes, ...prevCol.cards.map(c => byId.get(c.id) ?? c)]
        return { ...prev, [stageKey]: { cards: merged, total: fetchedTotal, page: prevCol.page, loading: false, error: null } }
      })
    } catch (err) {
      setColumns(prev => ({ ...prev, [stageKey]: { ...(prev[stageKey] ?? { cards: [], total: 0, page: 1 }), loading: false, error: err?.response?.data?.error ?? 'Failed to load leads' } }))
    }
  }, [filterScore, filterSource, filterSearch])

  const removeFromColumn = useCallback((stageKey, id) => {
    setColumns(prev => {
      const prevCol = prev[stageKey]
      if (!prevCol) return prev
      return { ...prev, [stageKey]: { ...prevCol, cards: prevCol.cards.filter(c => c.id !== id), total: Math.max(0, prevCol.total - 1) } }
    })
  }, [])

  const completeMove = useCallback((fromStage, toStage, id) => {
    if (fromStage) removeFromColumn(fromStage, id)
    fetchColumn(toStage, 'refreshMerge')
  }, [removeFromColumn, fetchColumn])

  const refreshAllColumns = useCallback(() => {
    pipelineStages.forEach(s => fetchColumn(s.key, 'refreshMerge'))
  }, [pipelineStages, fetchColumn])

  // Initial load — fetch every visible stage once pipelineStages is known.
  // Re-runs only if the actual set of stage keys changes (not on every reference change).
  const stageKeysSignature = pipelineStages.map(s => s.key).join(',')
  useEffect(() => {
    if (isMobile) return // Kanban isn't rendered on mobile — don't fetch it
    pipelineStages.forEach(s => {
      if (!columnsRef.current[s.key]) fetchColumn(s.key, 'initial')
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageKeysSignature, isMobile])

  // Filter changes — every column resets to page 1 and refetches fresh.
  // DB-INDEX-1: skip the first run (mount): the initial-load effect above already fetches every column,
  // so running both made each stage load twice on opening the app.
  const filtersMountedRef = useRef(false)
  useEffect(() => {
    if (!filtersMountedRef.current) { filtersMountedRef.current = true; return }
    if (isMobile) return
    pipelineStages.forEach(s => fetchColumn(s.key, 'initial'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterScore, filterSource, filterSearch])

  // 60s auto-refresh per column — merge-by-id (see fetchColumn 'refreshMerge')
  useEffect(() => {
    if (isMobile) return
    const id = setInterval(() => {
      pipelineStages.forEach(s => fetchColumn(s.key, 'refreshMerge'))
    }, 60_000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageKeysSignature, isMobile])

  // Flat lookup across whatever's currently loaded in any column — replaces the
  // old single master `leads` array for modal/badge lookups.
  const findLoadedLead = useCallback((id) => {
    for (const col of Object.values(columnsRef.current)) {
      const found = col.cards?.find(c => c.id === id)
      if (found) return found
    }
    return null
  }, [])

  const totalLeads = useMemo(() => Object.values(columns).reduce((sum, c) => sum + (c?.total ?? 0), 0), [columns])
  const shownLeads  = useMemo(() => Object.values(columns).reduce((sum, c) => sum + (c?.cards?.length ?? 0), 0), [columns])
  const anyColumnLoading = useMemo(() => Object.values(columns).some(c => c?.loading && (c?.cards?.length ?? 0) === 0), [columns])
  const firstColumnError = useMemo(() => Object.values(columns).find(c => c?.error)?.error ?? null, [columns])

  const pendingDemosTotal = useMemo(() =>
    Object.values(attentionMap).reduce((sum, a) => sum + (a.pending_demos || 0), 0), [attentionMap])

  const meetingStage = pipelineStages.find(s => s.key === 'meeting_done')
  const meetingLabel = meetingStage?.label || 'Demo'
  const demoEnabled  = !!meetingStage

  const onDragStart = useCallback((e, leadId) => {
    if (isAffiliate) return
    setDraggedId(leadId); setMoveError(null)
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', leadId)
  }, [isAffiliate])
  const onDragOver = useCallback((e, stageKey) => {
    if (isAffiliate) return
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragTarget(stageKey)
  }, [isAffiliate])
  const onDragLeave = useCallback(() => setDragTarget(null), [])
  const onDrop = useCallback(async (e, targetStage) => {
    e.preventDefault(); setDragTarget(null)
    if (isAffiliate) return
    const id = e.dataTransfer.getData('text/plain') || draggedId
    setDraggedId(null)
    if (!id || movingId) return
    const lead = findLoadedLead(id)
    if (!lead || lead.stage === targetStage) return
    if (targetStage === 'converted') { setDealValueCtx({ id, leadName: lead.full_name, fromStage: lead.stage }); return }
    if (targetStage === 'lost' || targetStage === 'not_ready') { setMarkLostCtx({ id, defaultReason: targetStage === 'not_ready' ? 'not_ready' : '', fromStage: lead.stage, targetStage }); return }
    setMovingId(id)
    try {
      const res = await moveStage(id, targetStage)
      if (!res.success) setMoveError(res.error ?? 'Stage move failed')
      else completeMove(lead.stage, targetStage, id)
    } catch (err) {
      setMoveError(err?.response?.data?.error ?? 'Stage move failed')
    } finally { setMovingId(null) }
  }, [draggedId, movingId, findLoadedLead, isAffiliate, completeMove])
  const onDragEnd = useCallback(() => { setDraggedId(null); setDragTarget(null) }, [])

  const handleDealValueConfirm = useCallback(async (dealValue) => {
    if (!dealValueCtx) return
    const { id, leadName, fromStage } = dealValueCtx
    setDealValueCtx(null); setMovingId(id)
    try {
      const res = await convertLead(id)
      if (!res.success) {
        setMoveError(res.error ?? 'Conversion failed')
      } else {
        const data = res.data?.lead ?? res.data

        // ATTRIB-1: backend returned pending_attribution — review needed before conversion finalises.
        // Stage may not have actually changed yet, so refresh-merge the source column rather than
        // optimistically removing the card.
        if (data?._attribution_status === 'pending_attribution') {
          if (dealValue != null) {
            await updateLead(id, { deal_value: dealValue }).catch(() => {})
          }
          fetchColumn(fromStage, 'refreshMerge')
          setAttributionInfo({
            leadName,
            leadId: id,
            message: `Attribution review needed for ${leadName}. Open the lead to confirm which rep gets credit.`,
          })
          return
        }

        // Normal single-window conversion
        if (dealValue != null) await updateLead(id, { deal_value: dealValue }).catch(() => {})
        completeMove(fromStage, 'converted', id)
      }
    } catch (err) {
      setMoveError(err?.response?.data?.error ?? 'Conversion failed')
    } finally { setMovingId(null) }
  }, [dealValueCtx, completeMove, fetchColumn])
  const handleDealValueSkip = useCallback(() => handleDealValueConfirm(null), [handleDealValueConfirm])

  return (
    <div style={{ padding: isMobile ? '16px' : '28px', minHeight: 'calc(100vh - 60px)' }}>

      {/* ── Page header ──────────────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
        <div style={{ width: isMobile ? 36 : 44, height: isMobile ? 36 : 44, background: ds.teal, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: ds.fontSyne, fontWeight: 800, fontSize: isMobile ? 13 : 15, color: 'white' }}>01</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: isMobile ? 18 : 22, color: ds.dark, margin: 0 }}>Lead Center</h1>
          <p style={{ fontSize: 12, color: ds.gray, margin: 0 }}>{(!isMobile && anyColumnLoading) ? 'Loading…' : (isMobile ? '' : `${totalLeads} leads · ${shownLeads} shown`)}</p>
        </div>

        {/* Action buttons */}
        {!isMobile && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'flex', border: `1.5px solid ${ds.teal}`, borderRadius: ds.radius.md, overflow: 'hidden' }}>
              <button onClick={() => handleViewToggle('kanban')} style={{ padding: '7px 14px', border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, fontFamily: ds.fontSyne, background: viewMode === 'kanban' ? ds.teal : 'white', color: viewMode === 'kanban' ? 'white' : ds.teal, transition: 'all 0.15s' }}>⊞ Kanban</button>
              <button onClick={() => handleViewToggle('list')}   style={{ padding: '7px 14px', border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, fontFamily: ds.fontSyne, background: viewMode === 'list' ? ds.teal : 'white', color: viewMode === 'list' ? 'white' : ds.teal, borderLeft: `1.5px solid ${ds.teal}`, transition: 'all 0.15s' }}><span style={{display:'inline-flex',alignItems:'center',gap:6}}><List size={14} />List</span></button>
            </div>
            {isManager && onOpenDemoQueue && demoEnabled && (
              <button onClick={onOpenDemoQueue} style={{ ...secondaryBtn, position: 'relative' }}>
                {meetingLabel} Queue
                {pendingDemosTotal > 0 && <span style={{ position: 'absolute', top: -7, right: -7, background: '#E53E3E', color: 'white', borderRadius: '50%', width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700 }}>{pendingDemosTotal > 9 ? '9+' : pendingDemosTotal}</span>}
              </button>
            )}
            {isManager && (
              <button onClick={() => handleViewToggle(viewMode === 'nurture' ? 'kanban' : 'nurture')} style={{ ...secondaryBtn, background: viewMode === 'nurture' ? ds.teal : 'white', color: viewMode === 'nurture' ? 'white' : ds.teal }}><span style={{display:'inline-flex',alignItems:'center',gap:6}}><Leaf size={14} />Nurture Queue</span></button>
            )}
            <button onClick={() => handleViewToggle(viewMode === 'bookings' ? 'kanban' : 'bookings')} style={{ ...secondaryBtn, position: 'relative', background: viewMode === 'bookings' ? ds.teal : 'white', color: viewMode === 'bookings' ? 'white' : ds.teal }}><span style={{display:'inline-flex',alignItems:'center',gap:6}}>📅 Upcoming Bookings</span>{newBookings > 0 && <span style={{ position: 'absolute', top: -7, right: -7, background: '#E53E3E', color: 'white', borderRadius: '50%', minWidth: 18, height: 18, padding: '0 3px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700 }}>{newBookings > 9 ? '9+' : newBookings}</span>}</button>
            {!isAffiliate && (
              <>
                <button onClick={() => setShowImport(true)} style={secondaryBtn}><span style={{display:'inline-flex',alignItems:'center',gap:6}}><Upload size={14} />Import CSV</span></button>
                <button onClick={() => setShowCreate(true)} style={primaryBtn}><span style={{display:'inline-flex',alignItems:'center',gap:6}}><Plus size={14} />New Lead</span></button>
              </>
            )}
          </div>
        )}

        {/* Mobile: compact actions row */}
        {isMobile && !isAffiliate && (
          <div style={{ display: 'flex', gap: 8, width: '100%', marginTop: 4 }}>
            <button onClick={() => setShowCreate(true)} style={{ ...primaryBtn, flex: 1, justifyContent: 'center', fontSize: 13, padding: '10px 12px', minHeight: 44 }}><span style={{display:'inline-flex',alignItems:'center',gap:6}}><Plus size={14} />New Lead</span></button>
            {isManager && onOpenDemoQueue && demoEnabled && (
              <button onClick={onOpenDemoQueue} style={{ ...secondaryBtn, position: 'relative', minHeight: 44, padding: '10px 12px', fontSize: 12 }}>
                {meetingLabel}
                {pendingDemosTotal > 0 && <span style={{ position: 'absolute', top: -7, right: -7, background: '#E53E3E', color: 'white', borderRadius: '50%', width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700 }}>{pendingDemosTotal > 9 ? '9+' : pendingDemosTotal}</span>}
              </button>
            )}
            <button onClick={() => handleViewToggle(viewMode === 'bookings' ? 'list' : 'bookings')} style={{ ...secondaryBtn, position: 'relative', minHeight: 44, padding: '10px 12px', fontSize: 12, background: viewMode === 'bookings' ? ds.teal : 'white', color: viewMode === 'bookings' ? 'white' : ds.teal }}>📅 Bookings{newBookings > 0 && <span style={{ position: 'absolute', top: -7, right: -7, background: '#E53E3E', color: 'white', borderRadius: '50%', minWidth: 18, height: 18, padding: '0 3px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700 }}>{newBookings > 9 ? '9+' : newBookings}</span>}</button>
          </div>
        )}
      </div>

      {/* ── Shared filter bar ────────────────────────────────────── */}
      {viewMode !== 'nurture' && viewMode !== 'bookings' && (
        <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text" placeholder="Search name, business, email…"
            value={filterSearch} onChange={e => setFilterSearch(e.target.value)}
            style={{ border: `1.5px solid ${ds.border}`, borderRadius: 999, padding: '0 18px', minHeight: 44, fontSize: 15, color: ds.dark, fontFamily: ds.fontDm, background: 'white', outline: 'none', width: isMobile ? '100%' : 240, minHeight: 40 }}
          />
          {!isMobile && (
            <>
              <select value={filterScore}  onChange={e => setFilterScore(e.target.value)}  style={filterSelect}>
                <option value="">All Scores</option>
                <option value="hot">Hot</option>
                <option value="warm">Warm</option>
                <option value="cold">Cold</option>
                <option value="unscored">— Unscored</option>
              </select>
              <select value={filterSource} onChange={e => setFilterSource(e.target.value)} style={filterSelect}>
                <option value="">All Sources</option>
                <option value="facebook_ad">Facebook Ad</option>
                <option value="instagram_ad">Instagram Ad</option>
                <option value="landing_page">Landing Page</option>
                <option value="whatsapp_inbound">WhatsApp Inbound</option>
                <option value="manual_phone">Manual (Phone)</option>
                <option value="manual_referral">Manual (Referral)</option>
                <option value="import">Import</option>
              </select>
            </>
          )}
          {(filterSearch || filterScore || filterSource) && (
            <button onClick={() => { setFilterSearch(''); setFilterScore(''); setFilterSource('') }} style={{ fontSize: 12, color: ds.gray, background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px' }}><span style={{display:'inline-flex',alignItems:'center',gap:4}}><X size={12} />Clear filters</span></button>
          )}
        </div>
      )}

      {/* ── Errors ───────────────────────────────────────────────── */}
      {firstColumnError && <div style={{ background: '#FFE8E8', border: `1px solid #FFCCCC`, borderRadius: ds.radius.md, padding: '10px 14px', fontSize: 13, color: ds.red, marginBottom: 16 }}>{firstColumnError}</div>}
      {moveError && <div style={{ background: '#FFF9E0', border: `1px solid #FFE066`, borderRadius: ds.radius.md, padding: '10px 14px', fontSize: 13, color: '#8B6800', marginBottom: 16, display: 'flex', justifyContent: 'space-between' }}><span>{moveError}</span><button onClick={() => setMoveError(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: ds.gray, display:'flex', alignItems:'center' }}><X size={14} /></button></div>}

      {/* ATTRIB-1: attribution info banner */}
      {attributionInfo && (
        <div style={{ background: '#FFF9E0', border: '1.5px solid #F59E0B', borderRadius: ds.radius.md, padding: '10px 14px', fontSize: 13, color: '#92400E', marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={{display:'inline-flex',alignItems:'center',gap:6}}><Clock size={13} />{attributionInfo.message}</span>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              onClick={() => { setAttributionInfo(null); onOpenLead(attributionInfo.leadId) }}
              style={{ background: '#F59E0B', color: 'white', border: 'none', borderRadius: ds.radius.sm, padding: '5px 12px', fontSize: 12, fontWeight: 700, fontFamily: ds.fontSyne, cursor: 'pointer' }}>
              Open Lead
            </button>
            <button onClick={() => setAttributionInfo(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: ds.gray, display:'flex', alignItems:'center' }}><X size={14} /></button>
          </div>
        </div>
      )}

      {/* ── Kanban (desktop only) ─────────────────────────────────── */}
      {!isMobile && (
        <div style={{ display: viewMode === 'kanban' ? 'flex' : 'none', gap: 12, overflowX: 'auto', paddingBottom: 16 }}>
          {pipelineStages.map(stage => {
            const col           = columns[stage.key] ?? { cards: [], total: 0, page: 1, loading: false, error: null }
            const isDropTarget  = !isAffiliate && dragTarget === stage.key && draggedId
            const hasMore       = col.cards.length < col.total
            return (
              <div key={stage.key} onDragOver={e => onDragOver(e, stage.key)} onDragLeave={onDragLeave} onDrop={e => onDrop(e, stage.key)} style={{ minWidth: 220, maxWidth: 220, flexShrink: 0, background: isDropTarget ? ds.mint : ds.light, border: `2px dashed ${isDropTarget ? ds.teal : 'transparent'}`, borderRadius: ds.radius.lg, padding: 14, transition: 'all 0.15s' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: stage.dot, flexShrink: 0 }} />
                  <span style={{ fontFamily: ds.fontSyne, fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.8px', color: ds.gray, flex: 1 }}>{stage.label}</span>
                  <span style={{ background: ds.teal, color: 'white', width: 18, height: 18, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700 }}>{col.total}</span>
                </div>
                {col.error && <p style={{ fontSize: 11, color: ds.red, marginBottom: 8 }}>{col.error}</p>}
                {col.loading && col.cards.length === 0 && <LoadingCard />}
                {col.cards.map(lead => (
                  <KanbanCard key={lead.id} lead={lead} onOpen={() => onOpenLead(lead.id)} onDragStart={e => onDragStart(e, lead.id)} onDragEnd={onDragEnd} isMoving={movingId === lead.id} canDrag={!isAffiliate} attention={attentionMap[lead.id] ?? null} demoEnabled={demoEnabled} />
                ))}
                {!col.loading && col.cards.length === 0 && (
                  <div style={{ border: `1px dashed ${ds.border}`, borderRadius: ds.radius.md, padding: '20px 10px', textAlign: 'center', fontSize: 12, color: ds.border }}>
                    {isAffiliate ? 'No leads' : 'Drop here'}
                  </div>
                )}
                {hasMore && !col.loading && (
                  <button onClick={() => fetchColumn(stage.key, 'loadMore')} style={loadMoreBtn}>
                    Load {Math.min(KANBAN_PAGE_SIZE, col.total - col.cards.length)} more
                  </button>
                )}
                {hasMore && col.loading && col.cards.length > 0 && (
                  <p style={{ textAlign: 'center', fontSize: 11, color: ds.gray, padding: '8px 0' }}>Loading…</p>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* ── List view ─────────────────────────────────────────────── */}
      {(listMounted || isMobile) && (
        <div style={{ display: viewMode === 'list' ? 'block' : ((isMobile && viewMode !== 'bookings' && viewMode !== 'nurture') ? 'block' : 'none') }}>
          <LeadListView filterScore={filterScore} filterSource={filterSource} filterSearch={filterSearch} onOpenLead={onOpenLead} pipelineStages={pipelineStages} isMobile={isMobile} attentionMap={attentionMap} demoEnabled={demoEnabled} />
        </div>
      )}

      {/* ── Nurture Queue ─────────────────────────────────────────── */}
      {nurtureMounted && (
        <div style={{ display: viewMode === 'nurture' ? 'block' : 'none' }}>
          <NurtureQueue onOpenLead={onOpenLead} />
        </div>
      )}

      {/* ── Upcoming bookings (BOOKINGS-VIEW-1) ─────────────────── */}
      {bookingsMounted && (
        <div style={{ display: viewMode === 'bookings' ? 'block' : 'none' }}>
          <UpcomingBookings onOpenLead={onOpenLead} />
        </div>
      )}

      {/* ── Modals ───────────────────────────────────────────────── */}
      {showCreate && <LeadCreateModal onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); fetchColumn('new', 'refreshMerge') }} />}
      {showImport && <LeadImportModal onClose={() => setShowImport(false)} onImported={() => { setShowImport(false); refreshAllColumns() }} />}
      {dealValueCtx && <DealValueModal leadName={dealValueCtx.leadName} onConfirm={handleDealValueConfirm} onSkip={handleDealValueSkip} loading={movingId === dealValueCtx?.id} />}
      {markLostCtx  && <MarkLostModal leadId={markLostCtx.id} leadName={findLoadedLead(markLostCtx.id)?.full_name} defaultReason={markLostCtx.defaultReason} onClose={() => setMarkLostCtx(null)} onMarked={() => { setMarkLostCtx(null); completeMove(markLostCtx.fromStage, markLostCtx.targetStage, markLostCtx.id) }} />}
    </div>
  )
}

// ── Kanban card ───────────────────────────────────────────────────────────────

function KanbanCard({ lead, onOpen, onDragStart, onDragEnd, isMoving, canDrag, attention, demoEnabled }) {
  const scoreStyle = SCORE_STYLE[lead.score] ?? SCORE_STYLE.unscored
  const badges = []
  if (attention) {
    if ((attention.unread_messages ?? 0) > 0) badges.push({ key: 'msg', label: attention.unread_messages, icon: 'msg', bg: '#E53E3E', color: 'white', title: `${attention.unread_messages} unread` })
    if (demoEnabled && (attention.pending_demos ?? 0) > 0) badges.push({ key: 'demo', label: null, icon: 'demo', bg: '#D97706', color: 'white', title: 'Visit awaiting confirmation' })
    if ((attention.open_tickets ?? 0) > 0) badges.push({ key: 'ticket', label: attention.open_tickets, icon: 'ticket', bg: '#ED8936', color: 'white', title: `${attention.open_tickets} open tickets` })
  }
  return (
    <div draggable={canDrag} onDragStart={canDrag ? onDragStart : undefined} onDragEnd={canDrag ? onDragEnd : undefined} onClick={onOpen}
      style={{ background: 'white', border: `1px solid ${badges.length > 0 ? '#FED7AA' : ds.border}`, borderRadius: ds.radius.md, padding: 12, marginBottom: 9, cursor: isMoving ? 'wait' : (canDrag ? 'grab' : 'pointer'), opacity: isMoving ? 0.4 : 1, boxShadow: ds.cardShadow, transition: 'all 0.15s', userSelect: 'none' }}
      onMouseEnter={e => { e.currentTarget.style.boxShadow = ds.hoverShadow; e.currentTarget.style.borderColor = ds.teal }}
      onMouseLeave={e => { e.currentTarget.style.boxShadow = ds.cardShadow; e.currentTarget.style.borderColor = badges.length > 0 ? '#FED7AA' : ds.border }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 4, marginBottom: badges.length > 0 ? 5 : 3 }}>
        <p style={{ fontWeight: 600, fontSize: 12.5, color: ds.dark, margin: 0, lineHeight: 1.4, flex: 1 }}>{lead.full_name}</p>
        {badges.length > 0 && (
          <div style={{ display: 'flex', gap: 3, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {badges.map(b => (
              <span key={b.key} title={b.title} style={{ background: b.bg, color: b.color, borderRadius: 20, padding: '1px 6px', fontSize: 10, fontWeight: 700, flexShrink: 0, lineHeight: '16px', cursor: 'default', display:'inline-flex', alignItems:'center', gap:3 }}>
                {b.icon === 'msg' && <MessageSquare size={9} strokeWidth={2.5} />}
                {b.icon === 'demo' && <Calendar size={9} strokeWidth={2.5} />}
                {b.icon === 'ticket' && <Ticket size={9} strokeWidth={2.5} />}
                {b.label != null && b.label}
              </span>
            ))}
          </div>
        )}
      </div>
      {lead.business_name && <p style={{ color: ds.gray, fontSize: 11.5, margin: '0 0 7px' }}>{lead.business_name}</p>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
        <span style={{ background: scoreStyle.bg, color: scoreStyle.color, padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 700, fontFamily: ds.fontSyne }}>{scoreStyle.label}</span>
        {lead.source && <span style={{ background: ds.mint, color: ds.tealDark, padding: '2px 7px', borderRadius: 10, fontSize: 10, fontWeight: 600 }}>{SOURCE_SHORT[lead.source] ?? lead.source}</span>}
        {lead.deal_value != null && <span style={{ background: '#f0fdf4', color: '#16a34a', padding: '2px 7px', borderRadius: 10, fontSize: 10, fontWeight: 700, display:'inline-flex', alignItems:'center', gap:3 }}><DollarSign size={9} strokeWidth={2.5} />{Number(lead.deal_value) >= 1000 ? `₦${(Number(lead.deal_value) / 1000).toFixed(0)}K` : `₦${Number(lead.deal_value).toLocaleString()}`}</span>}
        {lead.pending_attribution && <span title='Attribution pending' style={{ background: '#FFF9E0', color: '#92400E', padding: '2px 7px', borderRadius: 10, fontSize: 10, fontWeight: 700, display:'inline-flex', alignItems:'center' }}><Clock size={9} strokeWidth={2.5} /></span>}
      </div>
    </div>
  )
}

function LoadingCard() {
  return (
    <div style={{ background: 'white', border: `1px solid ${ds.border}`, borderRadius: ds.radius.md, padding: 12, marginBottom: 9 }}>
      <div style={{ height: 12, background: ds.border, borderRadius: 4, width: '70%', marginBottom: 6 }} />
      <div style={{ height: 10, background: ds.border, borderRadius: 4, width: '45%' }} />
    </div>
  )
}

const primaryBtn    = { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '0 20px', minHeight: 44, borderRadius: 999, border: 'none', background: ds.teal, color: 'white', fontSize: 14.5, fontWeight: 600, fontFamily: ds.fontSyne, cursor: 'pointer', transition: 'all 0.15s' }
const secondaryBtn  = { ...primaryBtn, background: 'white', color: ds.teal, border: `1.5px solid ${ds.teal}` }
const filterSelect  = { border: `1.5px solid ${ds.border}`, borderRadius: 999, padding: '0 16px', minHeight: 44, fontSize: 14.5, color: ds.dark, fontFamily: ds.fontDm, background: 'white', outline: 'none', cursor: 'pointer' }
const loadMoreBtn   = { width: '100%', marginTop: 6, padding: '8px 0', borderRadius: ds.radius.md, border: `1.5px dashed ${ds.border}`, background: 'white', color: ds.teal, fontSize: 12, fontWeight: 600, fontFamily: ds.fontSyne, cursor: 'pointer' }
