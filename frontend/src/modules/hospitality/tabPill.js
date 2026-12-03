/** The pill button used for tabs and filters everywhere else in Opsra (Inventory, Invoices, Sales): rounded, light outline, mint when chosen. */
import { ds } from '../../utils/ds'

export const pill = (active) => ({
  padding: '0 14px', minHeight: 36, borderRadius: 999, border: `1.5px solid ${active ? ds.teal : ds.border}`, background: active ? ds.mint : '#fff',
  color: ds.dark, fontWeight: 600, fontSize: 13.5, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: ds.fontDm,
})
