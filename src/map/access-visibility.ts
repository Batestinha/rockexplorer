/** Access belongs to sectors opened by the shared hierarchy. Adapters supply
 * stable owner identities; proximity and publication roots cannot establish ownership. */
export type AccessSelection={id:string;kind:string}|null|undefined;
export function accessSectorId(selection:AccessSelection):string|undefined {
  return selection?.kind==='SECTOR'?selection.id:undefined;
}
/** A selected parking shows the walks that start there, and a selected walk shows itself and its parking: where a climber
 * parks decides the walks open to them, so the sector's other walks step back. */
export function sectorAccess<T extends {id?:string|undefined;ownerSectorIds:readonly string[]},U extends {id?:string|undefined;parkingId?:string|undefined;ownerSectorIds:readonly string[]}>(
  data:{parkings:readonly T[];lines:readonly U[]},selection:AccessSelection,openSectorIds:readonly string[]=[],openParkingPlaceIds:readonly string[]=openSectorIds,
):{parkings:T[];lines:U[]} {
  const id=accessSectorId(selection),opened=new Set([...openSectorIds,...(id?[id]:[])]);
  const parkingOpened=new Set([...openParkingPlaceIds,...(selection&&['REGION','AREA','SECTOR'].includes(selection.kind)?[selection.id]:[])]);
  if(selection?.kind==='PARKING'||selection?.kind==='APPROACH'){
    const walk=selection.kind==='APPROACH'?data.lines.find(line=>line.id===selection.id):undefined;
    const parkingId=selection.kind==='PARKING'?selection.id:walk?.parkingId;
    return {parkings:data.parkings.filter(p=>parkingId!==undefined&&p.id===parkingId||p.ownerSectorIds.some(owner=>parkingOpened.has(owner))),
      lines:selection.kind==='PARKING'?data.lines.filter(line=>line.parkingId===selection.id):walk?[walk]:[]};
  }
  // A standalone facility is visible even if the area has no usable
  // outline. It opens no sector and can never add a line to the selection.
  return {parkings:data.parkings.filter(p=>p.ownerSectorIds.some(owner=>parkingOpened.has(owner))||
    ('properties' in p&&typeof p.properties==='object'&&p.properties!==null&&
      'arrivalEvidence' in p.properties&&p.properties.arrivalEvidence===true)),
    lines:data.lines.filter(p=>p.ownerSectorIds.some(owner=>opened.has(owner)))};
}
