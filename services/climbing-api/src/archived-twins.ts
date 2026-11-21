import type {RecordState} from '../../../dist/climbing/record-state.js';
import {placeNameKey,placeholderPlaceName} from './duplicate-containers.js';

/** Archived twins (e7 2026-11-21, Cabo's Placa Deitada): an ARCHIVED place still holding a source's subject aliases beside a
 * LIVE place of the same kind, name (placeNameKey) and parent that holds the same source. A re-assembly of that legacy
 * subject would bring the archived one back as a duplicate (2.8.4 refuses that delivery), so the pass merges each archived
 * twin INTO its live twin with the owner's identity merge: its aliases, contributions and references move to the live
 * record, the archived one stays archived and the merge is recorded (identity_merges, reversible).
 * Left for a person: rock placeholders ("Unnamed boulder"), parkings (an archived parking keeps no position to compare),
 * a twin created by a person or with any correction, rocks farther apart than ROCK_TWIN_METRES, and any archived place
 * with more than one live twin.
 * People's photos on an archived twin (Rockdev providerMedia, BLOCO 4/6, invisible since it was archived) move to the live
 * twin (e7 2026-11-21, in the user's stead): only when the two are the same rock (within PHOTO_TWIN_METRES when both
 * positions are known) and neither has a person's correction. The rehearsal then proves the live twin gains only those
 * photos (archivedTwins in store.ts). */
export const ROCK_TWIN_METRES=50,PHOTO_TWIN_METRES=10;
const KINDS=new Set(['REGION','AREA','SECTOR','CLIFF','BOULDER']);
const SOURCE_KEY=/^(?:rocksuite|climbing_ingest|source_context:climbing_ingest|source_topology:climbing_ingest|source_access:climbing_ingest|source_whereabouts:climbing_ingest|source_context|source_topology|source_whereabouts):([0-9a-f-]{36}):/u;
export type ArchivedTwin={sourceId:string;targetId:string;kind:string;name:string;targetName:string;parentId:string|null;
  source:string;aliases:number;targetLiveChildren:number;photos:number;metres:number|null};
export type ArchivedTwinPlan={pairs:ArchivedTwin[];excluded:{placeholder:number;personWork:number;ambiguous:number;apart:number}};
type Coordinate=readonly [number,number,...number[]];
const metresBetween=(a:Coordinate,b:Coordinate)=>{const k=Math.PI/180,x=(b[0]-a[0])*k*Math.cos((a[1]+b[1])/2*k),y=(b[1]-a[1])*k;return Math.hypot(x,y)*6371008.8;};
/** Where an archived record last was: archiving clears its position, its newest contribution keeps the stated one. */
export function lastStatedPoint(state:RecordState):Coordinate|undefined{
  return state.record.spatial.point?.coordinates??[...state.contributions].sort((a,b)=>b.revision-a.revision)
    .find(c=>c.fields.spatial?.point)?.fields.spatial.point?.coordinates;
}
const photosOf=(state:RecordState)=>new Set((state.providerMedia??[]).flatMap(snapshot=>snapshot.media.filter(m=>m.kind==='PHOTO').map(m=>m.id))).size;
/** The sources an archived record's contributions name (withdrawn or not). */
export function contributedSources(state:RecordState):string[]{
  return [...new Set(state.contributions.flatMap(c=>{const m=SOURCE_KEY.exec(c.key);return m?[m[1]!]:c.fields.sources.map(s=>s.sourceId);}))].sort();
}
export function planArchivedTwins(states:ReadonlyMap<string,RecordState>,aliases:ReadonlyMap<string,string>):ArchivedTwinPlan{
  const excluded={placeholder:0,personWork:0,ambiguous:0,apart:0},pairs:ArchivedTwin[]=[];
  const live=new Map<string,RecordState[]>();
  for(const state of states.values()){const r=state.record;if(r.stage==='ARCHIVED'||!KINDS.has(r.kind))continue;
    const key=`${r.kind}\0${r.parentId??''}\0${placeNameKey(r.name)}`;live.set(key,[...live.get(key)??[],state]);}
  const children=new Map<string,number>();
  for(const state of states.values())if(state.record.stage!=='ARCHIVED'&&state.record.parentId)children.set(state.record.parentId,(children.get(state.record.parentId)??0)+1);
  const aliasCount=new Map<string,number>();for(const id of aliases.values())aliasCount.set(id,(aliasCount.get(id)??0)+1);
  for(const [id,state] of states){
    const r=state.record;if(r.stage!=='ARCHIVED'||!KINDS.has(r.kind))continue;
    const name=placeNameKey(r.name);if(!name)continue;
    const sources=contributedSources(state);if(!sources.length)continue;
    const twins=(live.get(`${r.kind}\0${r.parentId??''}\0${name}`)??[]).filter(t=>t.record.sources.some(s=>sources.includes(s.sourceId)));
    if(!twins.length)continue;
    if((r.kind==='CLIFF'||r.kind==='BOULDER')&&placeholderPlaceName(name)){excluded.placeholder++;continue;}
    // Any correction is person work, and a merge carries corrections to the target (a stage correction would archive it).
    if(state.createdByHuman||Object.keys(state.corrections).length||state.suppressedMediaIds?.length){excluded.personWork++;continue;}
    if(twins.length>1){excluded.ambiguous++;continue;}
    const twin=twins[0]!,target=twin.record,photos=photosOf(state);
    // People's photos move only between the same rock, and only when no person corrected the live twin either.
    if(photos&&(twin.createdByHuman||Object.keys(twin.corrections).length)){excluded.personWork++;continue;}
    const a=lastStatedPoint(state),b=target.spatial.point?.coordinates,metres=a&&b?Math.round(metresBetween(a,b)*10)/10:null;
    const bound=photos?PHOTO_TWIN_METRES:(r.kind==='CLIFF'||r.kind==='BOULDER')?ROCK_TWIN_METRES:Infinity;
    if(metres!==null&&metres>bound){excluded.apart++;continue;}
    pairs.push({sourceId:id,targetId:target.id,kind:r.kind,name:r.name,targetName:target.name,parentId:r.parentId??null,
      source:sources.find(s=>target.sources.some(t=>t.sourceId===s))!,aliases:aliasCount.get(id)??0,targetLiveChildren:children.get(target.id)??0,
      photos,metres});
  }
  pairs.sort((a,b)=>a.kind.localeCompare(b.kind)||a.name.localeCompare(b.name)||a.sourceId.localeCompare(b.sourceId));
  return {pairs,excluded};
}
