/**
 * frontend/src/modules/hotelsignup/SellPoints.jsx
 * HOTEL-SELL-POINTS-1: two optional parts of the set-up review. "Where you sell" asks, for each branch, where guests pay,
 * where drinks are kept and who sells. "Prices at each place" holds only the prices that differ from the normal one.
 */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnG } from '../inventory/stockUi'
import { nairaText, toKoboOrNull, priceKey, sellersFor, sellable, branchTitle, POINT_NAMES, MAX_POINTS } from '../../utils/setupPlan'

const pill = (on) => ({ minHeight: 44, padding: '0 16px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 15, fontWeight: 700,
  border: `1px solid ${on ? ds.tealDark : ds.border}`, background: on ? ds.tealDark : '#fff', color: on ? '#fff' : ds.tealDark })
const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }

function Question({ n, title, sub, children }) {
  return (
    <div role="group" aria-label={title} style={{ ...card, marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 10 }}>
        <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: '50%', background: '#EAF1FD', color: '#173E8C', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}>{n}</span>
        <div style={{ minWidth: 0 }}>
          <b style={{ fontSize: 16, color: ds.dark }}>{title}</b>
          {sub && <div style={{ fontSize: 13, color: ds.gray }}>{sub}</div>}
        </div>
      </div>
      <div style={{ marginTop: 10 }}>{children}</div>
    </div>)
}

function Choice({ name, checked, onPick, title, sub }) {
  return (
    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', border: `1px solid ${checked ? ds.tealDark : ds.border}`, borderRadius: 12, padding: '10px 12px', cursor: 'pointer', background: checked ? ds.mint : '#fff', minHeight: 44, boxSizing: 'border-box' }}>
      <input type="radio" name={name} checked={checked} onChange={onPick} style={{ width: 20, height: 20, marginTop: 1, flex: '0 0 auto' }} />
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontSize: 15, color: ds.dark }}>{title}</b>{sub && <span style={{ display: 'block', fontSize: 13, color: ds.gray }}>{sub}</span>}</span>
    </label>)
}

