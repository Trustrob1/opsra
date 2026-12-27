/**
 * frontend/src/modules/hospitality/HotelChecks.jsx
 * HOTEL-CHECKS-1: what a waiting hotel must fix before Opsra can approve it, what is worth checking, and practice.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, errBox } from '../inventory/stockUi'
import { getHotelChecks, hospError } from '../../services/hospitality.service'
import HotelPractice from './HotelPractice'

const TAG = { ok: ['#E5F4EA', '#1B7A43', 'Passed'], fix: ['#FDE7E7', '#9B1C1C', 'Must fix'], warn: ['#FFF1D6', '#8A5300', 'Check this'],
  todo: ['#EEF0F4', '#5B6270', 'Not done'], done: ['#E5F4EA', '#1B7A43', 'Done'] }

function Line({ kind, title, detail, onFix, last }) {
  const [bg, fg, text] = TAG[kind]
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 0', borderBottom: last ? 0 : `1px solid ${ds.border}` }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: ds.dark }}>{title}</div>
        {detail && <div style={{ fontSize: 13, color: ds.gray, marginTop: 2, overflowWrap: 'anywhere' }}>{detail}</div>}
      </div>
      <span style={{ background: bg, color: fg, borderRadius: 999, padding: '4px 12px', fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}>{text}</span>
      {onFix && <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={onFix} aria-label={`Fix: ${title}`}>Fix</button>}
    </div>)
}

export default function HotelChecks({ phone, onFix }) {
  const [c, setC] = useState(null)
  const [err, setErr] = useState('')
  const [practising, setPractising] = useState(false)
  const load = useCallback(() => { getHotelChecks().then((x) => { setC(x); setErr('') }).catch((e) => setErr(hospError(e))) }, [])
  useEffect(() => { load() }, [load])

  if (practising) return <HotelPractice phone={phone} onBack={() => { setPractising(false); load() }} onFix={() => onFix('create')} />
  if (!c) return <div style={card}>{err ? <div style={errBox} role="alert">{err}</div> : 'Checking your hotel…'}</div>

  const h = { margin: '0 0 4px', fontSize: 17, color: ds.dark }
  const list = (items, bad) => items.map((x, i) => (
    <Line key={x.key} kind={x.ok ? 'ok' : bad} title={x.title} detail={x.detail} last={i === items.length - 1} onFix={x.fix ? () => onFix(x.fix) : undefined} />))
  const big = { minHeight: phone ? 52 : 44 }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: phone ? 22 : 26, color: ds.dark }}>Check your hotel</h2>
        <div style={{ color: ds.gray, fontSize: 14, marginTop: 4 }}>We check it before Opsra approves it.</div>
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div role="status" style={{ background: c.ok ? '#E5F4EA' : '#FDE7E7', color: c.ok ? '#1B5E36' : '#9B1C1C', borderRadius: 12, padding: '12px 14px', fontSize: 14, fontWeight: 700 }}>
        {c.ok ? 'All required checks passed. Opsra can now approve your hotel.' : `${c.must_fix} thing${c.must_fix === 1 ? '' : 's'} to fix before Opsra can approve your hotel.`}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(0,1fr)', gap: 14, alignItems: 'start' }}>
        <div style={card}><h3 style={h}>Needed for approval</h3>{list(c.required, 'fix')}</div>
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={card}><h3 style={h}>Worth checking</h3>{list(c.advice, 'warn')}</div>
          <div style={card}>
            <h3 style={h}>Try it out</h3>
            <Line kind={c.practice.booking ? 'done' : 'todo'} title="Make a practice booking" detail="Price a stay the way your front desk will" />
            <Line kind={c.practice.order ? 'done' : 'todo'} title="Make a practice order" detail="Ring up food and drinks from your menu" last />
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '8px 0' }}>
              <button type="button" style={{ ...btnP, ...big }} onClick={() => setPractising(true)}>Start practice</button>
              <button type="button" style={{ ...btnG, ...big }} onClick={load}>Check again</button>
            </div>
            <div style={{ fontSize: 14, color: ds.gray }}>Practice saves no booking, order, money or stock.</div>
          </div>
        </div>
      </div>
    </div>
  )
}
