/** The link to the hospitality website, shown at the bottom of the public set-up pages. Opens in a new tab so nothing typed is lost. */
import { GREY } from './publicTheme'

export default function WebsiteBar() {
  return (
    <a href="/hospitality" target="_blank" rel="noopener" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, minHeight: 52, color: GREY, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 18.5 12 21c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z" /></svg>
      opsra.com.ng/hospitality
    </a>
  )
}
