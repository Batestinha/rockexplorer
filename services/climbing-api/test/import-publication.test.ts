import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {planSourceProjection,type SourceHead} from '../src/source-projection.js';
import {sourcePayload} from './source-fixtures.js';
import {assertClimbingGraph,ClimbingRecordSchema} from '../../../src/climbing/model.js';
import {contribute,newSourceRecord,EditSchema,RecordStateSchema,type RecordState} from '../../../src/climbing/record-state.js';
import {planImportPublication} from '../src/import-publication.js';
import {emptySourceFields} from '../src/source-record.js';

function guide(){
  const payload=sourcePayload(),head={sourceSystem:'CLIMBING_INGEST' as const,sourceId:payload.sourceId,receivedAt:'2026-11-13T20:00:00Z'};
  let sequence=0;
  const subject=(id:string,kind:string,parent:string|null):SourceHead[]=>{
    const fact={...payload.facts[0]!,sourceSubjectId:id,subjectKind:kind,visibility:'PRIVATE' as const};
    return [{...head,sequence:++sequence,fact:{...fact,observationId:'name:'+id,revisionId:randomUUID(),value:id}},
      ...(parent?[{...head,sequence:++sequence,fact:{...fact,field:'subject_relation',observationId:'parent:'+id,revisionId:randomUUID(),
        value:{schemaVersion:1,contract:'source.subject-relation.v1',relation:'parent',targetSourceSubjectId:parent}}}]:[])];
  };
  const parents=[...subject('region','region',null),...subject('area','area','region'),...subject('sector','sector','area')];
  return {subject,parents,source:payload.sourceId};
}
function apply(heads:SourceHead[],states=new Map<string,RecordState>(),aliases=new Map<string,string>()){
  const plan=planSourceProjection(heads,states,aliases),next=new Map(states),known=new Map(aliases);
  for(const output of plan){const prior=next.get(output.id);next.set(output.id,prior?contribute(prior,output.contribution):newSourceRecord(output.id,output.contribution));
    for(const alias of [output.id,...output.aliases])known.set(alias,output.id);}
  assertClimbingGraph([...next.values()].map(state=>state.record));
  return {states:next,aliases:known,plan};
}

