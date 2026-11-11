import type {PoolClient} from 'pg';
import type {SourcePlace} from '../../../dist/source-place-tree.js';
import {sourceSubjectPlace,type SourceSubjectFact} from '../../../dist/source-subject.js';
import {PARENT_KINDS,PolygonSchema,type ClimbingKind,type Visibility} from '../../../dist/climbing/model.js';
import {RecordStateSchema,canonicalValue,contribute,newSourceRecord,type RecordState,type Contribution} from '../../../dist/climbing/record-state.js';
import {ReviewedFactRevisionV1Schema,type ReviewedFactsEnvelope} from '../../../dist/climbing/spatial-observations.js';
import {ClimbingStore,type CoreActor,type SourceContribution} from './store.js';
import {emptySourceFields,sourceRecordContribution,sourceRecordKind,sourceScalarFacts,type CurrentSourceFact} from './source-record.js';
import {canonicalHash} from './canonical-hash.js';
import {reusablePathSegments,sourceAccessContributions,type PlannedParkings} from './source-access.js';
import {ApproachClaimSchema,ServedByParkingClaimSchema,SourcePitchSequenceSchema,VariantOfClaimSchema,VARIANT_OF_FIELD} from '../../../dist/climbing/source-claims.js';
import type {ApproachCoordinate} from '../../../dist/climbing/approach-network.js';
import type {ImportApproachNetwork,ImportApproachRouter} from './approach-network-client.js';
import {resolveSourceParents,sourceEvidenceTree} from './source-integrity.js';
import {evaluateImportPolicy} from './import-policy.js';
import {OWNER_PLACED_PARKING_METRES,accessCompletionAnchors,completeSourceAccess,connectParkings} from './access-completion.js';
import {outlineAround} from '../../../dist/source-place-tree.js';

export type SourceHead=CurrentSourceFact&{sourceSystem:'CLIMBING_INGEST'|'ROCKDEV';sourceId:string};
type Group={producer:SourceHead['sourceSystem'];sourceId:string;subjectId:string;key:string;bare:string;rows:CurrentSourceFact[];visibility:Visibility};
const rank:Record<Visibility,number>={PUBLIC:0,MEMBERS:1,PRIVATE:2};
const prefix=(producer:SourceHead['sourceSystem'])=>producer==='ROCKDEV'?'rockdev':'climbing_ingest';
const identity=(value:string)=>{const h=canonicalHash(value);return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};
const treeFields=new Set(['name','source_name','source_label','subject_relation','spatial_observation']);
/** Claims the owner may hold back as private drafts: what a source import or the owner's own context states. Reviewed field work (Rockdev) is a person's. */
const CAPPED_KEYS=['climbing_ingest:','source_topology:','source_context:','source_access:'];
/** The producer's mark on an observation that only says which place a sector is in, not where in it. */
export const WHEREABOUTS_WARNING='whereabouts_only';
const scalarFacts=sourceScalarFacts;

/** One identity map for every audience. Topology is computed from authorized
 * inputs before deriving positions or outlines. A public container cannot gain
 * geometry from a members-only or private boulder. Existing aliases always win
 * over a new grouping suggestion; only an explicit core merge redirects them. */
export type SourceProjectionOptions={
  /** The current OSM approach network, prepared for `importedApproachLines(heads)`; imported lines route over it like drawn ones. */
  approachNetwork?:ImportApproachRouter|undefined};
