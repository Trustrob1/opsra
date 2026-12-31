/**
 * frontend/src/modules/hospitality/GameCoins.jsx
 * COINS-1 - on the Games screen: start counting coins once, then see where they all are, add more, and remove lost ones.
 */
import { useCallback, useEffect, useState } from 'react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getCoins, setupCoins, addCoins, removeCoins, setCoinOffer, getOverview, hospError } from '../../services/hospitality.service'
import OwedCoins from './OwedCoins'     // COINS-2

const tap = { minHeight: 48 }
const field = { ...inp, ...tap, width: '100%', boxSizing: 'border-box' }
const digits = (v) => v.replace(/[^0-9]/g, '')
const row = { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderTop: `1px solid ${ds.border}` }
const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }
const h = { margin: 0, fontSize: 17, color: ds.dark }

function Num({ id, label, value, onChange }) {
  return <div><label style={lab} htmlFor={id}>{label}</label><input id={id} inputMode="numeric" style={field} value={value} onChange={(e) => onChange(digits(e.target.value))} /></div>
}

/** One branch in the one-time start: which button sells the coin, which duplicates to hide, and the count at its desk. */
function Branch({ b, value, onChange }) {
  const chosen = b.games.find((g) => g.id === value.menu_item_id)
  const pick = (id) => {
    const g = b.games.find((x) => x.id === id)
    onChange({ ...value, menu_item_id: id, hide: b.games.filter((x) => x.id !== id && x.price_kobo === g?.price_kobo).map((x) => x.id) })
  }
  return (
    <fieldset style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10, margin: 0 }}>
      <legend style={{ fontWeight: 800, color: ds.dark, padding: '0 6px' }}>{b.name}</legend>
      <div style={two}>
        <div><label style={lab} htmlFor={`coin-b-${b.property_id}`}>Button that sells the coin</label>
          <select id={`coin-b-${b.property_id}`} style={field} value={value.menu_item_id} onChange={(e) => pick(e.target.value)}>
            <option value="">Not sold here</option>{b.games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
        <Num id={`coin-q-${b.property_id}`} label="Coins at the front desk now" value={value.quantity} onChange={(v) => onChange({ ...value, quantity: v })} />
      </div>
      {chosen && b.games.filter((g) => g.id !== chosen.id).map((g) => (
        <label key={g.id} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40 }}>
          <input type="checkbox" style={{ width: 20, height: 20 }} checked={value.hide.includes(g.id)}
            onChange={(e) => onChange({ ...value, hide: e.target.checked ? [...value.hide, g.id] : value.hide.filter((x) => x !== g.id) })} />
          Hide the “{g.name}” button (it sells the same coin)
        </label>))}
    </fieldset>)
}

function Start({ property, data, onDone }) {
  const first = (b) => {
    const coin = b.games.find((g) => /coin/i.test(g.name)) || b.games[0]
    return { menu_item_id: coin.id, hide: b.games.filter((g) => g.id !== coin.id && g.price_kobo === coin.price_kobo).map((g) => g.id), quantity: '' }
  }
  const [open, setOpen] = useState(false)
  const [batch, setBatch] = useState(String(data.batch))
  const [store, setStore] = useState('')
  const [desks, setDesks] = useState(() => Object.fromEntries(data.branches.map((b) => [b.property_id, first(b)])))
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const used = data.branches.filter((b) => desks[b.property_id].menu_item_id)
  const tooMany = used.some((b) => Number(desks[b.property_id].quantity || 0) > Number(batch || 0))
  const ready = Number(batch) > 0 && store !== '' && used.length > 0 && !tooMany
  const go = async () => {
    setBusy(true); setFail('')
    try {
      await setupCoins(property.id, { batch: Number(batch), store_qty: Number(store), desks: used.map((b) => ({ property_id: b.property_id, menu_item_id: desks[b.property_id].menu_item_id, hide: desks[b.property_id].hide, quantity: Number(desks[b.property_id].quantity || 0) })) })
      onDone()
    } catch (e) { setFail(hospError(e)); setBusy(false) }
  }
  return (
    <div style={{ ...card, display: 'grid', gap: 12 }}>
      <div><h3 style={h}>Count game coins</h3><div style={{ color: ds.gray, fontSize: 14 }}>Each sale takes one coin from that front desk. A desk asks for more only when it has sold them all.</div></div>
      {!open ? <button type="button" style={{ ...btnP, ...tap, justifySelf: 'start' }} onClick={() => setOpen(true)}>Start counting coins</button> : (
        <>
          {fail && <div style={errBox} role="alert">{fail}</div>}
          <div style={two}>
            <Num id="coin-batch" label="Coins each front desk holds" value={batch} onChange={setBatch} />
            <Num id="coin-store" label="Coins in the main store now" value={store} onChange={setStore} />
          </div>
          {data.branches.map((b) => <Branch key={b.property_id} b={b} value={desks[b.property_id]} onChange={(v) => setDesks((x) => ({ ...x, [b.property_id]: v }))} />)}
          {tooMany && <div role="alert" style={{ color: '#9B1C1C', fontSize: 14 }}>A front desk can’t hold more than {batch}.</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled({ ...btnP, ...tap }, busy || !ready)} disabled={busy || !ready} onClick={go}>Save the count</button>
            <button type="button" style={{ ...btnG, ...tap }} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </>)}
    </div>)
}