export function PointsEditor({ plan, branch, index, first, phone, onPatch }) {
  const [other, setOther] = useState('')
  const points = branch.points || []
  const main = points.find((p) => p.name === branch.stock_point) || points[0]
  const sellers = sellersFor(plan, branch.id)
  const has = (name) => points.some((p) => p.name.toLowerCase() === name.toLowerCase())
  const put = (next, stock = main?.name) => onPatch({ points: next, stock_point: next.some((p) => p.name === stock) ? stock : next[0]?.name || '' })
  const change = (name, values) => put(points.map((p) => (p.name === name ? { ...p, ...values } : p)))
  const add = (name) => { const n = name.trim().slice(0, 40); if (n && !has(n) && points.length < MAX_POINTS) put([...points, { name: n, stock: 'main', staff_mode: 'all', staff: [] }]) }
  const toggle = (name) => (has(name) ? put(points.filter((p) => p.name.toLowerCase() !== name.toLowerCase())) : add(name))
  const names = [...POINT_NAMES, ...points.map((p) => p.name).filter((n) => !POINT_NAMES.some((x) => x.toLowerCase() === n.toLowerCase()))]
  const addOther = () => { add(other); setOther('') }
  const rest = points.filter((p) => p !== main)
  const branchName = branchTitle(plan, index)
  return (
    <div>
      {index > 0 && !points.length && first?.points?.length > 0 && (
        <button type="button" style={{ ...btnG, minHeight: 44, marginBottom: 12 }}
          onClick={() => onPatch({ points: first.points.map((p) => ({ ...p, staff_mode: 'all', staff: [] })), stock_point: first.stock_point })}>
          Use the same places as {branchTitle(plan, 0)}
        </button>)}
      <Question n="1" title="Where do guests pay for things?" sub="Pick every place that sells, even if it only sells a few things.">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {names.map((n) => <button key={n} type="button" aria-pressed={has(n)} style={pill(has(n))} onClick={() => toggle(n)}>{n}</button>)}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <input aria-label="Another place" placeholder="Another place" value={other} onChange={(e) => setOther(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOther() } }} style={{ ...inp, minHeight: 44, fontSize: 16, flex: '1 1 180px', minWidth: 0, maxWidth: phone ? 'none' : 280 }} />
          <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={addOther}><Plus size={16} aria-hidden="true" />Add</button>
        </div>
      </Question>
      {points.length > 1 && (
        <Question n="2" title="Where are drinks and shop goods kept?" sub="Choose the main one. It can be the front desk.">
          <div style={two}>{points.map((p) => <Choice key={p.name} name={`stock-${branch.id}`} title={p.name} checked={p === main} onPick={() => put(points.map((x) => (x.name === p.name ? { ...x, stock: 'main' } : x)), p.name)} />)}</div>
        </Question>)}
      {rest.map((p) => (
        <Question key={p.name} n="3" title={`${p.name}: whose drinks does it sell?`}>
          <div style={two}>
            <Choice name={`own-${branch.id}-${p.name}`} title={`Those kept at ${main.name}`} sub={`A sale comes off ${main.name}.`} checked={p.stock !== 'own'} onPick={() => change(p.name, { stock: 'main' })} />
            <Choice name={`own-${branch.id}-${p.name}`} title="Its own" sub="Counted separately." checked={p.stock === 'own'} onPick={() => change(p.name, { stock: 'own' })} />
          </div>
        </Question>))}
      {points.length > 0 && <>
        <Question n={points.length > 1 ? '4' : '2'} title="Is food sold?">
          <div style={two}>
            <Choice name={`food-${branch.id}`} title="Yes, from one kitchen" sub="Food orders go to that kitchen." checked={!!branch.kitchen} onPick={() => onPatch({ kitchen: true })} />
            <Choice name={`food-${branch.id}`} title="No food here" checked={!branch.kitchen} onPick={() => onPatch({ kitchen: false })} />
          </div>
        </Question>
        <Question n={points.length > 1 ? '5' : '3'} title="Who sells at each place?" sub="You can change this later.">
          {points.map((p) => (
            <div key={p.name} role="group" aria-label={`Who sells at ${p.name}`} style={{ padding: '8px 0', borderTop: `1px solid ${ds.border}` }}>
              <div style={{ fontWeight: 700, color: ds.dark, marginBottom: 6 }}>{p.name}</div>
              <div style={two}>
                <Choice name={`who-${branch.id}-${p.name}`} title="All staff" checked={p.staff_mode !== 'chosen'} onPick={() => change(p.name, { staff_mode: 'all' })} />
                <Choice name={`who-${branch.id}-${p.name}`} title="Only chosen staff" sub="Pick them by name." checked={p.staff_mode === 'chosen'} onPick={() => change(p.name, { staff_mode: 'chosen' })} />
              </div>
              {p.staff_mode === 'chosen' && (sellers.length
                ? <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 8 }}>
                    {sellers.map((s) => (
                      <label key={s.email} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44, color: ds.dark }}>
                        <input type="checkbox" style={{ width: 20, height: 20 }} checked={(p.staff || []).includes(s.email)}
                          onChange={(e) => change(p.name, { staff: e.target.checked ? [...(p.staff || []), s.email] : p.staff.filter((x) => x !== s.email) })} />{s.name} · {s.job}
                      </label>))}
                  </div>
                : <div style={{ fontSize: 14, color: '#8A5300', marginTop: 8 }}>Add your front desk, cashier or waiter staff under Staff first, then pick them here.</div>)}
            </div>))}
        </Question>
        <div style={{ ...card, marginBottom: 12, fontSize: 14, color: ds.gray }}>
          <b style={{ color: ds.dark }}>So in {branchName}</b>
          <div style={{ marginTop: 4 }}>
            {points.map((p) => `A drink sold at ${p.name} comes off ${p === main || p.stock !== 'own' ? main.name : p.name}.`).join(' ')}
            {branch.kitchen ? ' Food is made in the kitchen.' : ''}
          </div>
        </div>
      </>}
    </div>)
}

