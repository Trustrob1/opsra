/**
 * frontend/src/modules/admin/RoleBuilder.jsx
 * Role Builder — Phase 8B
 *
 * Displays all org roles as expandable cards.
 * Each card shows: name, template badge, expand button for permissions + overrides.
 *
 * Owner role: locked — only name is editable; permissions + template cannot be changed.
 * All other roles: name + permissions editable via modal.
 *
 * Permissions: displayed as toggles for a standard set of permission keys.
 * User Overrides: per-role panel to list, add, and remove individual overrides.
 *   Requires users in that role — loaded lazily when panel opens.
 */
import Loading from '../../components/Loading'
import { useState, useEffect, useCallback } from 'react'
import { ds } from '../../utils/ds'
import * as adminSvc from '../../services/admin.service'

// Standard permission keys displayed in the permissions editor.
// Only keys defined here appear as toggles — backend stores arbitrary jsonb.
const PERMISSION_KEYS = [
  { key: 'is_admin',               label: 'Full Admin Access',          group: 'Admin' },
  { key: 'manage_users',           label: 'Manage Users',               group: 'Admin' },
  { key: 'manage_roles',           label: 'Manage Roles',               group: 'Admin' },
  { key: 'manage_routing_rules',   label: 'Manage Routing Rules',       group: 'Admin' },
  { key: 'manage_integrations',    label: 'Manage Integrations',        group: 'Admin' },
  { key: 'force_logout_users',     label: 'Force Logout Users',         group: 'Admin' },
  { key: 'view_revenue',           label: 'View Revenue & MRR',         group: 'Operations' },
  { key: 'view_all_deliveries',    label: 'See All Deliveries & Held Stock', group: 'Operations' },   // SCOPE-1
  { key: 'manage_tasks',           label: 'Manage All Tasks (Team)',     group: 'Tasks' },
]

// ACCOUNTS-1: what someone does in the hotel, and in Accounts. Ticked per role (not per person).
const HOTEL_KEYS = [
  { key: 'front_desk',     label: 'Front desk',             sub: 'Bookings, check-in and guest bills' },
  { key: 'pos_cashier',    label: 'Cashier',                sub: 'Takes payment at a sales point' },
  { key: 'order_taker',    label: 'Order taker',            sub: 'Takes orders, no money' },
  { key: 'kitchen',        label: 'Kitchen',                sub: 'Sees and cooks tickets' },
  { key: 'housekeeping',   label: 'Housekeeping',           sub: 'Rooms and cleaning' },
  { key: 'guest_services', label: 'Guest services',         sub: 'Laundry, taxi and other guest requests' },
  { key: 'hk_supervisor',  label: 'Housekeeping supervisor', sub: 'Checks rooms and marks them clean' },
  { key: 'storekeeper',    label: 'Storekeeper',            sub: 'Stock and supplies' },
]
const HR_KEYS = [
  { key: 'hr_manage', label: 'Manage HR', sub: 'Staff records, departments, leaving and suspensions' },
]
const ACCOUNT_KEYS = [
  { key: 'expenses_record',   label: 'Record expenses',         sub: 'Sees only their own' },
  { key: 'expenses_view_all', label: 'See all expenses',        sub: '' },
  { key: 'expenses_approve',  label: 'Approve expenses',        sub: 'Never their own' },
  { key: 'expenses_settings', label: 'Change account settings', sub: '' },
  { key: 'cash_handle',       label: 'Handle petty cash and bank deposits', sub: 'Top up, count, record deposits' },
  { key: 'bills_record',      label: 'Record supplier bills',   sub: '' },
  { key: 'bills_pay',         label: 'Pay supplier bills',      sub: 'Record that a bill was paid' },
]
const isHotel = () => { try { return window.localStorage.getItem('opsra_vertical') === 'hospitality' } catch { return false } }

