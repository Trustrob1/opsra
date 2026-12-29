/**
 * frontend/src/modules/hospitality/OpeningSheet.jsx
 * SETUP-COUNT-XL-1 (screens 128-129): "Count with Excel" on the Count step. Upload only fills the boxes; nothing is saved.
 */
import { useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { ds } from '../../utils/ds'
import { errBox } from '../inventory/stockUi'
import { getOpeningSheet, readOpeningSheet, hospError } from '../../services/hospitality.service'

const NAVY = '#14213D'
const pill = { display: 'inline-flex', gap: 8, alignItems: 'center', justifyContent: 'center', minHeight: 44, padding: '0 20px', borderRadius: 999, border: `2px solid ${NAVY}`, background: '#fff', color: NAVY, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: ds.fontDm }
const solid = { ...pill, background: NAVY, color: '#fff' }

export default function OpeningSheet({ branch, edit, result, onRead }) {
  const input = useRef(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const run = async (what, fn) => {
    setBusy(what); setErr('')
    try { await fn() } catch (e) { setErr(hospError(e)) }
    setBusy('')
  }
  const download = () => run('get', async () => {
    const blob = await getOpeningSheet(branch.id, edit)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `stock-count-${branch.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.xlsx`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  const take = (file) => {
    if (!file) return
    if (!/\.(xlsx|csv)$/i.test(file.name)) { setErr('Please use a .xlsx or .csv file.'); return }
    run('read', async () => onRead(await readOpeningSheet(branch.id, file, edit)))
  }
  const upload = (label, style) => (
    <button type="button" style={style} disabled={!!busy} onClick={() => input.current?.click()}>
      <Upload size={16} aria-hidden="true" />{busy === 'read' ? 'Reading…' : label}</button>)
  const found = result?.issues?.length || 0

  return (
    <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
      <input ref={input} type="file" accept=".xlsx,.csv" aria-label="Choose the filled sheet" style={{ display: 'none' }} onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
      {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
      {!result ? (
        <div style={{ border: `1px solid ${ds.border}`, borderRadius: 14, padding: 14, background: '#F8FAFD' }}>
          <b style={{ fontSize: 15, color: ds.dark }}>Count with Excel</b>
          <ol style={{ fontSize: 13.5, color: ds.gray, margin: '6px 0 12px', paddingLeft: 20, lineHeight: 1.6 }}>
            <li>Download the sheet for {branch.name}. Your items are already in it.</li>
            <li>Fill in the number at each place.</li>
            <li>Upload it. It replaces what is in the boxes, and you check them before anything is saved.</li>
          </ol>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" style={pill} disabled={!!busy} onClick={download}><Download size={16} aria-hidden="true" />{busy === 'get' ? 'Preparing…' : 'Download sheet'}</button>
            {upload('Upload filled sheet', solid)}
          </div>
        </div>
      ) : (
        <>
          <div role="status" style={{ borderRadius: 14, padding: 14, background: '#F0F8F3' }}>
            <b style={{ fontSize: 15, color: '#1B7A43' }}>{result.filled} {result.filled === 1 ? 'item' : 'items'} filled in from your sheet</b>
            <div style={{ fontSize: 13, color: ds.gray }}>Filled boxes are blue. Nothing is saved yet.</div>
            {!found && <div style={{ marginTop: 10 }}>{upload('Upload again', pill)}</div>}
          </div>
          {found > 0 && (
            <div style={{ borderRadius: 14, padding: 14, background: '#FFF8EA', color: '#8A5300', fontSize: 14 }}>
              <b>{found + (result.more || 0)} {found + (result.more || 0) === 1 ? 'row needs' : 'rows need'} a look</b>
              {result.issues.map((x, n) => <div key={n} style={{ marginTop: 4, overflowWrap: 'anywhere' }}>{x}</div>)}
              {result.more > 0 && <div style={{ marginTop: 4 }}>and {result.more} more.</div>}
              <div style={{ marginTop: 10 }}>{upload('Upload again', pill)}</div>
            </div>)}
        </>)}
    </div>
  )
}