describe('public child-first source publication',()=>{
  it.each(['boulder','cliff'])('publishes the first %s with its parents, then reuses them for neighbours',kind=>{
    const g=guide();
    expect(apply(g.parents).plan).toEqual([]);
    const firstHeads=[...g.parents,...g.subject('first',kind,'sector')],first=apply(firstHeads);
    expect(first.states.size).toBe(4);
    expect([...first.states.values()].every(state=>state.record.visibility==='PUBLIC')).toBe(true);
    const firstId=first.aliases.get(`climbing_ingest:${g.source}:first`)!,parent=first.states.get(firstId)!.record.parentId;
    expect(first.states.get(firstId)!.record.spatial.point).toBeNull();
    const nextHeads=[...firstHeads,...g.subject('neighbour',kind,'sector')],next=apply(nextHeads,first.states,first.aliases);
    expect(next.states.size).toBe(5);expect(next.plan).toHaveLength(1);
    const neighbour=next.aliases.get(`climbing_ingest:${g.source}:neighbour`)!;
    expect(next.states.get(neighbour)!.record.parentId).toBe(parent);
    for(const [alias,id] of first.aliases)expect(next.aliases.get(alias)).toBe(id);
    expect(apply(nextHeads,next.states,next.aliases).plan).toEqual([]);
  });
  it('waits for a declared parent in transit instead of publishing a substitute branch',()=>{
    const g=guide(),child=g.subject('rock','boulder','sector');
    expect(apply(child).plan).toEqual([]);
    expect(apply([...child,...g.parents]).states.size).toBe(4);
  });
  it('retires source-only parents with their last withdrawn child while retaining aliases',()=>{
    const g=guide(),child=g.subject('rock','cliff','sector'),first=apply([...g.parents,...child]);
    const withdrawn=child.map(row=>({...row,sequence:row.sequence+100,fact:{...row.fact,operation:'retract' as const,value:null}}));
    const next=apply([...g.parents,...withdrawn],first.states,first.aliases);
    expect([...next.states.values()].every(state=>state.record.stage==='ARCHIVED')).toBe(true);
    expect(next.aliases).toEqual(first.aliases);
  });
  it('withdraws a retained branch whose declared parent has not arrived and restores its identities later',()=>{
    const g=guide(),child=g.subject('rock','cliff','sector'),first=apply([...g.parents,...child]);
    const pending=g.parents.map(row=>row.fact.sourceSubjectId==='sector'&&row.fact.field==='subject_relation'?
      {...row,sequence:row.sequence+100,fact:{...row.fact,revisionId:randomUUID(),value:{schemaVersion:1,contract:'source.subject-relation.v1',relation:'parent',targetSourceSubjectId:'pending-area'}}}:row);
    const waiting=apply([...pending,...child],first.states,first.aliases);
    expect([...waiting.states.values()].every(state=>state.record.stage==='ARCHIVED')).toBe(true);
    expect(waiting.aliases).toEqual(first.aliases);
    expect(apply([...pending,...child],waiting.states,waiting.aliases).plan).toEqual([]);
    const restored=apply([...pending,...child,...g.subject('pending-area','area','region')],waiting.states,waiting.aliases);
    const rockId=first.aliases.get(`climbing_ingest:${g.source}:rock`)!;
    expect(restored.states.get(rockId)!.record.stage).not.toBe('ARCHIVED');
    expect(restored.states.get(rockId)!.record.parentId).toBe(first.states.get(rockId)!.record.parentId);
  });
  it('keeps source access from publishing a separate empty container branch',()=>{
    const g=guide(),first=apply([...g.parents,...g.subject('rock','cliff','sector')]);
    const sector=first.aliases.get(`climbing_ingest:${g.source}:sector`)!;
    const area=first.states.get(sector)!.record.parentId!;
    const add=(id:string,kind:'REGION'|'AREA'|'PARKING',parentId:string|null,sectorIds:string[]=[])=>{
      const fields={...emptySourceFields(kind,id),parentId,sectorIds};
      first.states.set(id,newSourceRecord(id,{key:'climbing_ingest:fixture:'+id,revision:1,withdrawn:false,claimIds:[],fields}));
    };
    add('empty-region','REGION',null);add('empty-area','AREA','empty-region');add('remote-parking','PARKING','empty-area',[sector]);
    add('branch-parking','PARKING',area,[sector]);
    const published=planImportPublication(first.states);
    for(const id of ['empty-region','empty-area','remote-parking'])expect(published.has(id)).toBe(false);
    expect(published.has('branch-parking')).toBe(true);
    first.states.get('remote-parking')!.createdByHuman=true;
    expect(planImportPublication(first.states).has('empty-area')).toBe(true);
  });
  it('rejects private records and publication edits while decoding old immutable snapshots',()=>{
    const g=guide(),first=apply([...g.parents,...g.subject('rock','boulder','sector')]);
    const state=[...first.states.values()].find(s=>s.record.kind==='BOULDER')!;
    expect(ClimbingRecordSchema.safeParse({...state.record,visibility:'PRIVATE'}).success).toBe(false);
    expect(EditSchema.safeParse({mutationId:randomUUID(),expectedRevision:1,patch:{visibility:'PUBLIC'},reset:[]}).success).toBe(false);
    const old={...state,record:{...state.record,visibility:'PRIVATE'},corrections:{visibility:'MEMBERS'},
      contributions:state.contributions.map(c=>({...c,fields:{...c.fields,visibility:'PRIVATE'}}))};
    const decoded=RecordStateSchema.parse(old);
    expect(decoded.record.visibility).toBe('PUBLIC');expect(decoded.corrections).toEqual({});
    expect(old.record.visibility).toBe('PRIVATE');
    expect(RecordStateSchema.safeParse({...old,record:{...old.record,visibility:'invalid'}}).success).toBe(false);
    expect(RecordStateSchema.safeParse({...old,record:{...old.record,visibility:undefined}}).success).toBe(false);
  });
});
