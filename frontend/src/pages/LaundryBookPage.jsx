/**
 * frontend/src/pages/LaundryBookPage.jsx
 * LAUNDRY-2 - /wash/<slug>: a laundry's booking page, opened by its QR code. No login.
 * LAUNDRY-5: ordering starts on the first screen (Add buttons, three steps, order bar always showing).
 * Choose items -> ironing and starch -> speed, pickup and details -> check -> order placed (/wash/order/<token>).
 * The phone's back button moves one step back. The basket is kept while the tab is open.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { checkPromo, getBookingPage, getLaundryOrder, placeLaundryOrder, publicError } from '../services/laundryPublic.service'
import { Brand, Contact, Icon, Shell, Steps } from '../modules/laundry/public/parts'
import { Banner, ItemArt } from '../modules/laundry/public/Art'
import { addDays, cartFrom, CATEGORY, choiceText, dayChoice, dayName, estimate, hasChoices, naira, unitPrice } from '../modules/laundry/public/money'

// LAUNDRY-4: what this phone ordered last, so the customer can order the same again
const lastOrder = (slug) => { try { return JSON.parse(window.localStorage.getItem(`wash-last:${slug}`)) } catch { return null } }
const keepLast = (slug, v) => { try { window.localStorage.setItem(`wash-last:${slug}`, JSON.stringify(v)) } catch { /* private tab: nothing is kept */ } }

const newKey = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `k${Date.now()}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 8)}`)
const read = (k) => { try { return JSON.parse(window.sessionStorage.getItem(k)) } catch { return null } }
const write = (k, v) => { try { if (v === null) window.sessionStorage.removeItem(k); else window.sessionStorage.setItem(k, JSON.stringify(v)) } catch { /* private tab: the basket is just not kept */ } }
const PAY = {
  count: 'Pay after we count your items at pickup. If the count differs, we tell you the new total first.',
  order: 'Payment is due when you order. We will contact you with how to pay.',
  delivery: 'Pay when your clean clothes are delivered.',
}
const PER_PAGE = 10           // LAUNDRY-13: items shown at a time
const SPEED_ICON = { regular: 'clock', urgent: 'bolt', emergency: 'siren' }

