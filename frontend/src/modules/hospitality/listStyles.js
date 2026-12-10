// POS-2: row shapes shared by the Restaurant & Bar tables.
import { ds } from '../../utils/ds'
import { HAIR } from './toolbarStyles'

export const headRow = (grid) => ({ display: 'grid', gridTemplateColumns: grid, gap: 12, alignItems: 'center', padding: '0 16px', minHeight: 38, flex: 'none', borderBottom: `1px solid ${ds.border}`, fontSize: 12, fontWeight: 700, color: ds.gray })
export const bodyRow = (grid, h = 42) => ({ display: 'grid', gridTemplateColumns: grid, gap: 12, alignItems: 'center', padding: '0 16px', minHeight: h, borderBottom: `1px solid ${HAIR}`, fontSize: 13.5, color: ds.dark })
export const clip = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }
