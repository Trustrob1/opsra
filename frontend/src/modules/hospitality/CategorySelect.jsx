// CATEGORY-1: a dish's category is chosen from a list, with "+ New category" to type one. Free typing left dishes with no
// category (they showed only under All) and made near-copies like "Food" and "food" into separate tabs.
import { useState } from 'react'
import { categoryNames } from './categoryLogic'

const NEW = '__new__'

export default function CategorySelect({ id, value, onChange, names, required, style }) {
  const [adding, setAdding] = useState(false)
  const list = categoryNames(value && !adding ? [...names, value] : names)
  const pick = (v) => { setAdding(v === NEW); onChange(v === NEW ? '' : v) }
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <select id={id} style={style} value={adding ? NEW : value} onChange={(e) => pick(e.target.value)}>
        <option value="">{required ? 'Choose a category…' : 'No category'}</option>
        {list.map((n) => <option key={n} value={n}>{n}</option>)}
        <option value={NEW}>+ New category</option>
      </select>
      {adding && <input aria-label="New category name" autoFocus style={style} maxLength={40} placeholder="e.g. Snacks" value={value} onChange={(e) => onChange(e.target.value)} />}
    </div>)
}
