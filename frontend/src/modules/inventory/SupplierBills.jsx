/**
 * frontend/src/modules/inventory/SupplierBills.jsx
 * PO-2 — supplier bills: what you owe suppliers. A record for the owner: a person types that a bill was paid, when and how.
 * Opsra does not pay anyone. Managers only.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { getBills, createBill, payBill, voidBill, stockError } from '../../services/inventory.service'
import { card, lab, inp, btnP, btnG, disabled, errBox, naira } from './stockUi'

const niceDate = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const today = () => new Date().toLocaleDateString('en-CA')

export default function SupplierBills({ suppliers, orders, prefill, onClose, onChanged }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [form, setForm] = useState(prefill ? { supplier_id: prefill.supplier_id || '', po_id: prefill.po_id || '', amount: prefill.amount ? String(prefill.amount) : '', bill_number: '', bill_date: today(), due_date: '', note: '' } : null)
  const [payFor, setPayFor] = useState(null)   // { id, paid_at, note }
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => getBills().then(setData).catch((e) => { setData({ items: [] }); setErr(stockError(e)) }), [])
  useEffect(() => { load() }, [load])

  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); await load(); onChanged?.() } catch (e) { setErr(stockError(e, 'Could not do that. Please try again.')) } finally { setBusy(false) } }
  const blank = () => ({ supplier_id: suppliers.find((s) => s.is_active)?.id || '', po_id: '', amount: '', bill_number: '', bill_date: today(), due_date: '', note: '' })
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const order = form?.po_id ? orders.find((o) => o.id === form.po_id) : null
  const why = !form ? '' : !(form.po_id || form.supplier_id) ? 'Choose the supplier.' : !/^\d+(\.\d{1,2})?$/.test(form.amount.trim()) || Number(form.amount) <= 0 ? 'Enter the amount, like 250000 or 250000.50.'
    : form.due_date && form.due_date < form.bill_date ? 'The due date is before the bill date.' : ''
  const save = () => run(async () => {
    await createBill({ ...(form.po_id ? { po_id: form.po_id } : { supplier_id: form.supplier_id }), amount: form.amount.trim(), bill_number: form.bill_number.trim() || null,
      bill_date: form.bill_date || null, due_date: form.due_date || null, note: form.note.trim() || null })
    setForm(null)
  })

  return (
    <div style={{ ...card, display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <b style={{ fontSize: 18, color: ds.dark }}>Supplier bills</b>
        <div style={{ display: 'flex', gap: 8 }}>
          {!form && <button type="button" style={btnP} onClick={() => setForm(blank())}>Record a bill</button>}
          <button type="button" style={btnG} onClick={onClose}>Back to orders</button>
        </div>
      </div>
      <span style={{ color: ds.gray, fontSize: 14 }}>A list of what you owe suppliers. Opsra does not pay anyone: when you pay a bill yourself, mark it paid here so the list stays right.</span>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {data && <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', color: ds.dark }}>
        <span>Unpaid: <b>{naira(data.open_total || 0)}</b> ({data.open_count || 0})</span>
        {data.overdue_count > 0 && <span style={{ color: ds.red, fontWeight: 600 }}>{data.overdue_count} overdue</span>}
      </div>}
      {form && (
        <div style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: 14, display: 'grid', gap: 12 }}>
          <b style={{ color: ds.dark }}>New bill</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
            <div><label style={lab} htmlFor="bl-po">Purchase order (optional)</label>
              <select id="bl-po" style={inp} value={form.po_id} onChange={(e) => set({ po_id: e.target.value })}>
                <option value="">Not for an order</option>{orders.filter((o) => o.status !== 'cancelled').map((o) => <option key={o.id} value={o.id}>{o.number} · {o.supplier_name}</option>)}</select></div>
            <div><label style={lab} htmlFor="bl-sup">Supplier</label>
              {order ? <input id="bl-sup" style={inp} value={order.supplier_name || ''} readOnly />
                : <select id="bl-sup" style={inp} value={form.supplier_id} onChange={(e) => set({ supplier_id: e.target.value })}><option value="">Choose the supplier</option>{suppliers.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</div>
            <div><label style={lab} htmlFor="bl-amt">Amount ₦</label><input id="bl-amt" style={inp} inputMode="decimal" maxLength={16} value={form.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '') })} /></div>
            <div><label style={lab} htmlFor="bl-no">Supplier's invoice number (optional)</label><input id="bl-no" style={inp} maxLength={60} value={form.bill_number} onChange={(e) => set({ bill_number: e.target.value })} /></div>
            <div><label style={lab} htmlFor="bl-date">Bill date</label><input id="bl-date" type="date" style={inp} value={form.bill_date} onChange={(e) => set({ bill_date: e.target.value })} /></div>
            <div><label style={lab} htmlFor="bl-due">Due on (optional)</label><input id="bl-due" type="date" style={inp} value={form.due_date} onChange={(e) => set({ due_date: e.target.value })} /></div>
          </div>
          <div><label style={lab} htmlFor="bl-note">Note (optional)</label><input id="bl-note" style={inp} maxLength={500} value={form.note} onChange={(e) => set({ note: e.target.value })} /></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" style={disabled(btnP, !!why || busy)} disabled={!!why || busy} onClick={save}>{busy ? 'Saving…' : 'Save bill'}</button>
            <button type="button" style={btnG} onClick={() => setForm(null)} disabled={busy}>Cancel</button>
            {why && <small style={{ color: ds.gray }}>{why}</small>}
          </div>
        </div>
      )}
      {data === null && <small style={{ color: ds.gray }}>Loading…</small>}
      {data && data.items.length === 0 && !form && <small style={{ color: ds.gray }}>No bills yet. Record one when a supplier sends you a bill.</small>}
      {(data?.items || []).map((b) => (
        <div key={b.id} style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 12, display: 'grid', gap: 8, opacity: b.status === 'void' ? 0.55 : 1 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <b style={{ color: ds.dark }}>{b.supplier_name || 'Supplier'}</b>{b.po_number && <span style={{ color: ds.gray }}> · {b.po_number}</span>}
              <div style={{ color: ds.gray, fontSize: 13.5 }}>{b.bill_number ? `Bill ${b.bill_number} · ` : ''}{niceDate(b.bill_date)}{b.due_date ? ` · due ${niceDate(b.due_date)}` : ''}</div>
            </div>
            <b style={{ color: ds.dark }}>{naira(b.amount)}</b>
            <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', alignSelf: 'center',
              background: b.status === 'paid' ? '#E5F6EC' : b.status === 'void' ? '#EEF2F5' : b.overdue ? '#FDE8E8' : '#FFF3E0',
              color: b.status === 'paid' ? '#1A7A40' : b.status === 'void' ? '#45566B' : b.overdue ? '#9B2C2C' : '#8A4B00' }}>
              {b.status === 'paid' ? `Paid ${niceDate(b.paid_at)}` : b.status === 'void' ? 'Cancelled' : b.overdue ? 'Overdue' : 'Unpaid'}</span>
          </div>
          {b.status === 'paid' && b.paid_note && <small style={{ color: ds.gray }}>{b.paid_note}</small>}
          {b.status === 'open' && payFor?.id !== b.id && (
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={{ ...btnG, minHeight: 38 }} disabled={busy} onClick={() => setPayFor({ id: b.id, paid_at: today(), note: '' })}>Mark as paid</button>
              <button type="button" style={{ ...btnG, minHeight: 38, color: ds.red }} disabled={busy} onClick={() => run(() => voidBill(b.id))}>Cancel bill</button>
            </div>
          )}
          {payFor?.id === b.id && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', background: '#F6F7FA', borderRadius: 10, padding: 10 }}>
              <div><label style={lab} htmlFor={`pd-${b.id}`}>Paid on</label><input id={`pd-${b.id}`} type="date" style={{ ...inp, minHeight: 40 }} value={payFor.paid_at} onChange={(e) => setPayFor({ ...payFor, paid_at: e.target.value })} /></div>
              <div style={{ flex: '1 1 200px' }}><label style={lab} htmlFor={`pn-${b.id}`}>How (optional)</label><input id={`pn-${b.id}`} style={{ ...inp, minHeight: 40 }} maxLength={300} placeholder="e.g. bank transfer" value={payFor.note} onChange={(e) => setPayFor({ ...payFor, note: e.target.value })} /></div>
              <button type="button" style={disabled({ ...btnP, minHeight: 40 }, busy)} disabled={busy} onClick={() => run(async () => { await payBill(b.id, { paid_at: payFor.paid_at || null, note: payFor.note.trim() || null }); setPayFor(null) })}>Save as paid</button>
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setPayFor(null)}>Cancel</button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
