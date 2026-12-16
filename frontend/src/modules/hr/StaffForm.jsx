/** HR-1 — add a person, or change their details. Optionally gives them an Opsra login. */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import * as admin from '../../services/admin.service'
import { createStaff, updateStaff, linkStaffLogin, hrError } from '../../services/hr.service'
import { TYPES, personBody, two } from './hrLogic'

const REQ = (t) => <>{t} <span style={{ color: '#C0392B' }} title="Required">*</span></>
const OPT = (t) => <>{t} <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, color: ds.gray }}>(optional)</span></>

const blank = { full_name: '', phone: '', department_id: '', team: '', job_title: '', property_id: '', other_property_ids: [], employment_type: 'full_time',
  start_date: '', date_of_birth: '', home_address: '', next_of_kin_name: '', next_of_kin_phone: '', guarantor_name: '', guarantor_phone: '' }

/** `person` = change this record. `loginOnly` = just give an existing person a login. */
export default function StaffForm({ setup, person, loginOnly, loginFirst, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const [f, setF] = useState(() => ({ ...blank, ...Object.fromEntries(Object.keys(blank).map((k) => [k, person ? person[k] ?? (k === 'other_property_ids' ? [] : '') : blank[k]])) }))
  const [login, setLogin] = useState({ on: !!loginOnly || (!!loginFirst && !!setup.me.add_login), email: '', password: '', role_id: '' })
  const [made, setMade] = useState('')          // the login, if it was made but the record could not be saved yet
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const dept = setup.departments.find((d) => d.id === f.department_id)
  const teams = setup.teams.filter((t) => t.department_id === f.department_id || t.name === f.team)
  const titleRole = dept?.job_titles.find((t) => t.name.toLowerCase() === f.job_title.trim().toLowerCase())?.role_id
  const roleId = login.role_id || titleRole || ''
  const canLogin = setup.me.add_login && (!person || person.login === 'none')

  const save = async () => {
    setErr('')
    if (!loginOnly && !f.full_name.trim()) { setErr('Enter the person’s name.'); return }
    if (login.on && (!login.email.trim() || login.password.length < 8 || !roleId)) {
      setErr('For a login, give an email, a password of 8 characters or more, and a role.'); return
    }
    setBusy(true)
    try {
      let userId = made
      if (login.on && !userId) {
        const u = await admin.createUser({ email: login.email.trim(), full_name: f.full_name.trim(), password: login.password, role_id: roleId, whatsapp_number: f.phone.trim() || undefined })
        userId = u.id
        setMade(userId)
      }
      if (loginOnly) await linkStaffLogin(person.id, userId)
      else if (person) {
        await updateStaff(person.id, personBody(f))
        if (userId) await linkStaffLogin(person.id, userId)
      } else await createStaff({ ...personBody(f), ...(userId ? { user_id: userId } : {}) })
      onSaved()
    } catch (e) {
      setErr(hrError(e))
      setBusy(false)
    }
  }

  const text = (k, label, extra = {}) => <Field label={label}><input style={inp} value={f[k] || ''} onChange={set(k)} {...extra} /></Field>
  const select = (k, label, options) => (
    <Field label={label}>
      <select style={inp} value={f[k] || ''} onChange={set(k)}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </Field>
  )
  const branches = setup.properties

  return (
    <Panel isMobile={isMobile} onClose={onClose} title={loginOnly ? `Give ${person.full_name} a login` : person ? 'Edit details' : 'Add staff'}
      footer={<>
        <button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={save}>{busy ? 'Saving…' : loginOnly ? 'Create login' : person ? 'Save' : 'Add staff'}</button>
      </>}>
      <ErrorBox>{err}</ErrorBox>
      {!loginOnly && <>
        <div style={two(isMobile)}>{text('full_name', REQ('Full name'), { maxLength: 120 })}{text('phone', OPT('Phone'), { maxLength: 30, inputMode: 'tel' })}</div>
        <div style={two(isMobile)}>
          <Field label={OPT('Department')}>
            <select style={inp} value={f.department_id || ''} onChange={(e) => setF((x) => ({ ...x, department_id: e.target.value, team: '' }))}>
              <option value="">Not set</option>
              {setup.departments.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label={OPT('Job title')}>
            <input style={inp} list="hr-job-titles" value={f.job_title || ''} onChange={set('job_title')} maxLength={80} />
            <datalist id="hr-job-titles">{(dept?.job_titles || []).map((t) => <option key={t.name} value={t.name} />)}</datalist>
          </Field>
        </div>
        {teams.length > 0 && select('team', OPT('Team'), [['', 'No team'], ...teams.map((t) => [t.name, t.name])])}
        <div style={two(isMobile)}>{text('start_date', OPT('Start date'), { type: 'date' })}{select('employment_type', OPT('Works as'), person ? [['', 'Not set'], ...TYPES] : TYPES)}</div>
        {branches.length > 0 && select('property_id', OPT('Main branch'), [['', 'Not set'], ...branches.map((p) => [p.id, p.name])])}
        {branches.length > 1 && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontSize: 11, fontWeight: 600, color: ds.gray, textTransform: 'uppercase', letterSpacing: '.5px' }}>Can also work at <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>(optional)</span></legend>
            {branches.filter((p) => p.id !== f.property_id).map((p) => (
              <label key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 34, fontSize: 14 }}>
                <input type="checkbox" checked={(f.other_property_ids || []).includes(p.id)}
                  onChange={(e) => setF((x) => ({ ...x, other_property_ids: e.target.checked ? [...(x.other_property_ids || []), p.id] : (x.other_property_ids || []).filter((i) => i !== p.id) }))} />
                {p.name}
              </label>
            ))}
          </fieldset>
        )}
        <div style={two(isMobile)}>{text('date_of_birth', OPT('Date of birth'), { type: 'date' })}{text('home_address', OPT('Home address'), { maxLength: 200 })}</div>
        <div style={two(isMobile)}>{text('next_of_kin_name', OPT('Next of kin'), { maxLength: 120 })}{text('next_of_kin_phone', OPT('Next of kin phone'), { maxLength: 30, inputMode: 'tel' })}</div>
        <div style={two(isMobile)}>{text('guarantor_name', OPT('Guarantor'), { maxLength: 120 })}{text('guarantor_phone', OPT('Guarantor phone'), { maxLength: 30, inputMode: 'tel' })}</div>
      </>}
      {canLogin && (
        <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {!loginOnly && (
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14.5 }}>
              <input type="checkbox" checked={login.on} onChange={(e) => setLogin((l) => ({ ...l, on: e.target.checked }))} />Give them an Opsra login
            </label>
          )}
          {!login.on && <span style={{ fontSize: 13, color: ds.gray }}>Leave this off for people who only need to be on the staff list. They don’t count as users.</span>}
          {login.on && <>
            <Field label={REQ('Email for signing in')}><input style={inp} type="email" autoComplete="off" value={login.email} onChange={(e) => setLogin((l) => ({ ...l, email: e.target.value }))} /></Field>
            <div style={two(isMobile)}>
              <Field label={REQ('First password (8 or more characters)')}><input style={inp} type="password" autoComplete="new-password" value={login.password} onChange={(e) => setLogin((l) => ({ ...l, password: e.target.value }))} /></Field>
              <Field label={REQ('Role (what they can open)')}>
                <select style={inp} value={roleId} onChange={(e) => setLogin((l) => ({ ...l, role_id: e.target.value }))}>
                  <option value="">Choose</option>
                  {setup.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </Field>
            </div>
            <span style={{ fontSize: 12.5, color: ds.gray }}>A login counts as one of the users on your plan.</span>
          </>}
        </div>
      )}
    </Panel>
  )
}
