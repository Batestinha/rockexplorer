/** Access belongs to sectors opened by the shared hierarchy. Adapters supply
 * stable owner identities; proximity and publication roots cannot establish ownership. */
export type AccessSelection={id:string;kind:string}|null|undefined;
export function accessSectorId(selection:AccessSelection):string|undefined {
  return selection?.kind==='SECTOR'?selection.id:undefined;
}
export function sectorAccess<T extends {ownerSectorIds:readonly string[]},U extends {ownerSectorIds:readonly string[]}>(
  data:{parkings:readonly T[];lines:readonly U[]},selection:AccessSelection,openSectorIds:readonly string[]=[],openParkingPlaceIds:readonly string[]=openSectorIds,
):{parkings:T[];lines:U[]} {
  const id=accessSectorId(selection),opened=new Set([...openSectorIds,...(id?[id]:[])]);
  const parkingOpened=new Set([...openParkingPlaceIds,...(selection&&['REGION','AREA','SECTOR'].includes(selection.kind)?[selection.id]:[])]);
  return {parkings:data.parkings.filter(p=>p.ownerSectorIds.some(owner=>parkingOpened.has(owner))),
    lines:data.lines.filter(p=>p.ownerSectorIds.some(owner=>opened.has(owner)))};
}
