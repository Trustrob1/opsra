// STOCK-IMPORT-3: common items for a hotel, shortlet or restaurant. A person ticks what they use, then fills in the amounts on the
// check screen. Names are plain and generic (no brands). Nothing here is saved by itself.

export const STARTER_GROUPS = [
  { id: 'kitchen', title: 'Kitchen basics', type: 'Ingredient', note: 'Food and cooking supplies', items: [
    ['Rice', 'kg', 'Grains'], ['Beans', 'kg', 'Grains'], ['Garri', 'kg', 'Grains'], ['Wheat flour', 'kg', 'Grains'], ['Spaghetti', 'kg', 'Grains'],
    ['Yam', 'kg', 'Tubers'], ['Potatoes', 'kg', 'Tubers'], ['Sugar', 'kg', 'Baking'], ['Salt', 'kg', 'Baking'],
    ['Vegetable oil', 'L', 'Oils'], ['Palm oil', 'L', 'Oils'], ['Tomato paste', 'kg', 'Sauces'], ['Fresh tomatoes', 'kg', 'Vegetables'],
    ['Fresh pepper', 'kg', 'Vegetables'], ['Onions', 'kg', 'Vegetables'], ['Eggs', 'pcs', 'Dairy and eggs'], ['Milk', 'L', 'Dairy and eggs'],
    ['Butter', 'kg', 'Dairy and eggs'], ['Chicken', 'kg', 'Meat and fish'], ['Beef', 'kg', 'Meat and fish'], ['Fish', 'kg', 'Meat and fish'],
    ['Bread', 'pcs', 'Bakery'], ['Seasoning cubes', 'pcs', 'Spices'], ['Tea bags', 'pcs', 'Hot drinks'], ['Coffee', 'kg', 'Hot drinks'],
  ] },
  { id: 'bar', title: 'Bar and drinks', type: 'Drink', note: 'Counted by the bottle or can', items: [
    ['Beer (bottle)', 'pcs', 'Beer'], ['Stout (bottle)', 'pcs', 'Beer'], ['Malt drink (bottle)', 'pcs', 'Soft drinks'], ['Cola (bottle)', 'pcs', 'Soft drinks'],
    ['Orange soda (bottle)', 'pcs', 'Soft drinks'], ['Lemon-lime soda (bottle)', 'pcs', 'Soft drinks'], ['Bottled water', 'pcs', 'Water'],
    ['Fruit juice (carton)', 'pcs', 'Juice'], ['Energy drink (can)', 'pcs', 'Soft drinks'], ['Red wine (bottle)', 'pcs', 'Wine'],
    ['White wine (bottle)', 'pcs', 'Wine'], ['Whisky (bottle)', 'pcs', 'Spirits'], ['Vodka (bottle)', 'pcs', 'Spirits'], ['Gin (bottle)', 'pcs', 'Spirits'],
  ] },
  { id: 'rooms', title: 'Room supplies', type: 'Room supply', note: 'Linen, toiletries and cleaning', items: [
    ['Bath towel', 'pcs', 'Linen'], ['Hand towel', 'pcs', 'Linen'], ['Bed sheet', 'pcs', 'Linen'], ['Duvet cover', 'pcs', 'Linen'],
    ['Pillow', 'pcs', 'Linen'], ['Pillow case', 'pcs', 'Linen'], ['Toilet roll', 'pcs', 'Toiletries'], ['Bath soap', 'pcs', 'Toiletries'],
    ['Shampoo sachet', 'pcs', 'Toiletries'], ['Body lotion sachet', 'pcs', 'Toiletries'], ['Toothbrush kit', 'pcs', 'Toiletries'],
    ['Slippers (pair)', 'pcs', 'Toiletries'], ['Tissue box', 'pcs', 'Toiletries'], ['Laundry detergent', 'kg', 'Cleaning'],
    ['Air freshener', 'pcs', 'Cleaning'], ['Bin liners', 'pcs', 'Cleaning'], ['Guest water bottle', 'pcs', 'Room extras'],
  ] },
  { id: 'extras', title: 'Snacks and extras to sell', type: 'Other sellable', note: 'Bought and resold. You enter the selling price next.', items: [
    ['Biscuits', 'pcs', 'Snacks'], ['Chocolate bar', 'pcs', 'Snacks'], ['Potato chips', 'pcs', 'Snacks'], ['Groundnuts', 'pcs', 'Snacks'],
    ['Chewing gum', 'pcs', 'Snacks'], ['Toothpaste', 'pcs', 'Toiletries'],
  ] },
]

export const STARTER_COUNT = STARTER_GROUPS.reduce((n, g) => n + g.items.length, 0)
export const starterKey = (group, name) => `${group.id}:${name}`

/** The ticked items as rows for the check screen (row numbers start at 2, like a file with a heading line). */
export function starterRows(ticked) {
  const out = []
  STARTER_GROUPS.forEach((g) => g.items.forEach(([name, unit, category]) => {
    if (!ticked[starterKey(g, name)]) return
    out.push({ n: out.length + 2, type: g.type, name, unit, qty: '', cost: '', pack_name: '', pack_size: '', low: '', category, sell: '', sell_at: '', ingredients: '' })
  }))
  return out
}

/** How many of a group are ticked. */
export const tickedIn = (group, ticked) => group.items.filter(([name]) => ticked[starterKey(group, name)]).length

/** Tick or untick a whole group. Returns a new object. */
export function setGroup(ticked, group, on) {
  const next = { ...ticked }
  group.items.forEach(([name]) => { if (on) next[starterKey(group, name)] = true; else delete next[starterKey(group, name)] })
  return next
}
