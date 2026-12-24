/**
 * frontend/src/modules/assistant/AriaPanel.jsx
 * OPSRA-AI-1: the Opsra AI panel (file name kept from M01-10b).
 *
 * Opens from the top bar on every screen. A hotel manager sees today's four figures, the topics, and the staff book
 * check; other businesses see their own topics. Typed and tapped questions go to the same chat as before.
 * Full screen on a phone, a wide side panel on a computer. Stays mounted when closed (Pattern 26).
 */
import { useState, useEffect, useRef, useCallback } from 'react'
import { Sparkles, X, ChevronLeft, ChevronRight, ChevronDown, History, ArrowUp } from 'lucide-react'
import { ds } from '../../utils/ds'
import BriefingCard from './BriefingCard'
import { MoneyCard, StaffList, BookCheck, naira } from './OpsraAiViews'
import { markBriefingSeen, getAssistantHistory, streamAssistantMessage, getAiToday } from '../../services/assistant.service'
import { HOTEL_TOPICS, GENERAL_TOPICS } from './topics'

const C = { ink: '#1B1F28', gray: '#5B6270', line: '#E1E5EC', blue: '#2467E3', bg: '#F6F7FA', red: '#B03A2E', amber: '#8A5A00' }
const card = { background: '#FFFFFF', border: `1px solid ${C.line}`, borderRadius: 14 }
const iconBtn = { width: 44, height: 44, flexShrink: 0, border: 0, background: 'none', color: C.gray, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }

