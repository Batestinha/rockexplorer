/** User rule 2026-11-20: "only bouldering problems get a physical boulder. trad and sport always are on cliffs". Deliveries
 * check it per climb (climb_rock_kind_mismatch); this checks every other write path (editor commands, merges, reparenting):
 * a write may not PUT a route or pitch on a boulder, nor turn a rock holding routes into a boulder. Records already in that
 * state before the rule (3 misread rocks, 2026-11-20) can still be edited until their rock is corrected to a cliff. */
type Rec={id:string;kind:string;parentId:string|null;stage:string};
const ROPED=['ROUTE','PITCH'];
export function routeOnBoulderWrite(current:ReadonlyMap<string,{record:Rec}>,changed:ReadonlyMap<string,{record:Rec}>):string|undefined{
  const proposed=(id:string)=>changed.get(id)?.record??current.get(id)?.record;
  for(const {record} of changed.values()){
    if(record.stage==='ARCHIVED')continue;
    const before=current.get(record.id)?.record;
    if(ROPED.includes(record.kind)&&record.parentId&&proposed(record.parentId)?.kind==='BOULDER'){
      const parentBefore=current.get(record.parentId)?.record;
      if(!before||before.parentId!==record.parentId||before.kind!==record.kind||parentBefore?.kind!=='BOULDER')return record.id;
    }
    if(record.kind==='BOULDER'&&before&&before.kind!=='BOULDER'){
      for(const other of [...current.values(),...changed.values()].map(s=>s.record))
        if(ROPED.includes(other.kind)&&other.stage!=='ARCHIVED'&&(changed.get(other.id)?.record??other).parentId===record.id)return record.id;
    }
  }
  return undefined;
}
