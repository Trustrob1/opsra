// REFUND-1: checks and words for sending a guest's money back.
export const EMPTY_REFUND = { method: 'transfer', bank_name: '', account_number: '', account_name: '' }

export const accountDigits = (v) => String(v || '').replace(/[\s-]/g, '')

// Why the form cannot be sent yet; '' when it can.
export function refundWhy(f) {
  if (f.method === 'cash') return ''
  if (f.bank_name.trim().length < 2) return 'Enter the guest’s bank.'
  if (!/^\d{6,20}$/.test(accountDigits(f.account_number))) return 'Enter the account number, digits only.'
  if (f.account_name.trim().length < 2) return 'Enter the name on the account.'
  return ''
}

export const refundBody = (f) => (f.method === 'cash' ? { method: 'cash' } : {
  method: 'transfer', bank_name: f.bank_name.trim(), account_number: accountDigits(f.account_number), account_name: f.account_name.trim(),
})
