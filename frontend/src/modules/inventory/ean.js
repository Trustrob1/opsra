/**
 * frontend/src/modules/inventory/ean.js
 * BARCODE-1 — draws EAN-13, UPC-A (12 digits) and EAN-8 barcodes as a row of bars, with no library. A code that is not a
 * valid number of that kind (wrong length or wrong check digit) gives null: the label page says it can't print that one.
 */
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
const G = R.map((r) => [...r].reverse().join(''))
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

// Code 128 (set B: every printable ASCII character). The table is the standard 107-symbol set; start B is value 104.
const C128 = [
  '11011001100', '11001101100', '11001100110', '10010011000', '10010001100', '10001001100',
  '10011001000', '10011000100', '10001100100', '11001001000', '11001000100', '11000100100',
  '10110011100', '10011011100', '10011001110', '10111001100', '10011101100', '10011100110',
  '11001110010', '11001011100', '11001001110', '11011100100', '11001110100', '11101101110',
  '11101001100', '11100101100', '11100100110', '11101100100', '11100110100', '11100110010',
  '11011011000', '11011000110', '11000110110', '10100011000', '10001011000', '10001000110',
  '10110001000', '10001101000', '10001100010', '11010001000', '11000101000', '11000100010',
  '10110111000', '10110001110', '10001101110', '10111011000', '10111000110', '10001110110',
  '11101110110', '11010001110', '11000101110', '11011101000', '11011100010', '11011101110',
  '11101011000', '11101000110', '11100010110', '11101101000', '11101100010', '11100011010',
  '11101111010', '11001000010', '11110001010', '10100110000', '10100001100', '10010110000',
  '10010000110', '10000101100', '10000100110', '10110010000', '10110000100', '10011010000',
  '10011000010', '10000110100', '10000110010', '11000010010', '11001010000', '11110111010',
  '11000010100', '10001111010', '10100111100', '10010111100', '10010011110', '10111100100',
  '10011110100', '10011110010', '11110100100', '11110010100', '11110010010', '11011011110',
  '11011110110', '11110110110', '10101111000', '10100011110', '10001011110', '10111101000',
  '10111100010', '11110101000', '11110100010', '10111011110', '10111101110', '11101011110',
  '11110101110', '11010000100', '11010010000', '11010011100',
]
const C128_STOP = '1100011101011'

/** True when the last digit is the right check digit for the ones before it. */
export function checkOk(code) {
  const d = [...code].map(Number)
  const body = d.slice(0, -1)
  const sum = body.reduce((s, n, i) => s + n * ((body.length - i) % 2 === 1 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === d[d.length - 1]
}

/** EAN / UPC bars as a string of 0 (space) and 1 (bar), one character per module, or null when this is not a valid EAN, UPC or EAN-8 number. */
export function eanModules(raw) {
  let code = String(raw || '').trim()
  if (!/^\d+$/.test(code) || ![8, 12, 13].includes(code.length) || !checkOk(code)) return null
  if (code.length === 12) code = `0${code}`          // UPC-A is an EAN-13 with a leading 0
  const d = [...code].map(Number)
  if (code.length === 8) return `101${d.slice(0, 4).map((n) => L[n]).join('')}01010${d.slice(4).map((n) => R[n]).join('')}101`
  const pat = PARITY[d[0]]
  const left = d.slice(1, 7).map((n, i) => (pat[i] === 'L' ? L[n] : G[n])).join('')
  return `101${left}01010${d.slice(7).map((n) => R[n]).join('')}101`
}

/** Code 128-B bars for any printable ASCII text up to 40 characters (a maker's or supplier's own code, a SKU), or null. */
export function code128Modules(raw) {
  const t = String(raw ?? '')
  if (!t || t.length > 40 || [...t].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) > 126)) return null
  const values = [...t].map((ch) => ch.charCodeAt(0) - 32)
  const sum = values.reduce((acc, v, i) => acc + v * (i + 1), 104)
  return [104, ...values, sum % 103].map((v) => C128[v]).join('') + C128_STOP
}

/** Whatever this code can be printed as: EAN-13 / UPC-A / EAN-8 when it is a valid one, otherwise Code 128. Null = can't be drawn. */
export function barcodeModules(raw) {
  return eanModules(raw) || code128Modules(String(raw ?? '').trim())
}

/** An SVG string: bars on a white background with a quiet zone either side. */
export function eanSvg(raw, height = 40) {
  const m = barcodeModules(raw)
  if (!m) return null
  const quiet = 10
  let x = quiet
  let bars = ''
  for (let i = 0; i < m.length;) {
    let j = i
    while (j < m.length && m[j] === m[i]) j++
    if (m[i] === '1') bars += `<rect x="${x}" y="0" width="${j - i}" height="${height}"/>`
    x += j - i
    i = j
  }
  const w = m.length + quiet * 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="${w}" height="${height}" fill="#fff"/><g fill="#000">${bars}</g></svg>`
}
