/**
 * frontend/src/modules/inventory/ean.js
 * BARCODE-1 — draws EAN-13, UPC-A (12 digits) and EAN-8 barcodes as a row of bars, with no library. A code that is not a
 * valid number of that kind (wrong length or wrong check digit) gives null: the label page says it can't print that one.
 */
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
const G = R.map((r) => [...r].reverse().join(''))
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

/** True when the last digit is the right check digit for the ones before it. */
export function checkOk(code) {
  const d = [...code].map(Number)
  const body = d.slice(0, -1)
  const sum = body.reduce((s, n, i) => s + n * ((body.length - i) % 2 === 1 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === d[d.length - 1]
}

/** The bars as a string of 0 (space) and 1 (bar), one character per module, or null when this code can't be drawn. */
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

/** An SVG string: bars on a white background with a quiet zone either side. */
export function eanSvg(raw, height = 40) {
  const m = eanModules(raw)
  if (!m) return null
  const quiet = 9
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
