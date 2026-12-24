import { describe, it, expect } from 'vitest'
import { bought, boughtBody, sendTotal, sendsBody, shown, eachCost, looksScanned } from './addItemLogic'

describe('ADD-ITEM-1 sums', () => {
  const carton = { qty: '2', counted: 'pack', packSize: '24', packName: 'carton', cost: '13200', unit: 'pcs' }
  it('counts cartons in pieces and works out the cost of one', () => {
    expect(bought(carton)).toBe(48)
    expect(eachCost(carton)).toBe(550)
    expect(boughtBody(carton)).toEqual({ quantity: '2', pack_size: 24, pack_name: 'carton', pack_cost: '13200' })
  })
  it('sends a total cost for weighed food', () => {
    const rice = { qty: '50', counted: 'pcs', unit: 'kg', cost: '75000' }
    expect(bought(rice)).toBe(50000)
    expect(boughtBody(rice)).toEqual({ quantity: '50', quantity_unit: 'kg', total_cost: '75000' })
    expect(sendTotal({ a: '10' }, 'kg')).toBe(10000)
    expect(shown(40000, 'kg')).toBe('40 kg')
  })
  it('leaves out empty send boxes and empty deliveries', () => {
    expect(sendsBody({ a: '6', b: '' }, 'pcs')).toEqual([{ property_id: 'a', quantity: '6', unit: 'pcs' }])
    expect(boughtBody({ qty: '', unit: 'pcs' })).toEqual({})
    expect(looksScanned('8000400123')).toBe(true)
    expect(looksScanned('Campari')).toBe(false)
  })
})
