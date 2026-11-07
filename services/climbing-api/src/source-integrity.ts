import {sourcePlaceTree,type SourceSubjectFacts} from '../../../dist/source-place-tree.js';
import {sourceSubjectPlace,type SourceSubjectFact} from '../../../dist/source-subject.js';
import type {CurrentSourceFact} from './source-record.js';

/** These retired producer rules scattered unknown rocks and then published the
 * nearest sector as evidence. Keep the signed history, but do not use those
 * automatic guesses to establish a location or a relationship. */
export function unsupportedSourceGuess({fact}:CurrentSourceFact):boolean{
  if(fact.approval.kind!=='system_derivation')return false;
  if(fact.derivation.recipe.split('/')[0]!=='source-sketch-georeference-v1'||fact.field!=='spatial_observation')return false;
  const operation=(fact.value as {normalization?:{operation?:string}}|null)?.normalization?.operation??'';
  return ['its own place','its place within the sector is not known','the boulders the guide locates beside it',
    'the map the guide links to, which places others in this sector'].some(text=>operation.includes(text));
}

/** Choose a more specific asserted parent only when all other candidates are
 * its ancestors. Page order, delivery order and geographic proximity convey no
 * relationship authority. Conflicting branches remain unresolved. */
export function resolveSourceParents(subjects:readonly SourceSubjectFacts[]):SourceSubjectFacts[]{
  const edges=new Map<string,Set<string>>(),key=(source:string,subject:string)=>source+':'+subject;
  for(const subject of subjects){
    const active=subject.facts.filter(f=>f.operation==='upsert');
    const explicit=active.filter(f=>f.field==='subject_relation'&&(f.value as {relation?:string})?.relation==='parent')
      .map(f=>(f.value as {targetSourceSubjectId:string}).targetSourceSubjectId);
    const embedded=active.filter(f=>f.field==='spatial_observation').map(f=>(f.value as {subject?:{parentSourceSubjectId?:string}})?.subject?.parentSourceSubjectId);
    edges.set(key(subject.sourceId,subject.subjectId),new Set((explicit.length?explicit:embedded).filter((p):p is string=>Boolean(p))));
  }
  const reaches=(source:string,from:string,target:string)=>{
    const seen=new Set<string>(),pending=[from];
    while(pending.length){const at=pending.pop()!;if(at===target)return true;if(seen.has(at))continue;seen.add(at);
      for(const parent of edges.get(key(source,at))??[])pending.push(parent);}
    return false;
  };
  return subjects.map(subject=>{
    const candidates=[...edges.get(key(subject.sourceId,subject.subjectId))!];
    const winners=candidates.filter(candidate=>!reaches(subject.sourceId,candidate,subject.subjectId)&&
      candidates.every(other=>other===candidate||reaches(subject.sourceId,candidate,other)&&!reaches(subject.sourceId,other,candidate)));
    const parent=winners.length===1?winners[0]:null;
    // The subject keeps the kind its source stated, even when its only remaining
    // facts were relations: a boulder with no evidence left is an unlocated
    // boulder, not a generic place and not its stale previous projection.
    const subjectKind=sourceSubjectPlace(subject.facts).subjectKind??'place';
    const facts=subject.facts.filter(f=>!(f.field==='subject_relation'&&(f.value as {relation?:string})?.relation==='parent')).map(f=>
      f.field==='spatial_observation'&&f.operation==='upsert'?{...f,value:{...(f.value as object),subject:{
        ...(f.value as {subject:object}).subject,parentSourceSubjectId:null}}}:f);
    facts.push({sequence:Math.max(0,...facts.map(f=>f.sequence))+1,operation:'upsert',subjectKind,field:'subject_relation',
      value:{relation:'parent',targetSourceSubjectId:parent}});
    return {...subject,facts};
  });
}

/** Missing physical parents get explicit organizational context before the
 * display tree runs. This prevents its proximity grouping from adopting an
 * unassigned source rock into a named sector. Context is never source evidence. */
export function sourceEvidenceTree(subjects:readonly SourceSubjectFacts[],autoNames:ReadonlyMap<string,string>){
  const input=subjects.map(s=>({...s,facts:[...s.facts]})),generated=new Set<string>();
  const byKey=new Map(input.map(s=>[s.sourceId+':'+s.subjectId,sourceSubjectPlace(s.facts)]));
  const contexts=new Map<string,SourceSubjectFacts>();
  for(const subject of input){
    const place=sourceSubjectPlace(subject.facts);if(place.subjectKind!=='boulder')continue;
    const parent=place.parentId?byKey.get(subject.sourceId+':'+place.parentId):undefined;
    if(parent?.subjectKind==='sector')continue;
    const sequence=Math.min(...subject.facts.map(f=>f.sequence));
    const make=(kind:string,id:string,parentId:string|null,name:string)=>{
      const key=subject.sourceId+':'+id;generated.add(key);
      if(!contexts.has(key)){
        const facts:SourceSubjectFact[]=[{sequence,subjectKind:kind,field:'name',value:name,operation:'upsert'}];
        if(parentId)facts.push({sequence,subjectKind:kind,field:'subject_relation',operation:'upsert',value:{relation:'parent',targetSourceSubjectId:parentId}});
        contexts.set(key,{sourceId:subject.sourceId,subjectId:id,facts,auto:true});
      }
      return id;
    };
    let area=parent?.subjectKind==='area'?place.parentId:null;
    if(!area){
      // A source that states one area (or one region) files its stray boulders there; only a
      // source stating none gets made-up context, and that context is its own, never shared.
      const stated=(kind:string)=>{const found=input.filter(s=>s.sourceId===subject.sourceId&&byKey.get(s.sourceId+':'+s.subjectId)?.subjectKind===kind);
        return found.length===1?found[0]!.subjectId:null;};
      const region=parent?.subjectKind==='region'?place.parentId:stated('region')??make('region','unassigned-region',null,'Unassigned source region');
      area=stated('area')??make('area','unassigned-area:'+region,region,'Unassigned source area');
    }
    const sector=make('sector','unassigned-sector:'+area,area,'Unassigned boulders');
    subject.facts=subject.facts.filter(f=>!(f.field==='subject_relation'&&(f.value as {relation?:string})?.relation==='parent'));
    subject.facts.push({sequence:Math.max(...subject.facts.map(f=>f.sequence))+1,subjectKind:'boulder',field:'subject_relation',operation:'upsert',
      value:{relation:'parent',targetSourceSubjectId:sector}});
  }
  return sourcePlaceTree([...input,...contexts.values()],{autoNames}).map(place=>generated.has(place.id)?{...place,auto:true}:place);
}
