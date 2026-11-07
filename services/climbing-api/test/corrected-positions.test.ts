import {createHash,randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {editRecord,newSourceRecord,type RecordState} from '../../../src/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';
import {humanCorrectedPoint,humanCorrectedPositions} from '../src/corrected-positions.js';
import {createClimbingServer,type CoreStore} from '../src/server.js';
import type {AuthorizationProvider} from '../src/authorization.js';

const SOURCE='source-a',MOVED:[number,number]=[-9.4012,38.7009];
const geo=(coordinates:[number,number])=>({type:'Point' as const,coordinates});
function sketched(id:string,subjectId:string,sourceId=SOURCE):RecordState{
  const fields=emptySourceFields('BOULDER','Bloco '+subjectId);
  fields.visibility='MEMBERS';fields.stage='DEVELOPMENT_ADVANCED';fields.sources=[{sourceId,subjectId}];
  fields.spatial={point:geo([-9.4,38.7]),footprint:null,horizontalUncertaintyMetres:120,precision:'SKETCH',evidenceIds:[]};
  return newSourceRecord(id,{key:'climbing_ingest:'+sourceId+':'+subjectId,revision:1,withdrawn:false,fields,claimIds:[]});
}
const moved=(state:RecordState,point:[number,number]=MOVED,uncertainty:number|null=null)=>editRecord(state,{mutationId:randomUUID(),expectedRevision:state.record.revision,reset:[],
  patch:{spatial:{...state.record.spatial,point:geo(point),horizontalUncertaintyMetres:uncertainty,precision:uncertainty===null?'UNKNOWN':uncertainty<=10?'PRECISE':'APPROXIMATE',evidenceIds:[]}}});

describe('human-corrected positions of a source',()=>{
  it('reports a point a person moved away from the sketch projection, with its stated accuracy',()=>{
    const state=moved(sketched('b1','subject-1'),MOVED,8);
    expect(humanCorrectedPoint(state)).toEqual({point:MOVED,uncertaintyMetres:8});
    expect(humanCorrectedPositions(SOURCE,[{state,correctedAt:'2026-11-07T10:00:00.000Z'}]))
      .toEqual([{subjectId:'subject-1',point:MOVED,uncertaintyMetres:8,correctedAt:'2026-11-07T10:00:00.000Z'}]);
    expect(humanCorrectedPoint(moved(sketched('b2','subject-2')))).toEqual({point:MOVED,uncertaintyMetres:null});
  });
  it('leaves out records whose point still comes from the source, even when another spatial field was corrected',()=>{
    const untouched=sketched('b1','subject-1');
    expect(humanCorrectedPoint(untouched)).toBeNull();
    const outlined=editRecord(untouched,{mutationId:randomUUID(),expectedRevision:untouched.record.revision,reset:[],
      patch:{spatial:{...untouched.record.spatial,footprint:{type:'Polygon',coordinates:[[[-9.4,38.7],[-9.3999,38.7],[-9.3999,38.7001],[-9.4,38.7]]]}}}});
    expect(humanCorrectedPoint(outlined)).toBeNull();
    const restored=editRecord(moved(untouched),{mutationId:randomUUID(),expectedRevision:untouched.record.revision+1,patch:{},reset:['spatial']});
    expect(humanCorrectedPoint(restored)).toBeNull();
    expect(humanCorrectedPositions(SOURCE,[untouched,outlined,restored].map(state=>({state,correctedAt:'2026-11-07T10:00:00Z'})))).toEqual([]);
  });
  it('keys each position by this source\'s subject and skips archived records and other sources',()=>{
    const merged=moved(sketched('b1','subject-1'));
    merged.record.sources=[{sourceId:SOURCE,subjectId:'subject-1'},{sourceId:'other-source',subjectId:'elsewhere'},{sourceId:SOURCE,subjectId:'subject-1b'}];
    const archived=editRecord(moved(sketched('b2','subject-2')),{mutationId:randomUUID(),expectedRevision:2,patch:{stage:'ARCHIVED'},reset:[]});
    const positions=humanCorrectedPositions(SOURCE,[{state:archived,correctedAt:'2026-11-07T10:00:00Z'},{state:merged,correctedAt:'2026-11-06T09:30:00+01:00'}]);
    expect(positions.map(p=>p.subjectId)).toEqual(['subject-1','subject-1b']);
    expect(positions[0]!.correctedAt).toBe('2026-11-06T08:30:00.000Z');
    expect(humanCorrectedPositions('other-source',[{state:merged,correctedAt:'2026-11-07T10:00:00Z'}])).toEqual([{subjectId:'elsewhere',point:MOVED,uncertaintyMetres:null,correctedAt:'2026-11-07T10:00:00.000Z'}]);
  });
});

describe('corrected positions route',()=>{
  const token=(fill:number)=>Buffer.alloc(32,fill).toString('base64url'),sha=(value:string)=>createHash('sha256').update(value).digest('hex');
  const clients=[{id:'rockdev' as const,tokenSha256:sha(token(1))},{id:'rockdb' as const,tokenSha256:sha(token(2))}];
  const producers=[{id:'rockingest' as const,tokenSha256:sha(token(3))},{id:'rockdev' as const,tokenSha256:sha(token(4))}];
  const authorization:AuthorizationProvider={authorize:vi.fn(async()=>{throw Error('No human credential on this route');})};
  const fixture=(intake=true)=>{
    const positions=[{subjectId:'subject-1',point:MOVED,uncertaintyMetres:null,correctedAt:'2026-11-07T10:00:00.000Z'}];
    const store={correctedPositions:vi.fn(async()=>positions)} as unknown as CoreStore;
    const server=createClimbingServer({store,authorization,clients,...(intake?{sourceIntake:{clients:producers,service:{receive:vi.fn(async()=>{throw Error('unused');})}}}:{})});
    return {server,store,positions};
  };
  it('serves the list to the ingest producer only, with its own machine credential',async()=>{
    const {server,store,positions}=fixture();try{
      const ok=await server.inject({method:'GET',url:'/v1/climbing/sources/'+SOURCE+'/corrected-positions',headers:{authorization:'Bearer '+token(3)}});
      expect(ok.statusCode).toBe(200);expect(ok.json()).toEqual({sourceId:SOURCE,positions});
      expect(store.correctedPositions).toHaveBeenCalledWith(SOURCE);
      expect(ok.headers['cache-control']).toBe('no-store');
      for(const headers of [{authorization:'Bearer '+token(4)},{authorization:'Bearer '+token(1)},{authorization:'Bearer '+token(2)},{},
        {authorization:'Bearer '+token(3),cookie:'session=1'},{authorization:'Bearer '+token(3),'x-topomare-climbing-credential':'abc'}]){
        expect((await server.inject({method:'GET',url:'/v1/climbing/sources/'+SOURCE+'/corrected-positions',headers})).statusCode).toBe(401);
      }
      expect(vi.mocked(store.correctedPositions)).toHaveBeenCalledTimes(1);
      expect((await server.inject({method:'GET',url:'/v1/climbing/sources/'+SOURCE+'/corrected-positions?extra=1',headers:{authorization:'Bearer '+token(3)}})).statusCode).toBe(400);
      expect((await server.inject({method:'GET',url:'/v1/climbing/sources/'+encodeURIComponent('bad source')+'/corrected-positions',headers:{authorization:'Bearer '+token(3)}})).statusCode).toBe(400);
      expect(authorization.authorize).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('does not exist without producer credentials',async()=>{
    const {server}=fixture(false);try{
      expect((await server.inject({method:'GET',url:'/v1/climbing/sources/'+SOURCE+'/corrected-positions',headers:{authorization:'Bearer '+token(3)}})).statusCode).toBe(404);
    }finally{await server.close();}
  });
});
