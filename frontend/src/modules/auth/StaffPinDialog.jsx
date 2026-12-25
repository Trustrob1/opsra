/**
 * PIN-1 — the manager's window (approve this device, remove devices, give reset codes) and a member of staff's Change my PIN.
 */
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getProperties } from '../../services/hospitality.service'
import { pinOverview, approveDevice, removeDevice, approveRequest, cancelRequest, changeMyPin, pinError, pinDevice, savePinDevice, forgetPinDevice } from '../../services/pin.service'

const box = { border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14 }
const head = { fontSize: 14, fontWeight: 800, margin: '0 0 8px' }
const field = { width: '100%', boxSizing: 'border-box', minHeight: 44, padding: '0 12px', border: `1px solid ${ds.border}`, borderRadius: 9, fontSize: 15, fontFamily: ds.fontDm, color: ds.dark, background: ds.white, marginBottom: 10 }
const primary = { minHeight: 44, padding: '0 18px', border: 0, borderRadius: 9, background: ds.teal, color: ds.white, fontSize: 14, fontWeight: 700, fontFamily: ds.fontDm, cursor: 'pointer' }
const plain = { ...primary, background: ds.white, color: ds.tealDark, border: `1px solid ${ds.border}` }
const when = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never')

export default function StaffPinDialog({ mode, mobile, onClose }) {
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  const place = mobile ? { left: 0, right: 0, bottom: 0, maxHeight: '90vh', borderRadius: '18px 18px 0 0' }
    : { left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 440, maxHeight: '88vh', borderRadius: 16 }
  const title = mode === 'mine' ? 'Change my PIN' : 'Staff PIN sign-in'
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,27,45,.45)', zIndex: ds.z.modal }}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} style={{ position: 'fixed', ...place, background: ds.white, overflowY: 'auto', fontFamily: ds.fontDm, color: ds.dark }}>
        <div style={{ display: 'flex', alignItems: 'center', minHeight: 60, padding: '0 8px 0 20px', borderBottom: `1px solid ${ds.border}` }}>
          <h2 style={{ flex: 1, fontSize: 17, fontWeight: 800, margin: 0 }}>{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} style={{ width: 44, height: 44, border: 0, background: 'none', color: ds.gray, cursor: 'pointer' }}><X size={20} aria-hidden="true" /></button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 20, paddingBottom: 'calc(20px + env(safe-area-inset-bottom))' }}>
          {mode === 'mine' ? <Mine onClose={onClose} /> : <Manage />}
        </div>
      </div>
    </div>
  )
}

function Mine({ onClose }) {
  const [has, setHas] = useState(null)
  const [f, setF] = useState({ current: '', pin: '', again: '' })
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => { pinOverview().then((d) => setHas(d.has_pin)).catch((e) => setError(pinError(e).message)) }, [])
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value.replace(/\D/g, '').slice(0, 6) })
  const save = async (e) => {
    e.preventDefault()
    if (f.pin !== f.again) { setError('The two new PINs do not match.'); return }
    try { await changeMyPin({ pin: f.pin, current_pin: has ? f.current : null }); setDone(true); setError('') }
    catch (x) { setError(pinError(x).message) }
  }
  if (done) return (<><p style={{ fontSize: 15, margin: 0 }}>Your PIN is saved.</p><button type="button" style={primary} onClick={onClose}>Done</button></>)
  const input = (k, label) => (
    <label style={{ fontSize: 13, fontWeight: 700 }}>{label}
      <input type="password" inputMode="numeric" autoComplete="off" value={f[k]} onChange={set(k)} style={{ ...field, marginTop: 6 }} />
    </label>)
  return (
    <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column' }}>
      {has && input('current', 'PIN you use now')}
      {input('pin', 'New 6-digit PIN')}
      {input('again', 'New PIN again')}
      {error && <p role="alert" style={{ fontSize: 14, color: '#B3261E', margin: '0 0 10px' }}>{error}</p>}
      <button type="submit" style={primary} disabled={has === null}>Save PIN</button>
    </form>)
}

