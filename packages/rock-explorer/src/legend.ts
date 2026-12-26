import type { Item } from './records'

export type Note = Pick<Item, 'id' | 'name' | 'description'> & {kind?:string}

// A published number belongs to an image. The description belongs to a climb,
// including when another publication assigns that climb a different number.
export function legendPath(parent: string) {
  return '/v1/explorer/items?' + new URLSearchParams({parent, mode:'TREE', limit:'100', offset:'0'})
}

export function climbNotes(item: Item, siblings: Item[], child?: Item) {
  const notes = new Map<string, Note>()
  for (const note of item.savedClimbNotes ?? []) notes.set(note.id, note)
  if (child?.parentId === item.id) notes.set(child.id, child)
  for (const row of siblings) notes.set(row.id, row)
  // An explicit edit to clear a description must also clear the old text.
  notes.set(item.id, item)
  return notes
}
