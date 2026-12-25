import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Lock, Search, X } from 'lucide-react'
import { ds } from '../utils/ds'
import OpsraMark from './OpsraMark'
import NavCount from './NavCount'
import { useNavSections } from './navSections'

// NAV-3: one sidebar for the modules and their sections. Hotels get the dark menu, every other business the light one.
const THEMES = {
  dark: {
    bg: '#0F1B2D', ink: '#C3CEE0', strong: '#FFFFFF', label: '#8FA0BC', line: 'rgba(255,255,255,.12)', hover: 'rgba(255,255,255,.07)',
    on: '#2467E3', onInk: '#FFFFFF', onLine: 'transparent', sub: 'rgba(255,255,255,.12)', subInk: '#FFFFFF', btnLine: '#2A3D5C',
    tree: { margin: '3px 0 6px', padding: '2px 6px 6px 18px', background: '#17273F', borderRadius: 12 },
  },
  light: {
    bg: '#EEF1F6', ink: '#2E3A50', strong: '#1B2437', label: '#5E6B80', line: '#DCE2EC', hover: 'rgba(255,255,255,.65)',
    on: '#FFFFFF', onInk: '#1A4FB5', onLine: '#E1E6EF', sub: '#E2ECFD', subInk: '#1A4FB5', btnLine: '#DCE2EC',
    tree: { margin: '3px 0 6px 20px', padding: '0 0 0 9px', borderLeft: '1.5px solid #D5DCE9' },
  },
}

