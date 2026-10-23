/** Access belongs to an opened sector, never to the viewport or a zoom level.
 * Adapters supply stable owner identities; geography and shared publication roots
 * cannot establish ownership. This matches Rockdev's eebd40c sector selection. */
export type AccessSelection={id:string;kind:string}|null|undefined;
export function accessSectorId(selection:AccessSelection):string|undefined {
  return selection?.kind==='SECTOR'?selection.id:undefined;
}
export function sectorAccess<T extends {ownerSectorIds:readonly string[]},U extends {ownerSectorIds:readonly string[]}>(
  data:{parkings:readonly T[];lines:readonly U[]},selection:AccessSelection,
):{parkings:T[];lines:U[]} {
  const id=accessSectorId(selection);
  return {parkings:id?data.parkings.filter(p=>p.ownerSectorIds.includes(id)):[],
    lines:id?data.lines.filter(p=>p.ownerSectorIds.includes(id)):[]};
}
