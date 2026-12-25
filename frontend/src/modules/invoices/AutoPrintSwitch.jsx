/**
 * frontend/src/modules/invoices/AutoPrintSwitch.jsx
 * PRINT-AUTO-1 — whether the receipt print box opens by itself after a payment, on this device only.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { autoPrintOn, setAutoPrint } from './printSlip'

export default function AutoPrintSwitch() {
  const [on, setOn] = useState(autoPrintOn)
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: ds.gray, cursor: 'pointer', minHeight: 32 }}>
      <input type="checkbox" checked={on} onChange={(e) => { setAutoPrint(e.target.checked); setOn(e.target.checked) }} />
      Print receipts automatically on this device
    </label>
  )
}
