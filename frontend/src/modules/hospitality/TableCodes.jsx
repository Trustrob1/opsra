/**
 * frontend/src/modules/hospitality/TableCodes.jsx
 * HOSP-9a - one QR code per restaurant table. Anyone scans it to see the menu and order. Print the sheet and put each code on its table;
 * "New code" retires the old one if a table's code should stop working.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnG, btnP, disabled } from '../inventory/stockUi'
import { getTableCodes, newTableCode, getTableCodeQr, hospError } from '../../services/hospitality.service'

const tap = { minHeight: 44 }

export default function TableCodes({ property, setErr }) {
  const [tables, setTables] = useState(null)
  const [svgs, setSvgs] = useState({})
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return undefined
    let live = true
    getTableCodes(property.id).then(async (r) => {
      if (!live) return
      setTables(r)
      const got = {}
      for (const x of r) { try { got[x.table_id] = await getTableCodeQr(property.id, x.table_id) } catch { got[x.table_id] = '' } }
      if (live) setSvgs(got)
    }).catch((e) => { setTables([]); setErr(hospError(e)) })
    return () => { live = false }
  }, [open, property.id, setErr])
  const renew = async (r) => {
    if (!window.confirm(`Make a new code for ${r.name}? The printed code on that table will stop working.`)) return
    setBusy(r.table_id); setErr('')
    try {
      const n = await newTableCode(r.table_id)
      setTables((l) => l.map((x) => (x.table_id === r.table_id ? n : x)))
      setSvgs((s) => ({ ...s, [r.table_id]: '' }))
      setSvgs((s) => ({ ...s }))
      getTableCodeQr(property.id, r.table_id).then((v) => setSvgs((s) => ({ ...s, [r.table_id]: v })))
    } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  const print = () => {
    const w = window.open('', '_blank')
    if (!w) { setErr('Allow pop-ups to print the table codes.'); return }
    const cells = (tables || []).map((r) => `<div class="c"><div class="q">${svgs[r.table_id] || ''}</div><h2>${String(r.name).replace(/</g, '')}</h2><p>Scan to see the menu and order</p></div>`).join('')
    w.document.write(`<!doctype html><title>Table codes</title><style>body{font-family:system-ui,sans-serif;margin:0}.g{display:grid;grid-template-columns:repeat(2,1fr);gap:0}.c{border:1px dashed #bbb;padding:28px;text-align:center;page-break-inside:avoid}.q svg{width:220px;height:220px}h2{margin:10px 0 2px}p{margin:0;color:#555}</style><div class="g">${cells}</div>`)
    w.document.close()
    w.focus()
    setTimeout(() => w.print(), 400)
  }
  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div><div style={{ fontWeight: 800 }}>Table QR codes</div>
          <div style={{ color: ds.gray, fontSize: 14 }}>Put one on each table. Anyone can scan it, see the menu and order. You confirm every order.</div></div>
        <button type="button" style={{ ...btnG, ...tap }} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Hide codes' : 'Show codes'}</button>
      </div>
      {open && (tables === null ? <div style={{ marginTop: 10 }}>Loading…</div> : (
        <>
          <div style={{ margin: '10px 0' }}><button type="button" style={disabled({ ...btnP, ...tap }, !tables.length)} disabled={!tables.length} onClick={print}>Print all codes</button></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 10 }}>
            {tables.map((r) => (
              <div key={r.table_id} style={{ border: `1px solid ${ds.border}`, borderRadius: 10, padding: 10, textAlign: 'center' }}>
                <div style={{ width: 120, height: 120, margin: '0 auto' }} dangerouslySetInnerHTML={{ __html: (svgs[r.table_id] || '').replace(/ width="\d+" height="\d+"/, '').replace('<svg', '<svg width="120" height="120"') }} />
                <div style={{ fontWeight: 700 }}>{r.name}</div>
                <button type="button" style={{ ...btnG, ...tap, marginTop: 6 }} disabled={busy === r.table_id} onClick={() => renew(r)}>New code</button>
              </div>
            ))}
          </div>
        </>
      ))}
    </div>
  )
}
