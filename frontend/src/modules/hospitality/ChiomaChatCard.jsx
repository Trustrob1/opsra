/**
 * frontend/src/modules/hospitality/ChiomaChatCard.jsx
 * HOSP-3k - put Chioma on the hotel's own website. Chioma answers room and price questions from the live availability and sends the booking link.
 * Shows the one line of code to paste and the chat's own link; the full install guide is in Settings > Web chat.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnG, inp } from '../inventory/stockUi'
import { getWebchatSettings } from '../../services/webchat.service'

const tap = { minHeight: 44 }

export default function ChiomaChatCard() {
  const [d, setD] = useState(null)
  const [said, setSaid] = useState('')
  useEffect(() => { getWebchatSettings().then((r) => setD(r?.data?.data ?? r?.data ?? r)).catch(() => setD(false)) }, [])
  const copy = async (text, what) => {
    try { await navigator.clipboard.writeText(text); setSaid(`${what} copied.`) } catch { setSaid('Select the text and copy it.') }
  }
  if (d === null || d === false || !d?.embed?.tag) return null
  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ fontWeight: 800 }}>Chioma on your website</div>
      <div style={{ color: ds.gray, fontSize: 14, margin: '2px 0 10px' }}>Guests ask about rooms and prices; Chioma checks your live availability and sends the booking link. Paste this line into your website, just before the closing body tag.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input readOnly aria-label="Chioma website code" style={{ ...inp, flex: 1, minWidth: 220, ...tap }} value={d.embed.tag} onFocus={(e) => e.target.select()} />
        <button type="button" style={{ ...btnG, ...tap }} onClick={() => copy(d.embed.tag, 'Code')}>Copy code</button>
      </div>
      {d.link && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <input readOnly aria-label="Chioma chat link" style={{ ...inp, flex: 1, minWidth: 220, ...tap }} value={d.link} onFocus={(e) => e.target.select()} />
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => copy(d.link, 'Link')}>Copy link</button>
        </div>
      )}
      <div role="status" style={{ color: ds.gray, fontSize: 13, marginTop: 6 }}>{said || 'No website? Share the chat link on Instagram, WhatsApp or by email. Full steps are in Settings, Web chat.'}</div>
    </div>
  )
}