// MENU-1: one ready-made role per hotel job. Each role ticks only its own job.
const HOTEL_ROLES = [
  { name: 'Front desk', template: 'customer_success', jobs: ['front_desk'] },
  { name: 'Cashier', template: 'support_agent', jobs: ['pos_cashier'] },
  { name: 'Waiter', template: 'support_agent', jobs: ['order_taker'] },
  { name: 'Kitchen', template: 'support_agent', jobs: ['kitchen'] },
  { name: 'Guest services', template: 'support_agent', jobs: ['guest_services'] },
  { name: 'Cleaner', template: 'support_agent', jobs: ['housekeeping'] },
  { name: 'Housekeeping supervisor', template: 'support_agent', jobs: ['hk_supervisor', 'housekeeping'] },
  { name: 'Storekeeper', template: 'support_agent', jobs: ['storekeeper'] },
]
// A job is missing when no role has exactly that name and no role already ticks it as its main job.
const missingHotelRoles = (roles) => HOTEL_ROLES.filter((h) => !roles.some((r) => r.template !== 'owner'
  && (String(r.name).trim().toLowerCase() === h.name.toLowerCase() || r.permissions?.[h.jobs[0]] === true)))

function TickGroup({ title, keys, perms, onToggle }) {
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: '#5B6270', textTransform: 'uppercase', letterSpacing: '0.7px', marginBottom: 10 }}>{title}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10 }}>
        {keys.map(k => (
          <label key={k.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13.5, fontWeight: 600, color: '#1B1F28', cursor: 'pointer' }}>
            <input type="checkbox" checked={!!perms[k.key]} onChange={() => onToggle(k.key)} style={{ marginTop: 2 }} />
            <span>{k.label}{k.sub && <span style={{ display: 'block', fontSize: 12, fontWeight: 400, color: '#5B6270' }}>{k.sub}</span>}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

const VALID_TEMPLATES = [
  'owner', 'ops_manager', 'sales_agent',
  'customer_success', 'support_agent', 'finance', 'read_only',
  'affiliate_partner',
  'inventory_manager',   // STOCK-4: sees only Inventory
]

const OVERLAY = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
}
const MODAL = {
  background: 'white', borderRadius: 14, padding: '28px 32px',
  width: 500, maxHeight: '85vh', overflowY: 'auto',
  boxShadow: '0 24px 60px rgba(0,0,0,0.25)',
}
const LABEL = {
  display: 'block', fontSize: 11, fontWeight: 600, color: '#5B6270',
  textTransform: 'uppercase', letterSpacing: '0.7px', marginTop: 16, marginBottom: 6,
}
const INPUT = {
  width: '100%', padding: '9px 12px', border: '1px solid #D4E6EC',
  borderRadius: 8, fontSize: 13.5, fontFamily: 'inherit',
  color: '#1B1F28', background: 'white', boxSizing: 'border-box',
}
const GHOST = {
  background: 'white', border: '1px solid #CBD5E1', borderRadius: 6,
  padding: '5px 10px', fontSize: 12, fontWeight: 500, color: '#5B6270',
  cursor: 'pointer', fontFamily: 'inherit',
}
const TMPL_COLOR = {
  owner: { bg: '#FEF3C7', color: '#92400E' },
  ops_manager: { bg: '#DBEAFE', color: '#1E40AF' },
  sales_agent: { bg: '#DCFCE7', color: '#166534' },
  customer_success: { bg: '#E0E7FF', color: '#3730A3' },
  support_agent: { bg: '#FCE7F3', color: '#9D174D' },
  finance: { bg: '#D1FAE5', color: '#065F46' },
  read_only: { bg: '#F1F5F9', color: '#475569' },
  inventory_manager: { bg: '#FFEDD5', color: '#9A3412' },
}

export default function RoleBuilder() {
  const [roles, setRoles]           = useState([])
  const [loading, setLoading]       = useState(true)
  const [error, setError]           = useState(null)
  const [showCreate, setShowCreate] = useState(false)
  const [editingRole, setEditingRole] = useState(null)
  const [expandedId, setExpandedId] = useState(null)   // role id with open overrides panel

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setRoles((await adminSvc.listRoles()) ?? [])
    } catch {
      setError('Failed to load roles.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const [adding, setAdding] = useState(false)
  const missing = isHotel() ? missingHotelRoles(roles) : []
  const addHotelRoles = async () => {
    if (!window.confirm(`Add these roles?\n\n${missing.map((m) => m.name).join('\n')}\n\nThen give each staff member their role under Users.`)) return
    setAdding(true)
    let failed = ''
    for (const m of missing) {
      try {
        await adminSvc.createRole({ name: m.name, template: m.template, permissions: Object.fromEntries(m.jobs.map((j) => [j, true])) })
      } catch (e) { failed = e?.response?.data?.detail?.message || `Could not add ${m.name}.` ; break }
    }
    setAdding(false)
    await load()
    if (failed) window.alert(failed)
  }

  if (loading) return <div style={{ padding: 32, color: '#5B6270', fontSize: 14 }}><Loading list rows={2} /></div>
  if (error)   return <div style={{ padding: 32, color: '#DC2626', fontSize: 14 }}>⚠ {error}</div>

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 22 }}>
        <div>
          <h2 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 18, color: '#1B1F28', margin: 0 }}>Roles</h2>
          <p style={{ fontSize: 13, color: '#5B6270', margin: '4px 0 0' }}>
            {roles.length} role{roles.length !== 1 ? 's' : ''} · Click a card to manage permissions and overrides
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        {missing.length > 0 && (
          <button type="button" onClick={addHotelRoles} disabled={adding} style={{ ...GHOST, padding: '9px 16px', fontSize: 13.5, fontWeight: 600, minHeight: 40 }}>
            {adding ? 'Adding…' : 'Add hotel staff roles'}
          </button>
        )}
        <button
          onClick={() => setShowCreate(true)}
          style={{ background: ds.teal, color: 'white', border: 'none', borderRadius: 8, padding: '9px 18px', fontSize: 13.5, fontWeight: 600, fontFamily: ds.fontSyne, cursor: 'pointer' }}
        >
          + New Role
        </button>
        </div>
      </div>

      {/* Role cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {roles.map(role => {
          const isOwner   = role.template === 'owner'
          const isExpanded = expandedId === role.id
          const tc        = TMPL_COLOR[role.template] ?? { bg: '#F1F5F9', color: '#475569' }

          return (
            <div key={role.id} style={{ background: 'white', borderRadius: 12, border: `1px solid ${isExpanded ? ds.teal : '#E4EEF2'}`, overflow: 'hidden', transition: 'border-color 0.15s' }}>
              {/* Card header */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 20px' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 15, color: '#1B1F28' }}>{role.name}</span>
                    {isOwner && <span style={{ fontSize: 10, background: '#FEF3C7', color: '#92400E', borderRadius: 4, padding: '2px 7px', fontWeight: 700 }}>OWNER · LOCKED</span>}
                  </div>
                  <span style={{ display: 'inline-block', marginTop: 4, fontSize: 11, fontWeight: 600, borderRadius: 5, padding: '2px 8px', background: tc.bg, color: tc.color }}>
                    {role.template}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setEditingRole(role)} style={GHOST}>✏ Edit</button>
                  <button
                    onClick={() => setExpandedId(isExpanded ? null : role.id)}
                    style={{ ...GHOST, color: isExpanded ? ds.teal : '#4a7a8a', borderColor: isExpanded ? ds.teal : '#CBD5E1' }}
                  >
                    {isExpanded ? '▲ Hide' : '▼ Overrides'}
                  </button>
                </div>
              </div>

              {/* Overrides panel */}
              {isExpanded && (
                <div style={{ borderTop: '1px solid #F0F7FA', padding: '16px 20px', background: '#FAFEFF' }}>
                  <OverridesPanel role={role} />
                </div>
              )}
            </div>
          )
        })}
        {roles.length === 0 && (
          <div style={{ padding: 32, textAlign: 'center', color: '#5B6270', fontSize: 14 }}>No roles found.</div>
        )}
      </div>

      {/* Create modal */}
      {showCreate && (
        <RoleModal
          mode="create"
          onSave={async (data) => { await adminSvc.createRole(data); setShowCreate(false); load() }}
          onClose={() => setShowCreate(false)}
        />
      )}

      {/* Edit modal */}
      {editingRole && (
        <RoleModal
          mode="edit"
          role={editingRole}
          onSave={async (data) => { await adminSvc.updateRole(editingRole.id, data); setEditingRole(null); load() }}
          onClose={() => setEditingRole(null)}
        />
      )}
    </div>
  )
}


