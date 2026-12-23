/**
 * frontend/src/pages/StayPage.jsx
 * HOSP-3 - the public booking page for a hotel or shortlet at /stay/:slug (no login), and the guest's own booking at
 * /stay/manage/:token. Pick dates and guests -> choose a room type -> your details -> pay the deposit (or all) on Paystack.
 * Nothing here ever shows a room number. A sold-out type offers "tell me if one opens up".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ds } from '../utils/ds'
import { RoomStepper, GroupPanel, GroupManage } from './StayGroup'
import StayTopup from './StayTopup'
import ReceiptPick from './ReceiptPick'
import { countRooms } from './stayGroupLogic'
import { getStay, searchStay, holdStay, joinStayWaitlist, getStayBooking, cancelStayBooking, claimStayPaid, stayError } from '../services/stay.service'

const C = { dark: ds.dark, teal: ds.teal, tealDark: ds.tealDark, mint: ds.mint, border: ds.border, gray: ds.gray, red: '#B42318', redBg: '#FFF5F5', amber: '#8A5A00', amberBg: '#FFF6E0', navy: '#0F1B2D', off: '#A9B8D6' }
const font = ds.fontDm
const money = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const iso = (d) => d.toLocaleDateString('en-CA')
const addDays = (s, n) => { const x = new Date(`${s}T00:00:00`); x.setDate(x.getDate() + n); return iso(x) }
const nice = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const card = { background: '#fff', border: `1px solid ${C.border}`, borderRadius: ds.radius.xl, padding: 18, marginBottom: 14, boxShadow: ds.cardShadow }
const btn = (off) => ({ minHeight: 46, padding: '0 20px', borderRadius: ds.radius.md, border: 'none', background: off ? C.off : C.teal, color: '#fff', fontWeight: 700, fontSize: 15, cursor: off ? 'not-allowed' : 'pointer', fontFamily: font })
const ghost = { minHeight: 44, padding: '0 16px', borderRadius: ds.radius.md, border: `1.5px solid ${C.border}`, background: '#fff', color: C.tealDark, fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: font }
const note = (kind) => ({ borderRadius: 10, padding: '10px 14px', marginBottom: 12, fontSize: 14, background: kind === 'err' ? C.redBg : C.amberBg, color: kind === 'err' ? C.red : C.amber, border: `1px solid ${kind === 'err' ? '#F5C2C2' : '#F0D9A0'}` })

function Shell({ title, sub, children, wide }) {
  return (
    <div style={{ minHeight: '100vh', background: ds.light, fontFamily: font, color: C.dark }}>
      <div style={{ background: C.navy, color: '#fff', padding: '26px 16px' }}>
        <div style={{ maxWidth: wide ? 980 : 720, margin: '0 auto' }}>
          <div style={{ fontSize: 24, fontWeight: 800 }}>{title}</div>
          {sub && <div style={{ opacity: 0.85, marginTop: 4, fontSize: 14 }}>{sub}</div>}
        </div>
      </div>
      <div style={{ maxWidth: wide ? 980 : 720, margin: '0 auto', padding: 16 }}>{children}</div>
    </div>
  )
}

// HOSP-BANK-1: how this property takes payment (card on Paystack, bank transfer, or both) and what a transfer may cover
const methodsOf = (p) => (p?.methods?.length ? p.methods : ['paystack'])
const effMethod = (p, m) => (methodsOf(p).includes(m) ? m : methodsOf(p)[0])
const effPay = (p, m, pay) => (effMethod(p, m) === 'bank_transfer' && p?.bank_pay_options && p.bank_pay_options !== 'both' ? p.bank_pay_options : pay)
const holdText = (mins) => (mins >= 120 && mins % 60 === 0 ? `${mins / 60} hours` : mins >= 60 && mins % 60 === 0 ? '1 hour' : `${mins} minutes`)

export default function StayPage({ slug, token, groupToken }) {
  if (groupToken) return <GroupManage token={groupToken} />   // ONLINE-GROUP-1: the booker's page for several rooms
  return token ? <Manage token={token} /> : <Book slug={slug} />
}

// ───────────────────────────── the booking flow ─────────────────────────────
const smallCap = { fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.gray }
const ph = (bg) => ({ background: bg, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.gray, fontSize: 12, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase' })

// white or dark text, whichever reads better on a colour (the hotel's own brand colour)
function inkOn(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16)
  if (Number.isNaN(n)) return '#FFFFFF'
  return (((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000) > 150 ? '#0F1B2D' : '#FFFFFF'
}

function useNarrow() {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 760px)') : null
  const [n, setN] = useState(!!q?.matches)
  useEffect(() => {
    if (!q) return undefined
    const f = () => setN(q.matches)
    q.addEventListener('change', f)
    return () => q.removeEventListener('change', f)
  }, [q])
  return n
}

function Lightbox({ items, start, onClose }) {
  const [i, setI] = useState(start)
  const closeRef = useRef(null)
  const prev = () => setI((x) => (x - 1 + items.length) % items.length)
  const next = () => setI((x) => (x + 1) % items.length)
  useEffect(() => {
    closeRef.current?.focus()
    const key = (e) => { if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowLeft') prev(); else if (e.key === 'ArrowRight') next() }
    window.addEventListener('keydown', key)
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = was }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const it = items[i]
  const arrow = (side) => ({ position: 'absolute', top: '50%', [side]: 12, transform: 'translateY(-50%)', width: 44, height: 44, borderRadius: 22, border: 'none', background: 'rgba(255,255,255,0.92)', color: C.dark, fontSize: 20, fontWeight: 700, cursor: 'pointer' })
  return (
    <div role="dialog" aria-modal="true" aria-label="Photos" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15,27,45,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div style={{ position: 'relative', width: '100%', maxWidth: 980 }} onClick={(e) => e.stopPropagation()}>
        {it.video
          ? <div style={{ position: 'relative', paddingTop: '56.25%', borderRadius: 12, overflow: 'hidden', background: '#000' }}>
              <iframe title="Video" src={it.video.embed} allow="fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }} />
            </div>
          : <img src={it.url} alt={`Photo ${i + 1} of ${items.length}`} style={{ display: 'block', width: '100%', maxHeight: '80vh', objectFit: 'contain', borderRadius: 12, background: '#0F1B2D' }} />}
        {items.length > 1 && <><button type="button" aria-label="Previous" onClick={prev} style={arrow('left')}>‹</button><button type="button" aria-label="Next" onClick={next} style={arrow('right')}>›</button></>}
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: -34, textAlign: 'center', color: '#fff', fontSize: 14, fontWeight: 600 }}>{i + 1} / {items.length}</div>
        <button ref={closeRef} type="button" aria-label="Close" onClick={onClose} style={{ position: 'absolute', right: 8, top: -52, minHeight: 44, padding: '0 16px', borderRadius: 10, border: 'none', background: '#fff', color: C.dark, fontWeight: 700, cursor: 'pointer', fontFamily: font }}>Close</button>
      </div>
    </div>
  )
}

const galleryItems = (photos, video) => {
  const base = (photos || []).map((url) => ({ url }))
  return video ? [...base, { video }] : base
}

function Book({ slug }) {
  const today = useMemo(() => iso(new Date()), [])
  const qs = new URLSearchParams(window.location.search)
  const narrow = useNarrow()
  const src = (qs.get('s') || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30)
  const [prop, setProp] = useState(null)
  const [fatal, setFatal] = useState(null)
  const [ci, setCi] = useState(qs.get('check_in') || addDays(today, 1))
  const [co, setCo] = useState(qs.get('check_out') || addDays(today, 2))
  const [adults, setAdults] = useState(Math.min(20, Math.max(1, Number(qs.get('adults')) || 2)))
  const [children, setChildren] = useState(0)
  const [found, setFound] = useState(null)
  const [pick, setPick] = useState(null)
  const [f, setF] = useState({ name: '', phone: '', email: '', note: '', pay: 'deposit', website: '' })
  const [method, setMethod] = useState('paystack')
  const [busy, setBusy] = useState(false)
  const [searching, setSearching] = useState(false)
  const [err, setErr] = useState(null)
  const [waitFor, setWaitFor] = useState(null)
  const [waitDone, setWaitDone] = useState(false)
  const [box, setBox] = useState(null)
  const [multi, setMulti] = useState(false)      // ONLINE-GROUP-1: booking several rooms
  const [qty, setQty] = useState({})
  const payRef = useRef(null)

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const startCi = (v) => { setCi(v); if (co <= v) setCo(addDays(v, 1)) }

  const search = useCallback(async (from = ci, to = co, a = adults, c = children) => {
    setErr(null); setWaitFor(null); setWaitDone(false)
    if (to <= from) { setErr('Check-out must be after check-in.'); return }
    setSearching(true)
    try {
      const r = await searchStay(slug, { check_in: from, check_out: to, adults: multi ? 1 : a, children: multi ? 0 : c })   // several rooms: each room is checked on its own
      setFound(r)
      setPick((cur) => r.types.find((t) => t.id === cur?.id && t.available) || r.types.find((t) => t.available) || null)
    } catch (x) { setErr(stayError(x)); setFound(null) } finally { setSearching(false) }
  }, [slug, ci, co, adults, children, multi])

  useEffect(() => {
    document.title = 'Book a room'
    getStay(slug).then((p) => { setProp(p); document.title = `Book a room at ${p.name}` }).catch((e) => setFatal(stayError(e, 'This booking page is not available.')))
    search()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  const pay = async (e) => {
    e.preventDefault(); setErr(null)
    if (!pick) { setErr('Choose a room first.'); return }
    if (!f.name.trim() || !f.phone.trim() || !f.email.trim()) { setErr('Please fill in your name, phone number and email.'); return }
    setBusy(true)
    try {
      const h = await holdStay(slug, { room_type: pick.id, check_in: found.check_in, check_out: found.check_out, adults, children, name: f.name, phone: f.phone, email: f.email, note: f.note || undefined, pay: effPay(prop, method, f.pay), method: effMethod(prop, method), src: src || undefined, website: f.website || undefined })
      if (h.pay_url) { window.location.assign(h.pay_url); return }
      if (h.bank) { window.location.assign(`/stay/manage/${h.token}`); return }
      setErr('We could not start the payment. Please try again.')
    } catch (x) {
      setErr(stayError(x))
      if (x?.response?.data?.error?.code === 'SOLD_OUT') search()
    } finally { setBusy(false) }
  }

  const wait = async (e) => {
    e.preventDefault(); setErr(null)
    if (!f.name.trim() || (!f.phone.trim() && !f.email.trim())) { setErr('Please give your name and a phone number or email.'); return }
    setBusy(true)
    try {
      await joinStayWaitlist(slug, { room_type: waitFor.id, check_in: found.check_in, check_out: found.check_out, guests: found.guests, name: f.name, phone: f.phone || undefined, email: f.email || undefined, website: f.website || undefined })
      setWaitDone(true)
    } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }

  if (fatal) return <Shell title="Booking page"><div style={card}>{fatal}</div></Shell>
  if (!prop) return <Shell title="Loading…"><div style={{ color: C.gray }}>One moment…</div></Shell>

  const brand = prop.brand || {}
  const accent = brand.color || C.teal
  const onAccent = inkOn(accent)
  const heroBg = brand.color || C.navy
  const heroInk = inkOn(heroBg)
  const heroSoft = heroInk === '#FFFFFF' ? '#C9D3E0' : '#3B4558'
  const abtn = (off) => ({ ...btn(off), background: off ? C.off : accent, color: off ? '#fff' : onAccent })
  const total = pick ? pick.total_kobo : 0
  const m = effMethod(prop, method)
  const bankMode = m === 'bank_transfer'
  const payNow = effPay(prop, method, f.pay)
  const due = payNow === 'full' ? total : Math.min(total, pick?.deposit_kobo || 0)
  const payChoices = [['deposit', 'Pay deposit now', Math.min(total, pick?.deposit_kobo || 0)], ['full', 'Pay everything now', total]].filter(([v]) => !bankMode || prop.bank_pay_options === 'both' || !prop.bank_pay_options || prop.bank_pay_options === v)
  const holdFor = bankMode ? prop.bank_hold_minutes || 240 : prop.hold_minutes
  const pics = prop.photos || []
  const open = (items, at = 0) => items.length && setBox({ items, at })
  const hidden = <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={f.website} onChange={set('website')} style={{ position: 'absolute', left: -9999, height: 0, width: 0, opacity: 0 }} />
  const fieldBox = { height: 48, border: `1.5px solid ${C.border}`, borderRadius: ds.radius.md, padding: '0 12px', fontSize: 16, fontFamily: font, color: C.dark, background: '#fff', width: '100%', boxSizing: 'border-box' }
  const cap = { display: 'block', ...smallCap, marginBottom: 6 }
  const galleryAll = galleryItems(pics, prop.video)

  const gallery = pics.length === 0 ? null : narrow ? (
    <div style={{ position: 'relative', marginTop: 16 }}>
      <div style={{ display: 'flex', overflowX: 'auto', scrollSnapType: 'x mandatory', gap: 8, borderRadius: 16 }}>
        {pics.map((u, i) => <button key={u} type="button" aria-label={`Open photo ${i + 1}`} onClick={() => open(galleryAll, i)} style={{ flex: '0 0 100%', scrollSnapAlign: 'start', padding: 0, border: 0, background: 'none', cursor: 'pointer' }}><img src={u} alt="" loading={i ? 'lazy' : 'eager'} style={{ width: '100%', height: 232, objectFit: 'cover', borderRadius: 16, display: 'block' }} /></button>)}
      </div>
      <div style={{ position: 'absolute', right: 10, top: 10, background: '#fff', borderRadius: 8, padding: '4px 10px', fontSize: 12, fontWeight: 700 }}>{pics.length} photo{pics.length === 1 ? '' : 's'}</div>
    </div>
  ) : (
    <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: pics.length > 2 ? '2fr 1fr 1fr' : pics.length === 2 ? '1fr 1fr' : '1fr', gridTemplateRows: 'repeat(2, minmax(0, 1fr))', gap: 10, height: 360, marginTop: 24 }}>
      {pics.slice(0, 5).map((u, i) => (
        <button key={u} type="button" aria-label={`Open photo ${i + 1}`} onClick={() => open(galleryAll, i)} style={{ gridRow: i === 0 ? '1 / span 2' : undefined, padding: 0, border: 0, borderRadius: 16, overflow: 'hidden', cursor: 'pointer', background: C.mint }}>
          <img src={u} alt="" loading={i ? 'lazy' : 'eager'} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /></button>))}
      <button type="button" onClick={() => open(galleryAll, 0)} style={{ position: 'absolute', right: 14, bottom: 14, minHeight: 40, padding: '0 14px', background: '#fff', border: `1px solid ${C.border}`, borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: font, color: C.dark }}>
        {prop.video ? 'Show photos and video' : `Show all ${pics.length} photos`}</button>
    </div>
  )

  const roomCard = (t) => {
    const sel = pick?.id === t.id && t.available
    const ph1 = (t.photos || [])[0]
    const items = galleryItems(t.photos, t.video)
    return (
      <div key={t.id} style={{ border: `${sel ? 2 : 1.5}px solid ${sel ? accent : C.border}`, background: sel ? '#F4F8FF' : '#fff', borderRadius: 16, padding: 14, display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', marginBottom: 12 }}>
        <button type="button" onClick={() => items.length ? open(items, 0) : undefined} aria-label={items.length ? `See photos of ${t.name}` : undefined}
          style={{ position: 'relative', width: narrow ? '100%' : 132, height: narrow ? 150 : 96, borderRadius: 12, overflow: 'hidden', flex: 'none', padding: 0, border: 0, cursor: items.length ? 'pointer' : 'default', ...(ph1 ? {} : ph(t.available ? C.mint : '#EEF1F6')) }}>
          {ph1 ? <img src={ph1} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /> : null}
          {items.length > 1 && <span style={{ position: 'absolute', right: 6, bottom: 6, background: 'rgba(15,27,45,0.78)', color: '#fff', borderRadius: 6, padding: '2px 7px', fontSize: 11, fontWeight: 700 }}>{t.video ? '▶ ' : ''}{items.length}</span>}
        </button>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <div style={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.02em', color: t.available ? C.dark : C.gray }}>{t.name}</div>
          <div style={{ fontSize: 14, color: C.gray, marginTop: 2 }}>Sleeps up to {t.max_guests}</div>
          {t.description && <div style={{ fontSize: 14, lineHeight: 1.5, marginTop: 6 }}>{t.description}</div>}
          {t.available && t.few_left && <span style={{ display: 'inline-block', marginTop: 8, background: C.amberBg, color: C.amber, borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}>Only a few left</span>}
          {!t.available && <div style={{ fontSize: 14, fontWeight: 700, color: C.red, marginTop: 8 }}>Not available for these dates</div>}
        </div>
        {t.available ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginLeft: narrow ? 0 : 'auto', width: narrow ? '100%' : 'auto', justifyContent: 'space-between' }}>
            <div style={{ textAlign: narrow ? 'left' : 'right' }}><div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.03em' }}>{money(t.total_kobo)}</div><div style={{ fontSize: 13, color: C.gray }}>{money(t.per_night_kobo)} a night</div></div>
            {multi ? <RoomStepper t={t} qty={qty} setQty={setQty} types={found.types} maxRooms={prop.group?.max_rooms || 5} accent={accent} />
              : <button type="button" aria-pressed={sel} onClick={() => { setPick(t); setWaitFor(null); if (narrow) payRef.current?.scrollIntoView({ behavior: 'smooth' }) }} style={{ ...(sel ? abtn(false) : ghost), minWidth: 96 }}>{sel ? 'Selected' : 'Select'}</button>}
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 8, width: narrow ? '100%' : 'auto' }}>
            {t.next_available && <button type="button" style={ghost} onClick={() => { const n = Math.round((new Date(co) - new Date(ci)) / 86400000); const a = t.next_available; const b = addDays(a, n); setCi(a); setCo(b); search(a, b) }}>Free from {nice(t.next_available).replace(/ \d{4}$/, '')}</button>}
            <button type="button" style={ghost} onClick={() => { setWaitFor(t); setWaitDone(false); setErr(null); if (narrow) payRef.current?.scrollIntoView({ behavior: 'smooth' }) }}>Tell me if one opens up</button>
          </div>
        )}
      </div>
    )
  }

  const summary = multi ? (
    <GroupPanel slug={slug} prop={prop} found={found} qty={qty} adults={adults} children={children} f={f} setF={setF} method={method} setMethod={setMethod}
      accent={accent} onAccent={onAccent} src={src} hidden={hidden} innerRef={payRef} narrow={narrow} />
  ) : (
    <aside ref={payRef} aria-label={waitFor ? 'Waiting list' : 'Your booking'} style={{ position: narrow ? 'relative' : 'sticky', top: narrow ? undefined : 16, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 18, boxShadow: '0 12px 36px rgba(15,27,45,0.10)', padding: 22, boxSizing: 'border-box', flex: '1 1 360px', maxWidth: narrow ? 'none' : 420, minWidth: narrow ? 0 : 300, width: narrow ? '100%' : undefined, alignSelf: 'flex-start' }}>
      {hidden}
      {waitFor ? (
        waitDone ? (
          <div><div style={{ fontWeight: 800, fontSize: 18 }}>You are on the list.</div><div style={{ marginTop: 6, fontSize: 15 }}>If a {waitFor.name} room opens up for these dates, we will tell you straight away.</div>
            <div style={{ marginTop: 12 }}><button type="button" style={ghost} onClick={() => { setWaitFor(null); setWaitDone(false) }}>Back to booking</button></div></div>
        ) : (
          <form onSubmit={wait} style={{ display: 'grid', gap: 12 }}>
            <div style={{ fontWeight: 800, fontSize: 18 }}>Tell me if a {waitFor.name} room opens up</div>
            <div><label style={cap} htmlFor="wn">Your name</label><input id="wn" value={f.name} onChange={set('name')} maxLength={120} style={fieldBox} /></div>
            <div><label style={cap} htmlFor="wp">Phone number</label><input id="wp" type="tel" value={f.phone} onChange={set('phone')} maxLength={40} style={fieldBox} /></div>
            <div><label style={cap} htmlFor="we">Email</label><input id="we" type="email" value={f.email} onChange={set('email')} maxLength={200} style={fieldBox} /></div>
            <div style={{ display: 'flex', gap: 10 }}><button type="submit" disabled={busy} style={abtn(busy)}>{busy ? 'One moment…' : 'Add me to the list'}</button><button type="button" style={ghost} onClick={() => setWaitFor(null)}>Back</button></div>
          </form>)
      ) : !pick ? (
        <div style={{ color: C.gray, fontSize: 15 }}>{searching ? 'Checking rooms…' : 'Choose a room to see the price and book it.'}</div>
      ) : (
        <form onSubmit={pay}>
          <div style={smallCap}>Your stay</div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 10 }}>
            <div style={{ width: 64, height: 52, borderRadius: 10, overflow: 'hidden', flex: 'none', ...((pick.photos || [])[0] ? {} : ph(C.mint)) }}>{(pick.photos || [])[0] && <img src={pick.photos[0]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}</div>
            <div><div style={{ fontSize: 17, fontWeight: 800, letterSpacing: '-0.02em' }}>{pick.name}</div><div style={{ fontSize: 14, color: C.gray }}>{nice(found.check_in).replace(/ \d{4}$/, '')} to {nice(found.check_out).replace(/ \d{4}$/, '')} · {adults + children} guest{adults + children === 1 ? '' : 's'}</div></div>
          </div>
          <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
            <div><label style={cap} htmlFor="nm">Full name</label><input id="nm" value={f.name} onChange={set('name')} autoComplete="name" maxLength={120} style={fieldBox} /></div>
            <div><label style={cap} htmlFor="ph">Phone number</label><input id="ph" type="tel" value={f.phone} onChange={set('phone')} autoComplete="tel" maxLength={40} style={fieldBox} /></div>
            <div><label style={cap} htmlFor="em">Email (your confirmation goes here)</label><input id="em" type="email" value={f.email} onChange={set('email')} autoComplete="email" maxLength={200} style={fieldBox} /></div>
            <div><label style={cap} htmlFor="nt">Anything we should know? (optional)</label><textarea id="nt" value={f.note} onChange={set('note')} maxLength={500} rows={2} style={{ ...fieldBox, height: 'auto', padding: 10 }} /></div>
          </div>
          {methodsOf(prop).length > 1 && (
            <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0', display: 'grid', gap: 8 }}>
              <legend style={{ ...smallCap, padding: 0, marginBottom: 8 }}>How do you want to pay?</legend>
              {[['paystack', 'Pay now with card', 'Instant confirmation'], ['bank_transfer', 'Bank transfer', `We hold your room for ${holdText(prop.bank_hold_minutes || 240)}`]].filter(([v]) => methodsOf(prop).includes(v)).map(([v, label, sub]) => (
                <label key={v} style={{ border: `${m === v ? 2 : 1.5}px solid ${m === v ? accent : C.border}`, background: m === v ? '#F4F8FF' : '#fff', borderRadius: 10, padding: '12px 14px', display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer', minHeight: 44 }}>
                  <input type="radio" name="method" checked={m === v} onChange={() => setMethod(v)} />
                  <span><span style={{ display: 'block', fontSize: 15, fontWeight: 700 }}>{label}</span><span style={{ display: 'block', fontSize: 13, color: C.gray }}>{sub}</span></span>
                </label>))}
            </fieldset>)}
          <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0', display: 'grid', gap: 8 }}>
            <legend style={{ ...smallCap, padding: 0, marginBottom: 8 }}>How much to pay now</legend>
            {payChoices.map(([v, label, amt]) => (
              <label key={v} style={{ border: `${payNow === v ? 2 : 1.5}px solid ${payNow === v ? accent : C.border}`, background: payNow === v ? '#F4F8FF' : '#fff', borderRadius: 10, padding: '12px 14px', display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 15, fontWeight: 700, cursor: 'pointer', minHeight: 44, alignItems: 'center' }}>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}><input type="radio" name="pay" checked={payNow === v} onChange={() => setF((x) => ({ ...x, pay: v }))} />{label}</span><span>{money(amt)}</span>
              </label>))}
          </fieldset>
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${C.border}`, display: 'grid', gap: 6, fontSize: 14.5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: C.gray }}>{found.nights} night{found.nights === 1 ? '' : 's'}</span><span>{money(total)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 16 }}><span>Total</span><span>{money(total)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: C.gray }}><span>Pay at the property</span><span>{money(Math.max(0, total - due))}</span></div>
          </div>
          <button type="submit" disabled={busy} style={{ ...abtn(busy), width: '100%', minHeight: 52, marginTop: 16, borderRadius: ds.radius.lg, fontSize: 16 }}>{busy ? 'One moment…' : bankMode ? `Hold my room · ${money(due)} by transfer` : `Pay ${money(due)} on Paystack`}</button>
          <div style={{ marginTop: 10, textAlign: 'center', fontSize: 13, color: C.gray }}>{bankMode ? `Your room is held for ${holdText(holdFor)}. You will see the bank details on the next page.` : `Your room is held for ${holdFor} minutes while you pay.`}</div>
        </form>)}
    </aside>
  )

  const dateField = (id, label, val, onCh, min) => (
    <div><label style={cap} htmlFor={id}>{label}</label><input id={id} type="date" min={min} value={val} onChange={(e) => onCh(e.target.value)} style={fieldBox} /></div>)
  const shortDate = (v) => nice(v).replace(/ \d{4}$/, '')

  return (
    <div style={{ minHeight: '100vh', background: ds.light, fontFamily: font, color: C.dark, paddingBottom: narrow && (multi ? countRooms(qty) > 0 : pick && !waitFor) ? 88 : 0 }}>
      <div style={{ background: heroBg, color: heroInk, padding: `0 ${narrow ? 16 : 24}px ${narrow ? 84 : 112}px` }}>
        <div style={{ maxWidth: 1160, margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: narrow ? 56 : 68, gap: 12 }}>
            {brand.logo_url ? <img src={brand.logo_url} alt={prop.name} style={{ height: narrow ? 34 : 44, maxWidth: 220, objectFit: 'contain', display: 'block' }} /> : <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.02em' }}>{prop.name}</div>}
            {prop.phone && <a href={`tel:${prop.phone}`} style={{ color: heroSoft, textDecoration: 'none', fontSize: 15, fontWeight: 600 }}>{narrow ? 'Call' : `Call ${prop.phone}`}</a>}
          </div>
          <div style={{ paddingTop: narrow ? 16 : 40, maxWidth: 720 }}>
            <div style={{ fontSize: 13, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: heroSoft }}>{prop.kind === 'shortlet' ? 'Shortlet' : 'Hotel'}{prop.city ? ` in ${prop.city}` : ''}</div>
            <h1 style={{ margin: '10px 0', fontSize: narrow ? 34 : 52, lineHeight: 1.06, fontWeight: 800, letterSpacing: '-0.035em' }}>Stay at {prop.name}.</h1>
            <p style={{ margin: 0, fontSize: narrow ? 15 : 18, lineHeight: 1.5, color: heroSoft }}>{[prop.address, prop.city].filter(Boolean).join(', ')}{prop.address || prop.city ? '. ' : ''}Pick your dates, pay a deposit, and your room is held.</p>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 1160, margin: '-68px auto 0', padding: `0 ${narrow ? 16 : 24}px`, boxSizing: 'border-box' }}>
        <form onSubmit={(e) => { e.preventDefault(); search() }} style={{ background: '#fff', border: `1px solid ${C.border}`, borderRadius: 16, boxShadow: '0 12px 40px rgba(15,27,45,0.14)', padding: narrow ? 16 : 20, display: 'grid', gridTemplateColumns: narrow ? '1fr 1fr' : 'repeat(5, minmax(0, 1fr))', gap: 12, alignItems: 'end' }}>
          {dateField('ci', 'Check-in', ci, startCi, today)}
          {dateField('co', 'Check-out', co, setCo, addDays(ci, 1))}
          <div><label style={cap} htmlFor="ad">Adults</label><input id="ad" type="number" min={1} max={20} value={adults} onChange={(e) => setAdults(Math.max(1, Number(e.target.value) || 1))} style={fieldBox} /></div>
          <div><label style={cap} htmlFor="ch">Children</label><input id="ch" type="number" min={0} max={20} value={children} onChange={(e) => setChildren(Math.max(0, Number(e.target.value) || 0))} style={fieldBox} /></div>
          <button type="submit" disabled={searching} style={{ ...abtn(searching), minHeight: 48, gridColumn: narrow ? '1 / -1' : undefined }}>{searching ? 'Checking…' : 'See available rooms'}</button>
        </form>

        {err && <div role="alert" style={{ ...note('err'), marginTop: 14 }}>{err}</div>}
        {gallery}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 40, alignItems: 'flex-start', marginTop: 28, paddingBottom: 48 }}>
          <div style={{ flex: '999 1 560px', minWidth: 0 }}>
            {prop.description && <p style={{ margin: '0 0 18px', fontSize: 16, lineHeight: 1.65, maxWidth: 680, whiteSpace: 'pre-wrap' }}>{prop.description}</p>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              {[['Check-in', `From ${prop.check_in_time}`], ['Check-out', `By ${prop.check_out_time}`]].map(([k, v]) => <div key={k} style={{ flex: '1 1 140px', background: '#fff', border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 16px' }}><div style={smallCap}>{k}</div><div style={{ fontSize: 17, fontWeight: 700, marginTop: 4 }}>{v}</div></div>)}
              <div style={{ flex: '2 1 240px', background: '#fff', border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 16px' }}><div style={smallCap}>Cancellation</div><div style={{ fontSize: 15, fontWeight: 600, marginTop: 4, lineHeight: 1.4 }}>{prop.policy}</div></div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, margin: '30px 0 14px' }}>
              <h2 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>Choose your room</h2>
              {found && <div style={{ fontSize: 15, color: C.gray }}>{shortDate(found.check_in)} to {shortDate(found.check_out)} · {found.nights} night{found.nights === 1 ? '' : 's'}</div>}
            </div>
            {prop.group?.enabled && (
              <div role="group" aria-label="How many rooms" style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                {[[false, 'One room'], [true, 'Several rooms']].map(([v, l]) => (
                  <button key={l} type="button" aria-pressed={multi === v} onClick={() => { setMulti(v); setQty({}); setWaitFor(null) }} style={multi === v ? abtn(false) : ghost}>{l}</button>))}
                {multi && <span style={{ fontSize: 13, color: C.gray }}>Choose how many of each room you want, up to {prop.group.max_rooms}.{prop.phone ? ` For more, call ${prop.phone}.` : ''}</span>}
              </div>)}
            {searching && !found && <div style={{ color: C.gray }}>Checking rooms…</div>}
            {found && found.types.length === 0 && <div style={card}>No rooms are set up yet. Please contact the property.</div>}
            {found && found.types.map(roomCard)}
            {prop.phone && <div style={{ marginTop: 18, fontSize: 14, color: C.gray }}>Questions? Call {prop.phone}.</div>}
          </div>
          {summary}
        </div>
      </div>

      {narrow && multi && countRooms(qty) > 0 && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, background: '#fff', borderTop: `1px solid ${C.border}`, padding: '10px 16px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, boxShadow: '0 -8px 24px rgba(15,27,45,0.08)' }}>
          <div><div style={{ fontSize: 12, color: C.gray, fontWeight: 600 }}>{countRooms(qty)} room{countRooms(qty) === 1 ? '' : 's'}</div></div>
          <button type="button" style={{ ...abtn(false), minHeight: 48 }} onClick={() => payRef.current?.scrollIntoView({ behavior: 'smooth' })}>Continue</button>
        </div>)}
      {narrow && !multi && pick && !waitFor && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, background: '#fff', borderTop: `1px solid ${C.border}`, padding: '10px 16px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, boxShadow: '0 -8px 24px rgba(15,27,45,0.08)', zIndex: 20 }}>
          <div><div style={{ fontSize: 12, color: C.gray, fontWeight: 600 }}>{pick.name}</div><div style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-0.03em' }}>{money(pick.total_kobo)}</div></div>
          <button type="button" style={{ ...abtn(false), minHeight: 48 }} onClick={() => payRef.current?.scrollIntoView({ behavior: 'smooth' })}>Continue</button>
        </div>)}
      {!brand.hide_opsra && <div style={{ textAlign: 'center', padding: '8px 16px 28px', fontSize: 12.5, color: C.gray }}>Bookings powered by <a href="https://opsra.com.ng" target="_blank" rel="noreferrer" style={{ color: C.gray, fontWeight: 700 }}>Opsra</a></div>}
      {box && <Lightbox items={box.items} start={box.at} onClose={() => setBox(null)} />}
    </div>
  )
}

// ───────────────────────────── the guest's own booking ─────────────────────────────

// PAYPAGE-1: "2 h 44 min", "44 min", "3 min 20 s"
const holdLeft = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h} h ${m} min`
  if (m >= 5) return `${m} min`
  return `${m} min ${String(s % 60).padStart(2, '0')} s`
}

function Details({ b }) {
  const rows = [['Guest', b.guest_name], ['Guests', `${b.adults} adult${b.adults === 1 ? '' : 's'}${b.children ? `, ${b.children} child${b.children === 1 ? '' : 'ren'}` : ''}`],
    ['Check-in', `${nice(b.check_in)} from ${b.check_in_time}`], ['Check-out', `${nice(b.check_out)} by ${b.check_out_time}`], ['Room', b.room_type],
    ['Total', money(b.total_kobo)], ['Paid', money(b.paid_kobo)], ['Pay at hotel', money(b.balance_kobo)]]
  return (
    <div style={card}>
      <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>Your booking</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px 16px' }}>
        {rows.map(([k, v]) => <div key={k}><div style={smallCap}>{k}</div><div style={{ fontWeight: 700, fontSize: 15, marginTop: 2 }}>{v}</div></div>)}
      </div>
      {b.room_number && <div style={{ marginTop: 12, fontSize: 14 }}><b>Room number:</b> {b.room_number} <span style={{ color: C.gray, fontSize: 13 }}>(the hotel may change it before you arrive)</span></div>}
      <div style={{ color: C.gray, fontSize: 13, marginTop: 10 }}>Booking reference {b.reference}</div>
    </div>)
}

// PAYPAGE-1: the bank-transfer view: amount and hold time first, then 1. Transfer to, 2. After you have sent it
function BankView({ b, bankPay, left, copied, copy, shot, setShot, busy, iPaid }) {
  const total = bankPay.hold_seconds || 0
  const pct = total && left != null ? Math.max(4, Math.min(100, Math.round((left / total) * 100))) : null
  const accRows = [['Bank', bankPay.bank.bank_name], ['Account name', bankPay.bank.account_name]]
  const cpy = (key, v) => <button type="button" style={{ ...ghost, minHeight: 36, padding: '0 14px', fontSize: 13, fontWeight: 700 }} onClick={() => copy(key, v)}>{copied === key ? 'Copied' : 'Copy'}</button>
  if (bankPay.claimed) {
    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, alignItems: 'start' }}>
        <div style={card}>
          <div aria-hidden="true" style={{ width: 52, height: 52, borderRadius: 99, background: C.mint, color: C.tealDark, fontSize: 28, fontWeight: 800, lineHeight: '52px', textAlign: 'center' }}>✓</div>
          <div style={{ fontWeight: 800, fontSize: 20, marginTop: 12 }}>Thank you. {b.property.name} is checking your payment</div>
          <div style={{ color: C.gray, fontSize: 14.5, marginTop: 6 }}>Your room stays held. We will email you as soon as it is confirmed.</div>
          <div style={{ marginTop: 14, background: '#F4F8FF', border: `1px solid ${C.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 6, fontSize: 14.5 }}>
            <div>You sent <b>{money(bankPay.amount_kobo)}</b></div>
            {bankPay.has_proof && <div>Receipt photo attached</div>}
            <div>Description code <b>{bankPay.bank.reference}</b></div>
          </div>
        </div>
        <Details b={b} />
      </div>)
  }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, alignItems: 'start' }}>
      <div>
        <div style={{ ...card, background: C.navy, color: '#fff', border: 'none' }}>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', opacity: 0.75 }}>Send this amount to confirm your room</div>
          <div style={{ fontSize: 38, fontWeight: 800, margin: '4px 0 2px' }}>{money(bankPay.amount_kobo)}</div>
          <div style={{ fontSize: 14, opacity: 0.85 }}>{b.room_type} · {nice(b.check_in)} to {nice(b.check_out)}</div>
          {left != null && (
            <div style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, fontWeight: 700 }}><span>Your room is held for</span><span>{holdLeft(left)}</span></div>
              {pct != null && <div style={{ height: 8, borderRadius: 99, background: 'rgba(255,255,255,0.2)', marginTop: 6 }}><div style={{ width: `${pct}%`, height: 8, borderRadius: 99, background: '#7FE0B3' }} /></div>}
            </div>)}
        </div>
        <div style={card}>
          <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>1. Transfer to</div>
          {accRows.map(([k, v]) => <div key={k} style={{ padding: '8px 0', borderBottom: `1px solid ${C.border}` }}><div style={smallCap}>{k}</div><div style={{ fontWeight: 700, fontSize: 16, marginTop: 2 }}>{v}</div></div>)}
          <div style={{ padding: '10px 0', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div><div style={smallCap}>Account number</div><div style={{ fontWeight: 800, fontSize: 26, letterSpacing: '0.06em', marginTop: 2 }}>{bankPay.bank.account_number}</div></div>
            {cpy('num', bankPay.bank.account_number)}
          </div>
          <div style={{ padding: '10px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div><div style={smallCap}>Amount</div><div style={{ fontWeight: 800, fontSize: 18, marginTop: 2 }}>{money(bankPay.amount_kobo)}</div></div>
            {cpy('amt', String(bankPay.amount_kobo / 100))}
          </div>
          <div style={{ marginTop: 6, border: `1.5px dashed ${C.teal}`, background: '#F4F8FF', borderRadius: 12, padding: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div><div style={smallCap}>Put this in the description</div><div style={{ fontWeight: 800, fontSize: 18, marginTop: 2, wordBreak: 'break-all' }}>{bankPay.bank.reference}</div></div>
            {cpy('ref', bankPay.bank.reference)}
          </div>
        </div>
        <div style={card}>
          <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>2. After you have sent it</div>
          <ReceiptPick id="shot" file={shot} onChange={setShot} />
          <button type="button" disabled={busy} style={{ ...btn(busy), width: '100%', minHeight: 54, fontSize: 17, marginTop: 14 }} onClick={iPaid}>{busy ? 'One moment…' : 'I have paid'}</button>
          <div style={{ marginTop: 8, fontSize: 13, color: C.gray, textAlign: 'center' }}>Tap this after you have sent the money, so the hotel knows to check.</div>
        </div>
      </div>
      <Details b={b} />
    </div>)
}

function Manage({ token }) {
  const [b, setB] = useState(null)
  const [fatal, setFatal] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [result, setResult] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [shot, setShot] = useState(null)
  const [copied, setCopied] = useState('')

  useEffect(() => { document.title = 'Your booking' }, [])
  useEffect(() => { getStayBooking(token).then(setB).catch((e) => setFatal(stayError(e, 'We could not find this booking.'))) }, [token])
  // while the payment is pending: tick the countdown and re-check every 10 seconds (the first load already verified with Paystack)
  const pending = b?.payment?.status === 'pending'
  useEffect(() => {
    if (!pending) return undefined
    const t1 = setInterval(() => setNow(Date.now()), 1000)
    const t2 = setInterval(() => { getStayBooking(token).then(setB).catch(() => {}) }, 10000)
    return () => { clearInterval(t1); clearInterval(t2) }
  }, [pending, token])

  const copy = (key, text) => {
    try { navigator.clipboard.writeText(String(text)); setCopied(key); setTimeout(() => setCopied(''), 1500) } catch { /* the number is on screen to copy by hand */ }
  }
  const iPaid = async () => {
    setBusy(true); setErr(null)
    try { setB(await claimStayPaid(token, shot)); setShot(null) } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }
  const cancel = async () => {
    setBusy(true); setErr(null)
    try { setResult(await cancelStayBooking(token)); setB(await getStayBooking(token)); setConfirm(false) } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }

  if (fatal) return <Shell title="Your booking"><div style={card}>{fatal}</div></Shell>
  if (!b) return <Shell title="Your booking"><div style={{ color: C.gray }}>One moment…</div></Shell>

  const left = pending && b.payment.hold_expires_at ? Math.max(0, Math.floor((new Date(b.payment.hold_expires_at).getTime() - now) / 1000)) : null
  const mm = left != null ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : null
  const bankPay = b.payment?.method === 'bank_transfer' ? b.payment : null
  const headline = { confirmed: 'Your booking is confirmed', held: pending ? (bankPay?.claimed ? 'We are checking your payment' : bankPay ? 'Send your transfer to confirm' : 'Waiting for your payment') : 'Your booking is being confirmed', cancelled: 'This booking is cancelled', checked_in: 'You are checked in', checked_out: 'Thank you for staying with us', no_show: 'This booking was not used' }[b.status] || 'Your booking'

  const showBank = pending && !!bankPay?.bank && left !== 0
  return (
    <Shell title={b.property.name} sub={[b.property.address].filter(Boolean).join(', ')} wide={showBank}>
      {err && <div role="alert" style={note('err')}>{err}</div>}
      {result && <div style={note('ok')}>{result.refund === 'refunded' ? `Your booking is cancelled. ${money(result.refund_kobo)} is on its way back to you.` : result.refund === 'refund_due' ? `Your booking is cancelled. The property will refund ${money(result.refund_kobo)} to you shortly.` : 'Your booking is cancelled.'}</div>}
      {showBank && <BankView b={b} bankPay={bankPay} left={left} copied={copied} copy={copy} shot={shot} setShot={setShot} busy={busy} iPaid={iPaid} />}
      {!showBank && (
      <div style={card}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>{headline}</div>
        {pending && left != null && left > 0 && !bankPay?.claimed && <div style={{ ...note('ok'), marginTop: 10 }}>Your room is held for {mm}. Finish paying to keep it.</div>}
        {bankPay?.claimed && pending && <div style={{ ...note('ok'), marginTop: 10 }}>Thank you. {b.property.name} is checking your transfer. Your room stays held and we will email you once it is confirmed.</div>}
        {b.status === 'cancelled' && bankPay?.rejected && <div style={{ ...note('err'), marginTop: 10 }}>We could not confirm your transfer, so the room was released.{b.property.phone ? ` If you have paid, please call ${b.property.phone}.` : ''}</div>}
        {pending && left === 0 && <div style={{ ...note('err'), marginTop: 10 }}>The hold has run out. Please book again.</div>}
        <div style={{ marginTop: 12, display: 'grid', gap: 6, fontSize: 15 }}>
          <div><b>Guest:</b> {b.guest_name}</div>
          <div><b>Room:</b> {b.room_type}</div>
          {b.room_number && <div><b>Room number:</b> {b.room_number} <span style={{ color: C.gray, fontSize: 13 }}>(the hotel may change it before you arrive)</span></div>}
          <div><b>Check-in:</b> {nice(b.check_in)} from {b.check_in_time}</div>
          <div><b>Check-out:</b> {nice(b.check_out)} by {b.check_out_time}</div>
          <div><b>Guests:</b> {b.adults} adult{b.adults === 1 ? '' : 's'}{b.children ? `, ${b.children} child${b.children === 1 ? '' : 'ren'}` : ''}</div>
          <div><b>Total:</b> {money(b.total_kobo)} · <b>Paid:</b> {money(b.paid_kobo)} · <b>To pay at the hotel:</b> {money(b.balance_kobo)}</div>
          <div style={{ color: C.gray, fontSize: 13 }}>Booking reference {b.reference}</div>
        </div>
        {pending && b.payment.pay_url && left !== 0 && <div style={{ marginTop: 14 }}><a href={b.payment.pay_url} style={{ ...btn(false), display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Pay {money(b.payment.amount_kobo)} now</a></div>}
      </div>)}
      <StayTopup token={token} topup={b.topup} onBooking={setB} />
      {b.can_cancel && !result && (
        <div style={card}>
          <div style={{ color: C.gray, fontSize: 14 }}>{b.policy} {b.will_refund ? 'If you cancel now, you will be refunded under this rule.' : 'Cancelling now is after the free-cancellation time.'}</div>
          {!confirm ? <div style={{ marginTop: 10 }}><button type="button" style={{ background: 'none', border: 0, padding: '10px 0', minHeight: 44, color: C.red, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: font }} onClick={() => setConfirm(true)}>Cancel this booking</button></div>
            : <div style={{ marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontWeight: 700 }}>Cancel this booking?</span>
                <button type="button" disabled={busy} style={{ ...btn(busy), background: busy ? C.off : C.red }} onClick={cancel}>{busy ? 'One moment…' : 'Yes, cancel it'}</button>
                <button type="button" style={ghost} onClick={() => setConfirm(false)}>Keep it</button></div>}
        </div>
      )}
      {b.property.phone && <div style={{ color: C.gray, fontSize: 13, margin: '10px 2px 30px' }}>Need to change something? Call {b.property.phone}.</div>}
    </Shell>
  )
}
