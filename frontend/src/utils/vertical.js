/**
 * Example text that fits the business. App.jsx remembers the business type in the browser (opsra_vertical) once the server has said
 * which it is, so a hotel sees hotel examples and everyone else keeps the general ones. Text only: it never changes what a screen does.
 */
export function isHospitalityBusiness() {
  try { return localStorage.getItem('opsra_vertical') === 'hospitality' } catch { return false }
}

/** hint('e.g. Mattresses', 'e.g. Toiletries') -> the hotel wording for a hotel, the general wording otherwise. */
export function hint(general, hotel) {
  return isHospitalityBusiness() ? hotel : general
}
