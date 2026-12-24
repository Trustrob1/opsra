/**
 * frontend/src/modules/inventory/UploadSteps.jsx
 * UPLOAD-STEPS-1: what a spreadsheet upload shows while it saves: an overall bar, then one card per step.
 * groups: [{ label, count }] in the order the rows are saved; done is how many rows are saved so far.
 */
import { Check } from 'lucide-react'
import { ds } from '../../utils/ds'
import { stepList } from './uploadStepsLogic'

const BG = { done: '#F2FAF5', now: '#EDF3FF', wait: '#F6F7FA' }
const ring = { width: 30, height: 30, borderRadius: '50%', flex: 'none', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center' }

export default function UploadSteps({ checkedText, groups, done }) {
  const total = groups.reduce((n, g) => n + g.count, 0)
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <style>{'@keyframes opsraTurn{to{transform:rotate(360deg)}}.opsra-turn{animation:opsraTurn .9s linear infinite}@media (prefers-reduced-motion:reduce){.opsra-turn{animation:none}}'}</style>
      <div style={{ display: 'flex', justifyContent: 'flex-end', fontSize: 14, color: ds.gray }} role="status">{done} of {total} saved</div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Upload progress" style={{ height: 6, borderRadius: 99, background: '#E6EBF5', overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: ds.teal, borderRadius: 99, transition: 'width .3s ease' }} />
      </div>
      <Step state="done" label="File checked" sub={checkedText} />
      {stepList(groups, done).map((s) => <Step key={s.label} state={s.state} label={s.label} sub={s.state === 'now' ? 'Saving now' : s.state === 'done' ? 'Saved' : 'Waiting'} count={`${s.done} / ${s.count}`} />)}
      <div style={{ fontSize: 13.5, color: ds.gray, textAlign: 'center' }}>Keep this window open until it finishes.</div>
    </div>)
}

function Step({ state, label, sub, count }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 14px', borderRadius: 12, background: BG[state], border: `1px solid ${state === 'now' ? ds.teal : 'transparent'}` }}>
      {state === 'done' && <span style={{ ...ring, background: '#1B6B3A' }}><Check size={16} color="#fff" strokeWidth={3} aria-hidden="true" /></span>}
      {state === 'now' && <span className="opsra-turn" style={{ ...ring, border: '4px solid #C7D7FB', borderTopColor: ds.teal }} />}
      {state === 'wait' && <span style={{ ...ring, border: '2px solid #B8C0D0' }} />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: ds.dark }}>{label}</div>
        <div style={{ fontSize: 13, color: '#46506A' }}>{sub}</div>
      </div>
      {count && <span style={{ fontSize: 14, fontWeight: state === 'now' ? 800 : 400, color: state === 'wait' ? ds.gray : ds.dark }}>{count}</span>}
    </div>)
}
