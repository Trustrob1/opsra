/** The link to the hospitality website, shown at the bottom of the public set-up pages. Opens in a new tab so nothing typed is lost. */
const Svg = ({ size, children }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)

export default function WebsiteBar({ color }) {
  return (
    <a href="/hospitality" target="_blank" rel="noopener" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 52, color, fontSize: 14, fontWeight: 700, textDecoration: 'none' }}>
      <Svg size={18}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 18.5 12 21c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z" /></Svg>
      www.opsra.com.ng/hospitality
      <Svg size={14}><path d="M7 17L17 7M9 7h8v8" /></Svg>
    </a>
  )
}
