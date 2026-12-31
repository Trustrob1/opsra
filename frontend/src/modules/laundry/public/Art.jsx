/**
 * LAUNDRY-5: the drawings on the booking page. They stand in until the laundry's own photos are added.
 */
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

export function ItemArt({ name, category }) {
  const kind = BY_NAME.find(([re]) => re.test(name))?.[1] || BY_CATEGORY[category] || 'folded'
  return <svg aria-hidden="true" viewBox="0 0 100 100" width="52" height="52">{DRAWINGS[kind]}</svg>
}

export function Banner({ offer }) {
  return (
    <div className="wash-banner">
      <svg aria-hidden="true" viewBox="0 0 120 112" width="120" height="112">
        <circle cx="66" cy="74" r="62" fill="#cdbef7" />
        <g transform="translate(2 -2) scale(.68)">
        <path d="M28 196 Q32 118 70 108 L90 104 L110 108 Q148 118 152 196Z" fill="#fff" />
        <path d="M62 116 L68 196 H112 L118 116 Q90 134 62 116Z" fill="#8b72e3" />
        <rect x="80" y="84" width="20" height="28" rx="8" fill="#8d5a3c" /><circle cx="90" cy="64" r="32" fill="#9c6644" />
        <path d="M56 62 Q52 24 92 26 Q128 26 124 66 Q116 44 98 40 Q84 52 58 50Z" fill="#1d1714" />
        <circle cx="79" cy="66" r="3" fill="#1d1714" /><circle cx="101" cy="66" r="3" fill="#1d1714" />
        <path d="M78 78 Q90 89 102 78" fill="#fff" stroke="#6d3f28" strokeWidth="2" />
        <rect x="50" y="146" width="80" height="15" rx="5" fill="#dcd3fa" /><rect x="54" y="132" width="72" height="14" rx="5" fill="#fff" stroke="#cfe0ea" /><rect x="58" y="119" width="64" height="13" rx="5" fill="#3b2a80" />
        <path d="M34 150 Q34 172 56 164 M146 150 Q146 172 124 164" stroke="#9c6644" strokeWidth="13" fill="none" strokeLinecap="round" />
        </g>
      </svg>
      {offer && <span>{offer}</span>}
      <b>Order your laundry pickup right here</b>
    </div>)
}
