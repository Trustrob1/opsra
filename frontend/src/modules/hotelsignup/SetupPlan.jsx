/**
 * frontend/src/modules/hotelsignup/SetupPlan.jsx
 * HOTEL-SETUP-PLAN-1 - "Review your hotel setup": the owner checks each section of a saved draft, then creates it all at
 * once. What is missing is decided by the server. Opsra never fills in a price.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Plus, Trash2, Upload, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import Loading from '../../components/Loading'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { hospError } from '../../services/hospitality.service'
import { getSetupPlan, saveSetupPlan, createFromSetupPlan, getSetupTemplate, readSetupFile } from '../../services/hotelSetupPlan.service'
import { toDraft, fromDraft, badMoney, nairaText, mergeRows } from '../../utils/setupPlan'

const OUTLETS = [['restaurant', 'Restaurant'], ['bar', 'Bar'], ['room_service', 'Room service']]
const KINDS = [['', 'Choose…'], ['ingredient', 'Kitchen ingredient'], ['drink', 'Drink'], ['shop', 'Shop item'], ['consumable', 'Room supply']]
const UNITS = [['pcs', 'Pieces'], ['g', 'Weight (kg, g)'], ['ml', 'Liquid (L, ml)']]
const label = (list, id) => (list.find(([k]) => k === id) || [])[1] || ''

// What one line of each list section holds, and which plan key it is saved under.
const LISTS = {
  rooms: { key: 'room_types', add: 'Add a room type', blank: { name: '', count: '', max_guests: '2', start: '', prefix: '', floor: '', price_kobo: '', deposit_kobo: '' },
    fields: [['name', 'Room type'], ['count', 'Number of rooms', 'number'], ['max_guests', 'Guests per room', 'number'], ['floor', 'Floor (optional)'], ['prefix', 'Letters before the number (optional)'], ['start', 'First room number (optional)', 'number']] },
  prices: { key: 'room_types', fields: [['price_kobo', 'Price per night (₦)', 'money'], ['deposit_kobo', 'Caution deposit (₦, optional)', 'money']] },
  menu: { key: 'menu', add: 'Add a menu item', blank: { name: '', category: '', outlet: 'restaurant', price_kobo: '' },
    fields: [['name', 'Item'], ['price_kobo', 'Price (₦)', 'money'], ['outlet', 'Sold in', OUTLETS], ['category', 'Group (optional)']] },
  stock: { key: 'stock', add: 'Add a stock item', blank: { name: '', kind: '', unit: 'pcs' },
    fields: [['name', 'Item'], ['kind', 'Kind', KINDS], ['unit', 'Counted in', UNITS]] },
  staff: { key: 'staff', add: 'Add a person', blank: { name: '', email: '', job: '' },
    fields: [['name', 'Full name'], ['email', 'Email', 'email'], ['job', 'Job', 'jobs']] },
}

const NOTES = {
  prices: 'Opsra never fills in a price for you. Check each figure.',
  stock: 'List what you keep. Counts are entered after Opsra approves your hotel.',
  staff: 'Each person gets an email and sets their own password.',
}

function Tag({ section }) {
  const [bg, color, text] = section.status === 'missing' ? ['#FFF1D6', '#8A5300', `${section.missing} missing`]
    : section.status === 'ready' ? ['#E5F4EA', '#1B7A43', 'Ready'] : ['#EEF0F4', '#5B6270', 'Nothing yet']
  return <span style={{ background: bg, color, borderRadius: 999, padding: '4px 12px', fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>
}

// ───────────── reading a section ─────────────

function table(key, plan) {
  const types = plan.room_types
  if (key === 'hotel') {
    const h = plan.hotel
    return { cols: ['', ''], rows: [['Name', h.name || null], ['Kind', h.kind === 'shortlet' ? 'Shortlet' : 'Hotel'], ['Address', h.address || '—'], ['City', h.city || '—'], ['Phone', h.phone || '—'],
      ['Stock places', ['Main store', 'Linen room', h.kitchen && 'Kitchen', h.bar && 'Bar', h.minibars && 'Mini-bars'].filter(Boolean).join(', ')]], missing: ['Add a name'] }
  }
  if (key === 'rooms') return { cols: ['Room type', 'Rooms', 'Guests', 'Floor'], rows: types.map((t) => [t.name || null, t.count || null, t.max_guests || 2, t.floor || '—']), missing: ['Add a name', 'How many?'] }
  if (key === 'prices') return { cols: ['Room type', 'Price per night', 'Caution deposit'], rows: types.map((t) => [`${t.name || 'Room type'} · ${t.count || 0} rooms`, t.price_kobo ? `₦${nairaText(t.price_kobo)}` : null, t.deposit_kobo ? `₦${nairaText(t.deposit_kobo)}` : 'None']), missing: ['', 'Add a price'] }
  if (key === 'menu') return { cols: ['Item', 'Price', 'Sold in'], rows: plan.menu.map((m) => [m.name || null, m.price_kobo ? `₦${nairaText(m.price_kobo)}` : null, label(OUTLETS, m.outlet)]), missing: ['Add a name', 'Add a price'] }
  if (key === 'stock') return { cols: ['Item', 'Kind', 'Counted in'], rows: plan.stock.map((s) => [s.name || null, s.kind ? label(KINDS, s.kind) : null, label(UNITS, s.unit)]), missing: ['Add a name', 'Choose a kind'] }
  return { cols: ['Name', 'Email', 'Job'], rows: plan.staff.map((p) => [p.name || null, p.email || null, p.job || null]), missing: ['Add a name', 'Add an email', 'Choose a job'] }
}

function Reading({ section, plan, phone }) {
  const t = table(section.key, plan)
  if (!t.rows.length) return <div style={{ padding: 20, color: ds.gray }}>Nothing added yet. This section is optional{section.key === 'prices' ? ' once you have a room type' : ''}.</div>
  const flagged = new Set(section.problems.map((p) => p.index))
  const cols = section.key === 'hotel' ? '1fr 2fr' : `1.4fr repeat(${t.cols.length - 1}, 1fr)`
  return (
    <div>
      {!phone && section.key !== 'hotel' && (
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 12, padding: '12px 20px', borderBottom: `1px solid ${ds.border}`, fontSize: 13, color: ds.gray, fontWeight: 700 }}>
          {t.cols.map((c) => <span key={c}>{c}</span>)}
        </div>)}
      {t.rows.map((r, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: phone && section.key !== 'hotel' ? '1fr' : cols, gap: phone ? 4 : 12, padding: '12px 20px', borderBottom: `1px solid ${ds.border}`, fontSize: 15, color: ds.dark, background: flagged.has(i) && section.key !== 'hotel' ? '#FFF9EC' : 'transparent', overflowWrap: 'anywhere' }}>
          {r.map((cell, c) => (
            <span key={c} style={{ fontWeight: c === 0 ? 700 : 400, minWidth: 0 }}>
              {phone && c > 0 && section.key !== 'hotel' && <span style={{ color: ds.gray, fontSize: 13 }}>{t.cols[c]}: </span>}
              {cell ?? <b style={{ color: '#8A5300' }}>{t.missing[c] || t.missing[0]}</b>}
            </span>))}
        </div>))}
    </div>
  )
}

// ───────────── editing a section ─────────────

function Field({ id, title, type, value, onChange, jobs, warn, bare }) {
  const style = { ...inp, minHeight: 46, width: '100%', boxSizing: 'border-box', fontSize: 16, ...(warn ? { border: '2px solid #8A5300' } : {}) }
  const options = type === 'jobs' ? [['', 'Choose…'], ...jobs.map((j) => [j, j])] : Array.isArray(type) ? type : null
  return (
    <div style={{ minWidth: 0 }}>
      {!bare && <label style={lab} htmlFor={id}>{title}</label>}
      {options
        ? <select id={id} aria-label={bare ? title : undefined} style={style} value={value || ''} onChange={(e) => onChange(e.target.value)}>{options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        : <input id={id} aria-label={bare ? title : undefined} style={style} type={type === 'email' ? 'email' : 'text'} inputMode={type === 'number' ? 'numeric' : type === 'money' ? 'decimal' : undefined}
            placeholder={type === 'money' ? (title.includes('optional') ? 'None' : 'Add a price') : undefined} value={value || ''} onChange={(e) => onChange(e.target.value)} />}
    </div>
  )
}

// ───────────── many items from a spreadsheet (menu and stock) ─────────────

const SHEETS = { menu: 'Columns: Item, Price, Sold in, Group. Excel or CSV, up to 300 items.', stock: 'Columns: Item, Kind, Counted in. Excel or CSV, up to 300 items.' }

function UploadBar({ section, busy, onFile, onError }) {
  const input = useRef(null)
  const download = () => getSetupTemplate(section, 'xlsx').then((blob) => {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `opsra-${section}-template.xlsx`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }).catch(() => onError('The template could not be downloaded. Please try again.'))
  return (
    <div style={{ border: `1px solid ${ds.teal}`, background: ds.mint, borderRadius: 12, padding: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12 }}>
      <div style={{ flex: '1 1 240px' }}>
        <b style={{ color: ds.dark }}>Many items? Use Excel.</b>
        <div style={{ fontSize: 14, color: '#475569', marginTop: 2 }}>{SHEETS[section]}</div>
      </div>
      <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={download}><Download size={15} aria-hidden="true" />Download Excel template</button>
      <input ref={input} type="file" accept=".xlsx,.csv" aria-label="Choose a spreadsheet" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
      <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44 }} disabled={busy} onClick={() => input.current?.click()}><Upload size={15} aria-hidden="true" />{busy ? 'Reading…' : 'Upload file'}</button>
    </div>
  )
}

function Editor({ sectionKey, plan, jobs, phone, busy, firstFile, onSave, onCancel }) {
  const list = LISTS[sectionKey]
  const [hotel, setHotel] = useState(plan.hotel)
  const [rows, setRows] = useState(() => (list ? plan[list.key].map(toDraft) : []))
  const [err, setErr] = useState('')
  const [reading, setReading] = useState(false)
  const [read, setRead] = useState(null)        // what the last file held
  const sheet = !!SHEETS[sectionKey]
  const takeFile = (file) => {
    setErr(''); setRead(null)
    if (!/\.(xlsx|csv)$/i.test(file.name)) return setErr('Please use a .xlsx or .csv file.')
    setReading(true)
    return readSetupFile(sectionKey, file)
      .then((r) => { setRows((all) => mergeRows(all, r.rows, list.blank)); setRead({ name: file.name, count: r.rows.length, notes: r.notes }) })
      .catch((e) => setErr(hospError(e))).finally(() => setReading(false))
  }
  const started = useRef(false)
  useEffect(() => {          // a file chosen before the editor opened
    if (firstFile && !started.current) { started.current = true; takeFile(firstFile) }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const needs = (r) => (sectionKey === 'menu' ? !String(r.price_kobo).trim() : sectionKey === 'stock' ? !r.kind : false)
  const lacking = sheet ? rows.filter(needs).length : 0
  const compact = sheet && !phone            // one line per item on a wide screen
  const columns = sectionKey === 'menu' ? '2fr 1fr 1.35fr 1fr 40px' : '2fr 1.2fr 1.2fr 40px'
  const grid = { display: 'grid', gridTemplateColumns: phone ? '1fr' : 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }
  const set = (i, k, v) => setRows((all) => all.map((r, n) => (n === i ? { ...r, [k]: v } : r)))
  const save = () => {
    if (sectionKey === 'hotel') return onSave({ hotel })
    if (rows.some(badMoney)) return setErr('Write amounts as numbers, for example 35000.')
    // a line nobody typed anything into is dropped rather than reported as missing
    const typed = rows.filter((r) => !list.blank || Object.keys(list.blank).some((k) => String(r[k] ?? '') !== String(list.blank[k])))
    return onSave({ [list.key]: typed.map(fromDraft) })
  }
  return (
    <div style={{ padding: phone ? 0 : 20 }}>
      {sheet && <UploadBar section={sectionKey} busy={reading} onFile={takeFile} onError={setErr} />}
      {err && <div style={errBox} role="alert">{err}</div>}
      {read && (
        <div role="status" style={{ background: '#E5F4EA', color: '#1B5E36', borderRadius: 10, padding: '10px 14px', fontSize: 14, marginBottom: 12 }}>
          <b>{read.count} item{read.count === 1 ? '' : 's'} read from {read.name}.</b>{' '}
          {lacking ? `${lacking} need${lacking === 1 ? 's' : ''} ${sectionKey === 'menu' ? 'a price' : 'a kind'}. ` : ''}Check the list, then press Save.
          {read.notes.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18, color: '#8A5300' }}>{read.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </div>)}
      {sectionKey === 'hotel' && (
        <div style={card}>
          <div style={grid}>
            {[['name', 'Hotel name'], ['kind', 'Kind', [['hotel', 'Hotel'], ['shortlet', 'Shortlet']]], ['address', 'Address'], ['city', 'City'], ['phone', 'Phone']].map(([k, title, type]) => (
              <Field key={k} id={`sp-h-${k}`} title={title} type={type} value={hotel[k]} warn={k === 'name' && !hotel[k]} onChange={(v) => setHotel((h) => ({ ...h, [k]: v }))} />))}
          </div>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 14 }}>
            {[['kitchen', 'We have a kitchen'], ['bar', 'We have a bar'], ['minibars', 'Rooms have mini-bars']].map(([k, title]) => (
              <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44, color: ds.dark, fontSize: 15 }}>
                <input type="checkbox" checked={!!hotel[k]} onChange={(e) => setHotel((h) => ({ ...h, [k]: e.target.checked }))} />{title}</label>))}
          </div>
        </div>)}
      {list && rows.length === 0 && <div style={{ color: ds.gray, marginBottom: 12 }}>{sectionKey === 'prices' ? 'Add your room types under Rooms first.' : 'Nothing added yet.'}</div>}
      {compact && rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: columns, gap: 10, padding: '0 8px 6px', fontSize: 13, color: ds.gray, fontWeight: 700 }}>
          {list.fields.map(([k, title]) => <span key={k}>{title}</span>)}<span />
        </div>)}
      {compact && rows.map((r, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: columns, gap: 10, alignItems: 'center', padding: '6px 8px', borderRadius: 10, background: needs(r) ? '#FFF9EC' : 'transparent' }}>
          {list.fields.map(([k, title, type]) => (
            <Field key={k} id={`sp-${sectionKey}-${i}-${k}`} title={title} type={type} jobs={jobs} value={r[k]} bare
              warn={(k === 'price_kobo' && !String(r[k]).trim()) || (k === 'kind' && !r[k])} onChange={(v) => set(i, k, v)} />))}
          <button type="button" style={{ border: 0, background: 'none', color: ds.tealDark, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            onClick={() => setRows((all) => all.filter((_, n) => n !== i))} aria-label={`Remove ${r.name || `line ${i + 1}`}`}><X size={16} aria-hidden="true" /></button>
        </div>))}
      {list && !compact && rows.map((r, i) => (
        <div key={i} style={{ ...card, marginBottom: 12 }}>
          {sectionKey === 'prices' && <div style={{ marginBottom: 10 }}><b style={{ color: ds.dark }}>{r.name || `Room type ${i + 1}`}</b><div style={{ fontSize: 13, color: ds.gray }}>{r.count || 0} rooms</div></div>}
          <div style={grid}>
            {list.fields.map(([k, title, type]) => (
              <Field key={k} id={`sp-${sectionKey}-${i}-${k}`} title={title} type={type} jobs={jobs} value={r[k]} warn={(k === 'price_kobo' && !String(r[k]).trim()) || (k === 'kind' && !r[k])} onChange={(v) => set(i, k, v)} />))}
          </div>
          {list.add && <button type="button" style={{ ...btnG, minHeight: 40, marginTop: 10 }} onClick={() => setRows((all) => all.filter((_, n) => n !== i))} aria-label={`Remove ${r.name || `line ${i + 1}`}`}><Trash2 size={15} aria-hidden="true" />Remove</button>}
        </div>))}
      {list?.add && <button type="button" style={{ ...btnG, minHeight: 44, marginBottom: 14 }} onClick={() => setRows((all) => [...all, { ...list.blank }])}><Plus size={16} aria-hidden="true" />{list.add}</button>}
      {NOTES[sectionKey] && <p style={{ fontSize: 14, color: ds.gray, margin: '0 0 12px' }}>{NOTES[sectionKey]}</p>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" style={{ ...disabled(btnP, busy), minHeight: phone ? 52 : 44, width: phone ? '100%' : 'auto', justifyContent: 'center' }} disabled={busy || reading} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        {onCancel && <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  )
}

// ───────────── the screen ─────────────

function CountRow({ title, value }) {
  return <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: `1px solid ${ds.border}`, color: ds.dark }}><span>{title}</span><b>{value}</b></div>
}

export default function SetupPlan({ awaiting, onDone }) {
  const phone = useIsMobile()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(null)        // section key being looked at
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState(null)        // chosen on the read view, handed to the editor

  useEffect(() => { getSetupPlan().then(setData).catch((e) => setErr(hospError(e))) }, [])

  if (!data) return err ? <div style={errBox} role="alert">{err}</div> : <Loading icon="hotel" text="Opening your setup…" />

  const { plan, check, jobs } = data
  const waiting = check.sections.filter((s) => s.status === 'missing').length
  const current = check.sections.find((s) => s.key === open) || (phone ? null : check.sections.find((s) => s.status === 'missing') || check.sections[0])

  const pick = (key) => { setOpen(key); setEditing(false); setFile(null); setErr('') }
  const save = (changes) => {
    setBusy(true); setErr('')
    saveSetupPlan(changes).then((d) => { setData(d); setOpen(phone ? null : current.key); setEditing(false); setFile(null) }).catch((e) => setErr(hospError(e))).finally(() => setBusy(false))
  }
  const create = () => {
    setBusy(true); setErr('')
    createFromSetupPlan().then((r) => { setResult(r); setConfirm(false) }).catch((e) => setErr(hospError(e))).finally(() => setBusy(false))
  }

  const box = { ...card, maxWidth: 520, margin: '0 auto' }

  if (result) {
    return (
      <div style={box}>
        <h2 style={{ margin: '0 0 8px', fontSize: 19, color: ds.dark }}>{result.failed.length ? 'Your hotel is partly set up' : 'Your hotel is set up'}</h2>
        <CountRow title="Created" value={`${result.created_total} record${result.created_total === 1 ? '' : 's'}`} />
        <CountRow title="Already there, left as it was" value={result.existing.length} />
        <CountRow title="Could not be created" value={result.failed.length} />
        {result.failed.length > 0 && <ul style={{ paddingLeft: 20, color: '#9B2C2C', fontSize: 14 }}>{result.failed.map((f, i) => <li key={i}><b>{f.item}</b>: {f.why}</li>)}</ul>}
        {result.notes.map((n) => <p key={n} style={{ fontSize: 14, color: '#8A5300' }}>{n}</p>)}
        <p style={{ fontSize: 14, color: ds.gray }}>Pressing Create again adds only what is missing. Nothing is made twice.</p>
        {awaiting && <div style={{ background: '#FFF1D6', color: '#8A5300', borderRadius: 10, padding: 14, fontWeight: 600, marginBottom: 14 }}>Waiting for Opsra to approve your hotel.</div>}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnP, minHeight: 44 }} onClick={onDone}>Go to my hotel</button>
          <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setResult(null); getSetupPlan().then(setData).catch(() => {}) }}>Back to review</button>
        </div>
      </div>
    )
  }

  if (confirm) {
    const t = check.totals
    return (
      <div style={box}>
        <h2 style={{ margin: '0 0 8px', fontSize: 19, color: ds.dark }}>Create your hotel?</h2>
        {err && <div style={errBox} role="alert">{err}</div>}
        {[['Branches', t.branches], ['Room types', t.room_types], ['Rooms', t.rooms], ['Menu items', t.menu], ['Stock items', t.stock], ['Staff invites', t.staff]].map(([k, v]) => <CountRow key={k} title={k} value={v} />)}
        <p style={{ fontSize: 14, color: ds.gray }}>Anything you already have is left as it is. Each staff member gets an invite and sets their own password.{awaiting ? ' Bookings and sales stay closed until Opsra approves your hotel.' : ''}</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...disabled(btnP, busy), minHeight: 44 }} disabled={busy} onClick={create}>{busy ? 'Creating… this can take a minute' : 'Create my hotel'}</button>
          <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={() => setConfirm(false)}>Back to review</button>
        </div>
      </div>
    )
  }

  const heading = (
    <div style={{ marginBottom: 18 }}>
      <h1 style={{ margin: 0, fontSize: phone ? 22 : 26, color: ds.dark }}>Review your hotel setup</h1>
      <div style={{ fontSize: 15, color: ds.gray, marginTop: 4 }}>This is a draft. Check each section, then create it all at once.</div>
    </div>)

  const footer = (
    <div style={{ ...card, display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', marginTop: 18 }}>
      <div style={{ flex: '1 1 300px' }}>
        <b style={{ color: ds.dark }}>{waiting ? `${waiting} section${waiting === 1 ? ' still needs' : 's still need'} something` : 'Everything needed is here'}</b>
        <div style={{ fontSize: 14, color: ds.gray }}>Nothing is created until you press the button. You can leave and come back; your draft is saved.</div>
      </div>
      <button type="button" style={{ ...disabled(btnP, !check.can_create), minHeight: 44, width: phone ? '100%' : 'auto', justifyContent: 'center' }} disabled={!check.can_create} onClick={() => { setErr(''); setConfirm(true) }}>Create my hotel</button>
    </div>)

  const rowStyle = (on) => ({ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', width: '100%', minHeight: 52, padding: '0 14px', borderRadius: 10, border: 0, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, textAlign: 'left', color: ds.dark, background: on ? ds.mint : 'transparent', fontWeight: on ? 700 : 500 })
  const sectionList = (
    <nav aria-label="Setup sections" style={{ ...card, padding: 8, ...(phone ? {} : { flex: '0 0 300px' }) }}>
      {check.sections.map((s) => (
        <button key={s.key} type="button" aria-current={!phone && current.key === s.key ? 'page' : undefined} style={rowStyle(!phone && current.key === s.key)} onClick={() => pick(s.key)}>
          <span>{s.title}</span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Tag section={s} />{phone && <ChevronRight size={16} aria-hidden="true" />}</span>
        </button>))}
    </nav>)

  const problems = current && current.problems.length > 0 && (
    <ul style={{ margin: 0, padding: phone ? '0 0 12px 18px' : '12px 20px 0 38px', color: '#8A5300', fontSize: 14 }}>
      {current.problems.slice(0, 5).map((p, i) => <li key={i}>{p.text}</li>)}
      {current.problems.length > 5 && <li>and {current.problems.length - 5} more</li>}
    </ul>)

  if (phone) {
    if (!current) return <div>{heading}{sectionList}{footer}</div>
    return (
      <div>
        <button type="button" onClick={() => pick(null)} style={{ border: 0, background: 'none', padding: 0, minHeight: 44, fontSize: 15, color: ds.tealDark, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}><ChevronLeft size={16} aria-hidden="true" />All sections</button>
        <h1 style={{ margin: '4px 0 12px', fontSize: 22, color: ds.dark }}>{current.title}</h1>
        {err && <div style={errBox} role="alert">{err}</div>}
        {problems}
        {/* On a phone a section opens ready to type into */}
        <Editor key={current.key} sectionKey={current.key} plan={plan} jobs={jobs} phone busy={busy} onSave={save} />
      </div>
    )
  }

  return (
    <div>
      {heading}
      <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start' }}>
        {sectionList}
        <div style={{ ...card, padding: 0, flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: `1px solid ${ds.border}` }}>
            <h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{current.title}</h2>
            {!editing && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setOpen(current.key); setFile(null); setEditing(true) }}>Edit</button>}
          </div>
          {err && <div style={{ ...errBox, margin: '12px 20px 0' }} role="alert">{err}</div>}
          {problems}
          {editing
            ? <Editor key={current.key} sectionKey={current.key} plan={plan} jobs={jobs} phone={false} busy={busy} firstFile={file} onSave={save} onCancel={() => { setEditing(false); setFile(null) }} />
            : <>
                {SHEETS[current.key] && <div style={{ padding: '16px 20px 0' }}><UploadBar section={current.key} onError={setErr} onFile={(f) => { setOpen(current.key); setFile(f); setEditing(true) }} /></div>}
                <Reading section={current} plan={plan} phone={false} />{NOTES[current.key] && <div style={{ padding: '16px 20px', fontSize: 14, color: ds.gray }}>{NOTES[current.key]}</div>}</>}
        </div>
      </div>
      {footer}
    </div>
  )
}
