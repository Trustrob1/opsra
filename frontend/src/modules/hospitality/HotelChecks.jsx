/**
 * frontend/src/modules/hospitality/HotelChecks.jsx
 * HOTEL-CHECKS-1: what a waiting hotel must fix before Opsra can approve it, what is worth checking, and practice.
 */
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeftRight, Banknote, BedDouble, CalendarDays, CircleAlert, CircleCheck, Copy, Landmark, Play, ReceiptText, RefreshCw, Users, UtensilsCrossed, Wrench } from 'lucide-react'
import { ds } from '../../utils/ds'
import { Tile, Pill } from '../hotelsignup/IconTile'
import { card, btnP, btnG, errBox } from '../inventory/stockUi'
import { getHotelChecks, hospError } from '../../services/hospitality.service'
import HotelPractice from './HotelPractice'

const TAG = { ok: ['ok', 'Passed'], fix: ['fix', 'Must fix'], warn: ['warn', 'Check this'], todo: ['none', 'Not done'], done: ['ok', 'Done'] }
const ICONS = { rooms: BedDouble, prices: Banknote, menu: UtensilsCrossed, staff: Users, menu_gaps: ArrowLeftRight, bank: Landmark, duplicates: Copy }

function Line({ icon, kind, title, detail, onFix, last }) {
  const [tone, text] = TAG[kind]
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '10px 0', borderBottom: last ? 0 : `1px solid ${ds.border}` }}>
      <Tile icon={icon} />
      <div style={{ flex: '1 1 140px', minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: ds.dark }}>{title}</div>
        {detail && <div style={{ fontSize: 13, color: ds.gray, marginTop: 2, overflowWrap: 'anywhere' }}>{detail}</div>}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginLeft: 'auto' }}>
        <Pill tone={tone}>{text}</Pill>
        {onFix && <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={onFix} aria-label={`Fix: ${title}`}><Wrench size={15} aria-hidden="true" />Fix</button>}
      </div>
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
    <Line key={x.key} icon={ICONS[x.key] || CircleAlert} kind={x.ok ? 'ok' : bad} title={x.title} detail={x.detail} last={i === items.length - 1} onFix={x.fix ? () => onFix(x.fix) : undefined} />))
  const big = { minHeight: phone ? 52 : 44 }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: phone ? 22 : 26, color: ds.dark }}>Check your hotel</h2>
        <div style={{ color: ds.gray, fontSize: 14, marginTop: 4 }}>We check it before Opsra approves it.</div>
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div role="status" style={{ background: c.ok ? '#E5F4EA' : '#FDE7E7', color: c.ok ? '#1B5E36' : '#9B1C1C', display: 'flex', gap: 10, alignItems: 'center', borderRadius: 12, padding: '12px 14px', fontSize: 14, fontWeight: 700 }}>
        {c.ok ? <CircleCheck size={20} aria-hidden="true" style={{ flex: '0 0 auto' }} /> : <CircleAlert size={20} aria-hidden="true" style={{ flex: '0 0 auto' }} />}
        {c.ok ? 'All required checks passed. Opsra can now approve your hotel.' : `${c.must_fix} thing${c.must_fix === 1 ? '' : 's'} to fix before Opsra can approve your hotel.`}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(0,1fr)', gap: 14, alignItems: 'start' }}>
        <div style={card}><h3 style={h}>Needed for approval</h3>{list(c.required, 'fix')}</div>
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={card}><h3 style={h}>Worth checking</h3>{list(c.advice, 'warn')}</div>
          <div style={card}>
            <h3 style={h}>Try it out</h3>
            <Line icon={CalendarDays} kind={c.practice.booking ? 'done' : 'todo'} title="Make a practice booking" detail="Price a stay the way your front desk will" />
            <Line icon={ReceiptText} kind={c.practice.order ? 'done' : 'todo'} title="Make a practice order" detail="Ring up food and drinks from your menu" last />
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '8px 0' }}>
              <button type="button" style={{ ...btnP, ...big }} onClick={() => setPractising(true)}><Play size={16} aria-hidden="true" />Start practice</button>
              <button type="button" style={{ ...btnG, ...big }} onClick={load}><RefreshCw size={15} aria-hidden="true" />Check again</button>
            </div>
            <div style={{ fontSize: 14, color: ds.gray }}>Practice saves no booking, order, money or stock.</div>
          </div>
        </div>
      </div>
    </div>
  )
}
