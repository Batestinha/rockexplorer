import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {planSourceProjection as fullPlan,type SourceHead} from '../src/source-projection.js';
import {SourceProjectionFactSchema} from '../src/source-projection-input.js';
import {newSourceRecord,contribute,type RecordState} from '../../../src/climbing/record-state.js';
import {assertClimbingGraph,type Visibility} from '../../../src/climbing/model.js';
import {sourcePayload,sourcePointValue} from './source-fixtures.js';
type Tail<T extends unknown[]>=T extends [unknown,...infer R]?R:never;

function heads(subject='boulder',visibility:Visibility='MEMBERS',coordinates:[number,number]=[-8,39],start=1,sourceId=randomUUID()):SourceHead[]{
  const p=sourcePayload(),fact={...p.facts[0]!,sourceSubjectId:subject,visibility};
  const base={sourceSystem:'CLIMBING_INGEST' as const,sourceId,receivedAt:'2026-11-05T12:00:00Z'};
  return [{...base,sequence:start,fact},{...base,sequence:start+1,fact:{...fact,field:'spatial_observation',observationId:'position:'+subject,
    revisionId:randomUUID(),value:sourcePointValue(subject,coordinates)}}];
}
function apply(plan:ReturnType<typeof fullPlan>,previous:ReadonlyMap<string,RecordState>=new Map()){
  const states=new Map(previous),aliases=new Map<string,string>();
  for(const item of plan){const before=states.get(item.id);states.set(item.id,before?contribute(before,item.contribution):newSourceRecord(item.id,item.contribution));
    for(const alias of [item.id,...item.aliases])aliases.set(alias,item.id);}
  assertClimbingGraph([...states.values()].map(s=>s.record));return {states,aliases};
}
describe.each(['complete ledger facts','projection fields only'])('canonical source topology: %s',mode=>{
  const planSourceProjection=(input:Parameters<typeof fullPlan>[0],...args:Tail<Parameters<typeof fullPlan>>)=>fullPlan(
    mode==='complete ledger facts'?input:input.map(row=>({...row,fact:SourceProjectionFactSchema.parse({
      ...Object.fromEntries(['sourceSubjectId','subjectKind','observationId','revisionId','operation','field','value','visibility','uncertain'].map(key=>[key,row.fact[key as keyof typeof row.fact]])),
      derivation:{origin:row.fact.derivation.origin,recipe:row.fact.derivation.recipe,scannerDerived:row.fact.derivation.scannerDerived},
      approval:{kind:row.fact.approval.kind},
    })})),...args);
  it('keeps retired automatic location guesses out of positions and establishment evidence',()=>{
    const input=heads(),point=input[1]!;
    point.fact.approval={...point.fact.approval,kind:'system_derivation'};
    point.fact.derivation={...point.fact.derivation,recipe:'source-sketch-georeference-v1/retired'};
    const value=point.fact.value as ReturnType<typeof sourcePointValue>;
    value.normalization.operation='its place within the sector is not known';
    const result=planSourceProjection(input,new Map(),new Map()).find(row=>row.contribution.fields.kind==='BOULDER')!;
    expect(result.contribution.fields.spatial.point).toBeNull();expect(result.contribution.fields.establishment).toEqual([]);
  });
  it('retains cliff/route/pitch identity and only accepts explicitly numbered pitch sequences',()=>{
    const source=randomUUID(),input:SourceHead[]=[];
    for(const [subject,kind,parent] of [['r','region',null],['a','area','r'],['s','sector','a'],['c','cliff','s'],['v','route','c'],['p1','pitch','v'],['p2','pitch','v']] as const){
      const base=heads(subject,'MEMBERS',[-8,39],input.length+1,source)[0]!;base.fact.subjectKind=kind;base.fact.value=subject;input.push(base);
      if(parent)input.push({...base,sequence:input.length+1,fact:{...base.fact,field:'subject_relation',observationId:'parent:'+subject,revisionId:randomUUID(),value:{schemaVersion:1,contract:'source.subject-relation.v1',relation:'parent',targetSourceSubjectId:parent}}});
      if(kind==='pitch'||kind==='route')input.push({...base,sequence:input.length+1,fact:{...base.fact,field:kind==='route'?'pitch_count':'pitch_order',observationId:'order:'+subject,revisionId:randomUUID(),value:subject==='p1'?'1':'2'}});
    }
    const first=apply(planSourceProjection(input,new Map(),new Map()));
    const get=(subject:string)=>first.states.get(first.aliases.get('climbing_ingest:'+source+':'+subject)!)!.record;
    expect(get('c').kind).toBe('CLIFF');expect(get('v')).toMatchObject({kind:'ROUTE',parentId:get('c').id,route:{pitchIds:[get('p1').id,get('p2').id],pitchSequenceComplete:true}});
    expect(planSourceProjection(input,first.states,first.aliases)).toEqual([]);
  });

  it('draws a sector where its sketch hangs, as a sketch placement the size of the doubt, gone when withdrawn',()=>{
    const source=randomUUID(),input=heads('sector','MEMBERS',[-8,39],1,source);
    for(const row of input)row.fact.subjectKind='sector';
    // The sketch only arranges the boulders around the village it hangs from: the sector is within 1.8 km of it.
    const value={...sourcePointValue('sector',[-8.01,39.01],1800),role:'area_reference' as const};
    value.subject.kind='sector' as never;value.normalization={...value.normalization,recipeVersion:'source-sketch-georeference-v1',warnings:['sketch_arrangement_only','whereabouts_only']};
    input[1]!.fact.value=value;
    const child=heads('unlocated-rock','PUBLIC',[-8,39],3,source)[0]!;
    input.push(child,{...child,sequence:4,fact:{...child.fact,field:'subject_relation',observationId:'rock-parent',revisionId:randomUUID(),
      value:{schemaVersion:1,contract:'source.subject-relation.v1',relation:'parent',targetSourceSubjectId:'sector'}}});
    const first=apply(planSourceProjection(input,new Map(),new Map()));
    const sector=[...first.states.values()].find(s=>s.record.kind==='SECTOR')!.record;
    expect([...first.states.values()].some(s=>s.record.kind==='SEARCH_AREA')).toBe(false); // no generated search area any more
    expect(sector.spatial).toMatchObject({precision:'SKETCH',horizontalUncertaintyMetres:1800,point:{coordinates:[-8.01,39.01]}});
    expect(sector.spatial.footprint?.type).toBe('Polygon'); // the circle of the doubt, drawn dashed
    expect(sector.visibility).toBe('PUBLIC'); // its first unlocated boulder publishes it
    expect(sector.establishment).toEqual([]); // whereabouts establish nothing
    expect(planSourceProjection(input,first.states,first.aliases)).toEqual([]);
    const withdrawn=input.map((row,i)=>({...row,sequence:i+3,fact:{...row.fact,operation:'retract' as const,value:null,retractionReason:'A boulder is placed now',revisionId:randomUUID()}}));
    const next=apply(planSourceProjection(withdrawn,first.states,first.aliases),first.states);
    expect(next.states.get(sector.id)!.record.stage).toBe('ARCHIVED');
    // A sector some other source already placed by its boulders is not moved by a rough sketch of it.
    const placed=new Map(first.states),base=first.states.get(sector.id)!.contributions.find(c=>!c.withdrawn)!.fields;
    const rock=newSourceRecord('rock-elsewhere',{key:'climbing_ingest:other:rock',revision:1,withdrawn:false,claimIds:[],
      fields:{...base,kind:'BOULDER',name:'Rock',parentId:sector.id,generated:false,sources:[{sourceId:'other',subjectId:'rock'}],establishment:[],
        spatial:{point:{type:'Point',coordinates:[-8.0101,39.0101]},footprint:null,horizontalUncertaintyMetres:20,precision:'APPROXIMATE',evidenceIds:[]}}});
    placed.set(rock.record.id,rock);
    const again=planSourceProjection(input,placed,first.aliases);
    expect(again.find(p=>p.id===sector.id)?.contribution.fields.spatial.point).toBeNull();
  });
  it('publishes a named boulder before its problems arrive, then adds them to that same record',()=>{
    const source=randomUUID(),input:SourceHead[]=[];
    const relation=(subject:string,parent:string,kind:string,sequence:number):SourceHead=>({...input[0]!,sequence,fact:{...input[0]!.fact,subjectKind:kind,sourceSubjectId:subject,
      field:'subject_relation',observationId:'parent:'+subject,revisionId:randomUUID(),value:{schemaVersion:1,contract:'source.subject-relation.v1',relation:'parent',targetSourceSubjectId:parent}}});
    const text=(subject:string,field:string,value:string,kind:string,sequence:number):SourceHead=>({...input[0]!,sequence,fact:{...input[0]!.fact,subjectKind:kind,sourceSubjectId:subject,
      field,observationId:field+':'+subject,revisionId:randomUUID(),value}});
    input.push(...heads('rock','MEMBERS',[-8,39],1,source));
    // A named boulder with no problem yet publishes with its generated context.
    const first=apply(planSourceProjection(input,new Map(),new Map()));
    const known=new Map(first.aliases);
    const get=(states:typeof first.states,subject:string)=>states.get(known.get('climbing_ingest:'+source+':'+subject)!)!;
    expect(get(first.states,'rock').record.visibility).toBe('PUBLIC');
    expect([...first.states.values()].filter(s=>s.record.kind==='SECTOR').map(s=>s.record.visibility)).toEqual(['PUBLIC']);
    expect(planSourceProjection(input,first.states,first.aliases)).toEqual([]);
    // Once the source names a problem on it, the import stands, even before a description or topo: the guide says it exists.
    const named=[...input,text('climb','name','Climb','problem',3),relation('climb','rock','problem',4)];
    const second=apply(planSourceProjection(named,first.states,first.aliases),first.states);for(const [a,id] of second.aliases)known.set(a,id);
    expect(get(second.states,'climb').record.visibility).toBe('PUBLIC');expect(get(second.states,'rock').record.visibility).toBe('PUBLIC');
    expect([...second.states.values()].filter(s=>s.record.kind==='SECTOR').map(s=>s.record.visibility)).toEqual(['PUBLIC']);
    expect(planSourceProjection(named,second.states,known)).toEqual([]);

  });
  it('repairs explicit parking places in place, retaining aliases and corrections without changing sector parking references',()=>{
    const input=heads('parking');for(const row of input)row.fact.subjectKind='place';
    const id='retained-parking';
    const {id:_,revision:__,...fields}={...newSourceRecord('seed',{key:'climbing_ingest:seed',revision:1,withdrawn:false,claimIds:[],
      fields:{kind:'PLACE',name:'Parking',description:'',parentId:null,visibility:'PUBLIC',stage:'DEVELOPMENT_STARTED',generated:false,
        spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null}}).record};
    const state=newSourceRecord(id,{key:'climbing_ingest:'+input[0]!.sourceId+':parking',revision:1,withdrawn:false,claimIds:[],fields});
    state.corrections.name='Editor parking name';state.record.name='Editor parking name';
    const first={states:new Map([[id,state]]),aliases:new Map([['climbing_ingest:'+input[0]!.sourceId+':parking',id]])};
    const revised=structuredClone(input),position=revised[1]!;
    position.sequence=3;position.fact.value={...sourcePointValue('parking',[-8,39]),role:'parking'};
    const next=apply(planSourceProjection(revised,first.states,first.aliases),first.states),parking=next.states.get(id)!.record;
    expect(parking).toMatchObject({kind:'PARKING',name:'Editor parking name',establishment:[],spatial:{point:{coordinates:[-8,39]},footprint:null}});
    expect(planSourceProjection(revised,next.states,first.aliases)).toEqual([]);
    for(const row of revised)row.fact.subjectKind='sector';
    const sector=apply(planSourceProjection(revised,new Map(),new Map()));
    expect([...sector.states.values()].some(s=>s.record.kind==='PARKING')).toBe(false);
  });
  it('projects nested source headings only under the immediate canonical parent kind',()=>{
    const source=randomUUID(),input:SourceHead[]=[];
    for(const [subject,kind,parent] of [['r','region',null],['a','area','r'],['outer','sector','a'],['inner','sector','outer'],['b','boulder','inner']] as const){
      const rows=heads(subject,'MEMBERS',[-8,39],input.length+1,source);
      for(const row of rows)row.fact.subjectKind=kind;
      if(parent)rows.push({...rows[0]!,sequence:input.length+3,fact:{...rows[0]!.fact,field:'subject_relation',observationId:'parent:'+subject,
        revisionId:randomUUID(),value:{schemaVersion:1,contract:'source.subject-relation.v1',relation:'parent',targetSourceSubjectId:parent}}});
      input.push(...rows);
    }
    const first=apply(planSourceProjection(input,new Map(),new Map()));
    const get=(subject:string)=>first.states.get(first.aliases.get('climbing_ingest:'+source+':'+subject)!)!.record;
    expect(get('inner').parentId).toBe(get('a').id);expect(get('b').parentId).toBe(get('inner').id);
    expect(planSourceProjection(input,first.states,first.aliases)).toEqual([]);
  });
  it('creates one permanent boulder with its generated hierarchy independent of fact array order',()=>{
    const input=heads(),first=planSourceProjection(input,new Map(),new Map());
    expect(planSourceProjection([...input].reverse(),new Map(),new Map())).toEqual(first);
    const {states,aliases}=apply(first),boulder=[...states.values()].find(s=>s.record.kind==='BOULDER')!.record;
    expect(states.get(boulder.parentId!)!.record.kind).toBe('SECTOR');expect(states.size).toBe(4);
    expect(aliases.get('climbing_ingest:'+input[0]!.sourceId+':boulder')).toBe(boulder.id);
    expect(boulder.spatial.horizontalUncertaintyMetres).toBe(80);
    expect(planSourceProjection(input,states,aliases)).toEqual([]);
  });
  it('publishes old source visibility labels as one public graph without rewriting the source facts',()=>{
    const sourceId=randomUUID(),publicInput=heads('first','PUBLIC',[-8,39],1,sourceId),legacyInput=heads('neighbour','PRIVATE',[-8.0002,39.0001],3,sourceId);
    const {states}=apply(planSourceProjection([...publicInput,...legacyInput],new Map(),new Map()));
    expect([...states.values()].filter(s=>s.record.kind==='BOULDER')).toHaveLength(2);
    expect([...states.values()].every(s=>s.record.visibility==='PUBLIC')).toBe(true);
    expect(legacyInput[0]!.fact.visibility).toBe('PRIVATE');
  });
  it('preserves aliases and a human correction through a later source revision',()=>{
    const input=heads(),initial=apply(planSourceProjection(input,new Map(),new Map()));
    const id=initial.aliases.get('climbing_ingest:'+input[0]!.sourceId+':boulder')!,state=initial.states.get(id)!;
    state.corrections.name='Editor spelling';state.record.name='Editor spelling';
    const updated=structuredClone(input);updated[0]!.sequence=3;updated[0]!.fact.value='New source spelling';updated[0]!.fact.revisionId=randomUUID();
    const next=apply(planSourceProjection(updated,initial.states,initial.aliases),initial.states);
    expect(next.states.get(id)!.record.name).toBe('Editor spelling');
    expect([...next.states.values()].filter(s=>s.record.kind==='BOULDER')).toHaveLength(1);
  });
  it('withdraws source-only objects and generated context without deleting their identities',()=>{
    const input=heads(),initial=apply(planSourceProjection(input,new Map(),new Map()));
    const withdrawn=input.map((row,i)=>({...row,sequence:i+3,fact:{...row.fact,operation:'retract' as const,value:null,retractionReason:'Source withdrawn',revisionId:randomUUID()}}));
    const next=apply(planSourceProjection(withdrawn,initial.states,initial.aliases),initial.states);
    expect(next.states.size).toBe(initial.states.size);expect([...next.states.values()].every(s=>s.record.stage==='ARCHIVED')).toBe(true);
  });
  it('keeps independent editor work reachable after its source-only hierarchy is withdrawn',()=>{
    const input=heads(),initial=apply(planSourceProjection(input,new Map(),new Map()));
    const boulder=[...initial.states.values()].find(s=>s.record.kind==='BOULDER')!;
    boulder.corrections.name='Editor name';boulder.record.name='Editor name';
    const withdrawn=input.map((row,i)=>({...row,sequence:i+3,fact:{...row.fact,operation:'retract' as const,value:null,retractionReason:'Source withdrawn'}}));
    const next=apply(planSourceProjection(withdrawn,initial.states,initial.aliases),initial.states);
    expect(next.states.get(boulder.record.id)!.record.name).toBe('Editor name');
    for(const state of next.states.values())expect(state.record).toMatchObject({stage:'DEVELOPMENT_STARTED',visibility:'PUBLIC',
      establishment:[],spatial:{point:null,footprint:null}});
    expect(planSourceProjection(withdrawn,next.states,initial.aliases)).toEqual([]);
  });
  it('structures source access into an owning sector, parking, approach and authored segment',()=>{
    const input=heads('sector').slice(0,1);input[0]!.fact.subjectKind='sector';
    const route={...input[0]!,sequence:2,fact:{...input[0]!.fact,field:'approach_route',observationId:'printed-access',revisionId:randomUUID(),
      value:{schemaVersion:1,name:'Northern approach',parking:{name:'Lower parking',point:[-8,39],where:'By the bridge'},
        directions:'Follow the signed path',minutes:10,metres:400,steepnessStars:2,safetyStars:1,
        line:{type:'LineString',coordinates:[[-8,39],[-8.001,39.002]]},lineOrigin:'linked-map'}}};
    input.push(route);
    const child=heads('rock','PUBLIC',[-8,39],3,input[0]!.sourceId)[0]!;
    input.push(child,{...child,sequence:4,fact:{...child.fact,field:'subject_relation',observationId:'rock-parent',revisionId:randomUUID(),value:{schemaVersion:1,contract:'source.subject-relation.v1',relation:'parent',targetSourceSubjectId:'sector'}}});
    const initial=apply(planSourceProjection(input,new Map(),new Map()));
    const records=[...initial.states.values()].map(s=>s.record),approach=records.find(r=>r.kind==='APPROACH')!;
    expect(approach).toMatchObject({name:'Northern approach',description:'Follow the signed path',segmentIds:expect.any(Array)});
    // The approach lives beside its sector, under the sector's parent (none here), never inside it.
    expect(approach.parentId).toBe(initial.states.get(approach.sectorId!)!.record.parentId);expect(approach.parentId).not.toBe(approach.sectorId);
    expect(initial.states.get(approach.parkingId!)!.record.parentId).toBe(approach.parentId);
    expect(approach.segmentIds).toHaveLength(1);
    expect(approach.sourceAccess).toEqual({minutes:10,metres:400,lineOrigin:'linked-map'});
    expect(initial.states.get(approach.parkingId!)!.record.sectorIds).toEqual([approach.sectorId]);
    expect(records.every(r=>!r.establishment.length)).toBe(true);
    expect(planSourceProjection(input,initial.states,initial.aliases)).toEqual([]);
    const revised=structuredClone(input);revised[1]!.sequence=3;revised[1]!.fact.operation='retract';revised[1]!.fact.value=null;
    const next=apply(planSourceProjection(revised,initial.states,initial.aliases),initial.states);
    expect(next.states.get(approach.id)!.record.stage).toBe('ARCHIVED');
    expect(next.states.get(approach.parkingId!)!.record.stage).toBe('ARCHIVED');
    expect(next.states.get(approach.segmentIds[0]!)!.record.stage).toBe('ARCHIVED');
  });
});
