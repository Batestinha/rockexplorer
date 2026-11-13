import {describe,it,expect} from 'vitest';
import {resolveSourceParents,sourceEvidenceTree,unsupportedSourceGuess} from '../src/source-integrity.js';
import {sourceSubjectPlace} from '../../../src/source-subject.js';
import type {SourceSubjectFacts} from '../../../src/source-place-tree.js';
import {sourcePayload,sourcePointValue} from './source-fixtures.js';
import {planSourceProjection} from '../src/source-projection.js';
import {contribute,newSourceRecord,type RecordState} from '../../../src/climbing/record-state.js';

const sourceId='guide';
function subject(subjectId:string,kind:string,parents:string[]=[]):SourceSubjectFacts{
  return {sourceId,subjectId,facts:[{sequence:1,subjectKind:kind,field:'name',value:subjectId,operation:'upsert'},
    ...parents.map((parent,sequence)=>({sequence:sequence+2,subjectKind:kind,field:'subject_relation',operation:'upsert' as const,
      value:{relation:'parent',targetSourceSubjectId:parent}}))]};
}
const resolved=(input:SourceSubjectFacts[],id='climb')=>sourceSubjectPlace(resolveSourceParents(input).find(s=>s.subjectId===id)!.facts).parentId;
describe('source relationship integrity',()=>{
  it('retains the physical parent across every arrival order of broader context',()=>{
    for(const parents of [['sector','rock','area'],['area','rock','sector'],['rock','sector','area']]){
      const input=[subject('area','area'),subject('sector','sector',['area']),subject('rock','boulder',['sector']),subject('climb','problem',parents)];
      expect(resolved(input)).toBe('rock');expect(resolved(input.reverse())).toBe('rock');
    }
  });
  it('keeps the stated kind when only relation facts remain, resolved or not',()=>{
    const only=(id:string,kind:string,parents:string[])=>{const made=subject(id,kind,parents);made.facts=made.facts.filter(f=>f.field!=='name');return made;};
    const resolvedRock=resolveSourceParents([subject('sector','sector'),only('rock','boulder',['sector'])]).find(s=>s.subjectId==='rock')!;
    expect(sourceSubjectPlace(resolvedRock.facts)).toMatchObject({subjectKind:'boulder',parentId:'sector'});
    const torn=resolveSourceParents([subject('a','sector'),subject('b','sector'),only('rock','boulder',['a','b'])]).find(s=>s.subjectId==='rock')!;
    expect(sourceSubjectPlace(torn.facts)).toMatchObject({subjectKind:'boulder',parentId:null});
  });
  it('does not choose between conflicting rocks or cyclic claims',()=>{
    const input=[subject('a','boulder',['sector']),subject('b','boulder',['sector']),subject('sector','sector'),subject('climb','problem',['a','b','sector'])];
    expect(resolved(input)).toBeNull();
    expect(resolved([subject('climb','problem',['a']),subject('a','boulder',['climb'])])).toBeNull();
  });
  it('falls back to retained context after an explicit relation is retracted',()=>{
    const climb=subject('climb','problem',['sector','rock']);climb.facts=[...climb.facts.slice(0,2),{...climb.facts[2]!,operation:'retract'}];
    expect(resolved([subject('sector','sector'),subject('rock','boulder',['sector']),climb])).toBe('sector');
  });
  it('does not adopt a background silhouette into the nearby named sector',()=>{
    const background=subject('background','boulder',['area']),rock=subject('rock','boulder',['sector']);
    for(const item of [background,rock])item.facts=[...item.facts,{sequence:9,subjectKind:'boulder',field:'spatial_observation',
      value:sourcePointValue(item.subjectId,[-8,39]),operation:'upsert'}];
    const tree=sourceEvidenceTree(resolveSourceParents([subject('area','area'),subject('sector','sector',['area']),rock,background]),new Map());
    const context=tree.find(p=>p.id===tree.find(p=>p.subjectId==='background')!.parentId)!;
    expect(context).toMatchObject({auto:true,kind:'sector',parentId:'guide:area'});
    expect(context.subjectId).not.toBe('sector');
    expect(tree.find(p=>p.subjectId==='rock')!.parentId).toBe('guide:sector');
  });
  it('keeps each source\'s unassigned context apart even when names and regions coincide',()=>{
    // Two guides of one region each hold a boulder nothing files under a sector. Their made-up
    // "Unassigned boulders" sectors share a name, but context is never merged by name with anything.
    const guide=(sourceId:string,lon:number)=>{
      const made=(id:string,kind:string,parents:string[]=[])=>({...subject(id,kind,parents),sourceId});
      const rock=made('rock','boulder',['area']);
      rock.facts=[...rock.facts,{sequence:9,subjectKind:'boulder',field:'spatial_observation',value:sourcePointValue('rock',[lon,39]),operation:'upsert'}];
      const area=made('area','area',['region']);area.facts=area.facts.map(f=>f.field==='name'?{...f,value:`Area ${sourceId}`}:f);
      return [made('region','region'),area,rock];
    };
    const tree=sourceEvidenceTree(resolveSourceParents([...guide('one',-8),...guide('two',-8.001)]),new Map());
    const parents=['one','two'].map(sourceId=>tree.find(p=>p.sourceId===sourceId&&p.subjectId==='rock')!.parentId);
    expect(new Set(parents).size).toBe(2);
    for(const [index,sourceId] of ['one','two'].entries()){
      const context=tree.find(p=>p.id===parents[index])!;
      expect(context).toMatchObject({auto:true,sourceId,kind:'sector',name:'Unassigned boulders',parentId:`${sourceId}:area`});
    }
    expect(tree.filter(p=>p.kind==='area').map(p=>p.id).sort()).toEqual(['one:area','two:area']);
    // A boulder filed under nothing at all still goes to its source's one stated area, not to made-up context.
    const stray=subject('stray','boulder');
    const alone=sourceEvidenceTree(resolveSourceParents([subject('region','region'),subject('area','area',['region']),stray]),new Map());
    const context=alone.find(p=>p.id===alone.find(p=>p.subjectId==='stray')!.parentId)!;
    expect(context).toMatchObject({auto:true,kind:'sector',parentId:'guide:area'});
    expect(alone.filter(p=>p.kind!=='sector').map(p=>p.subjectId).sort()).toEqual(['area','region','stray']);
  });
  it('excludes only identifiable automatic scatter and preserves a human reviewed measurement',()=>{
    const fact=sourcePayload().facts[0]!;fact.field='spatial_observation';fact.derivation.recipe='source-sketch-georeference-v1/reviewed-source-revisions-v1';
    fact.value=sourcePointValue('rock',[-8,39],300);
    fact.value.normalization.operation='the map the guide links to, which places others in this sector';
    const row={fact,sequence:1,receivedAt:'2026-11-07T11:00:00Z'};
    expect(unsupportedSourceGuess(row)).toBe(false);fact.approval.kind='system_derivation';
    expect(unsupportedSourceGuess(row)).toBe(true);
    fact.value.normalization.operation='printed coordinates only';expect(unsupportedSourceGuess(row)).toBe(false);
  });
  it('repairs a problem parent without replacing its identity, editor corrections or source history',()=>{
    const base=sourcePayload().facts[0]!;
    const subjects=[subject('area','area'),subject('sector','sector',['area']),subject('rock','boulder',['sector']),subject('climb','problem',['rock'])];
    const heads=()=>subjects.flatMap(s=>s.facts.map(f=>({sourceSystem:'CLIMBING_INGEST' as const,sourceId,sequence:f.sequence,
      receivedAt:'2026-11-07T11:00:00Z',fact:{...base,sourceSubjectId:s.subjectId,subjectKind:f.subjectKind!,field:f.field,value:f.value,operation:f.operation}})));
    const states=new Map<string,RecordState>(),aliases=new Map<string,string>();
    const apply=()=>{const plan=planSourceProjection(heads(),states,aliases);for(const p of plan){const old=states.get(p.id);
      states.set(p.id,old?contribute(old,p.contribution):newSourceRecord(p.id,p.contribution));for(const alias of p.aliases)aliases.set(alias,p.id);}return plan;};
    apply();const id=aliases.get('climbing_ingest:guide:climb')!,before=states.get(id)!;
    before.corrections.name='Editor name';before.record.name='Editor name';
    before.contributions[0]!.fields.parentId=aliases.get('climbing_ingest:guide:sector')!;before.record.parentId=before.contributions[0]!.fields.parentId;
    subjects[3]=subject('climb','problem',['rock','sector']);
    apply();expect(states.get(id)!.record).toMatchObject({name:'Editor name',parentId:aliases.get('climbing_ingest:guide:rock')});
    expect(apply()).toEqual([]);
    states.get(id)!.corrections.parentId=aliases.get('climbing_ingest:guide:sector')!;
    states.get(id)!.record.parentId=states.get(id)!.corrections.parentId!;
    // An invalid human parent correction remains available for repair; replay must not churn it.
    apply();expect(apply()).toEqual([]);expect(states.get(id)!.record.parentId).toBe(aliases.get('climbing_ingest:guide:sector'));
  });
});
