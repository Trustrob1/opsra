/**
 * frontend/src/modules/admin/UserManagement.jsx
 * User Management — Phase 8B
 *
 * Loads users + roles on mount.
 * Features:
 *   - User table: name, email, role, last login, status, out-of-office badge
 *   - + New User → CreateUserModal (email, full_name, password, role)
 *   - Edit per row → EditUserModal (full_name, role, is_active, is_out_of_office)
 *   - Force Logout per active user (inline confirm step)
 *   - Deactivate / Reactivate toggle per row
 */
import { getStaffBranches } from '../../services/hospitality.service'   // BRANCHES-3a
import StaffBranchesModal, { BranchChips } from './StaffBranches'
import Loading from '../../components/Loading'
import { useState, useEffect, useCallback } from 'react'
import { ds } from '../../utils/ds'
import * as adminSvc from '../../services/admin.service'
import { getHrSetup } from '../../services/hr.service'
import StaffForm from '../hr/StaffForm'

// ── Shared modal styles ───────────────────────────────────────────────────────
const OVERLAY = {
  position:       'fixed', inset: 0,
  background:     'rgba(0,0,0,0.45)',
  display:        'flex', alignItems: 'center', justifyContent: 'center',
  zIndex:         1000,
}
const MODAL = {
  background:    'white',
  borderRadius:  14,
  padding:       '28px 32px',
  width:         460,
  maxHeight:     '85vh',
  overflowY:     'auto',
  boxShadow:     '0 24px 60px rgba(0,0,0,0.25)',
}
const LABEL = {
  display:        'block',
  fontSize:       11,
  fontWeight:     600,
  color:          '#5B6270',
  textTransform:  'uppercase',
  letterSpacing:  '0.7px',
  marginTop:      16,
  marginBottom:   6,
}
const INPUT = {
  width:        '100%',
  padding:      '9px 12px',
  border:       '1px solid #D4E6EC',
  borderRadius: 8,
  fontSize:     13.5,
  fontFamily:   'inherit',
  color:        '#1B1F28',
  background:   'white',
  boxSizing:    'border-box',
}
const GHOST_BTN = {
  background:   'white',
  border:       '1px solid #CBD5E1',
  borderRadius: 6,
  padding:      '5px 10px',
  fontSize:     12,
  fontWeight:   500,
  color:        '#5B6270',
  cursor:       'pointer',
  fontFamily:   'inherit',
}


// ── Main component ────────────────────────────────────────────────────────────