export function PlacePricesEditor({ plan, branch, phone, prices, onPrices, onGo }) {
  const points = branch.points || []
  const items = sellable(plan)
  const saved = Object.values(prices).some((r) => r.branch === branch.id && (String(r.price).trim() || r.not_sold))
  const [differs, setDiffers] = useState({})
  const [at, setAt] = useState('')
  const [extra, setExtra] = useState('')
  if (!points.length || !items.length) {
    const need = !points.length ? ['points', 'Add the places you sell at first.', 'Go to Where you sell'] : ['menu', 'Add your menu first.', 'Go to Menu']
    return (
      <div style={{ ...card, marginBottom: 12, textAlign: 'center' }}>
        <div style={{ color: ds.gray, marginBottom: 10 }}>{need[1]}</div>
        <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => onGo(need[0])}>{need[2]}</button>
      </div>)
  }
  const point = points.find((p) => p.name === at) || points[0]
  const open = differs[branch.id] ?? saved
  const row = (item) => prices[priceKey(branch.id, point.name, item.name)] || { price: '', not_sold: false }
  const put = (item, values) => onPrices((all) => {
    const key = priceKey(branch.id, point.name, item.name)
    return { ...all, [key]: { branch: branch.id, point: point.name, item: item.name, price: '', not_sold: false, ...all[key], ...values } }
  })
  const same = () => {
    setDiffers((d) => ({ ...d, [branch.id]: false }))
    onPrices((all) => Object.fromEntries(Object.entries(all).filter(([, r]) => r.branch !== branch.id)))
  }
  const addToAll = () => {
    const more = toKoboOrNull(extra)
    if (!more) return
    items.forEach((m) => { if (m.price_kobo && !row(m).not_sold) put(m, { price: nairaText(m.price_kobo + more) }) })
  }
  const grid = { display: 'grid', gridTemplateColumns: 'minmax(140px,1.4fr) 110px minmax(120px,1fr) 140px', gap: 12, alignItems: 'center' }
  return (
    <div>
      <div role="group" aria-label="Does any place charge differently?" style={{ ...card, marginBottom: 12 }}>
        <b style={{ fontSize: 16, color: ds.dark }}>Does any place charge differently?</b>
        <div style={{ ...two, marginTop: 10 }}>
          <Choice name={`differs-${branch.id}`} title="Same price everywhere" sub="Nothing more to fill in." checked={!open} onPick={same} />
          <Choice name={`differs-${branch.id}`} title="Some places differ" sub="Fill in only what changes." checked={open} onPick={() => setDiffers((d) => ({ ...d, [branch.id]: true }))} />
        </div>
      </div>
      {open && (
        <div style={{ ...card, marginBottom: 12 }}>
          <div role="group" aria-label="Place" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {points.map((p) => <button key={p.name} type="button" aria-pressed={p === point} style={pill(p === point)} onClick={() => setAt(p.name)}>{p.name}</button>)}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
            <input aria-label="Amount to add to every price" inputMode="decimal" placeholder="Amount ₦" value={extra} onChange={(e) => setExtra(e.target.value)} style={{ ...inp, minHeight: 44, fontSize: 16, width: 130 }} />
            <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={addToAll}><Plus size={16} aria-hidden="true" />Add this to every price</button>
          </div>
          <div style={{ marginTop: 10 }}>
            {!phone && <div style={{ ...grid, fontSize: 13, color: ds.gray, fontWeight: 700, padding: '8px 0 4px' }}><span>Menu item</span><span>Normal price</span><span>{point.name} price ₦</span><span /></div>}
            {items.map((m) => {
              const r = row(m)
              const normal = m.price_kobo ? `₦${nairaText(m.price_kobo)}` : 'No price yet'
              const box = (
                <input aria-label={`${point.name} price of ${m.name}`} inputMode="decimal" disabled={r.not_sold} placeholder={r.not_sold ? 'Not sold' : 'Same as normal'}
                  value={r.not_sold ? '' : r.price} onChange={(e) => put(m, { price: e.target.value })} style={{ ...inp, minHeight: 44, fontSize: 16, width: '100%', boxSizing: 'border-box' }} />)
              const off = (
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44, fontSize: 13, color: ds.gray, whiteSpace: 'nowrap' }}>
                  <input type="checkbox" aria-label={`${m.name} is not sold at ${point.name}`} style={{ width: 20, height: 20 }} checked={!!r.not_sold} onChange={(e) => put(m, { not_sold: e.target.checked })} />Not sold here</label>)
              return phone ? (
                <div key={m.name} style={{ padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>
                  <b style={{ color: ds.dark, overflowWrap: 'anywhere' }}>{m.name}</b>
                  <div style={{ fontSize: 13, color: ds.gray, marginBottom: 6 }}>Normal {normal}</div>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><div style={{ flex: 1, minWidth: 0 }}>{box}</div>{off}</div>
                </div>
              ) : (
                <div key={m.name} style={{ ...grid, padding: '8px 0', borderTop: `1px solid ${ds.border}` }}>
                  <b style={{ color: ds.dark, minWidth: 0, overflowWrap: 'anywhere' }}>{m.name}</b><span>{normal}</span>{box}{off}
                </div>)
            })}
          </div>
          <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>An empty box means the normal price. You can change any price later on the Menu. Many items? Use “Download my list” under Menu or Stock and fill the price columns.</div>
        </div>)}
    </div>)
}
