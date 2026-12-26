// Room numbers are sometimes saved as "Room 3" already, so don't write "Room Room 3".
export const roomLabel = (n) => (/^\s*room\b/i.test(String(n ?? '')) ? String(n).trim() : `Room ${n ?? ''}`)