function Manage() {
  const [data, setData] = useState(null)
  const [branches, setBranches] = useState([])
  const [name, setName] = useState('Front desk computer')
  const [branch, setBranch] = useState('')
  const [codes, setCodes] = useState({})
  const [error, setError] = useState('')
  const [sure, setSure] = useState(null)
  const here = pinDevice()

  const load = () => pinOverview().then(setData).catch((e) => setError(pinError(e).message))
  useEffect(() => {
    load()
    getProperties().then((d) => setBranches(Array.isArray(d) ? d : d?.items || d?.properties || [])).catch(() => {})
  }, [])
  const act = async (fn) => { setError(''); try { await fn(); await load() } catch (e) { setError(pinError(e).message); load() } }

  const approveHere = () => act(async () => {
    const d = await approveDevice({ name, property_id: branch || null })
    savePinDevice({ token: d.device_token, id: d.id })
  })
  const remove = (d) => act(async () => { await removeDevice(d.id); if (here?.id === d.id) forgetPinDevice(); setSure(null) })
  const approved = data && here && data.devices.some((d) => d.id === here.id)

  return (
    <>
      {error && <p role="alert" style={{ fontSize: 14, color: '#B3261E', margin: 0 }}>{error}</p>}
      {(data?.requests || []).map((r) => (
        <div key={r.id} style={{ ...box, borderColor: ds.teal, background: ds.mint }}>
          <div style={{ fontSize: 15, fontWeight: 800 }}>{r.name} needs a PIN code</div>
          <div style={{ fontSize: 13, color: ds.gray, marginBottom: 10 }}>{r.device} · {when(r.requested_at)}</div>
          {codes[r.id] ? (
            <>
              <div aria-label="Code" style={{ fontSize: 40, fontWeight: 800, letterSpacing: '0.3em', textAlign: 'center' }}>{codes[r.id]}</div>
              <div style={{ fontSize: 13, color: ds.gray, textAlign: 'center', marginBottom: 10 }}>Read it out. It is shown once and works for 15 minutes.</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" style={{ ...primary, flex: 1 }} onClick={() => act(async () => setCodes((c) => ({ ...c, [r.id]: undefined })))}>Done</button>
                <button type="button" style={plain} onClick={() => act(() => cancelRequest(r.id))}>Cancel code</button>
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={{ ...primary, flex: 1 }} onClick={async () => {
                setError('')
                try { const d = await approveRequest(r.id); setCodes((c) => ({ ...c, [r.id]: d.code })) } catch (e) { setError(pinError(e).message); load() }
              }}>Give a code</button>
              <button type="button" style={plain} onClick={() => act(() => cancelRequest(r.id))}>This was not them</button>
            </div>)}
        </div>))}

      {data && !approved && (
        <div style={box}>
          <h3 style={head}>Approve this device</h3>
          <p style={{ fontSize: 13, color: ds.gray, margin: '0 0 10px' }}>Staff will then sign in here with their PIN. Only do this on a device your business keeps.</p>
          <label style={{ fontSize: 13, fontWeight: 700 }}>Device name
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} style={{ ...field, marginTop: 6 }} />
          </label>
          {branches.length > 1 && (
            <label style={{ fontSize: 13, fontWeight: 700 }}>Branch
              <select value={branch} onChange={(e) => setBranch(e.target.value)} style={{ ...field, marginTop: 6 }}>
                <option value="">All branches</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>)}
          <button type="button" style={primary} disabled={!name.trim()} onClick={approveHere}>Approve this device</button>
        </div>)}

      <div>
        <h3 style={head}>Approved devices</h3>
        {data && data.devices.length === 0 && <p style={{ fontSize: 13, color: ds.gray, margin: 0 }}>None yet.</p>}
        {(data?.devices || []).map((d) => (
          <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderTop: `1px solid ${ds.border}` }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{d.name}{here?.id === d.id ? ' (this one)' : ''}</div>
              <div style={{ fontSize: 12, color: ds.gray }}>{branches.find((b) => b.id === d.property_id)?.name || 'All branches'} · last sign-in {when(d.last_used_at)}</div>
            </div>
            {sure === d.id
              ? <button type="button" style={{ ...plain, color: '#B3261E', borderColor: '#B3261E' }} onClick={() => remove(d)}>Yes, remove</button>
              : <button type="button" style={plain} onClick={() => setSure(d.id)}>Remove</button>}
          </div>))}
      </div>
    </>)
}