export default function LaundryBookPage({ slug }) {
  const store = `wash:${slug}`
  const [page, setPage] = useState(null)
  const [failed, setFailed] = useState('')
  const [saved] = useState(() => read(store) || {})
  const [cart, setCart] = useState(saved.cart || {})
  const [form, setForm] = useState(() => {
    const last = lastOrder(slug) || {}        // LAUNDRY-4: a returning customer's details are filled in
    return { speed: 'regular', pickup_date: '', pickup_slot: '', visit_date: '', visit_slot: '', area: last.area || '', name: last.name || '', phone: last.phone || '', address: last.address || '', website: '', ...(saved.form || {}) }
  })
  const [key, setKey] = useState(saved.key || newKey)
  const [cat, setCat] = useState('')
  const [find, setFind] = useState('')            // LAUNDRY-11: search across every category
  const [who, setWho] = useState('')              // '', 'men' or 'women'
  const [turned, setTurned] = useState({ list: '', n: 0 })   // LAUNDRY-13: which page of which list
  const listTop = useRef(null)
  const [view, setView] = useState({ step: 'items' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [promo, setPromo] = useState(saved.promo || null)
  const [code, setCode] = useState(saved.promo?.code || '')
  const [promoError, setPromoError] = useState('')
  const [last] = useState(() => lastOrder(slug))
  const [again, setAgain] = useState(null)        // the last order, for the welcome back screen
  const [fresh, setFresh] = useState(() => Boolean(saved.reorder) || Object.values(saved.cart || {}).some((c) => c.qty > 0))
  const reorder = useRef(saved.reorder || null)   // "Order these again" on the order page

  const load = useCallback(() => getBookingPage(slug).then((p) => {
    setPage(p)
    if (!p.live) return
    setCat((c) => (p.categories.includes(c) ? c : (p.categories.includes('General clothing') ? 'General clothing' : p.categories[0])))
    const have = new Set(p.services.map((s) => s.id))
    const lines = reorder.current
    reorder.current = null
    setCart((c) => (lines ? cartFrom(p.services, lines) : Object.fromEntries(Object.entries(c).filter(([id]) => have.has(id)))))
    setForm((f) => {
      const keep = (v, list, first) => (list.includes(v) ? v : first)
      return { ...f,
        speed: keep(f.speed, p.speeds.map((s) => s.key), 'regular'),
        pickup_date: keep(f.pickup_date, p.days, p.days[1]), visit_date: keep(f.visit_date, p.days, p.days[1]),
        pickup_slot: keep(f.pickup_slot, p.pickup_slots, p.pickup_slots[0] || ''),
        visit_slot: keep(f.visit_slot, p.visit_slots, p.visit_slots[0] || ''),
        area: keep(f.area, p.areas.map((a) => a.name), p.areas.length === 1 ? p.areas[0].name : '') }
    })
  }).catch((e) => setFailed(e?.response?.status === 404 ? 'This booking link is not valid. Please ask the laundry for a new one.' : publicError(e, 'Could not load this page. Check your connection and try again.'))), [slug])

  useEffect(() => { load() }, [load])
  useEffect(() => { write(store, { cart, form, key, promo }) }, [store, cart, form, key, promo])
  useEffect(() => {
    if (last?.token && !fresh) getLaundryOrder(last.token).then(setAgain).catch(() => {})   // without it, the normal page shows
  }, [last, fresh])
  useEffect(() => {
    const back = (e) => { setView(e.state?.wash || { step: 'items' }); setError('') }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])

  const go = (next) => { window.history.pushState({ wash: next }, ''); setView(next); setError(''); document.querySelector('.wash')?.scrollTo(0, 0) }
  const back = () => window.history.back()
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setError('') }
  const choose = (id, patch) => setCart((c) => {
    const now = { qty: 0, ironing: true, starch: 'none', note: '', ...c[id], ...patch }
    return { ...c, [id]: { ...now, qty: Math.max(0, Math.min(200, now.qty)) } }
  })

  if (failed) return <Shell title="Laundry booking"><div className="wash-empty">{failed}</div></Shell>
  if (!page) return <Shell title="Laundry booking"><div className="wash-empty">Loading…</div></Shell>
  if (!page.live) {
    return (
      <Shell title={page.name}>
        <header className="wash-head"><Brand name={page.name} /><h1>Online booking is not open yet</h1></header>
        <main className="wash-main"><Contact business={page} title="Book with us" /></main>
      </Shell>)
  }

  // ------------------------------------------------------------ welcome back
  const before = !fresh && again ? cartFrom(page.services, again.lines) : null
  if (before && Object.keys(before).length && view.step === 'items') {
    const old = estimate(page, before, 'regular', '')
    const useAgain = () => {
      setCart(before)
      setForm((f) => ({ ...f, name: f.name || last.name || '', phone: f.phone || last.phone || '', address: f.address || last.address || '',
        area: f.area || (page.areas.some((a) => a.name === last.area) ? last.area : '') }))
      setFresh(true)
    }
    return (
      <Shell title={page.name}>
        <header className="wash-head tall"><Brand name={page.name} /><h1>Welcome back{last.name ? `, ${last.name.split(' ')[0]}` : ''}</h1></header>
        <main className="wash-main over">
          <section className="wash-card"><h2 className="wash-title"><Icon name="repeat" />Your last order</h2>
            {old.lines.map((l) => (
              <div key={l.id} className="wash-row"><div><span>{l.qty} × {l.name}</span><small>{choiceText(l)}</small></div><span>{l.total === null ? 'Quote' : naira(l.total)}</span></div>))}
            <div className="wash-rule" />
            <div className="wash-row total"><span>Items at today’s prices</span><span>{naira(old.items)}{old.quote ? ' + quote' : ''}</span></div>
            {old.lines.length < again.lines.length && <div className="wash-row"><div><small>Some items are no longer offered and were left out.</small></div></div>}
          </section>
          <div className="wash-note">This shows only on the phone that placed the order. You can change quantities before you send it.</div>
        </main>
        <footer className="wash-foot stack">
          <button type="button" className="wash-button" onClick={useAgain}><Icon name="repeat" size={20} />Order the same again</button>
          <button type="button" className="wash-button line" onClick={() => setFresh(true)}><Icon name="plus" size={20} />Start a new order</button>
        </footer>
      </Shell>)
  }

  const est = estimate(page, cart, form.speed, form.area, promo)
  const total = `${naira(est.total)}${est.quote ? ' + quote' : ''}`
  const service = view.step === 'options' ? page.services.find((s) => s.id === view.id) : null

  // ------------------------------------------------------------ ironing and starch
  if (service) {
    const c = { qty: 1, ironing: true, starch: 'none', note: '', ...cart[service.id] }
    const unit = unitPrice(service, c)
    const offered = (v) => v !== null && v !== undefined
    const extra = (v, sign) => (Number(v) ? `${sign} ${naira(v)} each` : '')
    const opt = (label, sub, on, patch) => (
      <button type="button" className="wash-choice" aria-pressed={on} onClick={() => choose(service.id, { qty: cart[service.id]?.qty || 1, ...patch })}>
        <b>{label}</b>{sub && <small>{sub}</small>}
      </button>)
    return (
      <Shell title={page.name}>
        <header className="wash-head"><button type="button" className="wash-back" onClick={back}><Icon name="back" size={16} />Back to items</button><h1>{service.name} × {c.qty}</h1></header>
        <main className="wash-main">
          {offered(service.no_iron_less) && (
            <section className="wash-card"><h2 className="wash-title"><Icon name="iron" />Ironing</h2>
              <div className="wash-choices">
                {opt('Wash + iron', 'Included', c.ironing !== false, { ironing: true })}
                {opt('Wash only', extra(service.no_iron_less, '−'), c.ironing === false, { ironing: false })}
              </div></section>)}
          {(offered(service.light_starch) || offered(service.heavy_starch)) && (
            <section className="wash-card"><h2 className="wash-title"><Icon name="spray" />Starch</h2>
              <div className="wash-choices">
                {opt('None', '', c.starch === 'none', { starch: 'none' })}
                {offered(service.light_starch) && opt('Light', extra(service.light_starch, '+'), c.starch === 'light', { starch: 'light' })}
                {offered(service.heavy_starch) && opt('Heavy', extra(service.heavy_starch, '+'), c.starch === 'heavy', { starch: 'heavy' })}
              </div></section>)}
          <section className="wash-card"><label className="wash-field">Note for this item (optional)
            <input value={c.note} maxLength={200} placeholder="e.g. one crease down the front" onChange={(e) => choose(service.id, { qty: cart[service.id]?.qty || 1, note: e.target.value })} /></label></section>
        </main>
        <footer className="wash-foot">
          <div className="wash-sum"><small>{c.qty} × {unit === null ? 'quote' : naira(unit)}</small><b>{unit === null ? 'Quote' : naira(unit * c.qty)}</b></div>
          <button type="button" className="wash-button" onClick={back}><Icon name="check" size={20} />Save choice</button>
        </footer>
      </Shell>)
  }

  const needPickup = est.take.length > 0
  const needVisit = est.visit.length > 0

  // ------------------------------------------------------------ speed, pickup and details
  if (view.step === 'details' && est.pieces) {
    const ready = (s) => (s.ready_days === null || s.ready_days === undefined || !form.pickup_date ? '' : `Back ${dayName(addDays(form.pickup_date, s.ready_days))}`)
    const days = (field) => (
      <label className="wash-field"><span><Icon name="clock" size={16} />Day</span>
        <select value={form[field]} onChange={(e) => set({ [field]: e.target.value })}>
          {page.days.map((d, i) => <option key={d} value={d}>{dayChoice(d, i)}, {dayName(d)}</option>)}
        </select></label>)
    const slots = (field, list) => list.length > 0 && (
      <div className="wash-choices" role="group" aria-label="Time">
        {list.map((t) => <button type="button" key={t} className="wash-choice" aria-pressed={form[field] === t} onClick={() => set({ [field]: t })}><b>{t}</b></button>)}
      </div>)
    const input = (field, icon, label, props) => (
      <label className="wash-field"><span><Icon name={icon} size={16} />{label}</span>
        <input value={form[field]} onChange={(e) => set({ [field]: e.target.value })} {...props} /></label>)
    const next = () => {
      if (needPickup && page.areas.length && !form.area) return setError('Choose your area.')
      if (form.name.trim().length < 2) return setError('Please tell us your name.')
      if (form.phone.replace(/\D/g, '').length < 10) return setError('Please give a phone number we can reach you on.')
      if (form.address.trim().length < 5) return setError('Please give the address we should come to.')
      return go({ step: 'review' })
    }
    return (
      <Shell title={page.name}>
        <header className="wash-head"><button type="button" className="wash-back" onClick={back}><Icon name="back" size={16} />Back to items</button><h1>{needPickup ? 'How soon do you need it?' : 'When should we come?'}</h1><Steps at={1} /></header>
        <main className="wash-main">
          {needPickup && page.speeds.length > 1 && (
            <section className="wash-card"><h2 className="wash-title">Service speed</h2>
              <div className="wash-choices">
                {page.speeds.map((s) => (
                  <button type="button" key={s.key} className="wash-choice wash-speed" aria-pressed={form.speed === s.key} onClick={() => set({ speed: s.key })}>
                    <Icon name={SPEED_ICON[s.key]} size={24} /><span><b>{s.name}</b><small>{ready(s)}</small></span>
                    <b>{Number(s.percent) ? `+ ${naira(Math.round(est.taken * s.percent) / 100)}` : 'No extra fee'}</b>
                  </button>))}
              </div></section>)}
          {needPickup && (
            <section className="wash-card"><h2 className="wash-title"><Icon name="truck" />Pickup</h2>
              {days('pickup_date')}{slots('pickup_slot', page.pickup_slots)}
              {page.areas.length > 0 && (
                <label className="wash-field"><span><Icon name="pin" size={16} />Area</span>
                  <select value={form.area} onChange={(e) => set({ area: e.target.value })}>
                    <option value="">Choose your area</option>
                    {page.areas.map((a) => <option key={a.name} value={a.name}>{a.name}{Number(a.fee) ? ` · delivery ${naira(a.fee)}` : ''}</option>)}
                  </select></label>)}
            </section>)}
          {needVisit && (
            <section className="wash-card"><h2 className="wash-title"><Icon name="sofa" />Furniture visit</h2>
              <div className="wash-note">Furniture is cleaned at your place. We tell you the price before we start.</div>
              {days('visit_date')}{slots('visit_slot', page.visit_slots)}
            </section>)}
          <section className="wash-card">
            {input('name', 'user', 'Your name', { placeholder: 'Full name', autoComplete: 'name', maxLength: 80 })}
            {input('phone', 'phone', 'Phone (WhatsApp)', { placeholder: '0800 000 0000', autoComplete: 'tel', inputMode: 'tel', maxLength: 20 })}
            {input('address', 'pin', needPickup ? 'Pickup address' : 'Address for the visit', { placeholder: 'House number and street', autoComplete: 'street-address', maxLength: 250 })}
            <input className="wash-hide" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={form.website} onChange={(e) => set({ website: e.target.value })} />
          </section>
          {error && <div className="wash-error" role="alert">{error}</div>}
        </main>
        <footer className="wash-foot"><button type="button" className="wash-button wide" onClick={next}><Icon name="arrow" size={20} />Check my order</button></footer>
      </Shell>)
  }

  // ------------------------------------------------------------ check and order
  if (view.step === 'review' && est.pieces) {
    const place = async () => {
      setBusy(true); setError('')
      try {
        const out = await placeLaundryOrder(slug, {
          client_key: key,
          items: est.lines.map((l) => ({ service_id: l.id, qty: l.qty, ironing: l.ironing !== false, starch: l.starch || 'none', note: l.note || null })),
          speed: needPickup ? form.speed : 'regular',
          pickup_date: needPickup ? form.pickup_date : null, pickup_slot: needPickup ? form.pickup_slot || null : null,
          area: needPickup ? form.area || null : null,
          visit_date: needVisit ? form.visit_date : null, visit_slot: needVisit ? form.visit_slot || null : null,
          name: form.name, phone: form.phone, address: form.address, website: form.website || null,
          promo_code: promo?.code || null,
        })
        keepLast(slug, { token: out.token, name: form.name.trim(), phone: form.phone, address: form.address, area: form.area })
        setPromo(null)
        setCart({}); setKey(newKey()); write(store, null)
        window.location.assign(`/wash/order/${out.token}`)
      } catch (e) {
        if (e?.response?.data?.error?.code === 'CHANGED') load()
        if (e?.response?.data?.error?.field === 'promo_code') { setPromo(null); setPromoError(publicError(e)) }
        setError(publicError(e, 'We could not send your order. Check your connection and try again.'))
        setBusy(false)
      }
    }
    const apply = async () => {
      if (!code.trim()) return
      setBusy(true); setPromoError('')
      try { setPromo(await checkPromo(slug, code.trim())) } catch (e) { setPromo(null); setPromoError(publicError(e, 'We could not check that code.')) }
      setBusy(false)
    }
    const row = (label, value, small) => <div className="wash-row"><div><span>{label}</span>{small && <small>{small}</small>}</div><span>{value}</span></div>
    return (
      <Shell title={page.name}>
        <header className="wash-head"><button type="button" className="wash-back" onClick={back}><Icon name="back" size={16} />Back</button><h1>Check your order</h1><Steps at={2} /></header>
        <main className="wash-main">
          <section className="wash-card">
            {est.lines.map((l) => <div key={l.id}>{row(`${l.qty} × ${l.name}`, l.total === null ? 'Quote' : naira(l.total), [choiceText(l), l.note].filter(Boolean).join(' · '))}</div>)}
          </section>
          {page.offers?.has_promo && (
            <section className="wash-card"><h2 className="wash-title"><Icon name="tag" />Promo code</h2>
              <div className="wash-promo">
                <input aria-label="Promo code" value={code} maxLength={30} autoCapitalize="characters" autoComplete="off" onChange={(e) => { setCode(e.target.value); setPromo(null); setPromoError('') }} />
                <button type="button" className="wash-small full" disabled={busy || !code.trim()} onClick={apply}>Apply</button>
              </div>
              {promo && <div role="status" className="wash-off" style={{ fontSize: 13, fontWeight: 600 }}>{est.off?.code === promo.code ? `${promo.code} applied. You save ${naira(est.off.amount)}.` : `${promo.code} is valid. Another discount saves you more.`}</div>}
              {promoError && <div className="wash-error" role="alert">{promoError}</div>}
            </section>)}
          <section className="wash-card">
            {row(`Items (${est.pieces} ${est.pieces === 1 ? 'piece' : 'pieces'})`, naira(est.items))}
            {est.off && <div className="wash-off">{row('Discount', `− ${naira(est.off.amount)}`, est.off.label)}</div>}
            {est.speedFee > 0 && row(`${est.speed.name} service fee`, naira(est.speedFee), `${est.speed.percent}% of items we take away`)}
            {est.visitFee > 0 && row('Visit fee', naira(est.visitFee))}
            {est.delivery > 0 && page.delivery_fee_to === 'laundry' && row('Pickup and delivery', naira(est.delivery), form.area)}
            <div className="wash-rule" />
            <div className="wash-row total"><span>Total</span><span>{total}</span></div>
            {est.delivery > 0 && page.delivery_fee_to === 'rider' && row('Delivery fee', naira(est.delivery), 'Paid to the rider, not part of the total')}
          </section>
          <section className="wash-card">
            {needPickup && row('Pickup', [dayName(form.pickup_date), form.pickup_slot].filter(Boolean).join(', '), form.address)}
            {needVisit && row('Furniture visit', [dayName(form.visit_date), form.visit_slot].filter(Boolean).join(', '), needPickup ? null : form.address)}
          </section>
          {page.offers?.reward && <div className="wash-note"><Icon name="tag" size={22} /><span>Order here: every {page.offers.reward.every}{['th', 'th', 'nd', 'rd'][page.offers.reward.every] || 'th'} order gets {page.offers.reward.percent}% off your items{page.offers.reward.cap > 0 ? `, up to ${naira(page.offers.reward.cap)}` : ''}.</span></div>}
          {page.offers?.first_percent > 0 && <div className="wash-note"><Icon name="tag" size={22} /><span>First order with us? You get {page.offers.first_percent}% off your items, unless another discount saves you more. It shows after you place the order.</span></div>}
          <div className="wash-note"><Icon name="wallet" size={22} /><span>{PAY[page.pay_when]}</span></div>
          {error && <div className="wash-error" role="alert">{error}</div>}
        </main>
        <footer className="wash-foot"><button type="button" className="wash-button wide" disabled={busy} onClick={place}><Icon name="check" size={20} />{busy ? 'Sending…' : 'Place order'}</button></footer>
      </Shell>)
  }

  // ------------------------------------------------------------ choose items
  const bulk = page.offers?.bulk
  const offer = page.offers?.first_percent > 0 ? `${page.offers.first_percent}% off first order`
    : bulk ? `${bulk.percent}% off from ${naira(bulk.min)}`
      : page.offers?.reward ? `${page.offers.reward.percent}% off every ${page.offers.reward.every}${['th', 'th', 'nd', 'rd'][page.offers.reward.every] || 'th'} order` : ''
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = page.services.filter((s) => (words.length ? words.every((w) => s.name.toLowerCase().includes(w)) : s.category === cat))
  // the Men and Women buttons show only where there is something of each to choose between
  const split = ['men', 'women'].every((g) => found.some((s) => s.for_who === g))
  const shown = split && who ? found.filter((s) => !s.for_who || s.for_who === who) : found
  // a new category, search or filter starts again at the first page
  const list = `${cat}|${words.join(' ')}|${split ? who : ''}`
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE))
  const at = turned.list === list ? Math.min(turned.n, pages - 1) : 0
  const turn = (n) => { setTurned({ list, n }); listTop.current?.scrollIntoView({ block: 'start' }) }
  return (
    <Shell title={page.name}>
      <header className="wash-head"><Brand name={page.name} /><Contact business={page} title="Questions?" /></header>
      <main className="wash-main">
        <Banner offer={offer} rush={page.speeds.length > 1} atHome={page.services.some((s) => s.at_customer)} />
        <Steps at={0} />
        <div className="wash-search">
          <input type="search" aria-label="Search items" value={find} maxLength={40} placeholder="Search, e.g. shirt or duvet" onChange={(e) => setFind(e.target.value)} />
        </div>
        {!words.length && <nav className="wash-tabs" aria-label="Categories">
          {[...page.categories].sort((x, y) => (y === 'General clothing') - (x === 'General clothing')).map((c) => {
            const added = page.services.reduce((n, s) => n + (s.category === c ? cart[s.id]?.qty || 0 : 0), 0)
            return (
              <button type="button" key={c} className="wash-tab" aria-pressed={c === cat} onClick={() => setCat(c)}>
                <Icon name={CATEGORY[c]?.[0] || 'shirt'} size={20} />{CATEGORY[c]?.[1] || c}
                {added > 0 && <span className="wash-count" aria-label={`${added} added`}>{added}</span>}
              </button>)
          })}
        </nav>}
        <h1 className="wash-prompt" ref={listTop}>{words.length ? 'Search results' : est.pieces ? 'Your items' : 'Tap Add to start your order'}</h1>
        {split && (
          <div className="wash-who" role="group" aria-label="Show items for">
            {[['', 'All'], ['men', 'Men'], ['women', 'Women']].map(([g, text]) => <button type="button" key={text} aria-pressed={who === g} onClick={() => setWho(g)}>{text}</button>)}
          </div>)}
        {!shown.length && <div className="wash-note">Nothing found. Try another word.</div>}
        {shown.slice(at * PER_PAGE, (at + 1) * PER_PAGE).map((s) => {
          const c = cart[s.id] || { qty: 0, ironing: true, starch: 'none' }
          const unit = unitPrice(s, c)
          return (
            <div key={s.id} className={c.qty ? 'wash-item on' : 'wash-item'}>
              <div className="wash-thumb"><ItemArt name={s.name} category={s.category} /></div>
              <div className="wash-what">
                <strong>{s.name}</strong>
                <em>{unit === null ? (s.at_customer ? 'At your place · priced after we see it' : 'Priced after we see it') : naira(unit)}</em>
                {hasChoices(s) && <button type="button" className="wash-link" onClick={() => go({ step: 'options', id: s.id })}>{choiceText(c) ? `${choiceText(c)} · change` : 'Ironing and starch'}</button>}
              </div>
              {c.qty ? (
                <div className="wash-stepper">
                  <button type="button" className="wash-round" aria-label={`One less ${s.name}`} onClick={() => choose(s.id, { qty: c.qty - 1 })}>−</button>
                  <div className="wash-qty" aria-live="polite">{c.qty}</div>
                  <button type="button" className="wash-round add" aria-label={`One more ${s.name}`} onClick={() => choose(s.id, { qty: c.qty + 1 })}>+</button>
                </div>
              ) : (
                <button type="button" className="wash-add" aria-label={`Add ${s.name}`} onClick={() => choose(s.id, { qty: 1 })}><Icon name="plus" size={16} />Add</button>)}
            </div>)
        })}
        {pages > 1 && (
          <nav className="wash-pages" aria-label="Item pages">
            <button type="button" className="wash-small" disabled={at === 0} onClick={() => turn(at - 1)}><Icon name="back" size={16} />Back</button>
            <span aria-live="polite">Page {at + 1} of {pages}</span>
            <button type="button" className="wash-small" disabled={at === pages - 1} onClick={() => turn(at + 1)}>Next<Icon name="arrow" size={16} /></button>
          </nav>)}
      </main>
      <footer className="wash-foot">
        <div className="wash-sum">
          {est.pieces
            ? <><small>{est.pieces} {est.pieces === 1 ? 'piece' : 'pieces'} added</small><b>{total}</b></>
            : <><small>No account needed</small><strong>Add an item to begin</strong></>}
        </div>
        <button type="button" className="wash-button" disabled={!est.pieces} onClick={() => go({ step: 'details' })}><Icon name="truck" size={20} />{needVisit && !needPickup ? 'Book visit' : 'Choose pickup'}</button>
      </footer>
    </Shell>)
}
