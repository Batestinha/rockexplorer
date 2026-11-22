import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {newSourceRecord,editRecord,type RecordState} from '../../../dist/climbing/record-state.js';
import {ClimbingRecordSchema} from '../../../dist/climbing/model.js';
import {emptySourceFields} from '../src/source-record.js';
import {planPlaceholderNames,planProjectRoutes,planArchivePlaceholders} from '../src/record-repairs.js';

const SECTOR=randomUUID();
const approach=(name:string,key=`source_access:${'a'.repeat(64)}`)=>newSourceRecord(randomUUID(),
  {key,revision:1,withdrawn:false,claimIds:[],fields:{...emptySourceFields('APPROACH',name),sectorId:SECTOR,description:'Desce pelas lajes.'}});
const graph=(...states:RecordState[])=>new Map(states.map(s=>[s.record.id,s]));

describe('the approach placeholder repair (docs/approach-placeholder-names.md)',()=>{
  it('empties the English placeholder a producer wrote for "no name stated", and nothing else',()=>{
    const placeholder=approach('Approach'),named=approach('Acesso Cara Norte');
    const segment=newSourceRecord(randomUUID(),{key:`source_access:${'b'.repeat(64)}`,revision:1,withdrawn:false,claimIds:[],fields:{...emptySourceFields('PATH_SEGMENT','Approach segment'),
      line:{type:'LineString',coordinates:[[-9.49,38.78],[-9.48,38.77]]}}});
    const plan=planPlaceholderNames(graph(placeholder,named,segment),new Set());
    expect([...plan.changed.keys()].sort()).toEqual([placeholder.record.id,segment.record.id].sort());
    const after=plan.changed.get(placeholder.record.id)!;
    expect(after.record).toMatchObject({name:'',description:'Desce pelas lajes.',revision:placeholder.record.revision+1});
    expect(after.contributions[0]!.fields.name).toBe('');
    expect(ClimbingRecordSchema.safeParse(after.record).success).toBe(true);   // readers on core 2.8.2 accept it
    expect(plan.entries.map(e=>e.name).sort()).toEqual(['Approach','Approach segment']);
    expect(plan.excluded).toEqual({personCorrection:0,createdByHuman:0,personMutation:0,otherSourceName:0,drift:0});
  });
  it('never touches a name a person typed, corrected or wrote about, or one another source states',()=>{
    const corrected=editRecord(approach('Acesso'),{mutationId:randomUUID(),expectedRevision:1,patch:{name:'Approach'},reset:[]});
    const touched=approach('Approach'),mixed=approach('Approach');
    mixed.contributions.push({...mixed.contributions[0]!,key:`source_access:${'c'.repeat(64)}`,fields:{...mixed.contributions[0]!.fields,name:'Acesso Sul'}});
    const human:RecordState={...approach('Approach'),createdByHuman:true};
    const plan=planPlaceholderNames(graph(corrected,touched,mixed,human),new Set([touched.record.id]));
    expect(plan.changed.size).toBe(0);
    expect(plan.excluded).toMatchObject({personCorrection:1,personMutation:1,otherSourceName:1,createdByHuman:1});
  });
  it('is idempotent: a repaired graph plans nothing',()=>{
    const plan=planPlaceholderNames(graph(approach('Approach')),new Set());
    expect(planPlaceholderNames(plan.changed,new Set()).changed.size).toBe(0);
  });
});

describe('the project route repair (user 2026-11-10 "introduce a Proj grade")',()=>{
  const route=(printed:string)=>{const fields={...emptySourceFields('ROUTE','Via'),grade:{system:'French',value:printed}};
    const state=newSourceRecord(randomUUID(),{key:`rocksuite:${randomUUID()}:r`,revision:1,withdrawn:false,claimIds:[],fields});
    // What the owner stored before 2.8.3: no grade, the printed marker unresolved.
    return {...state,record:{...state.record,grade:null,gradeConversion:{source:{system:'French',value:printed},status:'UNRESOLVED' as const,french:null,tableVersion:null,qualifiers:[]}}};};
  it('re-resolves stored project routes to Proj, keeping the printed source, and leaves other unresolved grades alone',()=>{
    const project=route('Proj. (8?)'),odd=route('8?');
    const plan=planProjectRoutes(graph(project,odd));
    expect([...plan.changed.keys()]).toEqual([project.record.id]);
    expect(plan.changed.get(project.record.id)!.record).toMatchObject({grade:{system:'UNSPECIFIED',value:'Proj'},
      gradeConversion:{source:{value:'Proj. (8?)'},status:'UNRESOLVED'},revision:project.record.revision+1});
    expect(plan.entries[0]!.detail).toEqual({printed:'Proj. (8?)',before:null});
    expect(planProjectRoutes(plan.changed).changed.size).toBe(0);
  });
});

