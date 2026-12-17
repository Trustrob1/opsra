/** ACCOUNTS-2 — Accounts > Cash: the petty cash box and cash taken to the bank. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Check, Landmark, Plus, ReceiptText, Search, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { expError } from '../../services/expenses.service'
import { getCashBox, getDeposits, cancelCashEntry } from '../../services/accounts.service'
import { ErrorBox, Panel, Field, Stat, Pager, Chips, OWED } from './accountsUi'
import { TopUpForm, CountForm, DepositForm } from './CashForms'
import { money, shortDay } from './accountsMoney'

const PAGE = 25
const BOX_COLS = '58px minmax(0,2fr) minmax(0,.9fr) 100px 100px 108px 30px'
const DEP_COLS = '58px 110px 120px minmax(0,1.4fr) minmax(0,1fr) 36px 30px'
const cut = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const right = { textAlign: 'right', whiteSpace: 'nowrap' }
const IN = '#136C33'
const rowStyle = (cols) => ({ display: 'grid', gridTemplateColumns: cols, gap: 10, alignItems: 'center', padding: '0 14px', minHeight: 50, borderBottom: '1px solid #EEF0F4', fontSize: 13.5 })
const headStyle = (cols) => ({ display: 'grid', gridTemplateColumns: cols, gap: 10, padding: '8px 14px', fontSize: 12.5, fontWeight: 700, color: ds.gray, background: '#FAFBFC', borderBottom: '1px solid #EEF0F4' })

export default function CashView({ setup, isMobile, segment }) {
  const boxOn = setup.settings.petty_cash_on
  const [sub, setSub] = useState(boxOn ? 'box' : 'bank')
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [month, setMonth] = useState('this')
  const [kind, setKind] = useState('')
  const [account, setAccount] = useState('')
  const [offset, setOffset] = useState(0)
  const [got, setGot] = useState(null)      // { sub, data }
  const [err, setErr] = useState('')
  const [form, setForm] = useState('')      // '' | topup | count | deposit
  const [undo, setUndo] = useState(null)    // { id, text }
  const [tick, setTick] = useState(0)
  const [note, setNote] = useState('')

  useEffect(() => { const t = setTimeout(() => { setDq(q.trim()); setOffset(0) }, 300); return () => clearTimeout(t) }, [q])
  useEffect(() => {
    let live = true
    const call = sub === 'box' ? getCashBox({ month, kind, q: dq, limit: PAGE, offset }) : getDeposits({ month, account, q: dq, limit: PAGE, offset })
    call.then((data) => { if (live) { setGot({ sub, data }); setErr('') } })
      .catch((e) => { if (live) setErr(expError(e, 'Could not load the cash records. Please refresh.')) })
    return () => { live = false }
  }, [sub, month, kind, account, dq, offset, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  const close = useCallback(() => { setForm(''); setUndo(null) }, [])
  const saved = (text) => { setForm(''); setUndo(null); setNote(text); setOffset(0); reload() }

  const { me } = setup
  const data = got?.data
  const items = got?.sub === sub ? data.items : []
  const loading = got?.sub !== sub && !err
  const stats = data?.stats
  const act = (name) => { setNote(''); setForm(name) }
  const pickSub = (v) => { setSub(v); setOffset(0); setQ(''); setDq('') }

  const select = (label, value, set, options) => (
    <select aria-label={label} value={value} onChange={(e) => { set(e.target.value); setOffset(0) }}
      style={{ ...inp, width: 'auto', minHeight: 36, padding: '0 8px', fontSize: 13.5, fontWeight: 700, flex: isMobile ? '1 1 46%' : 'none', maxWidth: isMobile ? 'none' : 190 }}>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  )
  const button = (name, label, Icon, primary, style) => (
    <button type="button" style={{ ...(primary ? btnP : btnG), ...style }} onClick={() => act(name)}><Icon size={16} />{label}</button>
  )
  const cancelButton = (x, text) => (x.can_cancel
    ? <button type="button" aria-label={`Cancel ${text}`} title="Cancel this entry" onClick={() => setUndo({ id: x.id, text })} style={{ ...btnG, minHeight: 28, padding: '0 5px' }}><X size={13} /></button>
    : <span />)

  const last = stats?.last_count
  const lastText = !last ? 'Not counted yet' : last.difference === 0 ? 'Correct' : `${money(Math.abs(last.difference))} ${last.difference < 0 ? 'short' : 'over'}`

  return (
    <>
      {note && <div role="status" style={{ background: ds.mint, borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>{note}</div>}
      {stats && isMobile && boxOn && (
        <div style={{ ...card, padding: '12px 14px' }}>
          <div style={{ fontSize: 12.5, color: ds.gray, fontWeight: 700 }}>Should be in the petty cash box</div>
          <div style={{ fontSize: 28, fontWeight: 800, color: stats.low ? OWED : ds.dark }}>{money(stats.balance)}</div>
          {last && <div style={{ fontSize: 12.5, fontWeight: 700, color: last.difference < 0 ? OWED : ds.gray }}>Last count {lastText.toLowerCase()}, {shortDay(last.on)}</div>}
          {stats.advances?.owed > 0 && <div style={{ fontSize: 12.5, fontWeight: 700, color: OWED }}>Staff owe you {money(stats.advances.owed)} in advances</div>}
        </div>
      )}
      {stats && !isMobile && (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: boxOn ? 'repeat(4, minmax(0,1fr))' : 'minmax(0,320px)' }}>
          {boxOn && <Stat label="Should be in the petty cash box" value={money(stats.balance)} color={stats.low ? OWED : undefined} sub={stats.low ? 'Low. Time to top up.' : stats.float ? `Usual amount ${money(stats.float)}` : ''} />}
          {boxOn && <Stat label="Spent from the box this month" value={money(stats.spent.amount)} sub={`${stats.spent.count} payment${stats.spent.count === 1 ? '' : 's'}`} />}
          {boxOn && <Stat label="Last count" value={lastText} color={last?.difference < 0 ? OWED : undefined} sub={last ? [shortDay(last.on), last.by].filter(Boolean).join(' · ') : 'Count the box to set the opening amount'} />}
          <Stat label="Taken to the bank this month" value={money(stats.banked.amount)} sub={`${stats.banked.count} deposit${stats.banked.count === 1 ? '' : 's'}`} />
          {stats.advances && <Stat label="Staff advances out this month" value={money(stats.advances.out)} sub="Comes back. Not counted as spending." />}
          {stats.advances && <Stat label="Staff owe you" value={money(stats.advances.owed)} color={stats.advances.owed > 0 ? OWED : undefined} sub="All salary advances" />}
        </div>
      )}
      {me.cash && isMobile && boxOn && (
        <div style={{ display: 'flex', gap: 8 }}>{button('topup', 'Top up', Plus, false, { flex: 1, justifyContent: 'center' })}{button('count', 'Count', Check, false, { flex: 1, justifyContent: 'center' })}</div>
      )}

      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 14px', borderBottom: `1px solid ${ds.border}` }}>
          {segment}
          <div style={{ position: 'relative', flex: 1, minWidth: isMobile ? '100%' : 180 }}>
            <Search size={17} color={ds.gray} style={{ position: 'absolute', left: 12, top: 13 }} />
            <input style={{ ...inp, paddingLeft: 36 }} placeholder={sub === 'box' ? 'Search what, who or amount' : 'Search bank, who or amount'} aria-label="Search cash records" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {me.cash && !isMobile && (
            <>
              {boxOn && button('topup', 'Top up', Plus)}
              {boxOn && button('count', 'Count box', Check)}
              {button('deposit', 'Bank deposit', Landmark, true)}
            </>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: `1px solid ${ds.border}` }}>
          <Chips label="Show" value={sub} onPick={pickSub} full={isMobile} counts={data ? { box: data.box_total, bank: data.deposit_total } : {}}
            options={[...(boxOn ? [['box', 'Petty cash box']] : []), ['bank', 'Bank deposits']]} />
          {sub === 'box' && select('Entries', kind, setKind, [['', 'All entries'], ['spend', 'Spent'], ['topup', 'Top ups'], ['count', 'Counts'], ['deposit', 'To the bank'], ['advance', 'Staff advances']])}
          {sub === 'bank' && select('Account', account, setAccount, [['', 'All accounts'], ...(got?.sub === 'bank' ? data.accounts : []).map((a) => [a, a])])}
          {select('When', month, setMonth, [['this', 'This month'], ['last', 'Last month'], ['all', 'All time']])}
        </div>
        {err && <div style={{ padding: 14 }}><ErrorBox>{err}</ErrorBox></div>}
        {loading && <div style={{ padding: 24, color: ds.gray }}><Loading list /></div>}

        {!isMobile && sub === 'box' && items.length > 0 && (
          <div style={{ overflowX: 'auto' }}><div style={{ minWidth: 760 }}>
            <div style={headStyle(BOX_COLS)}><div>Date</div><div>What happened</div><div>By</div><div style={right}>Money in</div><div style={right}>Money out</div><div style={right}>Left in box</div><div /></div>
            {items.map((x) => (
              <div key={x.id} style={rowStyle(BOX_COLS)}>
                <span style={{ color: ds.gray }}>{shortDay(x.on)}</span>
                <span style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, ...cut }}>{x.what}</span><span style={{ display: 'block', fontSize: 12.5, color: ds.gray, ...cut }} title={x.detail}>{x.detail}</span></span>
                <span style={cut}>{x.by}</span>
                <b style={{ ...right, color: IN }}>{x.change > 0 ? money(x.change) : ''}</b>
                <b style={{ ...right, color: x.type === 'count' ? OWED : ds.dark }}>{x.change < 0 ? money(-x.change) : ''}</b>
                <b style={right}>{money(x.left)}</b>
                {cancelButton(x, `${x.what} of ${money(Math.abs(x.change))}`)}
              </div>
            ))}
          </div></div>
        )}

        {!isMobile && sub === 'bank' && items.length > 0 && (
          <div style={{ overflowX: 'auto' }}><div style={{ minWidth: 720 }}>
            <div style={headStyle(DEP_COLS)}><div>Date</div><div style={right}>Amount</div><div>Taken from</div><div>Paid into</div><div>Taken by</div><div>Slip</div><div /></div>
            {items.map((x) => (
              <div key={x.id} style={{ ...rowStyle(DEP_COLS), opacity: x.cancelled ? 0.55 : 1 }}>
                <span style={{ color: ds.gray }}>{shortDay(x.on)}</span>
                <b style={{ ...right, textDecoration: x.cancelled ? 'line-through' : 'none' }}>{money(x.amount)}</b>
                <span style={cut}>{x.source_label}</span>
                <span style={cut} title={x.cancel_reason || ''}>{x.account_name}{x.cancelled ? ' · cancelled' : ''}</span>
                <span style={cut}>{x.by}</span>
                {x.slip_url ? <a href={x.slip_url} target="_blank" rel="noopener noreferrer" aria-label="See the deposit slip" style={{ display: 'inline-flex' }}><ReceiptText size={17} color={ds.teal} /></a>
                  : <span title="No slip"><ReceiptText size={17} color="#C9CFD9" /></span>}
                {cancelButton(x, `deposit of ${money(x.amount)}`)}
              </div>
            ))}
          </div></div>
        )}

        {isMobile && items.map((x) => {
          const box = sub === 'box'
          const amountText = box ? `${x.change > 0 ? '+' : x.change < 0 ? '−' : ''}${money(Math.abs(x.change))}` : money(x.amount)
          return (
            <div key={x.id} style={{ display: 'grid', gap: 4, padding: '11px 14px', borderBottom: '1px solid #EEF0F4', opacity: x.cancelled ? 0.55 : 1 }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <b style={{ fontSize: 14, minWidth: 0, ...cut }}>{box ? x.what : x.account_name}</b>
                <b style={{ fontSize: 14, whiteSpace: 'nowrap', color: box && x.change > 0 ? IN : box && x.type === 'count' && x.change < 0 ? OWED : ds.dark }}>{amountText}</b>
              </span>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', fontSize: 12.5, color: ds.gray }}>
                <span style={{ minWidth: 0, ...cut }}>{shortDay(x.on)} · {x.by}{!box && ` · ${x.source_label}`}{x.cancelled ? ' · cancelled' : ''}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                  {box && `left ${money(x.left)}`}
                  {!box && x.slip_url && <a href={x.slip_url} target="_blank" rel="noopener noreferrer">Slip</a>}
                  {x.can_cancel && cancelButton(x, box ? x.what : `deposit of ${money(x.amount)}`)}
                </span>
              </span>
            </div>
          )
        })}
        {got?.sub === sub && items.length === 0 && (
          <div style={{ padding: '36px 16px', textAlign: 'center', color: ds.gray, fontSize: 14.5 }}>
            {dq || kind || account ? 'Nothing matches. Try another search or filter.' : sub === 'bank' ? 'No cash taken to the bank in this period.'
              : data.stats.counted_before ? 'Nothing happened in the box in this period.' : 'Start by counting the box. That sets the opening amount.'}
          </div>
        )}
        <Pager offset={offset} size={PAGE} total={got?.sub === sub ? data.total : 0} onPage={setOffset} />
        {sub === 'bank' && <div style={{ padding: '8px 14px 12px', fontSize: 12.5, color: ds.gray }}>Money taken to the bank is only moved. It is not counted as spending.</div>}
      </div>

      {me.cash && isMobile && (
        <div style={{ position: 'sticky', bottom: 'calc(10px + env(safe-area-inset-bottom))' }}>
          {button('deposit', 'Bank deposit', Landmark, true, { width: '100%', minHeight: 52, fontSize: 16, justifyContent: 'center', boxShadow: '0 8px 22px rgba(36,103,227,.35)' })}
        </div>
      )}

      {form === 'topup' && <TopUpForm setup={setup} balance={stats?.balance || 0} isMobile={isMobile} onClose={close} onSaved={saved} />}
      {form === 'count' && <CountForm balance={stats?.balance || 0} counted={!!stats?.counted_before} isMobile={isMobile} onClose={close} onSaved={saved} />}
      {form === 'deposit' && <DepositForm setup={setup} isMobile={isMobile} onClose={close} onSaved={saved} />}
      {undo && <CancelPanel entry={undo} isMobile={isMobile} onClose={close} onSaved={() => saved('Entry cancelled.')} />}
    </>
  )
}

function CancelPanel({ entry, isMobile, onClose, onSaved }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const off = busy || !reason.trim()
  return (
    <Panel title="Cancel this entry" isMobile={isMobile} onClose={onClose} footer={
      <>
        <button type="button" style={btnG} onClick={onClose}>Keep it</button>
        <button type="button" style={{ ...disabled(btnP, off), background: ds.red, flex: 1 }} disabled={off}
          onClick={() => { setBusy(true); setErr(''); cancelCashEntry(entry.id, reason).then(onSaved).catch((e) => { setErr(expError(e)); setBusy(false) }) }}>Cancel entry</button>
      </>
    }>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ fontSize: 14 }}>{entry.text}</div>
      <Field label="Why are you cancelling it?"><input autoFocus style={inp} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div style={{ fontSize: 12.5, color: ds.gray }}>It is not deleted. The reason is kept with your name.</div>
    </Panel>
  )
}
