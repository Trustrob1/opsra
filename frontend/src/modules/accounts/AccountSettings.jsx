/** ACCOUNTS-1/2 — Accounts settings: who records, approval, cash and receipts, petty cash, bank accounts, supplier bills,
 *  categories. Changes are the owner's. */
import { useState } from 'react'
import { Check, Pencil, Plus, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { saveExpenseSettings, addExpenseCategory, editExpenseCategory, expError } from '../../services/expenses.service'
import { Panel, Field, ErrorBox } from './accountsUi'
import { cleanAmount, withCommas } from './accountsMoney'

const Check1 = ({ on, onChange, label, sub, off }) => (
  <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 14, fontWeight: 600, cursor: off ? 'default' : 'pointer', minHeight: 28 }}>
    <input type="checkbox" checked={on} disabled={off} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18, margin: 0, accentColor: ds.teal, flex: 'none' }} />
    <span>{label}{sub && <span style={{ display: 'block', fontSize: 12.5, color: ds.gray, fontWeight: 400 }}>{sub}</span>}</span>
  </label>
)
const Section = ({ title, children }) => (
  <div style={{ ...card, padding: '14px 16px' }}><h2 style={{ margin: '0 0 10px', fontSize: 15 }}>{title}</h2><div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div></div>
)

export default function AccountSettings({ setup, isMobile, onSaved, onCategories }) {
  const s0 = setup.settings
  const [s, setS] = useState({ ...s0, approval_above: String(s0.approval_above), receipt_above: String(s0.receipt_above), petty_float: String(s0.petty_float || ''), petty_warn_below: String(s0.petty_warn_below || '') })
  const [account, setAccount] = useState('')
  const [roles, setRoles] = useState(() => setup.roles.filter((r) => r.record).map((r) => r.id))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [editing, setEditing] = useState(null)   // a category, or {} for a new one
  const set = (k) => (v) => { setS((x) => ({ ...x, [k]: v })); setMsg('') }

  const save = () => {
    setBusy(true); setErr(''); setMsg('')
    saveExpenseSettings({
      approval_on: s.approval_on, approval_above: s.approval_above || 0, approver: s.approver, till_cash_on: s.till_cash_on,
      petty_cash_on: s.petty_cash_on, receipt_required_on: s.receipt_required_on, receipt_above: s.receipt_above || 0, record_role_ids: roles,
      petty_float: s.petty_float || 0, petty_warn_below: s.petty_warn_below || 0, petty_keeper_id: s.petty_keeper_id || null,
      bank_accounts: account.trim() ? [...s.bank_accounts, account.trim()] : s.bank_accounts,
      day_ends_hour: Number(s.day_ends_hour || 0),
      bill_approval_on: s.bill_approval_on, bill_remind_days: s.bill_remind_days, bill_remind_to: s.bill_remind_to,
    }).then((r) => { onSaved(r); setS((x) => ({ ...x, bank_accounts: r.settings.bank_accounts })); setAccount(''); setMsg('Saved.') }).catch((e) => setErr(expError(e))).finally(() => setBusy(false))
  }

  const amountBox = (k, label, off) => (
    <Field label={label}><input inputMode="decimal" disabled={off} style={{ ...inp, opacity: off ? 0.5 : 1 }} value={withCommas(s[k])} onChange={(e) => set(k)(cleanAmount(e.target.value))} /></Field>
  )

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
        {msg && <span role="status" style={{ color: '#136C33', fontWeight: 700, fontSize: 14 }}>{msg}</span>}
        <button type="button" style={disabled({ ...btnP, minHeight: 44, flex: isMobile ? 1 : 'none', justifyContent: 'center' }, busy)} disabled={busy} onClick={save}><Check size={16} />{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 300px', maxWidth: isMobile ? 'none' : 380, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          <Section title="Who can record expenses">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
              {setup.roles.map((r) => (
                <Check1 key={r.id} label={r.name} off={r.always} on={r.always || roles.includes(r.id)}
                  onChange={(on) => { setRoles((x) => (on ? [...x, r.id] : x.filter((i) => i !== r.id))); setMsg('') }} />
              ))}
            </div>
            <span style={{ fontSize: 12.5, color: ds.gray }}>Owners and managers can always record.</span>
          </Section>
          <Section title="Approval">
            <Check1 label="Expenses need approval above an amount" on={s.approval_on} onChange={set('approval_on')} />
            {amountBox('approval_above', 'Above (₦)', !s.approval_on)}
            <Field label="Who approves">
              <select style={inp} value={s.approver} disabled={!s.approval_on} onChange={(e) => set('approver')(e.target.value)}>
                <option value="owner_manager">Owner or manager</option><option value="owner">Owner only</option>
              </select>
            </Field>
            <span style={{ fontSize: 12.5, color: ds.gray }}>Nobody approves their own, except the owner.</span>
          </Section>
          <Section title="Business day">
            <Field label="A day ends at">
              <select style={inp} value={s.day_ends_hour || 0} onChange={(e) => set('day_ends_hour')(Number(e.target.value))}>
                {Array.from({ length: 13 }, (_, h) => <option key={h} value={h}>{h === 0 ? '12 midnight' : h === 12 ? '12 noon' : `${h}:00am`}</option>)}
              </select>
            </Field>
            <span style={{ fontSize: 12.5, color: ds.gray }}>Set this to when your night shift ends. Money taken after midnight then counts on the day before, in reports and day close.</span>
          </Section>
          <Section title="Cash and receipts">
            <Check1 label="Staff can pay from the till" sub="It comes off the expected cash at day close" on={s.till_cash_on} onChange={set('till_cash_on')} />
            <Check1 label="Ask for a receipt photo above an amount" on={s.receipt_required_on} onChange={set('receipt_required_on')} />
            {amountBox('receipt_above', 'Receipt photo required above (₦)', !s.receipt_required_on)}
          </Section>
        </div>
        <div style={{ flex: '1 1 300px', maxWidth: isMobile ? 'none' : 380, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          <Section title="Petty cash box">
            <Check1 label="We keep a petty cash box" on={s.petty_cash_on} onChange={set('petty_cash_on')} />
            {s.petty_cash_on && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                  {amountBox('petty_float', 'Usual amount (₦)')}
                  {amountBox('petty_warn_below', 'Warn me below (₦)')}
                </div>
                <Field label="Who looks after it">
                  <select style={inp} value={s.petty_keeper_id || ''} onChange={(e) => set('petty_keeper_id')(e.target.value)}>
                    <option value="">Not set</option>{(setup.staff || []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </Field>
              </>
            )}
          </Section>
          <Section title="Bank accounts for deposits">
            {s.bank_accounts.map((a) => (
              <div key={a} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, minHeight: 36, borderBottom: '1px solid #EEF0F4', fontSize: 14 }}>
                <b style={{ minWidth: 0 }}>{a}</b>
                <button type="button" aria-label={`Remove ${a}`} onClick={() => set('bank_accounts')(s.bank_accounts.filter((x) => x !== a))} style={{ ...btnG, minHeight: 32, padding: '0 8px' }}><X size={14} /></button>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8 }}>
              <input style={{ ...inp, flex: 1, minWidth: 0 }} maxLength={60} placeholder="e.g. GTBank · main" aria-label="New account name" value={account} onChange={(e) => { setAccount(e.target.value); setMsg('') }} />
              <button type="button" style={disabled({ ...btnG, minHeight: 42 }, !account.trim())} disabled={!account.trim()}
                onClick={() => { const n = account.trim(); if (!s.bank_accounts.includes(n)) set('bank_accounts')([...s.bank_accounts, n]); setAccount('') }}><Plus size={15} />Add</button>
            </div>
            <span style={{ fontSize: 12.5, color: ds.gray }}>A name only. No account numbers are kept. Press Save changes when done.</span>
          </Section>
          <Section title="Supplier bills">
            <Check1 label="Large bills need approval before payment" off={!s.approval_on} on={s.approval_on && s.bill_approval_on} onChange={set('bill_approval_on')}
              sub={s.approval_on ? 'Same limit and approvers as expenses.' : 'Switch on expense approval first.'} />
            <Field label="Remind before a bill is due">
              <select style={inp} value={s.bill_remind_days} onChange={(e) => set('bill_remind_days')(Number(e.target.value))}>
                {[...new Set([0, 1, 3, 5, 7, 14, s.bill_remind_days])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n === 0 ? 'On the day' : `${n} day${n === 1 ? '' : 's'} before`}</option>)}
              </select>
            </Field>
            <Field label="Who is reminded">
              <select style={inp} value={s.bill_remind_to} onChange={(e) => set('bill_remind_to')(e.target.value)}>
                <option value="owner_manager">Owner and manager</option><option value="owner">Owner only</option>
              </select>
            </Field>
          </Section>
          <span style={{ fontSize: 12.5, color: ds.gray }}>To let other staff handle petty cash, or record and pay bills, tick it for their role on the Roles screen.</span>
        </div>

        <div style={{ ...card, padding: '14px 16px', flex: '999 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <h2 style={{ margin: 0, fontSize: 15 }}>Categories</h2>
            <button type="button" style={{ ...btnG, minHeight: 38 }} onClick={() => setEditing({})}><Plus size={15} />Add category</button>
          </div>
          {setup.categories.map((c) => (
            <div key={c.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr) 52px 36px', gap: 8, alignItems: 'center', minHeight: 44, borderBottom: '1px solid #EEF0F4', fontSize: 13.5, opacity: c.is_active ? 1 : 0.5 }}>
              <span style={{ fontWeight: 700 }}>{c.name}{!c.is_active && ' (off)'}</span>
              <span style={{ color: ds.gray }}>{c.department}</span>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{c.code}</span>
              <button type="button" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)} style={{ ...btnG, minHeight: 32, padding: 0 }}><Pencil size={14} /></button>
            </div>
          ))}
          <div style={{ fontSize: 12.5, color: ds.gray, paddingTop: 8 }}>The code matches each category to an account in QuickBooks later.</div>
        </div>
      </div>
      {editing && <CategoryPanel category={editing} departments={setup.departments} isMobile={isMobile} onClose={() => setEditing(null)}
        onSaved={(list) => { onCategories(list); setEditing(null) }} />}
    </div>
  )
}

function CategoryPanel({ category, departments, isMobile, onClose, onSaved }) {
  const [f, setF] = useState({ name: category.name || '', department: category.department || departments[0] || '', code: category.code || '', is_active: category.is_active !== false })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = () => {
    setBusy(true); setErr('')
    const call = category.id ? editExpenseCategory(category.id, f) : addExpenseCategory(f)
    call.then(onSaved).catch((e) => { setErr(expError(e)); setBusy(false) })
  }
  const off = busy || !f.name.trim() || !f.department.trim()
  return (
    <Panel title={category.id ? 'Edit category' : 'Add category'} isMobile={isMobile} onClose={onClose} footer={
      <>
        <button type="button" style={btnG} onClick={onClose}>Cancel</button>
        <button type="button" style={{ ...disabled(btnP, off), flex: 1 }} disabled={off} onClick={save}><Check size={16} />{busy ? 'Saving…' : 'Save category'}</button>
      </>
    }>
      <ErrorBox>{err}</ErrorBox>
      <Field label="Name"><input autoFocus style={inp} maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Department (pick one or type your own)">
        <input style={inp} maxLength={60} list="exp-departments" value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} />
        <datalist id="exp-departments">{departments.map((d) => <option key={d} value={d} />)}</datalist>
      </Field>
      <Field label="Code (optional)"><input style={inp} maxLength={20} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
      {category.id && <Check1 label="In use" sub="Switch off to stop new expenses using it. Old ones keep it." on={f.is_active} onChange={(v) => setF({ ...f, is_active: v })} />}
    </Panel>
  )
}