describe('the owner names an unnamed approach only once every reader runs 2.8.2 (CLIMBING_UNNAMED_APPROACHES, #145)',()=>{
  it('keeps the old placeholder while off, writes \'\' when on, and refuses a malformed value',async()=>{
    const {unnamedApproachesEnabled,applyUnnamedApproaches,unnamedApproachName}=await import('../src/unnamed-approaches.js');
    try{
      expect(applyUnnamedApproaches({})).toBe(false);expect(unnamedApproachName('APPROACH')).toBe('Approach');expect(unnamedApproachName('PATH_SEGMENT')).toBe('Approach segment');
      expect(applyUnnamedApproaches({CLIMBING_UNNAMED_APPROACHES:'on:readers-checked:e7@2026-11-21T10:00Z'})).toBe(true);
      expect(unnamedApproachName('APPROACH')).toBe('');expect(unnamedApproachName('PATH_SEGMENT')).toBe('');
      expect(()=>unnamedApproachesEnabled({CLIMBING_UNNAMED_APPROACHES:'on'})).toThrow();
    }finally{applyUnnamedApproaches({});}
  });
});

// e7 2026-11-22 (in the user's stead): the 11-18 media sync's invented chains and the empty legacy husks they hold.
describe('the supervised placeholder archive',()=>{
  const legacy=()=>`climbing_ingest:${randomUUID()}:${randomUUID()}`;
  const place=(kind:'REGION'|'AREA'|'SECTOR'|'BOULDER'|'PROBLEM',name:string,parentId:string|null,key=legacy())=>newSourceRecord(randomUUID(),
    {key,revision:1,withdrawn:false,claimIds:[],fields:{...emptySourceFields(kind,name),parentId}});
  const chain=()=>{const region=place('REGION','Unnamed problem · sector · area · region',null),area=place('AREA','Unnamed problem · sector · area',region.record.id);
    const sector=place('SECTOR','Unnamed problem · sector',area.record.id),problem=place('PROBLEM','Unnamed problem',sector.record.id);return [region,area,sector,problem];};
  it('archives an exact, legacy-only, unreferenced placeholder chain and changes nothing but its stage',()=>{
    const states=chain(),plan=planArchivePlaceholders(graph(...states),states.map(s=>s.record.id),new Set());
    expect(plan.changed.size).toBe(4);
    for(const before of states){const after=plan.changed.get(before.record.id)!;
      expect(after.record).toMatchObject({stage:'ARCHIVED',name:before.record.name,parentId:before.record.parentId,revision:before.record.revision+1});
      expect(after.beforeArchiveStage).toBe(before.record.stage);expect(ClimbingRecordSchema.safeParse(after.record).success).toBe(true);}
    expect(plan.entries.map(e=>e.kind).sort()).toEqual(['AREA','PROBLEM','REGION','SECTOR']);
  });
  it('refuses the whole list when anything fails: a live reference, a producer key, a real name or a person',()=>{
    const ids=(states:RecordState[])=>states.map(s=>s.record.id);
    const referenced=chain(),live=place('PROBLEM','Fissura',referenced[2]!.record.id);
    expect(()=>planArchivePlaceholders(graph(...referenced,live),ids(referenced),new Set())).toThrow(/referenced by live/);
    const delivered=chain();delivered[3]!.contributions[0]={...delivered[3]!.contributions[0]!,key:`rocksuite:${randomUUID()}:${randomUUID()}`};
    expect(()=>planArchivePlaceholders(graph(...delivered),ids(delivered),new Set())).toThrow(/current producer delivery/);
    const named=chain(),real=place('PROBLEM','Fissura',named[2]!.record.id);
    expect(()=>planArchivePlaceholders(graph(...named,real),[...ids(named),real.record.id],new Set())).toThrow(/not a placeholder/);
    const touched=chain();
    expect(()=>planArchivePlaceholders(graph(...touched),ids(touched),new Set([touched[1]!.record.id]))).toThrow(/a person created or changed it/);
    expect(()=>planArchivePlaceholders(graph(),[],new Set())).toThrow(/distinct record ids/);
  });
});