// ── Overrides panel ───────────────────────────────────────────────────────────

function OverridesPanel({ role }) {
  const [overrides, setOverrides] = useState([])
  const [users, setUsers]         = useState([])
  const [loading, setLoading]     = useState(true)
  const [form, setForm]           = useState({ user_id: '', permission_key: PERMISSION_KEYS[0]?.key ?? '', granted: true })
  const [saving, setSaving]       = useState(false)
  const [err, setErr]             = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [ov, us] = await Promise.all([
        adminSvc.listUserOverrides(role.id),
        adminSvc.listUsers(),
      ])
      setOverrides(ov ?? [])
      // Only show users in this role
      setUsers((us ?? []).filter(u => u.role_id === role.id))
    } catch {
      // Silent — show empty state
    } finally {
      setLoading(false)
    }
  }, [role.id])

  useEffect(() => { load() }, [load])

  const handleAdd = async () => {
    if (!form.user_id) { setErr('Select a user.'); return }
    setSaving(true)
    setErr(null)
    try {
      await adminSvc.createUserOverride(role.id, form)
      setForm(f => ({ ...f, user_id: '' }))
      load()
    } catch (e) {
      setErr(e?.response?.data?.detail?.message ?? 'Failed to add override.')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (overrideId) => {
    try {
      await adminSvc.deleteUserOverride(role.id, overrideId)
      load()
    } catch { /* silent */ }
  }

  if (loading) return <p style={{ fontSize: 13, color: '#5B6270' }}><Loading list rows={2} /></p>

  return (
    <div>
      <p style={{ fontSize: 13, fontWeight: 600, color: '#5B6270', margin: '0 0 12px' }}>
        Individual Permission Overrides
        <span style={{ fontWeight: 400, color: '#5B6270', marginLeft: 8, fontSize: 12 }}>
          Grant or deny a specific permission for one user in this role
        </span>
      </p>

      {/* Existing overrides */}
      {overrides.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          {overrides.map(ov => (
            <div key={ov.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: '1px solid #F0F7FA' }}>
              <span style={{ fontSize: 13, color: '#1B1F28', flex: 1 }}>
                <strong>{ov.user?.full_name ?? ov.user_id}</strong>
                <span style={{ color: '#5B6270', margin: '0 8px' }}>·</span>
                {ov.permission_key}
              </span>
              <span style={{ fontSize: 11, fontWeight: 600, borderRadius: 5, padding: '2px 8px', background: ov.granted ? '#ECFDF5' : '#FEF2F2', color: ov.granted ? '#059669' : '#DC2626' }}>
                {ov.granted ? 'GRANTED' : 'DENIED'}
              </span>
              <button onClick={() => handleDelete(ov.id)} style={{ ...GHOST, color: '#DC2626', borderColor: '#FECACA', padding: '3px 8px' }}>✕</button>
            </div>
          ))}
        </div>
      )}
      {overrides.length === 0 && (
        <p style={{ fontSize: 13, color: '#5B6270', marginBottom: 12 }}>No overrides set.</p>
      )}

      {/* Add override form */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <select
          value={form.user_id}
          onChange={e => setForm(f => ({ ...f, user_id: e.target.value }))}
          style={{ ...INPUT, width: 'auto', minWidth: 160 }}
        >
          <option value="">— Select user —</option>
          {users.map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}
        </select>
        <select
          value={form.permission_key}
          onChange={e => setForm(f => ({ ...f, permission_key: e.target.value }))}
          style={{ ...INPUT, width: 'auto', minWidth: 180 }}
        >
          {PERMISSION_KEYS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        <select
          value={form.granted ? 'true' : 'false'}
          onChange={e => setForm(f => ({ ...f, granted: e.target.value === 'true' }))}
          style={{ ...INPUT, width: 'auto' }}
        >
          <option value="true">Grant</option>
          <option value="false">Deny</option>
        </select>
        <button
          onClick={handleAdd}
          disabled={saving}
          style={{ background: ds.teal, color: 'white', border: 'none', borderRadius: 8, padding: '9px 16px', fontSize: 13, fontWeight: 600, cursor: saving ? 'not-allowed' : 'pointer', fontFamily: ds.fontSyne }}
        >
          {saving ? 'Adding…' : '+ Add'}
        </button>
      </div>
      {err && <p style={{ color: '#DC2626', fontSize: 12, marginTop: 8 }}>⚠ {err}</p>}
      {users.length === 0 && (
        <p style={{ fontSize: 12, color: '#5B6270', marginTop: 6 }}>No users assigned to this role yet.</p>
      )}
    </div>
  )
}


// ── Role modal (create / edit) ────────────────────────────────────────────────

function RoleModal({ mode, role, onSave, onClose }) {
  const isCreate = mode === 'create'
  const isOwner  = role?.template === 'owner'

  const initPerms = () => {
    const base = {}
    PERMISSION_KEYS.forEach(p => { base[p.key] = false })
    return { ...base, ...(role?.permissions ?? {}) }
  }

  const [name,     setName]     = useState(role?.name ?? '')
  const [template, setTemplate] = useState(role?.template ?? VALID_TEMPLATES[1])
  const [perms,    setPerms]    = useState(initPerms)
  const [saving,   setSaving]   = useState(false)
  const [err,      setErr]      = useState(null)

  const togglePerm = (key) => setPerms(p => ({ ...p, [key]: !p[key] }))

  const handleSubmit = async () => {
    if (!name.trim()) { setErr('Role name is required.'); return }
    setSaving(true)
    setErr(null)
    try {
      if (isCreate) {
        await onSave({ name, template, permissions: perms })
      } else {
        const payload = {}
        if (name !== role.name) payload.name = name
        if (!isOwner) payload.permissions = perms
        if (Object.keys(payload).length === 0) { onClose(); return }
        await onSave(payload)
      }
    } catch (e) {
      setErr(e?.response?.data?.detail?.message ?? 'Save failed.')
      setSaving(false)
    }
  }

  // Group permission keys
  const groups = [...new Set(PERMISSION_KEYS.map(p => p.group))]

  return (
    <div style={OVERLAY} onClick={onClose}>
      <div style={MODAL} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 17, color: '#1B1F28', margin: 0 }}>
            {isCreate ? 'New Role' : `Edit: ${role.name}`}
          </h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#5B6270', lineHeight: 1 }}>×</button>
        </div>

        <label style={LABEL}>Role name *</label>
        <input value={name} onChange={e => setName(e.target.value)} style={INPUT} placeholder="e.g. Senior Sales Agent" />

        {isCreate && (
          <>
            <label style={LABEL}>Base template</label>
            <select value={template} onChange={e => setTemplate(e.target.value)} style={INPUT}>
              {VALID_TEMPLATES.filter(t => t !== 'owner').map(t => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </>
        )}

        {/* ACCOUNTS-1: hotel work and Accounts */}
        {!isOwner && isHotel() && <TickGroup title="Hotel" keys={HOTEL_KEYS} perms={perms} onToggle={togglePerm} />}
        {!isOwner && <TickGroup title="Accounts" keys={ACCOUNT_KEYS} perms={perms} onToggle={togglePerm} />}
        {!isOwner && <TickGroup title="HR" keys={HR_KEYS} perms={perms} onToggle={togglePerm} />}

        {/* Permissions */}
        {!isOwner ? (
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#5B6270', textTransform: 'uppercase', letterSpacing: '0.7px', marginBottom: 10 }}>
              Permission Overrides
            </div>
            {groups.map(group => (
              <div key={group} style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 11, color: '#5B6270', fontWeight: 600, marginBottom: 6 }}>{group}</div>
                {PERMISSION_KEYS.filter(p => p.group === group).map(p => (
                  <label key={p.key} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, color: '#1B1F28', cursor: 'pointer', marginBottom: 6 }}>
                    <input
                      type="checkbox"
                      checked={!!perms[p.key]}
                      onChange={() => togglePerm(p.key)}
                    />
                    {p.label}
                  </label>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <p style={{ fontSize: 13, color: '#5B6270', marginTop: 16, padding: '10px 14px', background: '#FEF9C3', borderRadius: 8 }}>
            🔒 Owner role permissions are locked and cannot be modified.
          </p>
        )}

        {err && <p style={{ color: '#DC2626', fontSize: 13, marginTop: 12 }}>⚠ {err}</p>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 24 }}>
          <button onClick={onClose} style={{ ...GHOST, padding: '9px 18px' }}>Cancel</button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            style={{ background: saving ? '#aaa' : ds.teal, color: 'white', border: 'none', borderRadius: 8, padding: '9px 20px', fontSize: 14, fontWeight: 600, cursor: saving ? 'not-allowed' : 'pointer', fontFamily: ds.fontSyne }}
          >
            {saving ? 'Saving…' : (isCreate ? 'Create Role' : 'Save Changes')}
          </button>
        </div>
      </div>
    </div>
  )
}
