/**
 * frontend/src/modules/hospitality/BranchesOverview.jsx
 * BRANCHES-4a — "All branches" on Home: each branch side by side, the totals and what needs a look. Refreshes every minute.
 */
import { useCallback, useEffect, useState } from 'react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { card, lab, btnG, nairaShort } from '../inventory/stockUi'
import { getBranchesOverview, hospError, toNaira } from '../../services/hospitality.service'
import { useBranchStore } from './branchStore'
import { branchColour } from './branchColours'
import { goHosp } from './hospNav'
import BranchesCompare from './BranchesCompare'   // BRANCHES-4b

const money = (k) => (k === null || k === undefined ? '—' : nairaShort(toNaira(k)))

function Figure({ label, value, note, warn, dark }) {
  return (
    <div>
      <div style={{ ...lab, marginBottom: 2, color: dark ? '#C9D0DC' : ds.gray }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color: dark ? '#fff' : ds.dark }}>{value}</div>
      {note && <div style={{ fontSize: 13, color: warn ? '#8A5A00' : ds.gray, fontWeight: warn ? 600 : 400 }}>{note}</div>}
    </div>
  )
}

function Tag({ name, at }) {
  const c = branchColour(at)
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 12px', borderRadius: 999, background: c.bg, color: c.ink, fontSize: 13.5, fontWeight: 700 }}>
      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 999, background: c.dot }} />{name}
    </span>
  )
}

const grid = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 14 }

export default function BranchesOverview() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => {
    getBranchesOverview().then((x) => { setD(x); setErr('') }).catch((e) => setErr(hospError(e)))
  }, [])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])

  const open = (branchId, go, params) => {
    useBranchStore.getState().setBranch(branchId)
    if (go) goHosp(go, params)
  }

  if (!d) return err ? <div role="alert" style={{ color: '#9B2C2C', fontSize: 14 }}>{err}</div> : <div style={{ color: ds.gray }}><Loading icon="hotel" text="Getting today’s numbers from each branch…" /></div>
  const needs = d.branches.flatMap((b, at) => b.needs.map((n, i) => ({ ...n, key: `${b.id}-${i}`, branch: b, at })))
  const t = d.totals
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {err && <div role="alert" style={{ color: '#9B2C2C', fontSize: 14 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        {d.branches.map((b, at) => (
          <section key={b.id} aria-label={b.name} style={{ ...card, flex: '1 1 300px', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Tag name={b.name} at={at} />
              <span style={{ flex: 1 }} />
              <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => open(b.id)}>Open</button>
            </div>
            <div style={{ ...grid, marginTop: 16 }}>
              <Figure label="Rooms in use" value={`${b.rooms_in_use} of ${b.rooms_total}`} />
              <Figure label="Short stays today" value={b.short_stays_today} warn={b.short_stays_over > 0}
                note={b.short_stays_over > 0 ? `${b.short_stays_over} over time` : b.short_stays_running > 0 ? `${b.short_stays_running} running now` : ''} />
              <Figure label="Sales today" value={money(b.sales_kobo)} note="before VAT" />
              <Figure label="Cash taken today" value={money(b.cash_kobo)} />
            </div>
          </section>))}
      </div>

      <section aria-label="All branches together" style={{ ...card, background: '#1B1F28', borderColor: '#1B1F28', display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ ...lab, marginBottom: 0, color: '#C9D0DC' }}>{d.branches.length === 2 ? 'Both branches' : `All ${d.branches.length} branches`}</div>
        <Figure dark label="Rooms in use" value={`${t.rooms_in_use} of ${t.rooms_total}`} />
        <Figure dark label="Short stays" value={t.short_stays_today} />
        <Figure dark label="Sales today" value={money(t.sales_kobo)} />
        <Figure dark label="Cash taken today" value={money(t.cash_kobo)} />
      </section>

      <section aria-label="Needs a look" style={card}>
        <h2 style={{ margin: '0 0 4px', fontSize: 16, color: ds.dark }}>Needs a look</h2>
        {needs.length === 0 && <div style={{ color: ds.gray, fontSize: 14, padding: '8px 0' }}>Nothing right now.</div>}
        {needs.map((n) => (
          <div key={n.key} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: `1px solid ${ds.border}`, padding: '10px 0' }}>
            <Tag name={n.branch.name} at={n.at} />
            <div style={{ flex: '1 1 220px', minWidth: 0, fontSize: 14.5, color: ds.dark }}>{n.text}</div>
            <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => open(n.branch.id, n.go, n.params)}>Open</button>
          </div>))}
      </section>

      <BranchesCompare branches={d.branches} />
    </div>
  )
}