/** The linked-map lines of every retained approach claim: what the approach network must be prepared for before planning. */
export function importedApproachLines(heads:readonly SourceHead[],states?:ReadonlyMap<string,RecordState>):ApproachCoordinate[][]{
  const lines:ApproachCoordinate[][]=[];
  for(const head of heads){if(head.fact.operation!=='upsert'||head.fact.field!=='approach_route')continue;
    const claim=ApproachClaimSchema.safeParse(head.fact.value);if(claim.success&&claim.data.line)lines.push(claim.data.line.coordinates);}
  // Stated access without geometry is completed over the network too: hold the shards around those sectors.
  if(states)lines.push(...accessCompletionAnchors(states));
  return lines;
}
export function planSourceProjection(heads:readonly SourceHead[],states:ReadonlyMap<string,RecordState>,retainedAliases:ReadonlyMap<string,string>,options:SourceProjectionOptions={}){
  const groups=new Map<string,Group>();
  for(const row of heads){
    const subject=row.fact.sourceSubjectId,bare=row.sourceId+':'+subject,key=prefix(row.sourceSystem)+':'+bare;
    let group=groups.get(key);
    if(!group){group={producer:row.sourceSystem,sourceId:row.sourceId,subjectId:subject,key,bare,rows:[],visibility:'PUBLIC'};groups.set(key,group);}
    group.rows.push(row);
    if(row.fact.operation==='upsert'&&rank[row.fact.visibility]>rank[group.visibility])group.visibility=row.fact.visibility;
  }
  for(const group of groups.values())group.rows.sort((a,b)=>a.sequence-b.sequence);
  const through=heads.reduce((maximum,h)=>Math.max(maximum,h.sequence),1),ids=new Map<string,string>(),aliases=new Map(retainedAliases);
  const known=(key:string)=>aliases.get(key)??(states.has(key)?key:undefined);
  for(const group of groups.values()){
    const existing=known(group.key)??(group.producer==='CLIMBING_INGEST'?known(group.bare):known(group.subjectId));
    if(existing)ids.set(group.key,existing);
  }
  const placesBySubject=new Map<Visibility,Map<string,SourcePlace>>();
  const resolvedBySubject=new Map<Visibility,Map<string,SourceSubjectFact[]>>();
  const chosenPlaces=new Map<string,{place:SourcePlace;visibility:Visibility}>();
  const autoNames=new Map<string,string>();
  for(const [alias,id] of aliases){const record=states.get(id)?.record;if(record?.generated)autoNames.set(alias.replace(/^climbing_ingest:/u,''),record.name);}
  for(const visibility of ['PUBLIC','MEMBERS','PRIVATE'] as const){
    const subjects=resolveSourceParents([...groups.values()].filter(g=>g.producer==='CLIMBING_INGEST'&&rank[g.visibility]<=rank[visibility]).flatMap(group=>{
      const facts=scalarFacts(group.rows).filter(f=>f.operation==='upsert'&&treeFields.has(f.field));
      // Low cliffs use the same grouping distance as boulders while retaining
      // their own kind on the permanent record.
      for(const fact of facts)fact.subjectKind=({crag:'sector',wall:'sector',low_cliff:'boulder'} as Record<string,string>)[fact.subjectKind]??fact.subjectKind;
      return facts.length?[{sourceId:group.sourceId,subjectId:group.subjectId,facts}]:[];
    }));
    resolvedBySubject.set(visibility,new Map(subjects.map(subject=>[subject.sourceId+':'+subject.subjectId,[...subject.facts]])));
    const tree=sourceEvidenceTree(subjects,autoNames),bySubject=new Map<string,SourcePlace>();
    for(const place of tree){
      if(!chosenPlaces.has(place.id))chosenPlaces.set(place.id,{place,visibility});
      for(const subject of place.subjects)bySubject.set(subject.sourceId+':'+subject.subjectId,place);
      const key='climbing_ingest:'+place.id;
      const id=known(key)??known(place.id)??place.subjects.map(s=>ids.get('climbing_ingest:'+s.sourceId+':'+s.subjectId)).find(Boolean)??identity('climbing-source:'+place.id);
      if(!ids.has(key))ids.set(key,id);
      for(const subject of place.subjects){const ref='climbing_ingest:'+subject.sourceId+':'+subject.subjectId;if(!ids.has(ref))ids.set(ref,id);}
    }
    placesBySubject.set(visibility,bySubject);
  }
  for(const group of groups.values())if(!ids.has(group.key))ids.set(group.key,
    group.producer==='ROCKDEV'&&/^[a-f0-9-]{36}$/u.test(group.subjectId)?group.subjectId:identity('climbing-source:'+group.key));
  const segments=reusablePathSegments(states),plannedParkings:PlannedParkings=new Map();
  const kindById=new Map([...states].map(([id,state])=>[id,state.record.kind]));
  const kinds=new Map<string,ClimbingKind>();
  for(const group of groups.values()){
    const resolved=sourceSubjectPlace(resolvedBySubject.get(group.visibility)?.get(group.bare)??scalarFacts(group.rows)),place=placesBySubject.get(group.visibility)?.get(group.bare);
    const stated=resolved.subjectKind??group.rows.at(-1)?.fact.subjectKind;
    // A source photo/topo is retained evidence about a place, not an extra
    // physical climbing identity. Its protected bytes retain their owner.
    if(!stated||['topo','photo','map','document'].includes(stated))continue;
    let kind:ClimbingKind;
    try{kind=sourceRecordKind(stated==='low_cliff'?stated:place?.kind??stated);}
    catch{continue;} // Other source subjects remain evidence, never invented climbing places.
    const id=ids.get(group.key)!;
    const retained=states.get(id);
    if(retained?.record.kind==='PROBLEM'&&['ROUTE','PITCH'].includes(kind)&&retained.corrections.kind!==kind)kind='PROBLEM';
    kinds.set(group.key,kind);
    // A subject the source has withdrawn entirely (a sector folded into its same-named area) keeps its
    // key for the withdrawal, but no longer says what the record it aliases to is.
    if(group.rows.some(row=>row.fact.operation==='upsert')||!kindById.has(id))kindById.set(id,states.get(id)?.corrections.kind??kind);
  }
  for(const {place} of chosenPlaces.values())if(place.auto)kindById.set(ids.get('climbing_ingest:'+place.id)!,sourceRecordKind(place.kind));
  const ref=(group:Group,subject:string)=>ids.get(prefix(group.producer)+':'+group.sourceId+':'+subject)??known(prefix(group.producer)+':'+group.sourceId+':'+subject)??
    (group.producer==='ROCKDEV'?known(subject):known(group.sourceId+':'+subject));
  const autoById=new Map([...chosenPlaces.values()].filter(({place})=>place.auto).map(({place})=>[ids.get('climbing_ingest:'+place.id)!,place]));
  const autoParent=(id:string)=>{const place=autoById.get(id);if(!place)return undefined;
    let parent=place.parentId;const seen=new Set<string>();
    while(parent&&!seen.has(parent)){seen.add(parent);const target=ids.get('climbing_ingest:'+parent);if(target&&target!==id)return target;parent=chosenPlaces.get(parent)?.place.parentId??null;}
    return null;};
  const groupById=new Map<string,Group>();for(const group of groups.values())if(kinds.has(group.key)&&!groupById.has(ids.get(group.key)!))groupById.set(ids.get(group.key)!,group);
  const statedParents=(group:Group)=>{
    const resolved=sourceSubjectPlace(resolvedBySubject.get(group.visibility)?.get(group.bare)??scalarFacts(group.rows)),place=placesBySubject.get(group.visibility)?.get(group.bare);
    return {stated:resolved.parentId?ref(group,resolved.parentId):undefined,generated:place?.parentId?ids.get('climbing_ingest:'+place.parentId):undefined,place};
  };
  const supports=(id:string,kind:ClimbingKind,parent:string|undefined)=>Boolean(parent&&parent!==id&&kindById.has(parent)&&PARENT_KINDS[kind].includes(kindById.get(parent)!));
  // Access records name the sector they serve and live beside it, under the sector's area or region.
  const statedSector=(id:string,parents:{stated:string|undefined;generated:string|undefined})=>[parents.stated,parents.generated].find(p=>p&&p!==id&&kindById.get(p)==='SECTOR')??null;
  const accessParents=new Map<string,string|null>();
  const accessParent=(sectorId:string):string|null=>{
    if(accessParents.has(sectorId))return accessParents.get(sectorId)!;
    accessParents.set(sectorId,null);
    const group=groupById.get(sectorId),state=states.get(sectorId);
    let parent=group?resolveParent(group):autoParent(sectorId)??state?.record.parentId??null;
    // Where the sector actually sits wins over where the source files it: a human
    // correction, then owner grouping when the source states no parent.
    if(state&&Object.hasOwn(state.corrections,'parentId'))parent=state.corrections.parentId??null;
    else if(state&&parent===null&&state.derivations?.parentId)parent=state.derivations.parentId;
    const result=parent&&kindById.has(parent)&&PARENT_KINDS.APPROACH.includes(kindById.get(parent)!)?parent:null;
    accessParents.set(sectorId,result);return result;
  };
  const resolveParent=(group:Group):string|null=>{
    const id=ids.get(group.key)!,kind=kinds.get(group.key)!,parents=statedParents(group);
    const retained=states.get(id);
    if(kind==='PROBLEM'&&retained?.record.kind==='PROBLEM'&&group.rows.some(r=>['route','pitch'].includes(r.fact.subjectKind)))return retained.record.parentId;
    if(supports(id,kind,parents.stated))return parents.stated!;
    if(supports(id,kind,parents.generated))return parents.generated!;
    if(kind==='PARKING'||kind==='APPROACH'){const sector=statedSector(id,parents);if(sector)return accessParent(sector);}
    return null;
  };
  // A parking a sector's access statement names by its source subject is that subject's one PARKING: the sector joins it.
  const parkingSubject=(group:Group,subjectId:string|undefined)=>{if(!subjectId)return undefined;
    const target=ref(group,subjectId);return target&&kindById.get(target)==='PARKING'?target:undefined;};
  const joinedParkings=new Map<string,Set<string>>();
  for(const group of groups.values()){
    if(kinds.get(group.key)!=='SECTOR')continue;
    for(const {fact} of group.rows){
      if(fact.operation!=='upsert'||!['served_by_parking','approach_route'].includes(fact.field))continue;
      const claim=fact.field==='served_by_parking'?ServedByParkingClaimSchema.safeParse(fact.value).data?.parking:ApproachClaimSchema.safeParse(fact.value).data?.parking;
      const target=parkingSubject(group,claim?.sourceSubjectId??undefined);
      if(target)joinedParkings.set(target,new Set([...joinedParkings.get(target)??[],ids.get(group.key)!]));
    }
  }
  // Where a problem's record sits after people's corrections: a variant is kept only on its main problem's boulder.
  const effectiveParent=(id:string,planned:string|null|undefined)=>{const state=states.get(id);
    return state&&Object.hasOwn(state.corrections,'parentId')?state.corrections.parentId??null:planned??null;};
  const variantOf=(group:Group,id:string,parentId:string|null)=>{
    const row=group.rows.filter(r=>r.fact.operation==='upsert'&&r.fact.field===VARIANT_OF_FIELD).sort((a,b)=>a.sequence-b.sequence).at(-1);
    const claim=row?VariantOfClaimSchema.safeParse(row.fact.value).data:undefined;if(!claim)return null;
    const main=ref(group,claim.mainSourceSubjectId);if(!main||main===id||kindById.get(main)!=='PROBLEM')return null;
    const mainGroup=groupById.get(main);
    if(mainGroup?.rows.some(r=>r.fact.operation==='upsert'&&r.fact.field===VARIANT_OF_FIELD))return null; // no chains
    const mainParent=effectiveParent(main,mainGroup?resolveParent(mainGroup):states.get(main)?.record.parentId);
    return mainParent&&mainParent===effectiveParent(id,parentId)?main:null;
  };
  const outputs=new Map<string,SourceContribution>(),generatedKeys=new Set<string>();
  type Queued={target:string;claim:Contribution;additional:string[]};
  // Claims are queued until the whole plan is known: the import policy judges each
  // record by what the complete graph will hold, then every claim is committed in order.
  const queue:Queued[]=[];let committing=false;
  const put=(target:string,claim:Contribution,additional:string[])=>{
    if(committing)commit({target,claim,additional});else queue.push({target,claim,additional});
  };
  const commit=({target,claim,additional}:Queued)=>{
    // A record id that became an alias of another record contributes to that record,
    // as the store will apply it, so its revision is computed against the right state.
    const id=aliases.get(target)??target;
    const previous=states.get(id)?.contributions.find(c=>c.key===claim.key);
    const value={...claim,revision:previous?.revision??claim.revision};
    const outputKey=id+'\0'+claim.key;outputs.delete(outputKey);
    if(previous&&canonicalValue(previous)===canonicalValue(value))return;
    claim.revision=Math.max(through,claim.revision,(previous?.revision??0)+1);
    outputs.set(outputKey,{id,contribution:claim,aliases:additional.filter(alias=>!known(alias)||known(alias)===id)});
  };
  // Sectors another source has already placed by their boulders, found once rather than per subject.
  const fixedSectors=new Set([...states.values()].filter(({record:r})=>r.parentId&&r.stage!=='ARCHIVED'&&['BOULDER','LOW_CLIFF'].includes(r.kind)&&
    r.spatial.point&&['PRECISE','APPROXIMATE'].includes(r.spatial.precision)).map(({record:r})=>r.parentId!));
  for(const group of groups.values()){
    const id=ids.get(group.key)!,kind=kinds.get(group.key);if(!kind)continue;
    const parents=statedParents(group),place=parents.place;
    let parentId=resolveParent(group);
    if(!parentId&&['BOULDER','LOW_CLIFF','CLIFF','ROUTE'].includes(kind)&&group.rows.some(row=>row.fact.operation==='upsert')){
      const previous=states.get(id)?.record.parentId;
      if(supports(id,kind,previous??undefined)){
        parentId=previous!;
        let context:string|null=parentId;const seen=new Set<string>();while(context&&!seen.has(context)){seen.add(context);const state=states.get(context);for(const claim of state?.contributions??[])if(claim.key.startsWith('source_context:'))generatedKeys.add(claim.key);context=state?.record.parentId??null;}
      }
      else{
        // An unlocated lead can exist without a named source place. Its private
        // generated container is organizational context, never evidence of an
        // established sector or of boulders at an invented coordinate.
        const alias='source_context:'+prefix(group.producer)+':'+group.sourceId+':unplaced-source-leads',key=alias;
        parentId=known(alias)??identity(key);generatedKeys.add(key);
        const regionKey=key+':region',areaKey=key+':area',regionId=known(regionKey)??identity(regionKey),areaId=known(areaKey)??identity(areaKey);
        for(const [contextKey,contextId,contextKind,contextParent] of [[regionKey,regionId,'REGION',null],[areaKey,areaId,'AREA',regionId]] as const){
          generatedKeys.add(contextKey);const context=emptySourceFields(contextKind,'Unlocated source context');context.generated=true;context.parentId=contextParent;
          if(!outputs.has(contextId+'\0'+contextKey))put(contextId,{key:contextKey,revision:through,withdrawn:false,fields:context,claimIds:[]},[contextKey]);
        }
        const fields=emptySourceFields('SECTOR','Unlocated source leads');fields.generated=true;fields.parentId=areaId;
        if(!outputs.has(parentId+'\0'+key))put(parentId,{key,revision:through,withdrawn:false,fields,claimIds:[]},[alias]);
      }
    }
    // A pitch without a stated owning route stays source evidence, not a fabricated climb.
    if(kind==='PITCH'&&!parentId)continue;
    const established=Boolean(place)||group.producer==='ROCKDEV';
    const contribution=sourceRecordContribution({key:group.key,sourceId:group.sourceId,subjectId:group.subjectId,kind,parentId,rows:group.rows,
      established,...(place?{display:{point:place.position,footprint:PolygonSchema.nullable().parse(place.footprint),sketch:place.sketch}}:{})});
    if(kind==='ROUTE'&&contribution.fields.route){
      const sequence=group.rows.filter(r=>r.fact.operation==='upsert'&&r.fact.field==='pitch_sequence').at(-1);
      if(!sequence){
        const count=group.rows.filter(r=>r.fact.operation==='upsert'&&r.fact.field==='pitch_count').at(-1)?.fact.value;
        const number=typeof count==='string'&&/^\d{1,3}$/u.test(count.trim())?Number(count):null;
        const pitches=[...groups.values()].filter(g=>kinds.get(g.key)==='PITCH'&&resolveParent(g)===id).flatMap(g=>{
          const value=g.rows.filter(r=>r.fact.operation==='upsert'&&r.fact.field==='pitch_order').at(-1)?.fact.value;
          return typeof value==='string'&&/^\d{1,3}$/u.test(value.trim())?[{id:ids.get(g.key)!,order:Number(value)}]:[];
        }).sort((a,b)=>a.order-b.order);
        const contiguous=pitches.length>0&&pitches.every((p,i)=>p.order===i+1);
        if(number&&number<=100)contribution.fields.route.statedPitchCount=number;
        if(contiguous&&pitches.length<=100){contribution.fields.route.pitchIds=pitches.map(p=>p.id);contribution.fields.route.pitchSequenceComplete=number===pitches.length;}
      }
      if(sequence){const claim=SourcePitchSequenceSchema.parse(sequence.fact.value),pitches=claim.pitchSourceSubjectIds.map(p=>ref(group,p));
        const valid=pitches.every((p):p is string=>Boolean(p)&&kindById.get(p!)==='PITCH'&&
          (groupById.get(p!)?resolveParent(groupById.get(p!)!):states.get(p!)?.record.parentId)===id);
        contribution.fields.route={...contribution.fields.route,pitchIds:valid?pitches:[],
          pitchSequenceComplete:valid&&claim.sequenceComplete,statedPitchCount:claim.statedPitchCount};}
    }
    if(kind==='PARKING'){
      contribution.fields.spatial.footprint=null;
      const sector=statedSector(id,parents);
      contribution.fields.sectorIds=[...new Set([...(sector?[sector]:[]),...group.rows.filter(row=>row.fact.operation==='upsert'&&row.fact.field==='access_context')
        .map(row=>ref(group,(row.fact.value as {placeSourceId:string}).placeSourceId)).filter((id):id is string=>Boolean(id)&&kindById.get(id!)==='SECTOR')])].sort();
    }
    if(kind==='PARKING'&&joinedParkings.has(id))
      contribution.fields.sectorIds=[...new Set([...contribution.fields.sectorIds,...joinedParkings.get(id)!])].sort();
    if(kind==='PROBLEM'){const main=variantOf(group,id,parentId);if(main)contribution.fields.variantOfId=main;}
    if(kind==='APPROACH')contribution.fields.sectorId=statedSector(id,parents);
    // A sector whose boulders the sketch only arranges around a rough anchor still has whereabouts: the sector itself
    // is drawn there as a sketch placement the size of the doubt, its boulders inside, and nothing of it is a position.
    const whereabouts=kind==='SECTOR'?group.rows.filter(row=>row.fact.operation==='upsert'&&row.fact.field==='spatial_observation'&&
      ((row.fact.value as {normalization?:{warnings?:string[]}})?.normalization?.warnings??[]).includes(WHEREABOUTS_WARNING)).sort((a,b)=>b.sequence-a.sequence)[0]:undefined;
    const where=whereabouts?(whereabouts.fact.value as {normalized?:{geometry?:{type:string;coordinates:[number,number]}};positionalUncertainty?:{horizontalMetres?:number}}):undefined;
    // A sector another source has already placed by its boulders needs no whereabouts.
    const fixedAlready=fixedSectors.has(id);
    if(whereabouts&&!fixedAlready&&!contribution.fields.spatial.point&&where?.normalized?.geometry?.type==='Point'&&typeof where.positionalUncertainty?.horizontalMetres==='number'){
      const radius=where.positionalUncertainty.horizontalMetres;
      contribution.fields.spatial={point:{type:'Point',coordinates:where.normalized.geometry.coordinates},footprint:PolygonSchema.nullable().parse(outlineAround([where.normalized.geometry.coordinates],radius)),
        horizontalUncertaintyMetres:radius,precision:'SKETCH',evidenceIds:[...new Set([...contribution.fields.spatial.evidenceIds,whereabouts.fact.revisionId])].sort()};
    }
    put(id,contribution,[group.key,...(group.producer==='CLIMBING_INGEST'?[group.bare]:[])]);
    if(kind==='SECTOR')for(const access of sourceAccessContributions({key:group.key,sourceId:group.sourceId,subjectId:group.subjectId,
      sectorId:id,parentId:accessParent(id),visibility:group.visibility,rows:group.rows,identity:key=>known(key)??identity(key),segments,
      subjectParking:subject=>parkingSubject(group,subject),
      parkings:plannedParkings,known,...(options.approachNetwork?{network:options.approachNetwork}:{})})){
      generatedKeys.add(access.contribution.key);put(access.id,access.contribution,access.aliases);
    }
  }
  for(const {place,visibility} of chosenPlaces.values()){
    if(!place.auto)continue;
    const id=ids.get('climbing_ingest:'+place.id)!,kind=sourceRecordKind(place.kind),key='source_topology:'+place.id;
    generatedKeys.add(key);
    const fields=emptySourceFields(kind,place.name);fields.generated=true;fields.stage='DEVELOPMENT_ADVANCED';fields.visibility=visibility;
    let parent=place.parentId;const seen=new Set<string>();
    while(parent){
      if(seen.has(parent))throw Error('Source container cycle');seen.add(parent);
      const target=ids.get('climbing_ingest:'+parent);
      if(target&&target!==id){fields.parentId=target;break;}
      parent=chosenPlaces.get(parent)?.place.parentId??null;
    }
    fields.spatial={point:place.position,footprint:PolygonSchema.nullable().parse(place.footprint),horizontalUncertaintyMetres:null,
      precision:place.position?'APPROXIMATE':'UNKNOWN',evidenceIds:[]};
    put(id,{key,revision:through,withdrawn:false,fields,claimIds:[]},[place.id,'climbing_ingest:'+place.id]);
  }
  const previewOf=()=>{
    const preview=new Map(states);
    for(const {target,claim} of queue){
      const id=aliases.get(target)??target,before=preview.get(id);
      const value={...claim,revision:Math.max(through,claim.revision,(before?.contributions.find(c=>c.key===claim.key)?.revision??0)+1)};
      if(before)preview.set(id,contribute(before,value));else if(!value.withdrawn)preview.set(id,newSourceRecord(id,value));
    }
    return preview;
  };
  // Access a source states but does not place is completed over the mapped way network: a named
  // parking goes on the nearest drivable road to its sector, a described approach is walked from
  // that parking to the sector's border. Nothing is made for a sector whose source states no access.
  if(options.approachNetwork){
    const completion=completeSourceAccess({claims:queue,preview:previewOf(),network:options.approachNetwork,resolve:target=>aliases.get(target)??target,identity:key=>known(key)??identity(key)});
    for(const item of queue){
      const id=aliases.get(item.target)??item.target;
      const parking=completion.parkings.get(id);
      if(parking&&item.claim.fields.kind==='PARKING'&&!item.claim.withdrawn&&!item.claim.fields.spatial.point)
        item.claim={...item.claim,fields:{...item.claim.fields,generated:true,spatial:{...item.claim.fields.spatial,point:{type:'Point',coordinates:parking.point},
          precision:'APPROXIMATE',horizontalUncertaintyMetres:OWNER_PLACED_PARKING_METRES,evidenceIds:[]}}};
      const walked=completion.approaches.get(id);
      if(walked&&item.claim.fields.kind==='APPROACH'&&!item.claim.withdrawn&&!item.claim.fields.segmentIds.length)
        item.claim={...item.claim,fields:{...item.claim.fields,segmentIds:walked.segmentIds}};
    }
    for(const segment of completion.segments){generatedKeys.add(segment.key);put(segment.id,segment.contribution,segment.aliases);}
  }
  // An imported approach that does not start at its parking pin is joined to it by a parking connection.
  {
    const received=new Map(heads.map(head=>[head.fact.revisionId,head.receivedAt]));
    const connected=connectParkings({claims:queue,preview:previewOf(),...(options.approachNetwork?{network:options.approachNetwork}:{}),resolve:target=>aliases.get(target)??target,identity:key=>known(key)??identity(key),
      recordedAt:claimIds=>new Date(claimIds.map(id=>received.get(id)).filter((at):at is string=>Boolean(at)).sort()[0]??0).toISOString()});
    for(const item of queue){
      const joined=connected.approaches.get(aliases.get(item.target)??item.target);
      if(joined&&item.claim.fields.kind==='APPROACH'&&!item.claim.withdrawn)item.claim={...item.claim,fields:{...item.claim.fields,segmentIds:joined.segmentIds}};
    }
    for(const segment of connected.segments){generatedKeys.add(segment.key);put(segment.id,segment.contribution,segment.aliases);}
  }
  for(const [id,state] of states)for(const contribution of state.contributions)
    if(['source_topology:','source_context:','source_access:','source_whereabouts:'].some(prefix=>contribution.key.startsWith(prefix))&&!contribution.withdrawn&&!generatedKeys.has(contribution.key))
      put(id,{...contribution,withdrawn:true,revision:through},[]);
  // What falls short of a complete import stays a private draft. The policy reads the
  // planned graph; a person's visibility correction on the record still wins over the cap.
  const policy=evaluateImportPolicy(previewOf());
  for(const item of queue){
    const id=aliases.get(item.target)??item.target;
    // A whereabouts search area is as private as the sector it stands for.
    const held=policy.held.has(id)||item.claim.key.startsWith('source_whereabouts:')&&Boolean(item.claim.fields.parentId&&policy.held.has(aliases.get(item.claim.fields.parentId)??item.claim.fields.parentId));
    if(!held||!CAPPED_KEYS.some(prefix=>item.claim.key.startsWith(prefix))||item.claim.withdrawn||item.claim.fields.visibility==='PRIVATE')continue;
    item.claim={...item.claim,fields:{...item.claim.fields,visibility:'PRIVATE'}};
  }
  committing=true;
  for(const item of queue)commit(item);
  const next=new Map(states);
  for(const output of outputs.values()){
    const before=next.get(output.id);
    next.set(output.id,before?contribute(before,output.contribution):newSourceRecord(output.id,output.contribution));
  }
  // Independent work remains reachable when its source-only ancestry loses its
  // evidence. Retain that ancestry as private, unlocated organizational context;
  // do not retain withdrawn positions or invent established development.
  for(const state of next.values())if(state.record.stage!=='ARCHIVED'&&(state.createdByHuman||Object.keys(state.corrections).length)){
    const seen=new Set<string>();let parent=state.record.parentId;
    while(parent&&!seen.has(parent)){
      seen.add(parent);const ancestor=next.get(parent),before=states.get(parent);if(!ancestor)break;
      if(ancestor.record.stage==='ARCHIVED'&&before?.record.stage!=='ARCHIVED'&&!Object.hasOwn(ancestor.corrections,'stage')){
        const fields=emptySourceFields(ancestor.record.kind,ancestor.record.name);fields.generated=ancestor.record.generated;fields.parentId=ancestor.record.parentId;
        const claim={key:'source_context:retained:'+parent,revision:through,withdrawn:false,fields,claimIds:[]};
        put(parent,claim,[]);
      }
      parent=ancestor.record.parentId;
    }
  }
  return [...outputs.values()].sort((a,b)=>a.id.localeCompare(b.id)||a.contribution.key.localeCompare(b.contribution.key));
}

