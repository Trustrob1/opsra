/**
 * LAUNDRY-6: the pictures on the booking page. The banner is up to four photo slides; items with no photo show a drawing.
 */
import { useEffect, useRef, useState } from 'react'
import butler from '../../../assets/laundry-slide-butler.webp'
import woman from '../../../assets/laundry-slide-woman.webp'
import rider from '../../../assets/laundry-slide-rider.webp'
import home from '../../../assets/laundry-slide-home.webp'
import agbadaPhoto from '../../../assets/laundry-item-agbada.webp'
import boxerPhoto from '../../../assets/laundry-item-boxer.webp'
import colouredPhoto from '../../../assets/laundry-item-coloured.webp'
import gownLargePhoto from '../../../assets/laundry-item-gown-large.webp'
import headTiePhoto from '../../../assets/laundry-item-head-tie.webp'
import jeansPhoto from '../../../assets/laundry-item-jeans.webp'
import shortNikaPhoto from '../../../assets/laundry-item-short-nika.webp'
import skirtLargePhoto from '../../../assets/laundry-item-skirt-large.webp'
import skirtSmallPhoto from '../../../assets/laundry-item-skirt-small.webp'
import socksPhoto from '../../../assets/laundry-item-socks.webp'
import suitPhoto from '../../../assets/laundry-item-suit.webp'
import gownSmallPhoto from '../../../assets/laundry-item-gown-small.webp'
import singletPhoto from '../../../assets/laundry-item-singlet.webp'
import bedsheetPhoto from '../../../assets/laundry-item-bedsheet.webp'
import pillowcasePhoto from '../../../assets/laundry-item-pillowcase.webp'
import whitePhoto from '../../../assets/laundry-item-white.webp'
import duvetLargePhoto from '../../../assets/laundry-item-duvet-large.webp'
import duvetSmallPhoto from '../../../assets/laundry-item-duvet-small.webp'
import blanketPhoto from '../../../assets/laundry-item-blanket.webp'
import trouserPhoto from '../../../assets/laundry-item-trouser.webp'
import tshirtPhoto from '../../../assets/laundry-item-tshirt.webp'

const DRAWINGS = {
  shirt: (
    <>
      <path d="M34 14 L50 22 L66 14 L86 26 L78 46 L68 41 V88 H32 V41 L22 46 L14 26Z" fill="#f8fbfd" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M34 14 L50 22 L42 32Z M66 14 L50 22 L58 32Z" fill="#cfe0ea" /><path d="M50 24V88" stroke="#c5d6e0" /><g fill="#7a93a3"><circle cx="50" cy="38" r="1.6" /><circle cx="50" cy="52" r="1.6" /><circle cx="50" cy="66" r="1.6" /></g>
    </>),
  tshirt: (
    <>
      <path d="M35 16 Q50 28 65 16 L86 27 L78 45 L68 41 V86 H32 V41 L22 45 L14 27Z" fill="#6b4fd3" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M35 16 Q50 28 65 16" fill="none" stroke="#dcd3fa" strokeWidth="3" />
    </>),
  trouser: (
    <>
      <path d="M30 12 H70 L76 89 H57 L50 40 L43 89 H24Z" fill="#35508f" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M30 20H70M50 20V40" stroke="#8ba0cc" fill="none" />
    </>),
  skirt: (
    <>
      <path d="M36 18 H64 L84 84 H16Z" fill="#6b4fd3" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M36 26H64M42 28L32 84M58 28L68 84M50 28V84" stroke="#dcd3fa" fill="none" />
    </>),
  native: (
    <>
      <path d="M36 12 Q50 22 64 12 L92 34 L82 88 H18 L8 34Z" fill="#f3f0ff" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M36 12 Q50 22 64 12 L60 44 Q50 54 40 44Z" fill="none" stroke="#6b4fd3" strokeWidth="3" /><path d="M50 50V72M44 56H56" stroke="#6b4fd3" strokeWidth="2" />
    </>),
  bed: (
    <>
      <path d="M10 34 H90 L94 50 H6Z" fill="#ffffff" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M6 50 H94 V72 H6Z" fill="#c9dbfb" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M16 34 q2-14 18-12 q14 2 12 12Z" fill="#eef6fb" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M54 34 q2-14 18-12 q14 2 12 12Z" fill="#eef6fb" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M6 60H94" stroke="#6b4fd3" strokeWidth="2" /><path d="M10 72V82M90 72V82" stroke="#3b2a80" strokeWidth="4" />
    </>),
  folded: (
    <>
      <path d="M16 70 H84 V84 H16Z" fill="#3b2a80" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M18 56 H82 V70 H18Z" fill="#ffffff" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M20 42 H80 V56 H20Z" fill="#b9a8f2" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M22 28 H78 V42 H22Z" fill="#ffffff" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" />
    </>),
  shoe: (
    <>
      <path d="M10 70 V48 Q22 46 30 36 L46 50 Q62 62 86 64 Q92 66 90 74 H12Z" fill="#d9e6ee" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M10 74H90V80H10Z" fill="#35508f" /><path d="M36 48l-6 8M43 53l-6 8M50 58l-5 7" stroke="#35508f" strokeWidth="2" />
    </>),
  bag: (
    <>
      <path d="M22 40 H78 L84 86 H16Z" fill="#6b4fd3" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M36 40 V30 a14 14 0 0 1 28 0 V40" fill="none" stroke="#3b2a80" strokeWidth="4" />
    </>),
  rug: (
    <>
      <path d="M14 26 H86 L92 80 H8Z" fill="#8b72e3" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M22 34H78L82 72H18Z" fill="none" stroke="#dcd3fa" strokeWidth="3" /><path d="M50 40 L64 53 L50 66 L36 53Z" fill="#dcd3fa" />
    </>),
  curtain: (
    <>
      <path d="M10 14H90" stroke="#3b2a80" strokeWidth="4" /><path d="M14 16 H44 Q40 52 26 60 Q36 72 34 86 H14Z" fill="#b9a8f2" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M86 16 H56 Q60 52 74 60 Q64 72 66 86 H86Z" fill="#b9a8f2" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" />
    </>),
  sofa: (
    <>
      <path d="M20 34 q0-8 8-8 h44 q8 0 8 8 v22 H20Z" fill="#6b4fd3" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M8 50 q0-8 8-8 t8 8 v8 h52 v-8 q0-8 8-8 t8 8 v26 H8Z" fill="#8b72e3" stroke="#1c1f26" strokeOpacity=".12" strokeLinejoin="round" /><path d="M16 76v8M84 76v8" stroke="#3b2a80" strokeWidth="4" />
    </>),
}

