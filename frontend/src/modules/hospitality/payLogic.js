/** PAY-CHOICE-1: no payment method is pre-selected, so money is never recorded as cash by leaving a default. */
const BY = { cash: 'in cash', pos: 'by POS', bank_transfer: 'by bank transfer', ussd: 'by USSD', other: 'by another way' }

export const CHOOSE_METHOD = 'Choose how the guest paid'

/** What the money button says. needAccount: a POS terminal or bank account still has to be picked. */
export function takeLabel(amount, method, needAccount) {
  if (!method) return CHOOSE_METHOD
  if (needAccount) return method === 'pos' ? 'Choose the POS terminal' : 'Choose the bank account'
  return `Take ${amount} ${BY[method] || ''}`.trim()
}