function useWide() {
  const q = '(min-width: 900px)'
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export default function AriaPanel({ open, onClose, briefing, onBadgeClear, hotel = false }) {
  const wide = useWide()
  const [view, setView] = useState('home')          // home | topic | money | staff | check | chat
  const [topic, setTopic] = useState(null)
  const [picker, setPicker] = useState(false)
  const [branch, setBranch] = useState(null)        // { id, name } or null for all
  const [figures, setFigures] = useState({})        // today's figures kept per branch ('' = all), so switching does not blank the screen
  const [branches, setBranches] = useState([])      // kept apart from the figures so the branch buttons never disappear
  const [failed, setFailed] = useState(null)        // the branch key whose figures could not be loaded
  const [person, setPerson] = useState(null)        // the staff member being checked
  const [day, setDay] = useState('')                // '' = today
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [historyLoaded, setHistoryLoaded] = useState(false)
  const [showBriefing, setShowBriefing] = useState(false)
  const [error, setError] = useState(null)
  const bottomRef = useRef(null)

  const topics = hotel ? HOTEL_TOPICS : GENERAL_TOPICS
  const branchKey = branch?.id || ''
  const today = figures[branchKey] || null
  const todayError = failed === branchKey && !today

  useEffect(() => {
    if (!open || historyLoaded) return
    getAssistantHistory().then((h) => setMessages((p) => (p.length ? p : h))).catch(() => {}).finally(() => setHistoryLoaded(true))
  }, [open, historyLoaded])

  // today's figures are read again each time the home screen is shown
  const loadToday = useCallback(() => {
    if (!hotel) return
    setFailed(null)
    getAiToday(branchKey || undefined)
      .then((d) => { setFigures((f) => ({ ...f, [branchKey]: d })); setBranches(d.branches || []) })
      .catch(() => setFailed(branchKey))
  }, [hotel, branchKey])
  useEffect(() => { if (open && ['home', 'topic', 'money'].includes(view)) loadToday() }, [open, view, loadToday])

  useEffect(() => { if (open && briefing) setShowBriefing(true) }, [open, briefing])
  useEffect(() => { if (open && view === 'chat') bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, open, view])
  useEffect(() => {
    if (!open) return undefined
    const esc = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open, onClose])

  const closeBriefing = useCallback(async () => {
    setShowBriefing(false)
    onBadgeClear?.()
    try { await markBriefingSeen() } catch { /* non-fatal */ }
  }, [onBadgeClear])

  const ask = useCallback(async (raw) => {
    const q = String(raw || '').trim()
    if (!q || streaming) return
    // the chosen branch goes with the question, unless the question names a branch itself
    const named = branches.some((b) => q.toLowerCase().includes(String(b.name).toLowerCase()))
    const text = hotel && branch && !named ? `${q} (${branch.name} only)` : q
    setView('chat'); setPicker(false); setInput(''); setError(null); setStreaming(true)
    setMessages((p) => [...p, { role: 'user', content: text }, { role: 'assistant', content: '', _streaming: true }])
    const put = (content, done) => setMessages((p) => {
      const next = [...p]
      if (next[next.length - 1]?._streaming) next[next.length - 1] = { role: 'assistant', content, _streaming: !done }
      return next
    })
    let got = ''
    try {
      const { stream } = streamAssistantMessage(text)
      for await (const chunk of stream) {
        if (chunk.done) break
        got += chunk.text
        put(got, false)
      }
      put(got, true)
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setError(String(err?.message).includes('(429)') ? "You have reached today's limit of 50 questions. Please try again tomorrow." : 'Unable to reach Opsra AI. Please try again.')
        setMessages((p) => p.filter((m) => !m._streaming))
      }
    } finally {
      setStreaming(false)
    }
  }, [streaming, hotel, branch, branches])

  const goHome = () => { setView('home'); setTopic(null); setPicker(false) }
  const openTopic = (t) => { setTopic(t); setView('topic'); setPicker(false) }
  const goMoney = () => { setTopic(topics[0]); setView('money'); setPicker(false) }
  const goStaff = () => { setTopic(topics[0]); setView('staff'); setPicker(false) }
  const back = () => {
    if (view === 'check') return setView('staff')
    if ((view === 'money' || view === 'staff') && topic) return setView('topic')
    return goHome()
  }
  const pickQuestion = (item) => (item.view === 'money' ? goMoney() : item.view === 'staff' ? goStaff() : ask(item.q))

  const chooseBranch = (b) => { setBranch(b); setPerson(null); if (view === 'check') setView('staff') }
  const chips = hotel && branches.length > 1 && (
    <div role="group" aria-label="Branch" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {[null, ...branches].map((b) => {
        const on = (b?.id || null) === (branch?.id || null)
        return (
          <button key={b?.id || 'all'} type="button" aria-pressed={on} onClick={() => chooseBranch(b)}
            style={{ minHeight: 40, padding: '0 14px', borderRadius: 999, border: `1px solid ${on ? C.ink : C.line}`, background: on ? C.ink : '#FFFFFF', color: on ? '#FFFFFF' : C.ink, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
            {b ? b.name : 'All branches'}
          </button>
        )
      })}
    </div>
  )

  const box = (label, value, sub, onClick, tone) => (
    <button type="button" onClick={onClick} style={{ ...card, padding: 14, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', color: C.ink, minWidth: 0 }}>
      <div style={{ fontSize: 12, color: C.gray }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color: tone || C.ink, margin: '4px 0', overflowWrap: 'anywhere' }}>{value}</div>
      <div style={{ fontSize: 12, color: C.gray }}>{sub}</div>
    </button>
  )

  const t = today
  const dash = t ? '—' : '…'
  const home = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {!wide && chips}
      {showBriefing && briefing && <BriefingCard content={briefing} onAccept={closeBriefing} onDismiss={closeBriefing} />}
      <div>
        <div style={{ fontSize: 23, fontWeight: 800 }}>{greeting()}</div>
        <div style={{ fontSize: 14, color: C.gray }}>{hotel ? 'Today so far. Tap a box to see more.' : 'Pick a topic or type your question.'}</div>
      </div>
      {hotel && todayError && (
        <div role="alert" style={{ ...card, padding: 12, fontSize: 13 }}>
          Today's figures could not be loaded. <button type="button" onClick={loadToday} style={{ border: 0, background: 'none', color: C.blue, fontWeight: 700, cursor: 'pointer', minHeight: 32 }}>Try again</button>
        </div>
      )}
      {hotel && !todayError && (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${wide ? 4 : 2}, minmax(0, 1fr))`, gap: 10 }}>
          {box('Money in', t?.money ? naira(t.money.total) : dash, t?.money ? `Yesterday ${naira(t.money.yesterday)}` : ' ', goMoney)}
          {box('Rooms taken', t?.rooms ? `${t.rooms.taken} of ${t.rooms.total}` : dash, t?.rooms ? `${t.rooms.arriving} arriving, ${t.rooms.leaving} leaving` : ' ', () => openTopic(topics[1]))}
          {box('Not paid', t?.unpaid ? t.unpaid.amount : dash, t?.unpaid ? `${t.unpaid.guests} ${t.unpaid.guests === 1 ? 'guest' : 'guests'}` : ' ', () => ask('Who has not paid?'), C.red)}
          {box('Low stock', t?.stock ? `${t.stock.low} ${t.stock.low === 1 ? 'item' : 'items'}` : dash, t?.stock ? `${t.stock.finished} finished` : ' ', () => ask('What stock is low or finished?'), C.amber)}
        </div>
      )}
      <div style={{ fontSize: 14, fontWeight: 800, marginTop: 4 }}>Topics</div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${wide ? 4 : 2}, minmax(0, 1fr))`, gap: 10 }}>
        {topics.map((x) => (
          <button key={x.name} type="button" onClick={() => openTopic(x)} style={{ ...card, padding: 14, minHeight: 72, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', color: C.ink }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{x.name}</div>
            <div style={{ fontSize: 12, color: C.gray, marginTop: 2 }}>{x.hint}</div>
          </button>
        ))}
      </div>
    </div>
  )

  const questions = topic && (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {hotel && topic.name === 'Money' && t?.money && (
        <div style={{ ...card, padding: 16 }}>
          <div style={{ fontSize: 12, color: C.gray }}>Money received today</div>
          <div style={{ fontSize: 30, fontWeight: 800 }}>{naira(t.money.total)}</div>
          <div style={{ fontSize: 13, color: C.gray }}>Cash {naira(t.money.cash)} · Transfer {naira(t.money.transfer)} · POS {naira(t.money.pos)}</div>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: wide ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)', gap: 8 }}>
        {topic.items.filter((x) => !x.many || branches.length > 1).map((x) => (
          <button key={x.q} type="button" onClick={() => pickQuestion(x)} disabled={streaming && !x.view}
            style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, padding: '8px 14px', borderRadius: 14, border: `1px solid ${x.strong ? C.blue : C.line}`, background: x.strong ? '#E3ECFC' : '#FFFFFF', color: C.ink, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' }}>
            <span style={{ flex: 1, fontSize: 14, fontWeight: x.strong ? 700 : 500 }}>
              {x.q}
              {x.sub && <span style={{ display: 'block', fontSize: 12, fontWeight: 500, color: C.gray }}>{x.sub}</span>}
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  )

  const chat = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {messages.length === 0 && <div style={{ textAlign: 'center', color: C.gray, fontSize: 14, marginTop: 40 }}>No chats yet. Type a question below.</div>}
      {messages.map((m, i) => <Bubble key={i} msg={m} />)}
      {error && <div role="alert" style={{ background: '#FDECEA', color: '#8E2A20', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}>{error}</div>}
      {messages.length > 0 && !streaming && (
        <button type="button" onClick={() => { setMessages([]); setError(null) }} style={{ alignSelf: 'center', border: 0, background: 'none', color: C.gray, fontSize: 12.5, cursor: 'pointer', minHeight: 40 }}>Clear this chat</button>
      )}
      <div ref={bottomRef} />
    </div>
  )

  const rail = wide && view !== 'home'
  const title = view === 'chat' ? 'Chat' : topic?.name

  return (
    <>
      {open && wide && <div aria-hidden="true" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(27,31,40,0.45)', zIndex: ds.z.modal ?? 1100 }} />}
      <div role="dialog" aria-label="Opsra AI" style={{ display: open ? 'flex' : 'none', flexDirection: 'column', position: 'fixed', top: 0, right: 0, bottom: 0, width: wide ? 780 : '100%', maxWidth: '100%', height: '100dvh', background: C.bg, color: C.ink, zIndex: ds.z.modal ?? 1100, boxShadow: '-12px 0 32px rgba(27,31,40,0.25)', fontFamily: ds.fontDm }}>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: wide ? '12px 20px' : '10px 10px', background: '#FFFFFF', borderBottom: `1px solid ${C.line}`, flexShrink: 0 }}>
          {!wide && view !== 'home' ? (
            <>
              <button type="button" onClick={back} aria-label="Back" style={{ ...iconBtn, color: C.ink }}><ChevronLeft size={22} /></button>
              <div style={{ flex: 1, minWidth: 0 }}>
                {view === 'topic' ? (
                  <button type="button" onClick={() => setPicker((p) => !p)} aria-expanded={picker}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: '0 14px', borderRadius: 12, border: '1px solid #C9D0DC', background: '#FFFFFF', color: C.ink, fontSize: 16, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {title}<ChevronDown size={18} aria-hidden="true" />
                  </button>
                ) : <div style={{ fontSize: 16, fontWeight: 800 }}>{title}</div>}
              </div>
              {branch && <div style={{ fontSize: 12, color: C.gray, border: `1px solid ${C.line}`, borderRadius: 999, padding: '6px 10px' }}>{branch.name}</div>}
            </>
          ) : (
            <>
              <div style={{ width: 36, height: 36, borderRadius: 12, background: C.blue, color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Sparkles size={20} aria-hidden="true" /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 800 }}>Opsra AI</div>
                <div style={{ fontSize: 12, color: C.gray }}>Ask about your business</div>
              </div>
              {wide && chips}
              <button type="button" onClick={() => { setView('chat'); setPicker(false) }} aria-label="Past chats" title="Past chats" style={iconBtn}><History size={20} /></button>
            </>
          )}
          <button type="button" onClick={onClose} aria-label="Close Opsra AI" title="Close" style={iconBtn}><X size={20} /></button>
        </div>

        {picker && !wide && view === 'topic' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, padding: '10px 16px 16px', background: '#FFFFFF', borderBottom: `1px solid ${C.line}`, flexShrink: 0 }}>
            {topics.map((x) => (
              <button key={x.name} type="button" onClick={() => openTopic(x)} style={{ minHeight: 48, textAlign: 'left', padding: '0 14px', borderRadius: 12, border: `1px solid ${x === topic ? C.ink : C.line}`, background: x === topic ? C.ink : '#FFFFFF', color: x === topic ? '#FFFFFF' : C.ink, fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{x.name}</button>
            ))}
          </div>
        )}

        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          {rail && (
            <nav aria-label="Topics" style={{ width: 180, flexShrink: 0, overflowY: 'auto', background: '#FFFFFF', borderRight: `1px solid ${C.line}`, padding: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <button type="button" onClick={goHome} style={{ minHeight: 44, display: 'flex', alignItems: 'center', gap: 6, border: 0, background: 'none', color: C.blue, fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}><ChevronLeft size={18} />{hotel ? 'Today' : 'Home'}</button>
              {topics.map((x) => {
                const on = x === topic && view !== 'chat'
                return <button key={x.name} type="button" onClick={() => openTopic(x)} style={{ minHeight: 44, textAlign: 'left', padding: '0 12px', borderRadius: 10, border: 0, background: on ? C.ink : 'transparent', color: on ? '#FFFFFF' : C.ink, fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{x.name}</button>
              })}
            </nav>
          )}
          <div style={{ flex: 1, minWidth: 0, overflowY: 'auto', padding: wide ? 20 : '14px 16px' }}>
            {wide && view === 'check' && <button type="button" onClick={back} style={{ display: 'flex', alignItems: 'center', gap: 4, border: 0, background: 'none', color: C.blue, fontWeight: 700, cursor: 'pointer', minHeight: 36, padding: 0, marginBottom: 6 }}><ChevronLeft size={16} />All staff</button>}
            {view === 'home' && home}
            {view === 'topic' && questions}
            {view === 'money' && <MoneyCard today={today} error={todayError} retry={loadToday} onCheck={goStaff} onAsk={ask} />}
            {view === 'staff' && <StaffList branch={branch} day={day} setDay={setDay} onPick={(p, d) => { setPerson({ ...p, day: d }); setView('check') }} />}
            {view === 'check' && person && <BookCheck key={`${person.staff_id}-${person.day}`} person={person} branch={branch} wide={wide} onSaved={() => setView('staff')} />}
            {view === 'chat' && chat}
          </div>
        </div>

        {view !== 'check' && (
          <form onSubmit={(e) => { e.preventDefault(); ask(input) }} style={{ display: 'flex', gap: 10, padding: wide ? '12px 20px' : '10px 14px calc(10px + env(safe-area-inset-bottom))', background: '#FFFFFF', borderTop: `1px solid ${C.line}`, flexShrink: 0 }}>
            <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={5000} aria-label="Ask Opsra AI" placeholder={view === 'home' ? 'Or ask anything' : topic && view !== 'chat' ? `Ask about ${topic.name.toLowerCase()}` : 'Ask a question'}
              style={{ flex: 1, minWidth: 0, height: 48, border: '1px solid #C9D0DC', borderRadius: 14, padding: '0 16px', fontSize: 16, fontFamily: 'inherit', color: C.ink, background: '#FFFFFF' }} />
            <button type="submit" aria-label="Send" disabled={!input.trim() || streaming} style={{ width: 48, height: 48, flexShrink: 0, border: 0, borderRadius: 14, background: C.blue, color: '#FFFFFF', opacity: !input.trim() || streaming ? 0.5 : 1, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><ArrowUp size={20} /></button>
          </form>
        )}
      </div>
    </>
  )
}

function Bubble({ msg }) {
  const user = msg.role === 'user'
  return (
    <div style={{ display: 'flex', justifyContent: user ? 'flex-end' : 'flex-start' }}>
      <div style={{ maxWidth: '85%', background: user ? C.blue : '#FFFFFF', color: user ? '#FFFFFF' : C.ink, border: user ? 0 : `1px solid ${C.line}`, borderRadius: user ? '16px 16px 4px 16px' : '16px 16px 16px 4px', padding: '10px 14px', fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {msg._streaming && !msg.content ? 'Looking it up…' : msg.content}
      </div>
    </div>
  )
}
