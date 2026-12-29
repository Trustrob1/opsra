/**
 * frontend/src/modules/hospitality/OpeningStock.jsx
 * HOTEL-OPENING-STOCK-1 / 2: after approval, three short steps. Count what is at each place, give drinks and shop items a
 * selling price, check and save. Nothing is stock or on sale before Save.
 */
import { Fragment, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, CircleAlert, Clock, Lightbulb, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import AddOpeningItem from './AddOpeningItem'   // SETUP-EDIT-2
import EditOpeningItem, { EditIcon } from './EditOpeningItem'   // SETUP-EDIT-3
import EditPlaces from './EditPlaces'   // SETUP-EDIT-5
import OpeningSheet from './OpeningSheet'   // SETUP-COUNT-XL-1
import { addOpeningStock, closeOpeningStock, keepOpeningDraft, hospError, getOpeningStock, createSection, updateSection } from '../../services/hospitality.service'
import { STORE, keyOf, isBad, amount, boxesOf, boxValue, stockLines, saleLines, bigWeight, priceOf, placePriceOf, editBranch, changeLines } from './openingStockLogic'

const STEPS = ['Count', 'Selling prices', 'Check and save']
const GROUP = {
  sell: ['Drinks and shop items', 'Count them where they are sold from.'],
  ingredient: ['Kitchen ingredients', 'Used for cooking.'],
  consumable: ['Room supplies', 'Used when rooms are cleaned.'],
}
const KIND = { drink: 'Drink', shop: 'Shop item' }
const UNIT = { pcs: 'pieces', kg: 'kg', L: 'litres', g: 'grams', ml: 'ml' }
const link = { background: 'none', border: 0, padding: '8px 0', minHeight: 40, cursor: 'pointer', color: ds.tealDark, fontWeight: 700, fontSize: 14, fontFamily: ds.fontDm }

export default function OpeningStock({ data, phone, start, onData, onDone }) {
  const edit = start?.edit           // SETUP-EDIT-1: 'count' (one branch) or 'prices', opened again from the Home list
  const branches = edit === 'prices' ? [] : edit === 'count'
    ? (data.branches || []).filter((b) => b.id === start.branch).map(editBranch).filter((b) => b.items)
    : (data.branches || []).filter((b) => b.items)
  const sales = edit === 'count' ? [] : data.sales || []
  const points = data.points || []
  const steps = [branches.length ? 0 : null, sales.length ? 1 : null, 2].filter((s) => s !== null)
  const draft = edit ? {} : data.draft || {}
  const [step, setStep] = useState(steps.includes(start?.step) ? start.step : steps[0])
  const [tab, setTab] = useState(branches.find((b) => b.id === start?.branch)?.id || branches[0]?.id)
  const [counts, setCounts] = useState(draft.counts || {})
  const [costs, setCosts] = useState(draft.costs || {})
  const [prices, setPrices] = useState(draft.prices || {})
  const [showCost, setShowCost] = useState(!!Object.keys(draft.costs || {}).length)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState('')          // the line whose pencil is open
  const [sheets, setSheets] = useState({})            // SETUP-COUNT-XL-1: branch -> what its uploaded sheet filled in
  const [err, setErr] = useState('')
  const branch = branches.find((b) => b.id === tab) || branches[0]
  const lines = stockLines(branches, counts, costs)
  const changes = edit === 'count' ? changeLines(branches, counts) : []
  const sold = saleLines(sales, prices)
  const bad = [...Object.values(counts).flatMap((c) => Object.values(c)), ...Object.values(costs), ...Object.values(prices).flatMap((p) => [p.price, ...Object.values(p.places || {})])].some(isBad)

  const cell = { ...inp, width: '100%', minHeight: 44, boxSizing: 'border-box' }
  const main = { display: 'inline-flex', gap: 8, alignItems: 'center', justifyContent: 'center', minHeight: phone ? 52 : 44, width: phone ? '100%' : 'auto' }
  const go = (to) => { setErr(''); if (bad) return setErr('Write numbers only, for example 25.'); setStep(to); window.scrollTo?.(0, 0) }
  const before = steps[steps.indexOf(step) - 1]
  const after = steps[steps.indexOf(step) + 1]
  const nextBranch = branches[branches.findIndex((b) => b.id === branch?.id) + 1]
  const seller = (data.branches || []).find((b) => (b.keeps || []).some((k) => k === 'drink' || k === 'shop'))

  // SETUP-COUNT-XL-1: the sheet's numbers go into the boxes; nothing is saved
  const fromSheet = (r) => {
    setCounts((all) => {
      const next = { ...all }
      for (const [pid, boxes] of Object.entries(r.counts)) next[keyOf(branch.id, pid)] = { ...all[keyOf(branch.id, pid)], ...boxes }
      return next
    })
    setSheets((all) => ({ ...all, [branch.id]: r }))
    setErr('')
  }
  const sheetStyle = (item, c) => {
    const r = sheets[branch.id]
    if (!r?.counts[item.product_id]) return null
    const value = String(boxValue(counts, branch, item, c) ?? '').trim()
    if ((!value || edit === 'count') && r.flagged.some(([p, x]) => p === item.product_id && x === c)) return { border: '2px solid #C77700', background: '#FFF8EA' }
    return value ? { background: '#EEF6FF' } : null
  }

  // SETUP-EDIT-5: a place was renamed, added or removed; what has been typed stays
  const reload = async () => onData(await getOpeningStock())
  const SELLING = {
    add: (pid, name) => createSection(pid, { name }),
    rename: (_, sid, name) => updateSection(sid, { name }),
    remove: (_, sid) => updateSection(sid, { is_active: false }),
  }
  const stockPlaces = (b) => [...new Map(b.groups.flatMap((g) => g.places).map((p) => [p.id, p])).values()]

  const save = async () => {
    if (bad) return setErr('Write numbers only, for example 25.')
    if (edit && !lines.length && !changes.length && !sold.length) return onDone('Nothing was changed.')
    setBusy(true); setErr('')
    try {
      const r = await addOpeningStock(lines, sold, changes)
      onData(r); setCounts({}); setCosts({}); setPrices({})
      if (r.failed?.length) { setErr(r.failed.map((f) => `${f.item}: ${f.why}`).join(' ')); setBusy(false); return }
      onDone(edit ? 'Changes saved.' : r.saved ? `Stock saved. ${r.saved} ${r.saved === 1 ? 'item' : 'items'} added.` : 'Saved.')
    } catch (e) { setErr(hospError(e)); setBusy(false) }
  }
  const later = async () => {
    setBusy(true); setErr('')
    try { await keepOpeningDraft({ counts, costs, prices }); onDone('') } catch (e) { setErr(hospError(e)); setBusy(false) }
  }
  const skip = async () => {
    setBusy(true); setErr('')
    try { await closeOpeningStock(); onDone('') } catch (e) { setErr(hospError(e)); setBusy(false) }
  }

  const todo = (title, text) => (
    <div style={{ display: 'flex', gap: 10, background: '#EAF1FD', color: '#173E8C', borderRadius: 12, padding: '12px 14px', fontSize: 14, lineHeight: 1.45 }}>
      <Lightbulb size={20} aria-hidden="true" style={{ flex: '0 0 auto' }} />
      <div><b style={{ fontSize: 15 }}>{title}</b><div>{text}</div></div>
    </div>)

  const placeName = (group, id) => (id === STORE ? 'Store' : group.places.find((p) => p.id === id)?.name || 'Stock place')

  const countGroup = (group) => {
    const cols = [...group.places.map((p) => p.id), ...(branch.has_store ? [STORE] : [])]
    const grid = { display: 'grid', gridTemplateColumns: `minmax(150px,1fr) repeat(${cols.length}, minmax(100px,170px))`, gap: 12, alignItems: 'center' }
    const [title, text] = GROUP[group.key]
    return (
      <div key={group.key} style={{ marginTop: 16 }}>
        <b style={{ fontSize: 16, color: ds.dark }}>{title}</b>
        <div style={{ fontSize: 13, color: ds.gray }}>{text}</div>
        <div style={{ overflowX: 'auto' }}>
          {!phone && <div style={{ ...grid, fontSize: 13, color: ds.gray, fontWeight: 700, padding: '8px 0 4px' }}><span>Item</span>{cols.map((c) => <span key={c}>{c === STORE ? 'Spare in the store' : `At ${placeName(group, c)}`}</span>)}</div>}
          {group.items.map((item) => {
            const mine = boxesOf(branch, item)
            const key = keyOf(branch.id, item.product_id)
            const warn = mine.map((c) => bigWeight(item.unit, boxValue(counts, branch, item, c))).find(Boolean)
            const box = (c) => (
              <input aria-label={`${placeName(group, c)}, ${item.name} (${item.unit})`} inputMode="decimal" placeholder="0" style={{ ...cell, ...(bigWeight(item.unit, boxValue(counts, branch, item, c)) ? { borderColor: '#C98A12', background: '#FFF9EC' } : {}) , ...sheetStyle(item, c) }}
                value={boxValue(counts, branch, item, c)} onChange={(e) => setCounts((all) => ({ ...all, [key]: { ...all[key], [c]: e.target.value } }))} />)
            const name = (
              <div style={{ display: 'flex', gap: 4, alignItems: 'center', minWidth: 0 }}>
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ color: ds.dark }}>{item.name}</b><div style={{ fontSize: 13, color: ds.gray }}>counted in {UNIT[item.unit] || item.unit}</div></div>
                <EditIcon name={item.name} onClick={() => setEditing(editing === key ? '' : key)} />
              </div>)
            return (
              <div key={key} style={{ borderTop: `1px solid ${ds.border}`, padding: '8px 0' }}>
                {phone ? (
                  <>
                    {name}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 8, marginTop: 6 }}>
                      {mine.map((c) => <label key={c} style={{ fontSize: 12, color: ds.gray, display: 'grid', gap: 3, alignContent: 'end' }}>{c === STORE ? 'In store' : `At ${placeName(group, c)}`}{box(c)}</label>)}
                    </div>
                  </>
                ) : (
                  <div style={grid}>{name}{cols.map((c) => <Fragment key={c}>{mine.includes(c) ? box(c) : <span />}</Fragment>)}</div>
                )}
                {editing === key && <EditOpeningItem item={item} onData={onData} onClose={() => setEditing('')} />}
                {warn && <div style={{ display: 'flex', gap: 8, color: '#8A5300', fontSize: 13, marginTop: 6 }}><CircleAlert size={16} aria-hidden="true" style={{ flex: '0 0 auto' }} />{warn}</div>}
                {showCost && (
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: ds.gray, marginTop: 6 }}>Paid ₦ for one {item.unit === 'pcs' ? 'piece' : item.unit}
                    <input aria-label={`Paid for one ${item.unit}, ${item.name}`} inputMode="decimal" style={{ ...cell, width: 130 }} value={costs[key] || ''} onChange={(e) => setCosts((all) => ({ ...all, [key]: e.target.value }))} /></label>)}
              </div>)
          })}
        </div>
      </div>)
  }

  const priceRow = (s) => {
    const t = prices[s.product_id] || {}
    const off = t.not_sold ?? s.not_sold
    const put = (v) => setPrices((all) => ({ ...all, [s.product_id]: { ...all[s.product_id], ...v } }))
    return (
      <div key={s.product_id} style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', padding: '12px 0', borderTop: `1px solid ${ds.border}` }}>
        <div style={{ flex: `1 1 ${phone ? '100%' : '280px'}`, display: 'flex', gap: 4, alignItems: 'center', minWidth: 0 }}>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <b style={{ color: ds.dark }}>{s.name}</b>
            <div style={{ fontSize: 13, color: ds.gray }}>{KIND[s.kind]} · {off ? 'you do not sell it' : s.on_menu ? 'already on your menu' : 'not on sale yet'}</div>
          </div>
          <EditIcon name={s.name} onClick={() => setEditing(editing === s.product_id ? '' : s.product_id)} />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {!off && <>
            <span style={{ fontSize: 14, color: ds.gray }}>₦</span>
            <input aria-label={`Selling price of ${s.name}`} inputMode="decimal" placeholder="Price" style={{ ...cell, width: 130 }} value={t.price ?? s.price} onChange={(e) => put({ price: e.target.value })} />
            <span style={{ fontSize: 14, color: ds.gray }}>each</span>
          </>}
          {!s.on_menu && <button type="button" style={link} onClick={() => put(off ? { price: '', not_sold: false } : { not_sold: true })}>{off ? 'We do sell this' : 'We don’t sell this'}</button>}
        </div>
        {!off && points.length > 0 && (
          <div style={{ flex: '1 1 100%', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {points.map((p) => (
              <label key={p.id} style={{ display: 'grid', gap: 3, fontSize: 12, color: ds.gray }}>{p.name} price ₦
                <input aria-label={`${p.name} price of ${s.name}`} inputMode="decimal" placeholder="Same as normal" style={{ ...cell, width: 150 }}
                  value={placePriceOf(s, prices, p.id)} onChange={(e) => put({ places: { ...t.places, [p.id]: e.target.value } })} />
              </label>))}
          </div>)}
        {editing === s.product_id && <div style={{ flex: '1 1 100%' }}><EditOpeningItem item={s} onData={onData} onClose={() => setEditing('')} /></div>}
      </div>)
  }

  const summary = (title, text, to, action = 'Change') => (
    <div key={title} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>
      <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ color: ds.dark }}>{title}</b><div style={{ fontSize: 14, color: ds.gray }}>{text}</div></div>
      {to !== undefined && <button type="button" style={link} aria-label={`${action} ${title}`} onClick={to}>{action}</button>}
    </div>)

  const counted = (b) => {
    const byPlace = {}
    for (const l of [...changes, ...lines].filter((x) => x.property_id === b.id)) {
      const group = b.groups.find((g) => g.items.some((i) => i.product_id === l.product_id))
      const item = group.items.find((i) => i.product_id === l.product_id)
      for (const [box, qty] of Object.entries(l.counts)) {
        const name = placeName(group, box)
        const was = item.saved ? `${amount(item.saved[box]).toLocaleString('en-NG')} to ` : ''
        ;(byPlace[name] = byPlace[name] || []).push(`${item.name} ${was}${amount(qty).toLocaleString('en-NG')}${item.unit === 'pcs' ? '' : ` ${item.unit}`}`)
      }
    }
    return Object.entries(byPlace).map(([p, list]) => `${p}: ${list.join(', ')}`).join(' · ') || (edit ? 'Nothing changed.' : 'Nothing counted. You can add it later.')
  }
  const priceText = sales.map((s) => {
    const p = priceOf(s, prices)
    if (p === null) return `${s.name} is not sold`
    const there = points.filter((x) => amount(placePriceOf(s, prices, x.id))).map((x) => `, ${x.name} ₦${amount(placePriceOf(s, prices, x.id)).toLocaleString('en-NG')}`).join('')
    return amount(p) ? `${s.name} ₦${amount(p).toLocaleString('en-NG')}${there}` : `${s.name} has no price yet`
  }).join(' · ')

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 22, color: ds.dark }}>{edit === 'count' ? 'Change your count' : edit === 'prices' ? 'Change your selling prices' : 'Set up your stock'}</h2>
        <div style={{ fontSize: 14, color: ds.gray, marginTop: 2 }}>{steps.length} short {steps.length === 1 ? 'step' : 'steps'}. Nothing {edit ? 'changes' : 'is saved to stock'} until the last one.</div>
      </div>
      <ol style={{ display: 'flex', gap: 10, alignItems: 'center', listStyle: 'none', margin: 0, padding: 0 }}>
        {steps.map((s, i) => {
          const done = steps.indexOf(step) > i
          return (
            <li key={s} aria-current={s === step ? 'step' : undefined} style={{ display: 'flex', gap: 8, alignItems: 'center', flex: i < steps.length - 1 ? '1 1 auto' : '0 0 auto' }}>
              <span style={{ width: 28, height: 28, borderRadius: '50%', flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700,
                background: s === step ? ds.tealDark : done ? '#E5F4EA' : '#EEF0F4', color: s === step ? '#fff' : done ? '#1B7A43' : ds.gray }}>{done ? <Check size={16} aria-hidden="true" /> : i + 1}</span>
              {(!phone || s === step) && <span style={{ fontSize: 14, whiteSpace: 'nowrap', fontWeight: s === step ? 700 : 400, color: s === step ? ds.dark : ds.gray }}>{STEPS[s]}</span>}
              {i < steps.length - 1 && <span style={{ flex: 1, height: 2, minWidth: 14, background: done ? '#1B7A43' : ds.border }} />}
            </li>)
        })}
      </ol>
      {err && <div role="alert" style={errBox}>{err}</div>}

      {edit === 'count' && !branch && <div style={card}>Nothing has been counted here to change.</div>}

      {step === 0 && branch && <>
        {edit ? todo(`What you saved for ${branch.name}`, 'Change only what was wrong. Sales and moves since then are kept.')
          : todo(`Count what is in ${branch.name} today`, 'Your sheet numbers are already filled in. Type what is at each place, and anything spare. Leave a box empty if you have none.')}
        <div style={card}>
          {branches.length > 1 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {branches.map((b) => <button key={b.id} type="button" aria-pressed={b.id === branch.id} onClick={() => setTab(b.id)}
                style={{ minHeight: 40, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontWeight: 700, fontSize: 14, fontFamily: ds.fontDm,
                  border: `1px solid ${b.id === branch.id ? ds.tealDark : ds.border}`, background: b.id === branch.id ? ds.tealDark : '#fff', color: b.id === branch.id ? '#fff' : ds.tealDark }}>{b.name}</button>)}
            </div>)}
          <OpeningSheet key={`sheet-${branch.id}`} branch={branch} edit={edit === 'count'} result={sheets[branch.id]} onRead={fromSheet} />
          {branch.groups.map(countGroup)}
          {stockPlaces(branch).length > 0 && <div><EditPlaces key={`places-${branch.id}`} propertyId={branch.id} places={stockPlaces(branch)} onChanged={reload} title="Rename these places" renameOnly /></div>}
          <div><AddOpeningItem key={branch.id} propertyId={branch.id} kinds={branch.keeps || []} phone={phone} onAdded={onData} /></div>
          {!showCost && !edit && <button type="button" style={link} onClick={() => setShowCost(true)}>Add what you paid (optional)</button>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <button type="button" style={{ ...btnP, ...main }} onClick={() => { if (nextBranch && !bad) { setTab(nextBranch.id); window.scrollTo?.(0, 0) } else go(after) }}>
              {nextBranch ? `Next: count ${nextBranch.name}` : after === 1 ? 'Next: selling prices' : 'Next: check and save'}<ChevronRight size={18} aria-hidden="true" /></button>
            {edit
              ? <button type="button" style={{ ...btnG, ...main }} onClick={() => onDone('')}><X size={18} aria-hidden="true" />Cancel</button>
              : <button type="button" style={{ ...btnG, ...main }} disabled={busy} onClick={later}><Clock size={18} aria-hidden="true" />Finish later</button>}
          </div>
          {!edit && <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>What you have typed is kept if you finish later.</div>}
        </div>
      </>}

      {step === 1 && <>
        {todo('What do you charge for these?', points.length ? 'Type the normal price. Fill in a place’s price only if it is different there.' : 'Only drinks and shop items are asked. Each sale takes one from the place that sells it.')}
        <div style={card}>
          {branches.length > 1 || (data.branches || []).length > 1 ? <div style={{ fontSize: 14, color: ds.gray, marginBottom: 8 }}>A price typed here is used at every branch.</div> : null}
          {sales.map(priceRow)}
          {sales.length > 0 && (data.branches || []).map((b) => (
            <div key={`sell-${b.id}`}><EditPlaces propertyId={b.id} actions={SELLING} onChanged={reload}
              places={points.filter((p) => p.property_id === b.id).map((p) => ({ id: p.id, name: p.short || p.name }))}
              title={`Add, rename or remove a selling place${data.branches.length > 1 ? ` at ${b.name}` : ''}`} /></div>))}
          <div><AddOpeningItem propertyId={seller?.id} kinds={(seller?.keeps || []).filter((k) => k === 'drink' || k === 'shop')} phone={phone} onAdded={onData} /></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <button type="button" style={{ ...btnP, ...main }} onClick={() => go(after)}>Next: check and save<ChevronRight size={18} aria-hidden="true" /></button>
            {before !== undefined
              ? <button type="button" style={{ ...btnG, ...main }} onClick={() => go(before)}><ChevronLeft size={18} aria-hidden="true" />Back to count</button>
              : edit ? <button type="button" style={{ ...btnG, ...main }} onClick={() => onDone('')}><X size={18} aria-hidden="true" />Cancel</button>
                : <button type="button" style={{ ...btnG, ...main }} disabled={busy} onClick={later}><Clock size={18} aria-hidden="true" />Finish later</button>}
          </div>
          <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>No price yet? Leave it empty and we will remind you on Home.</div>
        </div>
      </>}

      {step === 2 && <>
        {todo('Check, then save', edit === 'count' ? 'Stock goes up or down by the difference only.' : edit ? 'The new prices are used from the next sale.' : 'This puts each count in the place you typed it under and puts priced items on sale. If something is wrong afterwards, use Correct in Stock.')}
        <div style={card}>
          {branches.map((b) => summary(b.name, counted(b), () => { setTab(b.id); go(0) }))}
          {sales.length > 0 && summary('Selling prices', priceText, () => go(1))}
          {!edit && branches.length > 0 && summary('What you paid', Object.values(costs).some(amount) ? 'Added.' : 'Not added. It is optional.', () => { setShowCost(true); go(0) }, 'Add')}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <button type="button" style={{ ...disabled(btnP, busy), ...main }} disabled={busy} onClick={save}><Check size={18} aria-hidden="true" />{busy ? 'Saving…' : edit ? 'Save changes' : 'Save my stock'}</button>
            {before !== undefined && <button type="button" style={{ ...btnG, ...main }} disabled={busy} onClick={() => go(before)}><ChevronLeft size={18} aria-hidden="true" />Back</button>}
            <button type="button" style={{ ...btnG, ...main }} disabled={busy} onClick={edit ? () => onDone('') : skip}><X size={18} aria-hidden="true" />{edit ? 'Cancel' : 'Skip for now'}</button>
          </div>
          {!edit && <div style={{ fontSize: 13, color: ds.gray, marginTop: 8 }}>Saved once. It will not be added twice.</div>}
        </div>
      </>}
    </div>
  )
}
