/**
 * frontend/src/modules/hospitality/PrintLedger.jsx
 * SERVICE-BILL-1 - prints the guest's statement on the till printer (80 mm, or 58 mm if this device is set to it).
 */
import { useState } from 'react'
import { Printer } from 'lucide-react'
import { getStatementSlip, hospError } from '../../services/hospitality.service'
import { paperWidth, printSlipHtml } from '../invoices/printSlip'

export default function PrintLedger({ reservationId, style, phone, onError }) {
  const [busy, setBusy] = useState(false)
  const print = async () => {
    setBusy(true); onError('')
    try { printSlipHtml((await getStatementSlip(reservationId, paperWidth())).html) } catch (e) { onError(hospError(e)) } finally { setBusy(false) }
  }
  return (
    <button type="button" style={style} disabled={busy} onClick={print}>
      <Printer size={15} aria-hidden="true" />{busy ? 'Printing…' : phone ? 'Print' : 'Print ledger'}
    </button>
  )
}
