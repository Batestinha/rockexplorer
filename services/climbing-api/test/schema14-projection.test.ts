import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {planSourceProjection,type SourceHead} from '../src/source-projection.js';
import {newSourceRecord,contribute,type RecordState} from '../../../src/climbing/record-state.js';
import {assertClimbingGraph} from '../../../src/climbing/model.js';
import {sourcePayload,sourcePointValue} from './source-fixtures.js';

function subject(source:string,id:string,kind:string,parent:string|null,start:number,coordinates:[number,number]=[-8,39]):SourceHead[]{
  const p=sourcePayload(),fact={...p.facts[0]!,sourceSubjectId:id,subjectKind:kind,visibility:'MEMBERS' as const};
  const base={sourceSystem:'CLIMBING_INGEST' as const,sourceId:source,receivedAt:'2026-11-10T12:00:00Z'};
  const rows:SourceHead[]=[{...base,sequence:start,fact:{...fact,observationId:'name:'+id,revisionId:randomUUID(),field:'name',value:id}}];
  if(['boulder','place'].includes(kind))rows.push({...base,sequence:start+1,fact:{...fact,field:'spatial_observation',observationId:'position:'+id,
    revisionId:randomUUID(),value:kind==='place'?{...sourcePointValue(id,coordinates),role:'parking'}:sourcePointValue(id,coordinates)}});
  if(parent)rows.push({...base,sequence:start+2,fact:{...fact,field:'subject_relation',observationId:'parent:'+id,revisionId:randomUUID(),
    value:{schemaVersion:1,contract:'source.subject-relation.v1',relation:'parent',targetSourceSubjectId:parent}}});
  return rows;
}
const claim=(rows:SourceHead[],field:string,value:unknown,sequence:number):SourceHead=>({...rows[0]!,sequence,
  fact:{...rows[0]!.fact,field,value,observationId:field+':'+rows[0]!.fact.sourceSubjectId,revisionId:randomUUID()}});
function apply(plan:ReturnType<typeof planSourceProjection>){
  const states=new Map<string,RecordState>(),aliases=new Map<string,string>();
  for(const item of plan){const before=states.get(item.id);states.set(item.id,before?contribute(before,item.contribution):newSourceRecord(item.id,item.contribution));
    for(const alias of [item.id,...item.aliases])aliases.set(alias,item.id);}
  assertClimbingGraph([...states.values()].map(s=>s.record));return {states,aliases};
}
function place(source:string){
  return [...subject(source,'r','region',null,1),...subject(source,'a','area','r',10),...subject(source,'s','sector','a',20),
    ...subject(source,'b','boulder','s',30),...subject(source,'other','boulder','s',40,[-8.001,39]),...subject(source,'main','problem','b',50)];
}
describe('source variants',()=>{
  it('links "<name> (stand start)" to its main problem on the same boulder',()=>{
    const source=randomUUID(),stand=subject(source,'stand','problem','b',60);
    stand.push(claim(stand,'source_variant_of',{schemaVersion:1,mainSourceSubjectId:'main',qualifier:'stand start',printed:'7a+ de pé'},70));
    const {states,aliases}=apply(planSourceProjection([...place(source),...stand],new Map(),new Map()));
    const get=(id:string)=>states.get(aliases.get('climbing_ingest:'+source+':'+id)!)!.record;
    expect(get('stand').variantOfId).toBe(get('main').id);expect(get('main').variantOfId).toBeUndefined();
  });
  it('drops the link when the guide puts the variant on another boulder, rather than refusing the delivery',()=>{
    const source=randomUUID(),stand=subject(source,'stand','problem','other',60);
    stand.push(claim(stand,'source_variant_of',{schemaVersion:1,mainSourceSubjectId:'main',qualifier:'stand start',printed:'x'},70));
    const {states,aliases}=apply(planSourceProjection([...place(source),...stand],new Map(),new Map()));
    expect(states.get(aliases.get('climbing_ingest:'+source+':stand')!)!.record.variantOfId??null).toBeNull();
  });
});
describe('a sector names the parking place it uses',()=>{
  it('joins the one PARKING of that place instead of making another',()=>{
    const source=randomUUID(),rows=[...place(source),...subject(source,'roulote','place','a',80,[-8.01,39.01])];
    rows.push(...subject(source,'s2','sector','a',100),...subject(source,'b2','boulder','s2',120));
    for(const [id,sequence] of [['s',90],['s2',110]] as const){const sector=rows.find(r=>r.fact.sourceSubjectId===id)!;
      rows.push(claim([sector],'served_by_parking',{schemaVersion:1,evidence:'Estacionar junto à roulote',
        parking:{name:'Baía do Mexilhoeiro',point:null,where:'junto à roulote',sourceSubjectId:'roulote'}},sequence));}
    const {states,aliases}=apply(planSourceProjection(rows,new Map(),new Map()));
    const parkings=[...states.values()].filter(s=>s.record.kind==='PARKING'&&s.record.stage!=='ARCHIVED');
    expect(parkings).toHaveLength(1);
    expect(parkings[0]!.record.id).toBe(aliases.get('climbing_ingest:'+source+':roulote'));
    expect([...parkings[0]!.record.sectorIds].sort()).toEqual([aliases.get('climbing_ingest:'+source+':s'),aliases.get('climbing_ingest:'+source+':s2')].sort());
  });
});
