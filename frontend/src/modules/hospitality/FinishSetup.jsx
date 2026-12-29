/**
 * frontend/src/modules/hospitality/FinishSetup.jsx
 * HOTEL-OPENING-STOCK-2: what is left after approval, on Home.
 * FINISH-GROUPS-1 (screens 101-104): three groups - needed before you start, finish within 30 days, and optional extras
 * from the plan. Only the first two count. Once they are done the list can be put away (Setup brings it back).
 */
import { useState } from 'react'
import { ChevronRight, CircleCheck, CircleDashed, PenLine } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card } from '../inventory/stockUi'

const TAGS = { now: ['#FCEBEA', '#9B2C2C'], soon: ['#FFF2DC', '#8A5300'], optional: ['#EEF0F4', '#5B6270'] }
const NAVY = '#14213D'   // SETUP-EXTRAS-2: the darker blue of the round buttons and the switch
const round = { width: 44, height: 44, flex: '0 0 44px', borderRadius: '50%', border: 0, padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }
const pill = { display: 'inline-flex', gap: 12, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderRadius: 999, border: `2px solid ${NAVY}`, background: '#fff', color: NAVY, fontSize: 14, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm }
const textButton = { border: 0, background: 'none', padding: 0, minHeight: 44, cursor: 'pointer', textAlign: 'left', fontSize: 14, fontWeight: 700, color: ds.tealDark, fontFamily: ds.fontDm }

export default function FinishSetup({ todo, hidden, planName, onGo, onHide }) {
  const [showDone, setShowDone] = useState(false)
  const [showMore, setShowMore] = useState(false)
  const list = todo || []
  const counted = list.filter((t) => !t.optional)
  const extras = list.filter((t) => t.optional)
  const done = counted.filter((t) => t.done).length
  const complete = done === counted.length
  if (!counted.length || (complete && hidden)) return null

  const row = { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: `1px solid ${ds.border}` }
  const words = { flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }
  const wide = { ...words, flex: '1 1 220px' }   // beside the switch: on a phone the switch drops below the words
  const tick = <CircleCheck size={22} color="#1B7A43" aria-label="Done" />

  // SETUP-EXTRAS-2: a switch shows what is done; round buttons open each line
  const toggle = (count) => (
    <button type="button" role="switch" aria-checked={showDone} onClick={() => setShowDone(!showDone)} style={{ ...pill, padding: '0 8px 0 18px' }}>
      Show done ({count})
      <span aria-hidden="true" style={{ width: 46, height: 26, borderRadius: 99, background: showDone ? NAVY : '#CBD3E1', position: 'relative' }}>
        <span style={{ position: 'absolute', left: showDone ? 23 : 3, top: 3, width: 20, height: 20, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transition: 'left .15s' }} />
      </span>
    </button>)

  const line = (t) => (
    <div key={t.key} style={row}>
      {t.done ? tick : <CircleDashed size={22} color={t.optional ? '#A7AEBB' : '#8A5300'} aria-label="Not done" />}
      <div style={words}>
        <b style={{ color: ds.dark }}>{t.title}</b>
        <div style={{ fontSize: 14, color: ds.gray }}>{t.text}</div>
      </div>
      {t.action && (
        <button type="button" aria-label={`${t.action} ${t.title}`} title={t.action} onClick={() => onGo(t)}
          style={{ ...round, background: t.done ? '#F0F2F6' : NAVY, color: t.done ? '#3D4556' : '#fff' }}>
          {t.done ? <PenLine size={18} aria-hidden="true" /> : <ChevronRight size={20} strokeWidth={2.4} aria-hidden="true" />}
        </button>)}
    </div>)

  const group = (id, title, tag, note, children) => (
    <div key={id}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0' }}>
        <h3 style={{ margin: 0, fontSize: 16, color: ds.dark }}>{title}</h3>
        <span style={{ fontSize: 12, fontWeight: 700, borderRadius: 999, padding: '2px 9px', background: TAGS[id][0], color: TAGS[id][1] }}>{tag}</span>
      </div>
      <div style={{ fontSize: 13, color: ds.gray, paddingBottom: 6 }}>{note}</div>
      {children}
    </div>)

  const now = counted.filter((t) => t.group !== 'soon')
  const soon = counted.filter((t) => t.group === 'soon')
  const nowDone = now.filter((t) => t.done)
  const more = extras.filter((t) => t.more)

  const optional = extras.length > 0 && group('optional', 'Optional extras', 'Optional',
    `${planName ? `From your ${planName} plan. ` : ''}Use any of them when you like.`,
    <>
      {extras.filter((t) => !t.more || showMore).map(line)}
      {more.length > 0 && (
        <div style={{ borderTop: `1px solid ${ds.border}` }}>
          <button type="button" aria-expanded={showMore} onClick={() => setShowMore(!showMore)} style={textButton}>
            {showMore ? 'Show fewer' : `Show ${more.length} more: ${more.map((t) => (t.title === 'HR' ? t.title : t.title.toLowerCase())).join(', ')}`}
          </button>
        </div>)}
    </>)

  return (
    <section style={{ ...card, marginBottom: 16, display: 'grid', gap: 14 }} aria-labelledby="finish-setup">
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
          <h2 id="finish-setup" style={{ margin: 0, fontSize: 18, color: ds.dark }}>{complete ? 'Your hotel is set up' : 'Finish setting up'}</h2>
          <span style={{ fontSize: 13, color: ds.gray, whiteSpace: 'nowrap' }}>{done} of {counted.length} must-dos done</span>
        </div>
        <div style={{ height: 8, borderRadius: 999, background: '#EEF0F4', marginTop: 10 }}>
          <div style={{ width: `${Math.round((done / counted.length) * 100)}%`, height: 8, borderRadius: 999, background: complete ? '#1B7A43' : ds.tealDark }} />
        </div>
      </div>
      {complete ? (
        <div>
          <div style={row}>
            {tick}
            <div style={wide}>
              <b style={{ color: ds.dark }}>Everything compulsory is done</b>
              <div style={{ fontSize: 14, color: ds.gray }}>The list below is only extras. Switch on Show done to see or change what was done.</div>
            </div>
            {toggle(done)}
          </div>
          {showDone && counted.map(line)}
        </div>
      ) : (
        <>
          {group('now', 'Needed before you start', 'Compulsory', 'Do these before your first booking or sale.', <>
            {now.filter((t) => !t.done).map(line)}
            {nowDone.length > 0 && (
              <div style={row}>
                {tick}
                <div style={wide}>
                  <b style={{ color: ds.dark }}>{nowDone.length} done</b>
                  <div style={{ fontSize: 14, color: ds.gray }}>{nowDone.map((t) => t.title).join(', ')}.</div>
                </div>
                {toggle(nowDone.length)}
              </div>)}
            {showDone && nowDone.map(line)}
          </>)}
          {soon.length > 0 && group('soon', 'Finish within 30 days', 'Compulsory', 'You can start working while these are open.', soon.map(line))}
        </>)}
      {optional}
      {complete && (
        <div style={{ ...row, paddingBottom: 0 }}>
          <span style={{ ...wide, fontSize: 13, color: ds.gray }}>Hiding this list changes nothing. You can open it again from Setup.</span>
          <button type="button" onClick={onHide} style={{ ...pill, padding: '0 20px' }}>Hide this list</button>
        </div>)}
    </section>
  )
}