export class SourceProjector{
  /** Without an approach network, imported lines only reuse authored trails; the owner reports that once at startup. */
  constructor(private readonly store:ClimbingStore,private readonly approachNetwork?:ImportApproachNetwork){}
  async project(client:PoolClient,input:{payload:ReviewedFactsEnvelope;subjects:string[];actor:CoreActor}){
    const rows=(await client.query('SELECT source_system,source_id,sequence,received_at,fact FROM climbing.current_source_facts ORDER BY sequence LIMIT 100001')).rows;
    if(rows.length>100000)throw Error('Source projection exceeds its fact bound');
    const recordRows=(await client.query('SELECT state FROM climbing.records LIMIT 50001')).rows;
    if(recordRows.length>50000)throw Error('Source projection exceeds its record bound');
    const aliasRows=(await client.query('SELECT alias,record_id FROM climbing.aliases LIMIT 250001')).rows;
    if(aliasRows.length>250000)throw Error('Source projection exceeds its alias bound');
    const states=new Map(recordRows.map(row=>{const state=RecordStateSchema.parse(row.state);return [state.record.id,state];}));
    const heads=rows.map(row=>({sourceSystem:row.source_system as SourceHead['sourceSystem'],sourceId:row.source_id as string,
      sequence:Number(row.sequence),receivedAt:new Date(row.received_at).toISOString(),fact:ReviewedFactRevisionV1Schema.parse(row.fact)}));
    const aliases=new Map<string,string>(aliasRows.map(row=>[row.alias,row.record_id]));
    // Network shards are fetched (and cached per process) before the plan, which stays synchronous.
    const approachNetwork=this.approachNetwork?await this.approachNetwork.forLines(importedApproachLines(heads,states)):undefined;
    await this.store.projectSources(client,input.actor,input.payload.idempotencyKey,planSourceProjection(heads,states,aliases,{approachNetwork}));
  }
}
