/**
 * frontend/src/modules/hospitality/HospitalityAccounts.jsx
 * HOSP-2c — the property's bank accounts and POS terminals. The cashier picks one when taking a bank transfer or a
 * POS payment. Managers add, rename and retire them; a retired one disappears from the cashier's list but old
 * receipts keep its name.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getPaymentAccounts, createPaymentAccount, updatePaymentAccount, hospError, hospErrorField } from '../../services/hospitality.service'

const EMPTY = { kind: 'bank', label: '', bank_name: '', account_name: '', account_number: '' }
const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, alignItems: 'end' }

export default function HospitalityAccounts({ property, canManage, editFirst, onSaved }) {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState(EMPTY)
  const [editing, setEditing] = useState(null)   // account id being renamed
  const [fill] = useState(!!editFirst)          // SETUP-EDIT-1: opened from "Edit" on the set-up list
  const load = useCallback(() => { getPaymentAccounts(property.id).then(setRows).catch((e) => setErr(hospError(e))) }, [property.id])
  useEffect(() => {
    if (!fill) return
    getPaymentAccounts(property.id).then((all) => { const a = all.find((x) => x.active && x.kind === 'bank'); if (a) startEdit(a) }).catch(() => {})
  }, [fill, property.id])
  useEffect(() => { load() }, [load])
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const bad = (k) => (field === k ? { borderColor: '#C53030' } : {})

  const run = async (fn, done) => {
    setBusy(true); setErr(''); setField('')
    try { await fn(); if (done) done(); load() } catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || '') } finally { setBusy(false) }
  }
  const save = () => {
    const body = { kind: f.kind, label: f.label.trim() || null, bank_name: f.bank_name.trim() || null, account_name: f.account_name.trim() || null, account_number: f.account_number.trim() || null }
    return editing
      ? run(() => updatePaymentAccount(editing, { label: body.label, bank_name: body.bank_name, account_name: body.account_name, account_number: body.account_number }), () => { setEditing(null); setF(EMPTY); onSaved?.() })
      : run(() => createPaymentAccount(property.id, body), () => { setF(EMPTY); onSaved?.() })
  }
  const startEdit = (a) => { setEditing(a.id); setErr(''); setField(''); setF({ kind: a.kind, label: a.label || '', bank_name: a.bank_name || '', account_name: a.account_name || '', account_number: a.account_number || '' }) }

  if (!rows) return <div style={{ color: ds.gray }}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading…'}</div>
  const isBank = f.kind === 'bank'
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      <section style={card}>
        <h3 style={{ margin: '0 0 4px', fontSize: 16, color: ds.dark }}>Where payments go</h3>
        <p style={{ margin: '0 0 12px', color: ds.gray, fontSize: 14 }}>Add each bank account and POS terminal. When a cashier records a bank transfer or POS payment, they pick which one, so you can match your bank statement and each terminal’s end-of-day slip. Until you add some, cashiers can still record these payments without choosing.</p>
        {rows.length === 0 && <p style={{ margin: 0, color: ds.gray }}>Nothing added yet.</p>}
        {rows.map((a) => (
          <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center', padding: '8px 0', borderTop: `1px solid ${ds.border}`, opacity: a.active ? 1 : 0.55 }}>
            <div>
              <strong style={{ color: ds.dark }}>{a.label}</strong> <span style={{ color: ds.gray, fontSize: 13.5 }}>· {a.kind === 'bank' ? 'Bank account' : 'POS terminal'}{!a.active ? ' · Retired' : ''}</span>
              <div style={{ color: ds.gray, fontSize: 13.5 }}>
                {a.kind === 'bank' ? [a.bank_name, a.account_number, a.account_name].filter(Boolean).join(' · ') : [a.bank_name, a.account_number && `Terminal ${a.account_number}`].filter(Boolean).join(' · ')}
              </div>
            </div>
            {canManage && (
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" style={btnG} onClick={() => startEdit(a)}>Edit</button>
                <button type="button" style={btnG} disabled={busy} onClick={() => run(() => updatePaymentAccount(a.id, { active: !a.active }))}>{a.active ? 'Retire' : 'Use again'}</button>
              </div>)}
          </div>))}
      </section>

      {canManage && (
        <section style={card}>
          <h3 style={{ margin: '0 0 10px', fontSize: 16, color: ds.dark }}>{editing ? 'Edit account' : 'Add a bank account or POS terminal'}</h3>
          <div style={grid}>
            <div><label style={lab} htmlFor="ac-k">Type</label>
              <select id="ac-k" style={inp} value={f.kind} disabled={!!editing} onChange={(e) => set('kind', e.target.value)}><option value="bank">Bank account</option><option value="pos">POS terminal</option></select></div>
            <div><label style={lab} htmlFor="ac-l">{isBank ? 'Name the cashier sees (optional)' : 'Terminal name'}</label>
              <input id="ac-l" style={{ ...inp, ...bad('label') }} maxLength={60} placeholder={isBank ? 'e.g. GTBank main' : 'e.g. Front desk Moniepoint'} value={f.label} onChange={(e) => set('label', e.target.value)} /></div>
            <div><label style={lab} htmlFor="ac-b">{isBank ? 'Bank' : 'Provider (optional)'}</label>
              <input id="ac-b" style={{ ...inp, ...bad('bank_name') }} maxLength={100} value={f.bank_name} onChange={(e) => set('bank_name', e.target.value)} /></div>
            {isBank && <div><label style={lab} htmlFor="ac-n">Account name</label>
              <input id="ac-n" style={inp} maxLength={200} value={f.account_name} onChange={(e) => set('account_name', e.target.value)} /></div>}
            <div><label style={lab} htmlFor="ac-x">{isBank ? 'Account number' : 'Terminal ID (optional)'}</label>
              <input id="ac-x" style={{ ...inp, ...bad('account_number') }} inputMode={isBank ? 'numeric' : 'text'} maxLength={isBank ? 20 : 40} value={f.account_number} onChange={(e) => set('account_number', e.target.value)} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
            <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={save}>{busy ? 'Saving…' : editing ? 'Save changes' : isBank ? 'Add bank account' : 'Add terminal'}</button>
            {editing && <button type="button" style={btnG} onClick={() => { setEditing(null); setF(EMPTY); setErr('') }}>{fill ? 'Add another account instead' : 'Cancel'}</button>}
          </div>
        </section>)}
    </div>
  )
}
