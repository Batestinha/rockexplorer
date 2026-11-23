import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import {newSourceRecord,type Contribution,type RecordState} from '../../../src/climbing/record-state.js';
import {planMergeArchived} from '../src/merge-archived.js';

const area=randomUUID(),source=randomUUID();
const fields=(kind:ClimbingRecord['kind'],parentId:string|null,name:string)=>{
  const {id:_id,revision:_revision,...rest}=ClimbingRecordSchema.parse({id:randomUUID(),revision:0,kind,parentId,name,description:'',visibility:'PUBLIC',
    stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
  return rest;
};
const state=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,name:string,archived=true):RecordState=>{
  const s=newSourceRecord(id,{key:`climbing_ingest:${source}:${id}`,revision:1,withdrawn:false,fields:fields(kind,parentId,name),claimIds:[]} as Contribution);
  return archived?{...s,record:{...s.record,stage:'ARCHIVED',revision:3},contributions:s.contributions.map(c=>({...c,withdrawn:true}))}:s;
};
describe('merge-archived plan',()=>{
  const wall=randomUUID(),husk=randomUUID();
  const graph=(extra:[string,RecordState][]=[])=>new Map<string,RecordState>([[wall,state(wall,'SECTOR',area,'Cascata')],
    [husk,state(husk,'SECTOR',area,'Unnamed sector')],...extra]);
  const aliases=new Map([[wall,wall],[husk,husk],[`climbing_ingest:${source}:${husk}`,husk]]);
  it('plans one archived record into another, listing every alias it moves',()=>{
    const {plan,refusals}=planMergeArchived(graph(),aliases,husk,wall);
    expect(refusals).toEqual([]);
    expect(plan).toMatchObject({source:{id:husk,stage:'ARCHIVED',revision:3},target:{id:wall,name:'Cascata'},references:[]});
    expect(plan!.aliasesAfter).toEqual([husk,`climbing_ingest:${source}:${husk}`,wall].sort());
  });
  it('refuses a live record, a carried one, a person\'s correction, differing kinds and a live reference',()=>{
    const live=graph();live.set(wall,state(wall,'SECTOR',area,'Cascata',false));
    expect(planMergeArchived(live,aliases,husk,wall).refusals.join(' ')).toMatch(/target is DEVELOPMENT_ADVANCED.*still carried by a source/u);
    const corrected=graph();corrected.set(husk,{...corrected.get(husk)!,corrections:{name:'A person'}});
    expect(planMergeArchived(corrected,aliases,husk,wall).refusals).toEqual(["source holds a person's correction: name"]);
    const kinds=graph();kinds.set(husk,state(husk,'CLIFF',area,'Unnamed cliff'));
    expect(planMergeArchived(kinds,aliases,husk,wall).refusals).toEqual(['kinds differ: CLIFF → SECTOR']);
    const child=randomUUID(),referenced=graph([[child,state(child,'CLIFF',husk,'Live wall',false)]]);
    expect(planMergeArchived(referenced,aliases,husk,wall).refusals).toEqual([`live CLIFF ${child} references the source`]);
    expect(planMergeArchived(graph(),aliases,husk,husk).refusals).toContain('source and target are the same record');
  });
});