export default function AppSidebar({ dark, items, activeId, onPick, collapsed, onToggle, width, mobile, open, onClose }) {
  const t = THEMES[dark ? 'dark' : 'light']
  const sections = useNavSections()
  const [closedFor, setClosedFor] = useState(null)   // the module whose sections the person folded away
  const [q, setQ] = useState('')
  const activeRef = useRef(null)
  const count0 = sections ? sections.groups.reduce((a, g) => a + g.items.length, 0) : 0
  useEffect(() => {   // bring the open module and its sections into view
    activeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId, count0, open])
  if (mobile && !open) return null
  const small = !mobile && collapsed
  const needle = !dark && !small ? q.trim().toLowerCase() : ''
  const subMatch = (s) => !needle || s.label.toLowerCase().includes(needle)
  const shown = needle
    ? items.filter((i) => i.label.toLowerCase().includes(needle) || (i.id === activeId && sections?.groups.some((g) => g.items.some(subMatch))))
    : items
  const click = (item, hasSections) => {
    if (item.id === activeId && hasSections) {
      if (small) { onToggle(); setClosedFor(null) } else setClosedFor(closedFor === item.id ? null : item.id)
      return
    }
    setClosedFor(null); setQ('')
    onPick(item)
  }
  const nav = (
    <nav aria-label="Main" className={`ops-nav ${dark ? 'ops-nav-dark' : 'ops-nav-light'}`} style={{
      position: 'fixed', top: 0, left: 0, bottom: 0, width: mobile ? 'min(288px, 84vw)' : width, boxSizing: 'border-box',
      zIndex: mobile ? ds.z.mobileDrawer + 3 : ds.z.sidebar, background: t.bg, color: t.strong, fontFamily: ds.fontDm,
      display: 'flex', flexDirection: 'column', transition: 'width .2s ease',
      paddingTop: mobile ? 'env(safe-area-inset-top)' : 0, paddingBottom: mobile ? 'env(safe-area-inset-bottom)' : 0,
    }}>
      <style>{`
.ops-nav button{font-family:inherit}
.ops-nav button:focus-visible{outline:2px solid #2467E3;outline-offset:-2px}
.ops-nav-dark .ops-nav-row:not([aria-current]):hover,.ops-nav-dark .ops-nav-sub:not([aria-current]):hover{background:rgba(255,255,255,.07) !important}
.ops-nav-light .ops-nav-row:not([aria-current]):hover,.ops-nav-light .ops-nav-sub:not([aria-current]):hover{background:rgba(255,255,255,.7) !important}
@media (prefers-reduced-motion:reduce){.ops-nav,.ops-nav *{transition:none !important}}
`}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, height: 60, flex: 'none', padding: small ? 0 : '0 14px', justifyContent: small ? 'center' : 'flex-start' }}>
        <OpsraMark size={34} />
        {!small && <span style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 19, letterSpacing: '-0.03em', flex: 1 }}>Opsra</span>}
        {mobile && <button type="button" onClick={onClose} aria-label="Close menu" style={{ width: 44, height: 44, border: 'none', borderRadius: 11, background: 'transparent', color: t.ink, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={21} /></button>}
      </div>
      {!dark && !small && (
        <div style={{ position: 'relative', margin: '0 10px 8px', flex: 'none' }}>
          <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: 12, color: t.label }} />
          <input aria-label="Search the menu" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)}
            style={{ width: '100%', height: 40, boxSizing: 'border-box', border: '1px solid #E1E6EF', borderRadius: 11, background: '#fff', padding: '0 12px 0 36px', fontSize: mobile ? 16 : 14, fontFamily: ds.fontDm, color: t.strong }} />
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: small ? '0 9px 10px' : '0 10px 10px' }}>
        {shown.map((item, i) => {
          const on = item.id === activeId
          const own = on && sections ? sections.groups : []
          const count = own.reduce((a, g) => a + g.items.length, 0)
          const has = count > 1
          const expanded = has && !small && (needle || closedFor !== item.id)
          const Icon = item.icon
          const divider = i > 0 && shown[i - 1].group !== item.group
          return (
            <div key={item.id} ref={on ? activeRef : undefined}>
              {divider && <div style={{ height: 1, background: t.line, margin: '8px 6px' }} />}
              <button type="button" className="ops-nav-row" onClick={() => click(item, has)}
                disabled={item.disabled} aria-current={on ? 'page' : undefined} aria-expanded={has ? !!expanded : undefined}
                aria-label={item.n > 0 ? `${item.label}, ${item.n} waiting` : item.label} title={item.disabled ? 'Coming soon' : small ? item.label : undefined}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: small ? 'center' : 'flex-start', gap: small ? 0 : 11,
                  position: 'relative', width: '100%', boxSizing: 'border-box', minHeight: mobile ? 46 : 42, padding: small ? 0 : '0 11px', marginTop: 2, borderRadius: 11,
                  cursor: item.disabled ? 'default' : 'pointer', opacity: item.disabled ? 0.5 : 1, textAlign: 'left',
                  fontSize: 14.5, fontWeight: on ? 600 : 500, border: `1px solid ${on ? t.onLine : 'transparent'}`,
                  background: on ? t.on : 'transparent', color: on ? t.onInk : t.ink, transition: 'background .15s',
                }}>
                {Icon && <Icon size={19} strokeWidth={on ? 2.2 : 1.8} aria-hidden="true" style={{ flex: 'none' }} />}
                {!small && <span style={{ flex: 1, minWidth: 0, lineHeight: 1.3 }}>{item.label}</span>}
                <NavCount n={item.n} corner={small} />
                {!small && item.locked && <Lock size={14} aria-label="Not in your plan" style={{ flex: 'none', opacity: 0.75 }} />}
                {!small && has && <ChevronRight size={17} aria-hidden="true" style={{ flex: 'none', transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .2s ease' }} />}
              </button>
              {expanded && (
                <div style={{ ...t.tree, display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {own.map((g, gi) => (
                    <div key={g.label || gi} style={{ display: 'contents' }}>
                      {g.label && own.length > 1 && <div style={{ fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', fontWeight: 600, color: t.label, padding: '10px 10px 3px' }}>{g.label}</div>}
                      {g.items.filter(subMatch).map((s) => {
                        const sel = s.key === sections.value
                        const SIcon = s.icon
                        return (
                          <button key={s.key} type="button" className="ops-nav-sub" aria-current={sel ? 'page' : undefined}
                            onClick={() => { sections.pick(s.key); setQ(''); if (mobile) onClose(); window.scrollTo({ top: 0 }) }}
                            style={{
                              display: 'flex', alignItems: 'center', gap: 9, width: '100%', boxSizing: 'border-box', minHeight: mobile ? 44 : 35, padding: '0 9px',
                              borderRadius: 9, border: 'none', cursor: 'pointer', textAlign: 'left', fontSize: 13.5, fontWeight: sel ? 600 : 400,
                              background: sel ? t.sub : 'transparent', color: sel ? t.subInk : t.ink,
                            }}>
                            {SIcon && <SIcon size={16} strokeWidth={1.8} aria-hidden="true" style={{ flex: 'none' }} />}
                            <span style={{ flex: 1, minWidth: 0, lineHeight: 1.25 }}>{s.label}</span>
                            {s.locked && <Lock size={13} aria-label="Not in your plan" style={{ flex: 'none', opacity: 0.75 }} />}
                            {s.n > 0 && <span style={{ minWidth: 20, height: 20, padding: '0 5px', boxSizing: 'border-box', borderRadius: 999, background: '#C2410C', color: '#fff', fontSize: 11.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>{s.n > 99 ? '99+' : s.n}</span>}
                          </button>
                        )
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {needle && shown.length === 0 && <p style={{ fontSize: 13, color: t.label, padding: '12px 10px', margin: 0 }}>Nothing called that in your menu.</p>}
      </div>
      {!mobile && (
        <div style={{ padding: small ? 9 : 10, flex: 'none' }}>
          <button type="button" onClick={onToggle} title={small ? 'Expand menu' : 'Collapse menu'} aria-label={small ? 'Expand menu' : 'Collapse menu'}
            style={{ width: '100%', minHeight: 42, borderRadius: 11, border: `1px solid ${t.btnLine}`, background: 'transparent', color: t.ink, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
            {small ? <ChevronRight size={17} /> : <><ChevronLeft size={16} />Collapse menu</>}
          </button>
        </div>
      )}
    </nav>
  )
  if (!mobile) return nav
  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,27,45,.45)', zIndex: ds.z.mobileDrawer + 2 }} />
      {nav}
    </>
  )
}
