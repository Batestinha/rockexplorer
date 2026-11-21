import type {RecordState} from '../../../dist/climbing/record-state.js';
import {placeNameKey,placeholderPlaceName} from './duplicate-containers.js';

/** Archived twins (e7 2026-11-21, Cabo's Placa Deitada): an ARCHIVED place still holding a source's subject aliases beside a
 * LIVE place of the same kind, name (placeNameKey) and parent that holds the same source. A re-assembly of that legacy
 * subject would bring the archived one back as a duplicate (2.8.4 refuses that delivery), so the pass merges each archived
 * twin INTO its live twin with the owner's identity merge: its aliases, contributions and references move to the live
 * record, the archived one stays archived and the merge is recorded (identity_merges, reversible).
 * Left for a person: rock placeholders ("Unnamed boulder"), parkings (an archived parking keeps no position to compare),
 * a twin with person work (created by a person, with any correction, or with people's photos), and any archived place
 * with more than one live twin. */
const KINDS=new Set(['REGION','AREA','SECTOR','CLIFF','BOULDER']);
const SOURCE_KEY=/^(?:rocksuite|climbing_ingest|source_context:climbing_ingest|source_topology:climbing_ingest|source_access:climbing_ingest|source_whereabouts:climbing_ingest|source_context|source_topology|source_whereabouts):([0-9a-f-]{36}):/u;
export type ArchivedTwin={sourceId:string;targetId:string;kind:string;name:string;targetName:string;parentId:string|null;
  source:string;aliases:number;targetLiveChildren:number};
export type ArchivedTwinPlan={pairs:ArchivedTwin[];excluded:{placeholder:number;personWork:number;ambiguous:number}};
/** The sources an archived record's contributions name (withdrawn or not). */
export function contributedSources(state:RecordState):string[]{
  return [...new Set(state.contributions.flatMap(c=>{const m=SOURCE_KEY.exec(c.key);return m?[m[1]!]:c.fields.sources.map(s=>s.sourceId);}))].sort();
}
export function planArchivedTwins(states:ReadonlyMap<string,RecordState>,aliases:ReadonlyMap<string,string>):ArchivedTwinPlan{
  const excluded={placeholder:0,personWork:0,ambiguous:0},pairs:ArchivedTwin[]=[];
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
    // So are photos people took on the archived twin (Rockdev providerMedia, BLOCO 4/6 2026-11-21): a merge would add them
    // to the live twin, a visible change a person decides.
    if(state.createdByHuman||Object.keys(state.corrections).length||state.providerMedia?.length||state.suppressedMediaIds?.length){excluded.personWork++;continue;}
    if(twins.length>1){excluded.ambiguous++;continue;}
    const target=twins[0]!.record;
    pairs.push({sourceId:id,targetId:target.id,kind:r.kind,name:r.name,targetName:target.name,parentId:r.parentId??null,
      source:sources.find(s=>target.sources.some(t=>t.sourceId===s))!,aliases:aliasCount.get(id)??0,targetLiveChildren:children.get(target.id)??0});
  }
  pairs.sort((a,b)=>a.kind.localeCompare(b.kind)||a.name.localeCompare(b.name)||a.sourceId.localeCompare(b.sourceId));
  return {pairs,excluded};
}
