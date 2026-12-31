/** LAUNDRY-2: the pieces the booking page and the order page share. Teal, curved edges, as approved. */
import { useEffect } from 'react'
import './wash.css'

const PATHS = {
  bed: 'M3 18V6M3 14h18v4M21 14v-3a2 2 0 0 0-2-2h-8v5M7 9.5h.01',
  native: 'M9 3h6l5 4-2.5 3L16 9v12H8V9l-1.5 1L4 7zM12 3v7',
  shirt: 'M8 3L3 6l2 4 2-1v12h10V9l2 1 2-4-5-3c-1 3-7 3-8 0z',
  shoe: 'M3 16V8h5l3 4 8 2c2 .6 2 2 2 4H3z',
  sofa: 'M4 12V7h16v5M2 11h4v4h12v-4h4v8H2zM5 19v2M19 19v2',
  iron: 'M3 17h18v-3c0-4-3-6-7-6H8M3 17c0-4 3-6 7-6h9M7 20h10',
  spray: 'M8 10h8v11H8zM10 10V6h4v4M10 6H7M17 5h.01M20 3h.01M20 7h.01',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l4 2',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  siren: 'M6 18v-6a6 6 0 0 1 12 0v6M4 21h16v-3H4zM12 2v2M3 6l2 1M21 6l-2 1',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 4-6 8-6s8 2 8 6',
  phone: 'M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4c0 1-1 2-2 2C10 20 4 14 3 5c0-1 1-2 2-2z',
  chat: 'M4 4h16v12H10l-6 5zM8 9h8M8 12h5',
  pin: 'M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12zM12 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  truck: 'M2 6h12v10H2zM14 9h4l4 4v3h-8M6 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  wallet: 'M3 6h15v3M3 6v14h18V9H3M16 14h2',
  check: 'M4 12l5 5L20 6',
  back: 'M20 12H4M10 6l-6 6 6 6',
  arrow: 'M4 12h16M14 6l6 6-6 6',
  bag: 'M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2',
  washer: 'M5 3h14v18H5zM12 9a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM8 6h.01M11 6h.01',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  plus: 'M12 5v14M5 12h14',
  tag: 'M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01',
  card: 'M3 5h18v14H3zM3 10h18',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  repeat: 'M4 9V7h13l-3-3M20 15v2H7l3 3',
}

export function Icon({ name, size = 18 }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}>
      <path d={PATHS[name]} />
    </svg>)
}

export function Shell({ title, children }) {
  useEffect(() => {
    if (title) document.title = title
    if (document.getElementById('wash-font')) return
    const link = document.createElement('link')
    link.id = 'wash-font'
    link.rel = 'stylesheet'
    link.href = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;700;800&display=swap'
    document.head.appendChild(link)
  }, [title])
  return <div className="wash"><div className="wash-col">{children}</div></div>
}

export function Contact({ business, title }) {
  const { call_phone: call, whatsapp_phone: wa } = business
  if (!call && !wa) return null
  return (
    <div className="wash-contact">
      <span>{title}</span>
      {call && <a href={`tel:${call}`}><Icon name="phone" size={17} />Call</a>}
      {wa && <a href={`https://wa.me/${wa.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={17} />WhatsApp</a>}
    </div>)
}

export function Brand({ name }) {
  return <div className="wash-brand"><span><Icon name="washer" size={20} /></span>{name}</div>
}

export function Picture() {
  return (
    <svg className="wash-picture" viewBox="0 0 390 150" width="100%" role="img" aria-label="Clean clothes on a rail, a washing machine and folded laundry">
      <rect width="390" height="150" fill="#e2f5f2" /><rect y="128" width="390" height="22" fill="#c9f5ea" /><rect x="14" y="22" width="150" height="4" fill="#0a4f4a" />
      <path d="M40 26v8M94 26v8M148 26v10" stroke="#0a4f4a" strokeWidth="2" />
      <path d="M30 34L18 42l5 15 8-4v45h30V53l8 4 5-15-12-8c-6 8-26 8-32 0z" fill="#fff" />
      <path d="M84 34L72 42l5 15 8-4v45h30V53l8 4 5-15-12-8c-6 8-26 8-32 0z" fill="#0b7d72" />
      <path d="M136 36h24l6 70h-13l-5-48-5 48h-13z" fill="#0a4f4a" />
      <rect x="182" y="34" width="88" height="94" fill="#fff" /><rect x="182" y="34" width="88" height="18" fill="#dcebe8" /><rect x="190" y="40" width="30" height="6" fill="#0a4f4a" />
      <circle cx="246" cy="43" r="4" fill="#0b7d72" /><circle cx="258" cy="43" r="4" fill="#0b7d72" />
      <circle cx="226" cy="90" r="29" fill="#0a4f4a" /><circle cx="226" cy="90" r="22" fill="#c9f5ea" />
      <path d="M205 93c10-9 20 9 42-2a21 21 0 0 1-42 2z" fill="#0b7d72" />
      <rect x="290" y="114" width="86" height="13" fill="#0a4f4a" /><rect x="294" y="100" width="78" height="13" fill="#0b7d72" /><rect x="292" y="86" width="82" height="13" fill="#fff" />
      <rect x="298" y="72" width="70" height="13" fill="#c9f5ea" /><rect x="302" y="58" width="62" height="13" fill="#fff" />
      {[[284, 36, 9], [302, 22, 5], [314, 42, 6], [360, 30, 8], [172, 20, 5]].map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill="#fff" stroke="#0b7d72" strokeWidth="1.5" />)}
    </svg>)
}
