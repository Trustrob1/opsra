/**
 * frontend/src/modules/hospitality/MediaManager.jsx
 * HOSP-3f - Rooms and prices > Photos and video: up to 12 photos for the property and 10 for each room type, plus one
 * YouTube or Vimeo link each. The first photo is the cover on the booking page. Managers change things; everyone else sees them.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { getMedia, uploadPhoto, saveVideo, orderPhotos, deleteMedia, hospError } from '../../services/hospitality.service'

const thumb = { position: 'relative', width: 120, height: 90, borderRadius: 10, overflow: 'hidden', border: `1px solid ${ds.border}`, background: ds.light }
const mini = { minHeight: 30, padding: '0 8px', borderRadius: 6, border: 'none', background: 'rgba(15,27,45,0.78)', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: ds.fontDm }

function Gallery({ title, sub, scope, cap, property, canManage, onChanged, onError }) {
  const [busy, setBusy] = useState('')
  const [link, setLink] = useState('')
  const fileRef = useRef(null)
  const typeId = scope.id || null
  const photos = scope.photos || []

  const run = async (label, fn) => {
    setBusy(label); onError('')
    try { await fn() } catch (e) { onError(hospError(e)) } finally { setBusy('') }
  }
  const pick = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, cap - photos.length)
    e.target.value = ''
    if (!files.length) return
    setBusy('upload'); onError('')
    let done = 0
    for (const f of files) {
      try { await uploadPhoto(property.id, f, typeId); done += 1; setBusy(`Uploading ${done} of ${files.length}…`) } catch (x) { onError(`${f.name}: ${hospError(x)}`); break }
    }
    setBusy(''); onChanged()
  }
  const move = (i, to) => {
    const ids = photos.map((p) => p.id); const [m] = ids.splice(i, 1); ids.splice(to, 0, m)
    run('order', async () => { await orderPhotos(property.id, ids, typeId); onChanged() })
  }

  return (
    <div style={{ padding: '14px 0', borderTop: `1px solid ${ds.border}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <div><strong style={{ color: ds.dark }}>{title}</strong>{sub && <span style={{ color: ds.gray, fontSize: 13 }}> · {sub}</span>}</div>
        <div style={{ color: ds.gray, fontSize: 13 }}>{photos.length} of {cap} photos</div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
        {photos.map((p, i) => (
          <div key={p.id} style={thumb}>
            <img src={p.url} alt={`${title} photo ${i + 1}`} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            {i === 0 && <span style={{ position: 'absolute', left: 6, top: 6, background: ds.teal, color: '#fff', fontSize: 11, fontWeight: 700, borderRadius: 6, padding: '2px 7px' }}>Cover</span>}
            {canManage && (
              <div style={{ position: 'absolute', left: 4, right: 4, bottom: 4, display: 'flex', gap: 4, justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', gap: 4 }}>
                  {i > 0 && <button type="button" aria-label={i === 1 ? 'Make cover' : 'Move earlier'} style={mini} disabled={!!busy} onClick={() => move(i, i - 1)}>←</button>}
                  {i < photos.length - 1 && <button type="button" aria-label="Move later" style={mini} disabled={!!busy} onClick={() => move(i, i + 1)}>→</button>}
                </span>
                <button type="button" aria-label="Remove photo" style={mini} disabled={!!busy} onClick={() => run('del', async () => { await deleteMedia(p.id); onChanged() })}>Remove</button>
              </div>)}
          </div>
        ))}
        {canManage && photos.length < cap && (
          <button type="button" onClick={() => fileRef.current?.click()} disabled={!!busy}
            style={{ ...thumb, border: `1.5px dashed ${ds.border}`, background: '#fff', color: ds.tealDark, fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: ds.fontDm }}>
            {busy && busy !== 'order' && busy !== 'del' ? (busy === 'upload' ? 'Uploading…' : busy) : '+ Add photos'}
          </button>)}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={pick} aria-label={`Add photos to ${title}`} />
      </div>
      <div style={{ marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 280px', maxWidth: 460 }}>
          <label style={lab} htmlFor={`v-${typeId || 'p'}`}>Short video (YouTube or Vimeo link)</label>
          <input id={`v-${typeId || 'p'}`} style={inp} disabled={!canManage} placeholder={scope.video ? `Saved: ${scope.video.provider}` : 'https://youtu.be/…'} value={link} onChange={(e) => setLink(e.target.value)} />
        </div>
        {canManage && <button type="button" style={disabled(btnP, !!busy || !link.trim())} disabled={!!busy || !link.trim()} onClick={() => run('video', async () => { await saveVideo(property.id, link.trim(), typeId); setLink(''); onChanged() })}>{scope.video ? 'Replace video' : 'Save video'}</button>}
        {canManage && scope.video && <button type="button" style={btnG} disabled={!!busy} onClick={() => run('video', async () => { await deleteMedia(scope.video.id); onChanged() })}>Remove video</button>}
      </div>
    </div>
  )
}

export default function MediaManager({ property, canManage }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [missing, setMissing] = useState(false)
  const load = useCallback(() => { getMedia(property.id).then(setData).catch((e) => { if (e?.response?.status === 404) setMissing(true); else setErr(hospError(e)) }) }, [property.id])
  useEffect(() => { load() }, [load])

  if (missing) return null            // the photos service is not switched on yet on the server: show nothing rather than "Not Found"
  if (!data) return err ? <div style={errBox} role="alert">{err}</div> : null
  return (
    <section style={card} aria-label="Photos and video">
      <h3 style={{ margin: '0 0 4px', fontSize: 16, color: ds.dark }}>Photos and video</h3>
      <div style={{ color: ds.gray, fontSize: 13.5, marginBottom: 8 }}>Shown on your booking page. The first photo is the cover. Photos up to 12 MB each; videos are YouTube or Vimeo links.</div>
      {err && <div style={errBox} role="alert">{err}</div>}
      <Gallery title="Your property" sub="the gallery at the top of the page" scope={data.property} cap={data.limits.per_property} property={property} canManage={canManage} onChanged={load} onError={setErr} />
      {data.types.map((t) => <Gallery key={t.id} title={t.name} sub="room photos" scope={t} cap={data.limits.per_type} property={property} canManage={canManage} onChanged={load} onError={setErr} />)}
    </section>
  )
}

/** Photos and video link of ONE room type (typeId) or of the whole property (typeId empty), for use inside a dialog. */
export function ScopedMedia({ property, canManage, typeId, title }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [missing, setMissing] = useState(false)
  const load = useCallback(() => { getMedia(property.id).then(setData).catch((e) => { if (e?.response?.status === 404) setMissing(true); else setErr(hospError(e)) }) }, [property.id])
  useEffect(() => { load() }, [load])
  if (missing) return null
  if (!data) return err ? <div style={errBox} role="alert">{err}</div> : <div style={{ color: ds.gray, fontSize: 14 }}><Loading icon="hotel" text="Loading photos…" /></div>
  const scope = typeId ? data.types.find((t) => t.id === typeId) : data.property
  if (!scope) return null
  return (
    <div>
      {err && <div style={errBox} role="alert">{err}</div>}
      <Gallery title={title} sub="" scope={scope} cap={typeId ? data.limits.per_type : data.limits.per_property} property={property} canManage={canManage} onChanged={load} onError={setErr} />
    </div>
  )
}
