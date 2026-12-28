/**
 * frontend/src/modules/hospitality/GamesModule.jsx
 * GAMES-1 - Games (snooker and the like): each branch's games and their prices. A game is sold on the normal order screen under
 * "Games" and counted on its own line in reports, never as food or drink. No kitchen or bar ticket. Only a game coin takes stock (COINS-1).
 */
import { useCallback, useEffect, useState } from 'react'
import { Dices } from 'lucide-react'
import { ds } from '../../utils/ds'
import Loading from '../../components/Loading'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, errBox, disabled } from '../inventory/stockUi'
import { getProperties, getMenu, createMenuItem, updateMenuItem, hospError, toKobo, toNaira } from '../../services/hospitality.service'
import { useBranch } from './branchStore'
import GameCoins from './GameCoins'     // COINS-1

const tap = { minHeight: 48 }
const clean = (v) => v.replace(/[^0-9]/g, '')
const shown = (v) => (v ? Number(v).toLocaleString('en-NG') : '')

function GameRow({ game, busy, onSave }) {
  const saved = String(toNaira(game.price_kobo))
  const [price, setPrice] = useState(saved)
  useEffect(() => { setPrice(saved) }, [saved])
  const changed = price !== '' && price !== saved
  return (
    <div style={{ ...card, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap', opacity: game.is_active ? 1 : 0.6 }}>
      <div><div style={{ fontSize: 18, fontWeight: 800, color: ds.dark }}>{game.name}</div>
        <div style={{ color: ds.gray, fontSize: 13.5 }}>{game.is_active ? 'On the order screen under Games' : 'Hidden from the order screen'}</div></div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <label htmlFor={`g-${game.id}`} style={{ color: ds.gray, fontSize: 14 }}>Price ₦</label>
        <input id={`g-${game.id}`} inputMode="numeric" style={{ ...inp, ...tap, width: 120, fontSize: 18, fontWeight: 800 }} value={shown(price)} onChange={(e) => setPrice(clean(e.target.value))} />
        <button type="button" style={disabled({ ...btnP, ...tap }, busy || !changed)} disabled={busy || !changed} onClick={() => onSave({ price_kobo: toKobo(price) })}>Save price</button>
        <button type="button" style={{ ...btnG, ...tap }} disabled={busy} onClick={() => onSave({ is_active: !game.is_active })}>{game.is_active ? 'Hide' : 'Show'}</button>
      </div>
    </div>)
}

function Games({ property }) {
  const [games, setGames] = useState(null)
  const [f, setF] = useState({ name: '', price: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = useCallback(() => getMenu(property.id, true).then((x) => setGames(x.filter((m) => m.outlet === 'games'))), [property.id])
  useEffect(() => { load().catch((e) => setErr(hospError(e))) }, [load])
  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); await load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  const ready = f.name.trim() && f.price !== ''
  return (
    <div style={{ display: 'grid', gap: 14, maxWidth: 860 }}>
      <div><h2 style={{ margin: 0, fontSize: 24, color: ds.dark }}>Games</h2>
        <div style={{ color: ds.gray, fontSize: 14 }}>{property.name} · sold under Games on the order screen, and counted apart from food and drinks</div></div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {!games && !err && <Loading list />}
      {games?.map((g) => <GameRow key={g.id} game={g} busy={busy} onSave={(patch) => run(() => updateMenuItem(g.id, patch))} />)}
      {games && (
        <form style={{ ...card, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}
          onSubmit={(e) => { e.preventDefault(); if (ready) run(async () => { await createMenuItem(property.id, { name: f.name.trim(), outlet: 'games', price_kobo: toKobo(f.price) }); setF({ name: '', price: '' }) }) }}>
          <div style={{ flex: '1 1 220px' }}><label style={lab} htmlFor="g-name">New game or coin</label><input id="g-name" style={{ ...inp, ...tap }} maxLength={80} placeholder="e.g. Snooker coin" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div style={{ width: 150 }}><label style={lab} htmlFor="g-price">Price (₦)</label><input id="g-price" inputMode="numeric" style={{ ...inp, ...tap }} value={shown(f.price)} onChange={(e) => setF({ ...f, price: clean(e.target.value) })} /></div>
          <button type="submit" style={disabled({ ...btnP, ...tap }, busy || !ready)} disabled={busy || !ready}>Add game</button>
        </form>)}
      {games && <GameCoins property={property} games={games} onSetup={() => load().catch((e) => setErr(hospError(e)))} />}
    </div>)
}

export default function GamesModule() {
  const isMobile = useIsMobile()
  const [properties, setProperties] = useState(null)
  const [err, setErr] = useState('')
  const propertyId = useBranch(properties || [])
  useEffect(() => { getProperties().then(setProperties).catch((e) => setErr(hospError(e))) }, [])
  const property = properties?.find((p) => p.id === propertyId)
  return (
    <div style={{ padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      {!properties && !err && <Loading list />}
      {properties && !property && <div style={{ ...card, display: 'flex', gap: 10, alignItems: 'center' }}><Dices size={18} aria-hidden="true" />Set up your property first under Home.</div>}
      {property && <Games key={property.id} property={property} />}
    </div>)
}