/** COINS-2: buy some coins, get one or more free. */
function Offer({ property, data, onChange }) {
  const [buy, setBuy] = useState(String(data.free_every || 5))
  const [free, setFree] = useState(String(data.free_count || 1))
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const save = async (body) => {
    setBusy(true); setFail('')
    try { onChange(await setCoinOffer(property.id, body)) } catch (e) { setFail(hospError(e)) }
    setBusy(false)
  }
  const ok = Number(buy) > 0 && Number(free) > 0
  return (
    <form style={{ ...card, display: 'grid', gap: 10 }} onSubmit={(e) => { e.preventDefault(); if (ok) save({ buy: Number(buy), free: Number(free) }) }}>
      <div><h3 style={h}>Free coin offer</h3><div style={{ color: ds.gray, fontSize: 14 }}>{data.free_every ? `On: buy ${data.free_every}, get ${data.free_count} free. All branches.` : 'Off. Turn it on and Opsra adds the free coin to the sale by itself.'}</div></div>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      <div style={two}>
        <Num id="coin-buy" label="Guest buys" value={buy} onChange={setBuy} />
        <Num id="coin-free" label="Gets free" value={free} onChange={setFree} />
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" style={disabled({ ...btnP, ...tap }, busy || !ok)} disabled={busy || !ok}>{data.free_every ? 'Save offer' : 'Turn on'}</button>
        {data.free_every > 0 && <button type="button" style={{ ...btnG, ...tap }} disabled={busy} onClick={() => save({ buy: 0 })}>Turn off</button>}
      </div>
    </form>)
}

function Where({ property, data, manages, onChange }) {
  const [more, setMore] = useState('')
  const [rm, setRm] = useState({ where: 'desk', quantity: '', reason: '' })
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  const [msg, setMsg] = useState('')
  const run = async (fn, text, after) => {
    setBusy(true); setFail(''); setMsg('')
    try { onChange(await fn()); setMsg(text); after() } catch (e) { setFail(hospError(e)) }
    setBusy(false)
  }
  const out = data.desks.reduce((n, d) => n + d.not_returned, 0)
  const canRemove = Number(rm.quantity) > 0 && rm.reason.trim().length >= 3
  return (
    <>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}
      <div style={{ ...card }}>
        <h3 style={{ ...h, marginBottom: 8 }}>Where all the game coins are</h3>
        <div style={row}><span>Main store</span><b>{data.main}</b></div>
        {data.desks.map((d) => <div key={d.property_id} style={row}><span>{d.place || d.name}{d.on_way ? ` (${d.on_way} on the way)` : ''}</span><b>{d.on_hand + d.on_way}</b></div>)}
        <div style={row}><span>Sold, not yet sent back</span><b>{out}</b></div>
        <div style={row}><b>Total owned</b><b>{data.total}</b></div>
      </div>
      <OwedCoins property={property} />
      {manages && <Offer property={property} data={data} onChange={onChange} />}
      {manages && (
        <form style={{ ...card, display: 'grid', gap: 10 }} onSubmit={(e) => { e.preventDefault(); if (Number(more) > 0) run(() => addCoins(property.id, Number(more)), `Added ${more} coins to the main store.`, () => setMore('')) }}>
          <div><h3 style={h}>Add coins</h3><div style={{ color: ds.gray, fontSize: 14 }}>When you buy more.</div></div>
          <Num id="coin-more" label="How many" value={more} onChange={setMore} />
          <button type="submit" style={disabled({ ...btnP, ...tap }, busy || !(Number(more) > 0))} disabled={busy || !(Number(more) > 0)}>Add to main store</button>
        </form>)}
      {manages && (
        <form style={{ ...card, display: 'grid', gap: 10 }} onSubmit={(e) => { e.preventDefault(); if (canRemove) run(() => removeCoins(property.id, { where: rm.where, quantity: Number(rm.quantity), reason: rm.reason.trim() }), `Removed ${rm.quantity} coins.`, () => setRm({ where: rm.where, quantity: '', reason: '' })) }}>
          <div><h3 style={h}>Remove lost or damaged coins</h3><div style={{ color: ds.gray, fontSize: 14 }}>{property.name} only. It stays in the records.</div></div>
          <div style={two}>
            <div><label style={lab} htmlFor="coin-where">Missing from</label>
              <select id="coin-where" style={field} value={rm.where} onChange={(e) => setRm({ ...rm, where: e.target.value })}>
                <option value="desk">This front desk</option><option value="store">Main store</option><option value="out">Sold, never sent back</option></select></div>
            <Num id="coin-rm" label="How many" value={rm.quantity} onChange={(v) => setRm({ ...rm, quantity: v })} />
          </div>
          <div><label style={lab} htmlFor="coin-why">Reason</label><input id="coin-why" style={field} maxLength={200} value={rm.reason} onChange={(e) => setRm({ ...rm, reason: e.target.value })} /></div>
          <button type="submit" style={disabled({ ...btnP, ...tap }, busy || !canRemove)} disabled={busy || !canRemove}>Remove coins</button>
        </form>)}
      <div style={{ color: ds.gray, fontSize: 14 }}>No front desk can hold more than {data.batch}. A move that would go over is refused.</div>
    </>)
}

export default function GameCoins({ property, games, onSetup }) {
  const [data, setData] = useState(null)
  const [manages, setManages] = useState(false)
  const [fail, setFail] = useState('')
  const load = useCallback(() => getCoins(property.id).then(setData).catch((e) => setFail(hospError(e))), [property.id])
  useEffect(() => { load() }, [load, games?.length])
  useEffect(() => { getOverview().then((o) => setManages(!!o.can_manage)).catch(() => {}) }, [])
  if (fail) return <div style={errBox} role="alert">{fail}</div>
  if (!data) return <Loading list />
  if (data.set_up) return <Where property={property} data={data} manages={manages} onChange={setData} />
  return manages && data.branches.length ? <Start property={property} data={data} onDone={() => { load(); onSetup?.() }} /> : null
}
