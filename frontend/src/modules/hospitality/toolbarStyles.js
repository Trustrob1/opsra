// TOOLBAR-1: the colours and shapes shared by the Reservations toolbar and its lists.
import { ds } from '../../utils/ds'

export const HAIR = '#EEF0F4'
export const BLUE_INK = '#1B43B8'
export const BLUE_SOFT = '#E8EFFD'

export const bar = (phone) => ({ display: 'flex', alignItems: 'center', gap: phone ? 8 : 10, padding: phone ? '8px 10px' : '8px 14px', borderBottom: `1px solid ${ds.border}`, flexWrap: 'wrap' })

export const outline = (on) => ({ minHeight: 36, padding: '0 10px', borderRadius: 9, border: `1px solid ${on ? ds.teal : ds.border}`, background: on ? '#F3F7FE' : '#fff', color: on ? BLUE_INK : ds.dark, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' })
