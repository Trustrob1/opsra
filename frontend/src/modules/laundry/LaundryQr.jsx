/** LAUNDRY-2: the laundry's booking link and QR code, and the switch that opens the page to customers. */
import { useEffect, useState } from 'react'
import { Copy, Download, Printer } from 'lucide-react'
import { useIsMobile } from '../../hooks/useIsMobile'
import { getLaundryPage, setLaundryLive, laundryError } from '../../services/laundry.service'
import { card, ghost, h1, h2, MUTED, note, page, primary, sub } from './ui'

export default function LaundryQr() {
  const isMobile = useIsMobile()
  const [info, setInfo] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { getLaundryPage().then(setInfo).catch((e) => setMsg({ ok: false, text: laundryError(e) })) }, [])

  const toggle = async () => {
    setBusy(true); setMsg(null)
    try {
      const d = await setLaundryLive(!info.is_live)
      setInfo(d); setMsg({ ok: true, text: d.is_live ? 'Your booking page is on.' : 'Your booking page is off.' })
    } catch (e) { setMsg({ ok: false, text: laundryError(e) }) }
    setBusy(false)
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(info.url); setMsg({ ok: true, text: 'Link copied.' }) } catch { setMsg({ ok: false, text: 'Could not copy. Select the link and copy it.' }) }
  }
  const print = () => {
    const w = window.open('', '_blank')
    if (!w) return setMsg({ ok: false, text: 'Allow pop-ups for Opsra to print the card.' })
    w.document.write('<!doctype html><title>Booking QR code</title><body style="margin:0;font-family:system-ui,sans-serif;text-align:center;color:#0D2422"><h1 style="margin:48px 0 8px">Scan to book a pickup</h1><p style="margin:0 0 24px">Washing and ironing. We pick up and deliver.</p><img alt="QR code" style="width:340px;height:340px"><p style="margin-top:20px;font-size:14px"></p></body>')
    w.document.close()
    const img = w.document.querySelector('img')
    w.document.querySelectorAll('p')[1].textContent = info.url
    img.onload = () => { w.focus(); w.print() }
    img.src = info.qr
    return undefined
  }

  return (
    <div style={page(isMobile)}>
      <h1 style={h1}>QR code</h1>
      <p style={sub}>Customers scan this to see your services and prices and book a pickup.</p>
      {msg && <div role="status" style={note(msg.ok)}>{msg.text}</div>}
      {!info ? (!msg && <p style={{ color: MUTED }}>Loading…</p>) : (
        <>
          <section style={card}>
            <h2 style={h2}>Booking page: {info.is_live ? 'On' : 'Off'}</h2>
            <p style={{ ...sub, margin: '0 0 12px' }}>{info.is_live ? 'Anyone with the link can place an order.' : 'Customers only see your name and contact buttons.'}</p>
            <div style={{ ...note(false), background: '#FFF4DB', color: '#6B4300', border: '1px solid #F5DFA6' }}>The Orders screen is not built yet, so new orders cannot be seen in Opsra. Use the page for testing only and do not give the code to customers.</div>
            {!info.is_live && info.missing.length > 0 && <p style={{ ...sub, margin: '0 0 12px' }}>Before you can switch it on, add {info.missing.join(' and ')}.</p>}
            {!info.has_contacts && <p style={{ ...sub, margin: '0 0 12px' }}>No Call or WhatsApp number yet. Add them under Fees and delivery.</p>}
            <button type="button" style={{ ...(info.is_live ? ghost : primary), opacity: busy || (!info.is_live && info.missing.length) ? 0.5 : 1 }} disabled={busy || (!info.is_live && info.missing.length > 0)} onClick={toggle}>
              {info.is_live ? 'Switch the page off' : 'Switch the page on'}
            </button>
          </section>
          <section style={{ ...card, textAlign: 'center' }}>
            <h2 style={h2}>Scan to book a pickup</h2>
            <img src={info.qr} alt="QR code for your booking page" style={{ width: 'min(280px, 100%)', height: 'auto' }} />
            <p style={{ ...sub, margin: '8px 0 14px', wordBreak: 'break-all' }}><a href={info.url} target="_blank" rel="noopener noreferrer">{info.url}</a></p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button type="button" style={ghost} onClick={copy}><Copy size={15} />Copy link</button>
              <a style={{ ...ghost, textDecoration: 'none' }} href={info.qr} download="booking-qr-code.png"><Download size={15} />Download</a>
              <button type="button" style={ghost} onClick={print}><Printer size={15} />Print</button>
            </div>
          </section>
        </>)}
    </div>
  )
}