// the first word found in the item's name picks its drawing, then its category
const BY_NAME = [[/t-?shirt|singlet|armless|polo/i, 'tshirt'], [/suit|shirt|blouse/i, 'shirt'], [/trouser|jeans|nika|short|boxer/i, 'trouser'],
  [/skirt|gown|dress/i, 'skirt'], [/agbada|up\s*(&|and)\s*down|native|kaftan|head\s*tie|wrapper/i, 'native'],
  [/duvet|bed|pillow|blanket|towel/i, 'bed'], [/shoe|sandal|sneaker|slipper/i, 'shoe'], [/bag/i, 'bag'], [/rug|carpet|mat\b/i, 'rug'],
  [/curtain/i, 'curtain'], [/sofa|chair|couch|furniture/i, 'sofa']]
const BY_CATEGORY = { 'Bedding & linen': 'bed', 'Native wear': 'native', 'General clothing': 'shirt', Accessories: 'bag', 'Heavy duty cleaning': 'sofa' }

// item photos, by the item's exact name; an item without one (or renamed by the owner) keeps its drawing
const PHOTOS = {
  'gown (small)': gownSmallPhoto,
  'singlet': singletPhoto,
  'bedsheet (medium)': bedsheetPhoto,
  'bedsheet (large)': bedsheetPhoto,
  'pillowcase': pillowcasePhoto,
  'white (up & down)': whitePhoto,
  'duvet (large)': duvetLargePhoto,
  'duvet (small)': duvetSmallPhoto,
  'blanket': blanketPhoto,
  'agbada': agbadaPhoto,
  'boxer': boxerPhoto,
  'coloured (up & down)': colouredPhoto,
  'gown (large)': gownLargePhoto,
  'head tie': headTiePhoto,
  'jeans trouser': jeansPhoto,
  'short nika': shortNikaPhoto,
  'skirt (large)': skirtLargePhoto,
  'skirt (small)': skirtSmallPhoto,
  'socks (pair)': socksPhoto,
  'suit (complete)': suitPhoto,
  'trouser': trouserPhoto,
  't-shirt': tshirtPhoto,
}

export function ItemArt({ name, category }) {
  const photo = PHOTOS[name.trim().toLowerCase()]
  if (photo) return <img src={photo} alt="" width="60" height="60" loading="lazy" style={{ borderRadius: 12 }} />
  const kind = BY_NAME.find(([re]) => re.test(name))?.[1] || BY_CATEGORY[category] || 'folded'
  return <svg aria-hidden="true" viewBox="0 0 100 100" width="52" height="52">{DRAWINGS[kind]}</svg>
}

export function Banner({ offer, rush, atHome }) {
  const slides = [
    { tone: 'royal', tag: offer || 'Fair prices', words: 'Fresh clothes, at your door.', pic: butler, fit: 'butler', alt: 'A gloved hand holding a silver tray of folded shirts' },
    { tone: 'teal', tag: 'Wash, iron and fold', words: 'Fresh clothes without the stress', pic: woman, fit: 'woman', alt: 'A smiling laundry worker carrying a basket of clothes' },
    // only offered when the laundry has a faster option switched on
    ...(rush ? [{ tone: 'plum', tag: 'Urgent service', words: 'Need it fast? We can rush it', pic: rider, fit: 'rider', alt: 'A delivery rider on a motorbike with a delivery box' }] : []),
    // only offered when something is cleaned at the customer's place
    ...(atHome ? [{ tone: 'sky', tag: 'Home and furniture', words: 'Dirty sofa? We come to you', pic: home, fit: 'home', alt: 'A cleaner washing a sofa with a cleaning machine, a rolled rug beside it' }] : []),
  ]
  const count = slides.length
  const track = useRef(null)
  const [at, setAt] = useState(0)
  const show = (i) => { const el = track.current; el?.scrollTo?.({ left: i * el.clientWidth, behavior: 'smooth' }) }
  const onScroll = () => { const el = track.current; if (el?.clientWidth) setAt(Math.round(el.scrollLeft / el.clientWidth)) }
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
    const timer = setTimeout(() => show((at + 1) % count), 5000)
    return () => clearTimeout(timer)
  }, [at, count])
  return (
    <div className="wash-banner">
      <div className="wash-slides" ref={track} onScroll={onScroll}>
        {slides.map((s) => (
          <div key={s.fit} className={`wash-slide ${s.tone}`}>
            <img className={s.fit} src={s.pic} alt={s.alt} />
            {s.tag && <span>{s.tag}</span>}
            <b>{s.words}</b>
          </div>))}
      </div>
      <div className={`wash-dots ${slides[at]?.tone || 'royal'}`}>
        {slides.map((s, i) => <button type="button" key={s.fit} aria-label={`Show picture ${i + 1}`} aria-current={i === at} onClick={() => show(i)}><i /></button>)}
      </div>
    </div>)
}
