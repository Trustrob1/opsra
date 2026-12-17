/** HR-2 — the week's roster for one department: draft it, then publish it. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, Printer, Search, Send, Share2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { getRoster, setRosterCell, copyRosterWeek, publishRoster, hrError } from '../../services/hr.service'
import { addDays, mondayOf, span, dayName, dayLong, box, boxHours, rosterText, boxColours } from './hrLogic'
import { Face, Tag, Empty } from './hrUi'
import RequestForm from './RequestForm'

const COLS = 'minmax(160px,1.6fr) repeat(7, minmax(72px,1fr)) 52px'
const square = { ...btnG, minHeight: 40, padding: '0 10px' }

function Box({ c, onClick, label }) {
  const [name, hours, tone] = box(c.cell, c.leave)
  const [bg, color] = boxColours(tone)
  return (
    <button type="button" disabled={c.gone || c.leave} onClick={onClick} aria-label={label}
      style={{ width: '100%', minHeight: 42, borderRadius: 8, border: tone === 'none' ? '1px dashed #C6CCD6' : 0, background: c.gone ? '#fff' : bg, color, fontFamily: ds.fontDm, fontSize: 12.5, fontWeight: 700, cursor: c.gone || c.leave ? 'default' : 'pointer', padding: 2, lineHeight: 1.25 }}>
      {c.gone ? '—' : <>{name || '+'}{hours && <span style={{ display: 'block', fontSize: 11, fontWeight: 600 }}>{hours}</span>}{c.asked && !c.leave && <span style={{ display: 'block', fontSize: 10.5, color: '#8A5200' }}>leave asked</span>}</>}
    </button>
  )
}

function CellPanel({ department, properties, person, c, onClose, onSaved, onLeave }) {
  const isMobile = useIsMobile()
  const cur = c.cell || {}
  const [pick, setPick] = useState(cur.kind === 'off' ? 'off' : cur.shift_id || '')
  const [area, setArea] = useState(cur.area || '')
  const [branch, setBranch] = useState(cur.property_id || department.property_id || '')
  const [rest, setRest] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = (kind) => {
    setBusy(true); setErr('')
    setRosterCell({ department_id: department.id, staff_id: person.id, day: c.day, kind, rest_of_week: rest,
      ...(kind === 'shift' ? { shift_id: pick, area: area || null, property_id: branch || null } : {}) })
      .then(onSaved).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  const choice = (id, title, sub, tone) => {
    const [bg, color] = boxColours(tone)
    return (
      <button key={id} type="button" aria-pressed={pick === id} onClick={() => setPick(id)}
        style={{ textAlign: 'left', borderRadius: 10, padding: '9px 12px', background: bg, color, border: `2px solid ${pick === id ? ds.teal : 'transparent'}`, cursor: 'pointer', fontFamily: ds.fontDm }}>
        <b style={{ fontSize: 14 }}>{title}</b><span style={{ display: 'block', fontSize: 12 }}>{sub}</span>
      </button>
    )
  }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title={`${person.name} · ${dayLong(c.day)}`}
      footer={<>
        {c.cell && <button type="button" disabled={busy} style={{ ...btnG, flex: 1 }} onClick={() => save('clear')}>Clear</button>}
        <button type="button" disabled={busy || !pick} style={disabled({ ...btnP, flex: 2 }, busy || !pick)} onClick={() => save(pick === 'off' ? 'off' : 'shift')}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 8 }}>
        {department.shifts.map((s) => choice(s.id, s.name, boxHours(s), box({ ...s, kind: 'shift' })[2]))}
        {choice('off', 'Off', 'Rest day', 'off')}
      </div>
      {!department.shifts.length && <div style={{ fontSize: 13.5, color: ds.gray }}>This department has no shifts yet. Add them under Departments.</div>}
      {pick && pick !== 'off' && department.areas.length > 0 && <Field label="Where"><select style={inp} value={area} onChange={(e) => setArea(e.target.value)}><option value="">Not set</option>{department.areas.map((a) => <option key={a}>{a}</option>)}</select></Field>}
      {pick && pick !== 'off' && properties.length > 1 && <Field label="Branch"><select style={inp} value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">Not set</option>{properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={rest} onChange={(e) => setRest(e.target.checked)} />Same for the rest of the week</label>
      <button type="button" style={{ ...btnG, alignSelf: 'start' }} onClick={() => onLeave({ staff_id: person.id, day: c.day })}>Record leave instead</button>
    </Panel>
  )
}

export default function RosterTab({ team, start }) {
  const isMobile = useIsMobile()
  const [deptId, setDeptId] = useState(start?.department_id || team.departments.find((d) => team.people.some((p) => p.department_id === d.id))?.id || team.departments[0]?.id || '')
  const [week, setWeek] = useState(start?.week || mondayOf(team.today))
  const [view, setView] = useState(null)
  const [tick, setTick] = useState(0)
  const [q, setQ] = useState('')
  const [pickDay, setPickDay] = useState(null)
  const [edit, setEdit] = useState(null)
  const [leave, setLeave] = useState(null)
  const [pub, setPub] = useState(false)
  const [tell, setTell] = useState(true)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const dept = team.departments.find((d) => d.id === deptId)

  useEffect(() => {
    if (!deptId) return undefined
    let live = true
    getRoster(deptId, week).then((r) => { if (live) { setView(r); setErr('') } }).catch((e) => { if (live) setErr(hrError(e, 'Could not load the roster.')) })
    return () => { live = false }
  }, [deptId, week, tick])
  const again = useCallback(() => { setEdit(null); setLeave(null); setTick((t) => t + 1) }, [])
  const move = (n) => { setWeek((w) => addDays(w, n * 7)); setPickDay(null); setMsg('') }

  if (!dept) return <div style={{ ...card, color: ds.gray }}>Add a department with its shifts first, under Departments.</div>
  const people = (view?.people || []).filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()))
  const days = view?.days || []
  const shortNames = (view?.cover || []).filter((c) => c.min_staff && c.counts.some((n) => n < c.min_staff)).map((c) => `${c.name} shift is short on ${c.counts.map((n, i) => (n < c.min_staff ? dayName(days[i]) : null)).filter(Boolean).join(', ')}.`)
  const noLogin = (view?.people || []).filter((p) => !p.has_login)
  const day = pickDay ?? Math.max(days.indexOf(view?.today), 0)

  const copy = () => { setBusy(true); setMsg(''); setErr(''); copyRosterWeek(deptId, week).then((r) => { setMsg(r.copied ? `${r.copied} boxes filled from last week.` : 'Nothing to copy: last week is empty or these boxes are already set.'); again() }).catch((e) => setErr(hrError(e))).finally(() => setBusy(false)) }
  const publish = () => { setBusy(true); setErr(''); publishRoster(deptId, week, tell).then((r) => { setPub(false); setMsg(`Published.${r.told ? ` ${r.told} ${r.told === 1 ? 'person' : 'people'} told.` : ''}`); again() }).catch((e) => setErr(hrError(e))).finally(() => setBusy(false)) }
  const whatsapp = () => window.open(`https://wa.me/?text=${encodeURIComponent(rosterText(dept.name, view))}`, '_blank', 'noopener')
  const print = () => {
    const w = window.open('', '_blank')
    if (!w) return
    const doc = w.document
    doc.title = `${dept.name} roster ${span(days[0], days[6])}`
    const style = doc.createElement('style')
    style.textContent = 'body{font-family:Arial,sans-serif;margin:24px}h1{font-size:18px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:6px 8px;font-size:12px;text-align:left}'
    doc.head.appendChild(style)
    const h = doc.createElement('h1'); h.textContent = doc.title; doc.body.appendChild(h)
    const table = doc.createElement('table')
    const row = (cells, tag) => { const tr = table.insertRow(); cells.forEach((t) => { const c = doc.createElement(tag); c.textContent = t; tr.appendChild(c) }) }
    row(['Name', ...days.map(dayName)], 'th')
    view.people.forEach((p) => row([p.name, ...p.cells.map((c) => (c.gone ? '' : box(c.cell, c.leave).slice(0, 2).join(' ').trim()))], 'td'))
    doc.body.appendChild(table)
    w.focus(); w.print()
  }
  const open = (p, c) => setEdit({ person: p, c })

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <select aria-label="Department" style={{ ...inp, width: 'auto', maxWidth: 230, flex: isMobile ? '1 1 100%' : 'none' }} value={deptId} onChange={(e) => { setDeptId(e.target.value); setView(null); setMsg('') }}>
          {team.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: isMobile ? '1 1 100%' : 'none' }}>
          <button type="button" aria-label="Week before" style={square} onClick={() => move(-1)}><ChevronLeft size={16} /></button>
          <b style={{ fontSize: 14.5, minWidth: 130, textAlign: 'center', flex: isMobile ? 1 : 'none' }}>{span(week, addDays(week, 6))}</b>
          <button type="button" aria-label="Week after" style={square} onClick={() => move(1)}><ChevronRight size={16} /></button>
        </div>
        {!isMobile && <span style={{ flex: 1 }} />}
        <button type="button" disabled={busy || !view} style={disabled({ ...square, flex: isMobile ? 1 : 'none' }, busy || !view)} onClick={copy}><Copy size={15} />Copy last week</button>
        {!isMobile && <button type="button" disabled={!view?.people.length} style={disabled(square, !view?.people.length)} onClick={print}><Printer size={15} />Print</button>}
        <button type="button" disabled={!view?.people.length} style={disabled({ ...square, flex: isMobile ? 1 : 'none' }, !view?.people.length)} onClick={whatsapp}><Share2 size={15} />Share</button>
        <button type="button" disabled={!view?.changed} style={disabled({ ...btnP, flex: isMobile ? '1 1 100%' : 'none' }, !view?.changed)} onClick={() => setPub(true)}><Send size={15} />Publish roster</button>
      </div>
      <ErrorBox>{err}</ErrorBox>
      {msg && <div role="status" style={{ background: ds.mint, color: ds.tealDark, borderRadius: 10, padding: '9px 12px', fontSize: 13.5, fontWeight: 600 }}>{msg}</div>}

      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '10px 14px', borderBottom: `1px solid ${ds.border}` }}>
          {view && (view.changed ? <Tag tone="warn">{view.published ? 'Changes not published yet' : 'Draft · staff can’t see it yet'}</Tag> : view.published ? <Tag tone="ok">Published</Tag> : <Tag>Not started</Tag>)}
          <span style={{ fontSize: 13, color: ds.gray }}>Tap a box to change it</span>
          <div style={{ position: 'relative', marginLeft: 'auto', flex: isMobile ? '1 1 100%' : '0 1 240px' }}>
            <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 11, top: 13 }} />
            <input style={{ ...inp, paddingLeft: 34 }} aria-label="Find a person" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {!view && !err && <div style={{ padding: 24, color: ds.gray }}><Loading list /></div>}
        {view && !view.people.length && <Empty>Nobody is in this department yet. Add them under Staff.</Empty>}

        {view && !isMobile && view.people.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 820 }}>
              <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 6, padding: '8px 14px', fontSize: 12.5, fontWeight: 700, color: ds.gray, background: '#FAFBFC', borderBottom: '1px solid #EEF0F4' }}>
                <div>Person</div>{days.map((d) => <div key={d} style={{ textAlign: 'center', color: d === view.today ? ds.teal : ds.gray }}>{dayName(d)}</div>)}<div style={{ textAlign: 'center' }}>Shifts</div>
              </div>
              {people.map((p) => (
                <div key={p.id} style={{ display: 'grid', gridTemplateColumns: COLS, gap: 6, alignItems: 'center', padding: '5px 14px', borderBottom: '1px solid #EEF0F4' }}>
                  <span style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}><Face name={p.name} size={30} />
                    <span style={{ minWidth: 0 }}><b style={{ display: 'block', fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</b><span style={{ display: 'block', fontSize: 12, color: ds.gray }}>{p.job_title || ''}</span></span></span>
                  {p.cells.map((c) => <Box key={c.day} c={c} label={`${p.name}, ${dayName(c.day)}`} onClick={() => open(p, c)} />)}
                  <b style={{ textAlign: 'center' }}>{p.shifts}</b>
                </div>
              ))}
              {view.cover.map((c) => (
                <div key={c.shift_id} style={{ display: 'grid', gridTemplateColumns: COLS, gap: 6, alignItems: 'center', padding: '7px 14px', borderBottom: '1px solid #EEF0F4', background: '#F8F9FB' }}>
                  <span><b style={{ fontSize: 13.5 }}>{c.name} shift</b><span style={{ display: 'block', fontSize: 12, color: ds.gray }}>needs {c.min_staff}</span></span>
                  {c.counts.map((n, i) => <b key={i} style={{ textAlign: 'center', color: n < c.min_staff ? '#9A4D00' : ds.dark }}>{n < c.min_staff ? `⚠ ${n}` : n}</b>)}
                  <span />
                </div>
              ))}
            </div>
          </div>
        )}

        {view && isMobile && view.people.length > 0 && <>
          <div style={{ display: 'flex', gap: 4, padding: '8px 10px', borderBottom: `1px solid ${ds.border}` }}>
            {days.map((d, i) => (
              <button key={d} type="button" aria-pressed={i === day} onClick={() => setPickDay(i)}
                style={{ flex: 1, minHeight: 44, borderRadius: 9, border: 0, background: i === day ? ds.teal : '#F6F7FA', color: i === day ? '#fff' : ds.dark, fontFamily: ds.fontDm, fontSize: 11.5, fontWeight: 700, padding: 2 }}>
                {dayName(d).replace(' ', '\n').split('\n').map((t) => <span key={t} style={{ display: 'block' }}>{t}</span>)}
              </button>
            ))}
          </div>
          {view.cover.map((c) => <div key={c.shift_id} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 14px', fontSize: 13, background: '#F8F9FB', borderBottom: '1px solid #EEF0F4' }}><span><b>{c.name}</b> needs {c.min_staff}</span><b style={{ color: c.counts[day] < c.min_staff ? '#9A4D00' : ds.dark }}>{c.counts[day] < c.min_staff ? '⚠ ' : ''}{c.counts[day]}</b></div>)}
          {people.map((p) => (
            <div key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '7px 12px', borderBottom: '1px solid #EEF0F4' }}>
              <Face name={p.name} size={32} />
              <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 14 }}>{p.name}</b><span style={{ display: 'block', fontSize: 12, color: ds.gray }}>{p.job_title || ''}</span></span>
              <span style={{ width: 104, flex: 'none' }}><Box c={p.cells[day]} label={`${p.name}, ${dayName(days[day])}`} onClick={() => open(p, p.cells[day])} /></span>
            </div>
          ))}
        </>}
      </div>

      {edit && <CellPanel department={dept} properties={team.properties} person={edit.person} c={edit.c} onClose={() => setEdit(null)} onSaved={again} onLeave={(preset) => { setEdit(null); setLeave(preset) }} />}
      {leave && <RequestForm types={team.types.filter((t) => t.is_active !== false)} today={team.today} people={team.people.filter((p) => p.department_id === deptId)} meStaffId={team.me_staff_id} preset={leave} onClose={() => setLeave(null)} onSaved={again} />}
      {pub && view && (
        <Panel isMobile={isMobile} onClose={() => setPub(false)} title={`Publish · ${span(days[0], days[6])}`}
          footer={<><button type="button" style={{ ...btnG, flex: 1 }} onClick={() => setPub(false)}>Cancel</button>
            <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={publish}>{busy ? 'Publishing…' : 'Publish'}</button></>}>
          <ErrorBox>{err}</ErrorBox>
          {shortNames.length > 0 && <div style={{ background: '#FFF3E0', color: '#8A5200', borderRadius: 10, padding: '9px 12px', fontSize: 13.5, fontWeight: 600 }}>{shortNames.join(' ')} You can still publish.</div>}
          <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} />
            <span><b>Tell the people whose shifts changed</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Notification in Opsra and on their phone</span></span></label>
          {noLogin.length > 0 && (
            <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <b style={{ fontSize: 14 }}>{noLogin.length} {noLogin.length === 1 ? 'person has' : 'people have'} no login</b>
              <span style={{ fontSize: 13, color: ds.gray }}>{noLogin.map((p) => p.name).join(', ')}. Share it with them.</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" style={btnG} onClick={whatsapp}><Share2 size={15} />Share to WhatsApp</button><button type="button" style={btnG} onClick={print}><Printer size={15} />Print for the board</button></div>
            </div>
          )}
        </Panel>
      )}
    </>
  )
}