export default function UserManagement() {
  const [users, setUsers]             = useState([])
  const [roles, setRoles]             = useState([])
  const [teams, setTeams]             = useState([])
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState(null)
  const [showCreate, setShowCreate]   = useState(false)
  const [staffSetup, setStaffSetup]   = useState(null)   // HR-5: New User opens the HR Add staff form when this person may use HR
  const [editingUser, setEditingUser] = useState(null)
  const [confirmLogout, setConfirmLogout]     = useState(null)  // user id
  const [resetPasswordUser, setResetPasswordUser] = useState(null)  // user object
  const [updateEmailUser, setUpdateEmailUser]     = useState(null)  // user object
  const [branches, setBranches]       = useState(null)   // BRANCHES-3a: { properties, users, me }; hotels with two or more branches only
  const [branchUser, setBranchUser]   = useState(null)
  const loadBranches = useCallback(() => {
    let hotel = false
    try { hotel = localStorage.getItem('opsra_vertical') === 'hospitality' } catch { /* private window */ }
    if (hotel) getStaffBranches().then((b) => setBranches(b?.properties?.length > 1 ? b : null)).catch(() => setBranches(null))     // refused to limited managers
  }, [])
  useEffect(() => { loadBranches() }, [loadBranches])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [u, r, t] = await Promise.all([adminSvc.listUsers(), adminSvc.listRoles(), adminSvc.getTeams()])
      setUsers(u ?? [])
      setRoles(r ?? [])
      setTeams((t?.teams) ?? [])
    } catch {
      setError('Failed to load users.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // HR-5: HR is the front door. Anyone who may add staff there gets the same form (login switched on); others keep the plain form.
  const startNewUser = async () => {
    try {
      const s = await getHrSetup()
      if (s?.me?.manage && s.me.add_login) { setStaffSetup(s); return }
    } catch { /* no HR access: the plain form below */ }
    setShowCreate(true)
  }

  const handleToggleActive = async (u) => {
    try {
      await adminSvc.updateUser(u.id, { is_active: !u.is_active })
      load()
    } catch {
      setError('Failed to update user status.')
    }
  }

  const handleForceLogout = async (userId) => {
    try { await adminSvc.forceLogout(userId) } catch {}
    setConfirmLogout(null)
  }

  if (loading) return <div style={{ padding: 32, color: '#5B6270', fontSize: 14 }}><Loading list /></div>
  if (error)   return <div style={{ padding: 32, color: '#DC2626', fontSize: 14 }}>⚠ {error} <button onClick={load} style={{ ...GHOST_BTN, marginLeft: 10 }}>Retry</button></div>

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 22 }}>
        <div>
          <h2 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 18, color: '#1B1F28', margin: 0 }}>
            Team Members
          </h2>
          <p style={{ fontSize: 13, color: '#5B6270', margin: '4px 0 0' }}>
            {users.length} user{users.length !== 1 ? 's' : ''} in this organisation
          </p>
        </div>
        <button
          onClick={startNewUser}
          style={{
            background: ds.teal, color: 'white', border: 'none',
            borderRadius: 8, padding: '9px 18px',
            fontSize: 13.5, fontWeight: 600, fontFamily: ds.fontSyne, cursor: 'pointer',
          }}
        >
          + New User
        </button>
      </div>

      {/* Table */}
      <div style={{ background: 'white', borderRadius: 12, border: '1px solid #E1E5EC', overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: '#F5F9FA' }}>
              {['Name', 'Role', ...(branches ? ['Works at'] : []), 'Last Login', 'Status', 'Actions'].map(h => (
                <th key={h} style={{ padding: '11px 16px', textAlign: 'left', fontSize: 11, fontWeight: 600, color: '#5B6270', textTransform: 'uppercase', letterSpacing: '0.8px' }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: 32, textAlign: 'center', color: '#5B6270', fontSize: 14 }}>
                  No users found.
                </td>
              </tr>
            ) : users.map((u, i) => (
              <tr key={u.id} style={{ borderTop: i > 0 ? '1px solid #F0F7FA' : 'none' }}>
                {/* Name */}
                <td style={{ padding: '13px 16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{
                      width: 32, height: 32, borderRadius: '50%',
                      background: '#1F54B8', display: 'flex', alignItems: 'center',
                      justifyContent: 'center', fontFamily: ds.fontSyne,
                      fontWeight: 700, fontSize: 13, color: 'white', flexShrink: 0,
                    }}>
                      {(u.full_name?.[0] ?? u.email?.[0] ?? '?').toUpperCase()}
                    </div>
                    <div>
                      <div style={{ fontSize: 13.5, fontWeight: 600, color: '#1B1F28' }}>
                        {u.full_name}
                      </div>
                      <div style={{ fontSize: 12, color: '#5B6270' }}>{u.email}</div>
                      {u.is_out_of_office && (
                        <span style={{ fontSize: 10, background: '#FEF9C3', color: '#854D0E', borderRadius: 4, padding: '1px 6px', fontWeight: 600 }}>
                          OUT OF OFFICE
                        </span>
                      )}
                    </div>
                  </div>
                </td>

                {/* Role */}
                <td style={{ padding: '13px 16px' }}>
                  <span style={{ fontSize: 12, background: '#EEF8FA', color: ds.teal, borderRadius: 6, padding: '3px 9px', fontWeight: 600 }}>
                    {u.roles?.name ?? '—'}
                  </span>
                  {u.roles?.template && (
                    <div style={{ fontSize: 11, color: '#5B6270', marginTop: 3 }}>{u.roles.template}</div>
                  )}
                </td>

                {branches && (
                  <td style={{ padding: '13px 16px' }}>
                    <BranchChips properties={branches.properties} ids={u.roles?.template === 'owner' ? [] : branches.users[u.id]} />
                    {u.roles?.template !== 'owner' && u.id !== branches.me && (
                      <div><button type="button" onClick={() => setBranchUser(u)} style={{ ...GHOST_BTN, marginTop: 6 }}>Change branches</button></div>)}
                  </td>)}

                {/* Last login */}
                <td style={{ padding: '13px 16px', fontSize: 12, color: '#5B6270' }}>
                  {u.last_login_at
                    ? new Date(u.last_login_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
                    : 'Never'}
                </td>

                {/* Status */}
                <td style={{ padding: '13px 16px' }}>
                  <span style={{
                    fontSize: 11, fontWeight: 600, borderRadius: 6, padding: '3px 9px',
                    background: u.is_active ? '#ECFDF5' : '#FEF2F2',
                    color:      u.is_active ? '#059669' : '#DC2626',
                  }}>
                    {u.is_active ? 'Active' : 'Inactive'}
                  </span>
                </td>

                {/* Actions */}
                <td style={{ padding: '13px 16px' }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button onClick={() => setEditingUser(u)} style={GHOST_BTN}>✏ Edit</button>

                    {u.is_active && confirmLogout !== u.id && (
                      <button
                        onClick={() => setConfirmLogout(u.id)}
                        style={{ ...GHOST_BTN, color: '#DC2626', borderColor: '#FECACA' }}
                      >
                        ⊗ Logout
                      </button>
                    )}
                    {confirmLogout === u.id && (
                      <>
                        <button
                          onClick={() => handleForceLogout(u.id)}
                          style={{ ...GHOST_BTN, background: '#DC2626', color: 'white', borderColor: '#DC2626' }}
                        >
                          Confirm
                        </button>
                        <button onClick={() => setConfirmLogout(null)} style={GHOST_BTN}>Cancel</button>
                      </>
                    )}

                    <button
                      onClick={() => setResetPasswordUser(u)}
                      style={{ ...GHOST_BTN, color: '#7C3AED', borderColor: '#DDD6FE' }}
                    >
                      🔑 Reset Password
                    </button>

                    <button
                      onClick={() => setUpdateEmailUser(u)}
                      style={{ ...GHOST_BTN, color: '#0369A1', borderColor: '#BAE6FD' }}
                    >
                      ✉ Update Email
                    </button>

                    <button
                      onClick={() => handleToggleActive(u)}
                      style={{
                        ...GHOST_BTN,
                        color:       u.is_active ? '#7A9BAD' : '#059669',
                        borderColor: u.is_active ? '#CBD5E1' : '#A7F3D0',
                      }}
                    >
                      {u.is_active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Modals */}
      {staffSetup && <StaffForm setup={staffSetup} loginFirst onClose={() => setStaffSetup(null)} onSaved={() => { setStaffSetup(null); load() }} />}
      {showCreate && (
        <UserModal
          mode="create"
          roles={roles}
          onSave={async (data) => { await adminSvc.createUser(data); setShowCreate(false); load() }}
          onClose={() => setShowCreate(false)}
        />
      )}
      {editingUser && (
        <UserModal
          mode="edit"
          user={editingUser}
          roles={roles}
          teams={teams}
          onSave={async (data) => { await adminSvc.updateUser(editingUser.id, data); setEditingUser(null); load() }}
          onClose={() => setEditingUser(null)}
        />
      )}

      {branchUser && branches && (
        <StaffBranchesModal user={branchUser} properties={branches.properties} ids={branches.users[branchUser.id]}
          onClose={() => setBranchUser(null)} onSaved={() => { setBranchUser(null); loadBranches() }} />)}

      {resetPasswordUser && (
        <ResetPasswordModal
          user={resetPasswordUser}
          onClose={() => setResetPasswordUser(null)}
        />
      )}

      {updateEmailUser && (
        <UpdateEmailModal
          user={updateEmailUser}
          onSave={async (newEmail) => {
            await adminSvc.adminUpdateEmail(updateEmailUser.id, newEmail)
            setUpdateEmailUser(null)
            load()
          }}
          onClose={() => setUpdateEmailUser(null)}
        />
      )}
    </div>
  )
}


// ── User modal (shared create / edit) ─────────────────────────────────────────

// ── Reset Password Modal — AUTH-RESET-1 ───────────────────────────────────────

function ResetPasswordModal({ user, onClose }) {
  const [sending, setSending]   = useState(false)
  const [result, setResult]     = useState(null)   // { sent, email, reset_link }
  const [err, setErr]           = useState(null)
  const [copied, setCopied]     = useState(false)

  const handleSend = async () => {
    setSending(true)
    setErr(null)
    try {
      const data = await adminSvc.adminResetPassword(user.id)
      setResult(data)
    } catch (e) {
      setErr(e?.response?.data?.detail?.message ?? 'Failed to send reset link. Please try again.')
    } finally {
      setSending(false)
    }
  }

  const handleCopy = () => {
    if (result?.reset_link) {
      navigator.clipboard.writeText(result.reset_link).catch(() => {})
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    }
  }

  return (
    <div style={OVERLAY} onClick={onClose}>
      <div style={MODAL} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 17, color: '#1B1F28', margin: 0 }}>
            🔑 Reset Password
          </h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#5B6270', lineHeight: 1 }}>×</button>
        </div>

        {!result ? (
          <>
            <p style={{ fontSize: 13.5, color: '#5B6270', lineHeight: 1.6, margin: '0 0 20px' }}>
              A password reset link will be sent to <strong>{user.email}</strong>.<br />
              The link expires after 1 hour.
            </p>
            <p style={{ fontSize: 12.5, color: '#5B6270', lineHeight: 1.6, margin: '0 0 20px', background: '#F8FAFC', borderRadius: 8, padding: '10px 14px' }}>
              💡 If the email doesn't arrive, you can copy the reset link from the next screen and share it directly via WhatsApp or any other channel.
            </p>
            {err && <p style={{ color: '#DC2626', fontSize: 13, marginBottom: 12 }}>⚠ {err}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button onClick={onClose} style={{ ...GHOST_BTN, padding: '9px 18px' }}>Cancel</button>
              <button
                onClick={handleSend}
                disabled={sending}
                style={{ background: sending ? '#aaa' : '#7C3AED', color: 'white', border: 'none', borderRadius: 8, padding: '9px 20px', fontSize: 14, fontWeight: 600, cursor: sending ? 'not-allowed' : 'pointer', fontFamily: ds.fontSyne }}
              >
                {sending ? 'Sending…' : 'Send Reset Link'}
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ background: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: 8, padding: '12px 16px', marginBottom: 16 }}>
              <p style={{ fontSize: 13.5, color: '#166534', margin: 0, fontWeight: 600 }}>✓ Reset link sent to {result.email}</p>
            </div>
            {result.reset_link && (
              <>
                <p style={{ fontSize: 13, color: '#5B6270', margin: '0 0 8px' }}>
                  If the email doesn't arrive, copy this link and share it directly:
                </p>
                <div style={{ background: '#F8FAFC', border: '1px solid #E1E5EC', borderRadius: 8, padding: '10px 14px', wordBreak: 'break-all', fontSize: 11.5, color: '#5B6270', marginBottom: 12 }}>
                  {result.reset_link}
                </div>
                <button
                  onClick={handleCopy}
                  style={{ ...GHOST_BTN, padding: '7px 16px', color: copied ? '#059669' : '#4a7a8a', borderColor: copied ? '#A7F3D0' : '#CBD5E1' }}
                >
                  {copied ? '✓ Copied!' : '📋 Copy Link'}
                </button>
              </>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
              <button onClick={onClose} style={{ background: ds.teal, color: 'white', border: 'none', borderRadius: 8, padding: '9px 20px', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: ds.fontSyne }}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}


// ── Update Email Modal — AUTH-RESET-1 ─────────────────────────────────────────

function UpdateEmailModal({ user, onSave, onClose }) {
  const [newEmail, setNewEmail] = useState('')
  const [saving, setSaving]     = useState(false)
  const [err, setErr]           = useState(null)

  const handleSubmit = async () => {
    const trimmed = newEmail.trim().toLowerCase()
    if (!trimmed || !trimmed.includes('@')) { setErr('Please enter a valid email address.'); return }
    if (trimmed === user.email.toLowerCase()) { setErr('The new email is the same as the current one.'); return }
    setSaving(true)
    setErr(null)
    try {
      await onSave(trimmed)
    } catch (e) {
      setErr(e?.response?.data?.detail?.message ?? 'Failed to update email. Please try again.')
      setSaving(false)
    }
  }

  return (
    <div style={OVERLAY} onClick={onClose}>
      <div style={MODAL} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 17, color: '#1B1F28', margin: 0 }}>
            ✉ Update Email Address
          </h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#5B6270', lineHeight: 1 }}>×</button>
        </div>

        <p style={{ fontSize: 13, color: '#5B6270', margin: '0 0 16px', lineHeight: 1.6 }}>
          Current email: <strong>{user.email}</strong><br />
          The new email takes effect immediately — no confirmation required.
        </p>

        <label style={LABEL}>New Email Address *</label>
        <input
          type="email"
          value={newEmail}
          onChange={e => { setNewEmail(e.target.value); setErr(null) }}
          style={INPUT}
          placeholder="new@example.com"
          autoFocus
        />

        {err && <p style={{ color: '#DC2626', fontSize: 13, marginTop: 10 }}>⚠ {err}</p>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 24 }}>
          <button onClick={onClose} style={{ ...GHOST_BTN, padding: '9px 18px' }}>Cancel</button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            style={{ background: saving ? '#aaa' : '#0369A1', color: 'white', border: 'none', borderRadius: 8, padding: '9px 20px', fontSize: 14, fontWeight: 600, cursor: saving ? 'not-allowed' : 'pointer', fontFamily: ds.fontSyne }}
          >
            {saving ? 'Updating…' : 'Update Email'}
          </button>
        </div>
      </div>
    </div>
  )
}


function UserModal({ mode, user, roles, teams = [], onSave, onClose }) {
  const isCreate = mode === 'create'
  const [form, setForm] = useState({
    email:            user?.email            ?? '',
    full_name:        user?.full_name        ?? '',
    password:         '',
    role_id:          user?.role_id          ?? roles[0]?.id ?? '',
    is_active:        user?.is_active        ?? true,
    is_out_of_office: user?.is_out_of_office ?? false,
    team:             user?.team             ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [err, setErr]       = useState(null)

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const handleSubmit = async () => {
    if (!form.full_name.trim()) { setErr('Full name is required.'); return }
    if (isCreate && (!form.email.trim() || !form.password.trim())) {
      setErr('Email and password are required.'); return
    }
    setSaving(true)
    setErr(null)
    try {
      if (isCreate) {
        await onSave({ email: form.email, full_name: form.full_name, password: form.password, role_id: form.role_id })
      } else {
        const payload = {}
        if (form.full_name        !== user.full_name)        payload.full_name        = form.full_name
        if (form.role_id          !== user.role_id)          payload.role_id          = form.role_id
        if (form.is_active        !== user.is_active)        payload.is_active        = form.is_active
        if (form.is_out_of_office !== user.is_out_of_office) payload.is_out_of_office = form.is_out_of_office
        if (form.team             !== (user.team ?? ''))     payload.team             = form.team || null
        if (Object.keys(payload).length === 0) { onClose(); return }
        await onSave(payload)
      }
    } catch (e) {
      setErr(e?.response?.data?.detail?.message ?? 'Save failed. Please try again.')
      setSaving(false)
    }
  }

  return (
    <div style={OVERLAY} onClick={onClose}>
      <div style={MODAL} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 17, color: '#1B1F28', margin: 0 }}>
            {isCreate ? 'New User' : 'Edit User'}
          </h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#5B6270', lineHeight: 1 }}>×</button>
        </div>

        {isCreate && (
          <>
            <label style={LABEL}>Email address *</label>
            <input type="email" value={form.email} onChange={e => set('email', e.target.value)} style={INPUT} placeholder="user@example.com" />
            <label style={LABEL}>Password *</label>
            <input type="password" value={form.password} onChange={e => set('password', e.target.value)} style={INPUT} placeholder="Min 8 characters" />
          </>
        )}

        <label style={LABEL}>Full name *</label>
        <input value={form.full_name} onChange={e => set('full_name', e.target.value)} style={INPUT} placeholder="First Last" />

        <label style={LABEL}>Role</label>
        <select value={form.role_id} onChange={e => set('role_id', e.target.value)} style={INPUT}>
          {roles.map(r => (
            <option key={r.id} value={r.id}>{r.name} ({r.template})</option>
          ))}
        </select>

        <label style={LABEL}>Team</label>
        <select value={form.team} onChange={e => set('team', e.target.value)} style={INPUT}>
          <option value="">— No team assigned —</option>
          {teams.map(t => (
            <option key={t.id} value={t.name}>{t.name}</option>
          ))}
        </select>

        {!isCreate && (
          <div style={{ display: 'flex', gap: 20, marginTop: 16 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: '#5B6270', cursor: 'pointer' }}>
              <input type="checkbox" checked={form.is_active} onChange={e => set('is_active', e.target.checked)} />
              Active account
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: '#5B6270', cursor: 'pointer' }}>
              <input type="checkbox" checked={form.is_out_of_office} onChange={e => set('is_out_of_office', e.target.checked)} />
              Out of office
            </label>
          </div>
        )}

        {err && <p style={{ color: '#DC2626', fontSize: 13, marginTop: 12 }}>⚠ {err}</p>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 24 }}>
          <button onClick={onClose} style={{ ...GHOST_BTN, padding: '9px 18px' }}>Cancel</button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            style={{
              background: saving ? '#aaa' : ds.teal, color: 'white',
              border: 'none', borderRadius: 8, padding: '9px 20px',
              fontSize: 14, fontWeight: 600, cursor: saving ? 'not-allowed' : 'pointer',
              fontFamily: ds.fontSyne,
            }}
          >
            {saving ? 'Saving…' : (isCreate ? 'Create User' : 'Save Changes')}
          </button>
        </div>
      </div>
    </div>
  )
}
