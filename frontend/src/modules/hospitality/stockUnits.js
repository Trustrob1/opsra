// Units used by the stock screens and recipes.
export const UNIT_CHOICES = { pcs: [['pcs', 'pieces']], g: [['kg', 'kg'], ['g', 'g']], ml: [['l', 'litres'], ['ml', 'ml']] }
export const num = (v, dec) => { const s = String(v).replace(dec ? /[^0-9.]/g : /[^0-9]/g, ''); const [a, ...r] = s.split('.'); return dec && r.length ? `${a}.${r.join('')}` : s }
