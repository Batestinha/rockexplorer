import {SourceLedgerConflict} from '../src/source-ledger.js';
import {ClimbingClient} from '../../../src/climbing/client.js';
import {ClimbRulesRefusal} from '../../../dist/climbing/climb-delivery.js';
import {describe,it,expect,vi} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {climbingDecisionBody,type ClimbingAuthorizationRequest,type ClimbingAuthorizationResponse} from '@topomare/climbing-authorization';
import {ClimbingRecordSchema} from '../../../src/climbing/model.js';
import {parentCandidates} from '../../../src/climbing/parent-candidates.js';
import {ClimbingExplorerIndex} from '../../../src/climbing/explorer.js';
import {PlatformAuthorization,AuthorizationFailure,type AuthorizationProvider} from '../src/authorization.js';
import {createClimbingServer,type CoreStore} from '../src/server.js';
import {sourcePayload} from './source-fixtures.js';

const editorToken=Buffer.alloc(32,1).toString('base64url'),viewerToken=Buffer.alloc(32,2).toString('base64url');
const user=randomUUID(),decisionId=randomUUID();
const clients=[{id:'rockdev' as const,tokenSha256:createHash('sha256').update(editorToken).digest('hex')},
  {id:'rockdb' as const,tokenSha256:createHash('sha256').update(viewerToken).digest('hex')}];
const headers=(token=editorToken)=>({authorization:'Bearer '+token,
  'x-topomare-climbing-credential':Buffer.from(JSON.stringify({kind:'BEARER',authorization:'Bearer synthetic-human'})).toString('base64url')});
const record=ClimbingRecordSchema.parse({id:'region',revision:1,kind:'REGION',name:'Place',description:'',parentId:null,visibility:'PUBLIC',
  stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
function fixture(sourceIntake?:Parameters<typeof createClimbingServer>[0]['sourceIntake'],maintenanceClients?:Parameters<typeof createClimbingServer>[0]['maintenanceClients'],climbIntake?:Parameters<typeof createClimbingServer>[0]['climbIntake'],approachEvidence?:Parameters<typeof createClimbingServer>[0]['approachEvidence']){
  const policy={schemaVersion:1 as const,revision:1,distances:{sectorMetres:50,areaMetres:500,regionMetres:5000},updatedAt:new Date().toISOString(),updatedBy:null};
  const changes={SECTOR:{created:0,retired:0,movedMembers:0},AREA:{created:0,retired:0,movedMembers:0},REGION:{created:0,retired:0,movedMembers:0}};
  const store={assemblySnapshot:vi.fn(async(sourceId:string)=>({sourceId,aliases:[],records:[],heads:[],imports:[]})),
    importSummary:vi.fn(async(sourceId:string|null)=>({contract:'rocksuite.import-summary.v1' as const,sourceId,imported:0,complete:0,incomplete:0,through:'0'})),record:vi.fn(async()=>record),page:vi.fn(async()=>({records:[record],next:null})),changes:vi.fn(async()=>({changes:[],next:'0',hasMore:false})),
    sharing:vi.fn(async()=>({id:record.id,revision:record.revision,stage:record.stage,audiences:['PUBLIC','MEMBERS','PRIVATE'] as ('PUBLIC'|'MEMBERS'|'PRIVATE')[]})),
    access:vi.fn(async()=>{throw Error('No access command in this fixture');}),
    parentCandidates:vi.fn(async()=>parentCandidates(new ClimbingExplorerIndex([{record,updatedAt:new Date().toISOString()}],new Map(),'1'),
      {kind:'REGION',longitude:0,latitude:0},async rows=>rows.map(r=>({id:r.id,covers:false,distanceMetres:null})))),
    sourceReview:vi.fn(async()=>({id:record.id,revision:record.revision,evidence:{id:record.id,revision:record.revision,facts:[]},sources:[],fields:[]})),
    correctedPositions:vi.fn(async()=>[]),
    groupingPolicy:vi.fn(async()=>policy),previewGrouping:vi.fn(async()=>({schemaVersion:1 as const,expectedRevision:1,distances:policy.distances,stateSha256:'a'.repeat(64),changes})),
    applyGrouping:vi.fn(async()=>({schemaVersion:1 as const,mutationId:randomUUID(),policy,changes})),
    explorer:vi.fn(async()=>new ClimbingExplorerIndex([{record,updatedAt:new Date().toISOString()}],new Map([['old-region','region']]),'1')),
    evidence:vi.fn(async()=>({id:record.id,revision:record.revision,facts:[]})),
    replica:vi.fn(async()=>({consumer:'rockdb-community' as const,through:'0',hasMore:false,entries:[]})),
    create:vi.fn(async()=>({record,sequence:'1',replayed:false})),edit:vi.fn(async()=>({record,sequence:'2',replayed:false})),
    observe:vi.fn(async()=>({record,sequence:'2',replayed:false})),
    field:vi.fn(async()=>({record,sequence:'2',replayed:false})),
    attachMedia:vi.fn(async()=>({record,sequence:'2',replayed:false})),
    merge:vi.fn(async()=>({record,sequence:'3',replayed:false})),batch:vi.fn(async()=>({records:[record],sequence:'4',replayed:false})),
    reviewReceipts:vi.fn(async()=>[])} satisfies CoreStore;
  const authorization:AuthorizationProvider={authorize:vi.fn(async input=>({contract:'topomare.climbing.authorization.v1',requestId:randomUUID(),
    allowed:true,actor:{id:user,displayName:'Test'},visibilities:input.application==='catalog'?['PUBLIC','MEMBERS']:['PUBLIC','MEMBERS','PRIVATE'],
    evidence:{decisionId,issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),decisionSha256:'a'.repeat(64)}}))};
  return {store,authorization,server:createClimbingServer({store,authorization,clients,...(approachEvidence?{approachEvidence}:{}),...(climbIntake?{climbIntake}:{}),...(sourceIntake?{sourceIntake}:{}),...(maintenanceClients?{maintenanceClients}:{})})};
}
describe('climbing service authority boundary',()=>{
  it('advertises effective owner writer capabilities only to the scoped Rockingest producer',async()=>{
    const token=Buffer.alloc(32,9).toString('base64url'),never=vi.fn();
    const available={contract:'rocksuite.climb-delivery-capabilities.v1' as const,rulesVersion:8 as const,
      pendingSourceLines:true,markedCliffPlacement:false,markedPublicReview:false};
    const capabilities=vi.fn(()=>available);
    const {server,authorization}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],
      service:{receive:never}},undefined,{receive:never,receipt:never,capabilities});
    const url='/v1/climbing/climb-delivery-capabilities',auth={authorization:'Bearer '+token};
    try{
      for(const invalid of [{},headers(),headers(viewerToken),{...auth,cookie:'browser=1'}])
        expect((await server.inject({method:'GET',url,headers:invalid})).statusCode).toBe(401);
      expect(capabilities).not.toHaveBeenCalled();
      const response=await server.inject({method:'GET',url,headers:auth});
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(available);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(authorization.authorize).not.toHaveBeenCalled();expect(never).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('negotiates documentary capability without changing old strict capabilities or accepting query/cookie credentials',async()=>{
    const token=Buffer.alloc(32,9).toString('base64url'),never=vi.fn();
    const state={contract:'rocksuite.climb-delivery-documentary-capability.v1' as const,documentaryPhotos:false};
    const documentaryCapability=vi.fn(()=>state);
    const {server,authorization}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],
      service:{receive:never}},undefined,{receive:never,receipt:never,documentaryCapability});
    const url='/v1/climbing/climb-delivery-documentary-capability',auth={authorization:'Bearer '+token};
    try{
      for(const invalid of [{},headers(),headers(viewerToken),{...auth,cookie:'browser=1'}])
        expect((await server.inject({method:'GET',url,headers:invalid})).statusCode).toBe(401);
      expect((await server.inject({method:'GET',url:url+'?enable=true',headers:auth})).statusCode).toBe(400);
      expect(documentaryCapability).not.toHaveBeenCalled();
      const first=await server.inject({method:'GET',url,headers:auth});
      expect(first.json()).toEqual(state);expect(first.headers['cache-control']).toBe('no-store');
      state.documentaryPhotos=true;
      expect((await server.inject({method:'GET',url,headers:auth})).json()).toEqual(state);
      expect(authorization.authorize).not.toHaveBeenCalled();expect(never).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('keeps raw trail evidence read-only and behind the existing producer credential',async()=>{
    const token=Buffer.alloc(32,9).toString('base64url'),never=vi.fn(async()=>{throw Error('Unexpected record mutation');}),
      sourceId=randomUUID(),payload={requestId:randomUUID(),point:[-8,40]},proof={contract:'rocksuite.approach-evidence.v1'},
      evidence=vi.fn(async()=>proof),{server,store}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],
        service:{receive:never}},undefined,{receive:never,receipt:never},{evidence:evidence as never});
    const url=`/v1/climbing/sources/${sourceId}/approach-evidence`,auth={authorization:'Bearer '+token};
    try{
      for(const invalid of [{},headers(),{...auth,cookie:'browser=1'}])expect((await server.inject({method:'POST',url,headers:invalid,payload})).statusCode).toBe(401);
      expect(evidence).not.toHaveBeenCalled();
      const result=await server.inject({method:'POST',url,headers:auth,payload});
      expect(result.statusCode).toBe(200);expect(result.json()).toEqual(proof);expect(result.headers['cache-control']).toContain('no-store');
      expect(evidence).toHaveBeenCalledExactlyOnceWith(sourceId,payload);
      expect((await server.inject({method:'POST',url,headers:auth,payload:{padding:'x'.repeat(32*1024+1)}})).statusCode).toBe(413);
      expect(never).not.toHaveBeenCalled();expect(store.batch).not.toHaveBeenCalled();expect(store.create).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('hands the editor workspace over in pages of one snapshot, only to the audience it was made for',async()=>{
    const {server,store,authorization}=fixture();try{
      const index=(epoch:string)=>new ClimbingExplorerIndex([{record,updatedAt:'2026-12-26T00:00:00.000Z'}],new Map(),epoch);
      const first=index('1');store.explorer.mockResolvedValue(first);
      for(const url of ['/v1/climbing/editor/workspace/manifest','/v1/climbing/editor/workspace/pages/11111111-1111-4111-8111-111111111111/0'])
        expect((await server.inject({method:'GET',url,headers:headers(viewerToken)})).statusCode).toBe(403);
      expect(store.explorer).not.toHaveBeenCalled();
      const whole=(await server.inject({method:'GET',url:'/v1/climbing/editor/workspace',headers:headers()})).json();
      const manifest=(await server.inject({method:'GET',url:'/v1/climbing/editor/workspace/manifest',headers:headers()})).json();
      expect(manifest).toMatchObject({schemaVersion:1,contract:'rockexplorer.editor-workspace-manifest.v1',revision:whole.revision,pages:1,
        counts:{places:1,access:0,ropedClimbs:0,problems:0}});
      expect(store.explorer).toHaveBeenLastCalledWith(['PUBLIC','MEMBERS','PRIVATE'],true);
      // The same snapshot answers the same manifest; its page holds what the whole answer holds.
      expect((await server.inject({method:'GET',url:'/v1/climbing/editor/workspace/manifest',headers:headers()})).json()).toEqual(manifest);
      const page=await server.inject({method:'GET',url:`/v1/climbing/editor/workspace/pages/${manifest.token}/0`,headers:headers()});
      expect(page.statusCode).toBe(200);
      expect(page.json()).toEqual({schemaVersion:1,contract:'rockexplorer.editor-workspace-page.v1',token:manifest.token,page:0,
        places:whole.places,access:[],ropedClimbs:[],problems:whole.problems});
      expect(manifest.bytes).toBe(Buffer.byteLength(page.body));
      // A page beyond the last, a token nobody was given, and a query are refused.
      for(const url of [`/v1/climbing/editor/workspace/pages/${manifest.token}/1`,'/v1/climbing/editor/workspace/pages/22222222-2222-4222-8222-222222222222/0']){
        const refused=await server.inject({method:'GET',url,headers:headers()});
        expect(refused.statusCode).toBe(409);expect(refused.json()).toEqual({error:'workspace_changed'});
      }
      expect((await server.inject({method:'GET',url:'/v1/climbing/editor/workspace/manifest?x=1',headers:headers()})).statusCode).toBe(400);
      // A newer snapshot gets its own token; a reader halfway through the older one still gets its pages.
      store.explorer.mockResolvedValue(index('2'));
      const newer=(await server.inject({method:'GET',url:'/v1/climbing/editor/workspace/manifest',headers:headers()})).json();
      expect(newer.token).not.toBe(manifest.token);expect(newer.scope).toBe(manifest.scope);expect(newer.revision).not.toBe(manifest.revision);
      expect((await server.inject({method:'GET',url:`/v1/climbing/editor/workspace/pages/${manifest.token}/0`,headers:headers()})).json().places).toEqual(whole.places);
      // Someone who may see less is another audience: the token says nothing to them, and their manifest is their own.
      vi.mocked(authorization.authorize).mockImplementation(async()=>({contract:'topomare.climbing.authorization.v1',requestId:randomUUID(),
        allowed:true,actor:{id:user,displayName:'Test'},visibilities:['PUBLIC'],
        evidence:{decisionId,issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),decisionSha256:'a'.repeat(64)}}));
      expect((await server.inject({method:'GET',url:`/v1/climbing/editor/workspace/pages/${newer.token}/0`,headers:headers()})).statusCode).toBe(409);
      store.explorer.mockResolvedValue(index('3'));
      const narrow=(await server.inject({method:'GET',url:'/v1/climbing/editor/workspace/manifest',headers:headers()})).json();
      expect(narrow.scope).not.toBe(manifest.scope);expect(narrow.token).not.toBe(newer.token);
      expect(store.explorer).toHaveBeenLastCalledWith(['PUBLIC'],true);
    }finally{await server.close();}
  });
  it('is read whole by the shared client, page by page, and once for an unchanged snapshot',async()=>{
    const {server,store}=fixture();try{
      const rows=[record,...Array.from({length:40},(_,i)=>ClimbingRecordSchema.parse({...record,id:'boulder-'+i,kind:'BOULDER',parentId:'region',name:'Boulder '+i,description:'x'.repeat(400)}))];
      const index=(epoch:string)=>new ClimbingExplorerIndex(rows.map(row=>({record:row,updatedAt:'2026-12-26T00:00:00.000Z'})),new Map(),epoch);
      store.explorer.mockResolvedValue(index('1'));
      const asked:string[]=[];
      const transport:typeof fetch=async(input,init)=>{
        const url=new URL(String(input));asked.push(url.pathname);
        const answer=await server.inject({method:'GET',url:url.pathname+url.search,headers:init?.headers as Record<string,string>});
        return new Response(answer.body,{status:answer.statusCode,headers:{'content-type':String(answer.headers['content-type']??'application/json')}});
      };
      const client=new ClimbingClient('https://climbing.internal',editorToken,transport);
      const credential=Buffer.from(JSON.stringify({kind:'BEARER',authorization:'Bearer synthetic-human'})).toString('base64url');
      const whole=(await server.inject({method:'GET',url:'/v1/climbing/editor/workspace',headers:headers()})).json();
      const read=await client.editorWorkspace(credential);
      expect(JSON.parse(JSON.stringify(read))).toEqual(whole);expect(read.places).toHaveLength(41);
      expect(asked[0]).toBe('/v1/climbing/editor/workspace/manifest');expect(asked.slice(1).every(path=>path.includes('/pages/'))).toBe(true);
      asked.length=0;
      expect(await client.editorWorkspace(credential)).toBe(read);
      expect(asked).toEqual(['/v1/climbing/editor/workspace/manifest']);
      // The owner's next snapshot is read anew.
      store.explorer.mockResolvedValue(index('2'));
      const next=await client.editorWorkspace(credential);
      expect(next).not.toBe(read);expect(next.revision).not.toBe(read.revision);expect(next.places).toHaveLength(41);
      client.forgetWorkspaces();
    }finally{await server.close();}
  });
  it('serves editor map and detail from the same authorized owner graph, including archive, before any application lookup',async()=>{
    const {server,store,authorization}=fixture();try{
      for(const path of ['/v1/climbing/editor/places','/v1/climbing/editor/place?id=old-region','/v1/climbing/editor/parent-candidates?kind=REGION&longitude=0&latitude=0','/v1/climbing/editor/place-list','/v1/climbing/editor/source?id=region']){
        expect((await server.inject({method:'GET',url:path,headers:headers(viewerToken)})).statusCode).toBe(403);
      }
      expect(store.explorer).not.toHaveBeenCalled();expect(store.parentCandidates).not.toHaveBeenCalled();
      const parents=await server.inject({method:'GET',url:'/v1/climbing/editor/parent-candidates?kind=REGION&longitude=0&latitude=0',headers:headers()});
      expect(parents.statusCode).toBe(200);expect(parents.json().candidates).toEqual([]);
      expect(store.parentCandidates).toHaveBeenCalledWith(['PUBLIC','MEMBERS','PRIVATE'],{kind:'REGION',longitude:'0',latitude:'0'});
      const detail=await server.inject({method:'GET',url:'/v1/climbing/editor/place?id=old-region',headers:headers()});
      expect(detail.statusCode).toBe(200);expect(detail.json().place.record).toEqual(record);
      expect(store.explorer).toHaveBeenCalledWith(['PUBLIC','MEMBERS','PRIVATE'],true);
      const page=await server.inject({method:'GET',url:'/v1/climbing/editor/places?view=CHILDREN',headers:headers()});
      expect(page.statusCode).toBe(200);expect(page.json().places).toMatchObject([{placeId:'region'}]);
      const longAlias='source:'+ '岩'.repeat(150);
      expect((await server.inject({method:'GET',url:'/v1/climbing/records/'+encodeURIComponent(longAlias),headers:headers()})).statusCode).toBe(200);
      expect(store.record).toHaveBeenCalledWith(longAlias,['PUBLIC','MEMBERS','PRIVATE'],false);
      store.explorer.mockClear();vi.mocked(authorization.authorize).mockRejectedValue(new AuthorizationFailure(403));
      expect((await server.inject({method:'GET',url:'/v1/climbing/editor/places',headers:headers()})).statusCode).toBe(403);
      expect(store.explorer).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('keeps editor inventory and archived records behind the original editor credential',async()=>{
    const {server,store,authorization}=fixture();try{
      expect((await server.inject({method:'GET',url:'/v1/climbing/editor/browse',headers:headers(viewerToken)})).statusCode).toBe(403);
      expect(store.explorer).not.toHaveBeenCalled();
      const result=await server.inject({method:'GET',url:'/v1/climbing/editor/browse?archive=ALL',headers:headers()});
      expect(result.statusCode).toBe(200);expect(result.json().nodes).toMatchObject([{nodeId:'place:region'}]);
      expect(store.explorer).toHaveBeenCalledWith(['PUBLIC','MEMBERS','PRIVATE'],true);
      vi.mocked(authorization.authorize).mockRejectedValue(new AuthorizationFailure(403));store.explorer.mockClear();
      expect((await server.inject({method:'GET',url:'/v1/climbing/editor/browse',headers:headers()})).statusCode).toBe(403);
      expect(store.explorer).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('authorizes a field edit with its existing editor grant and rejects viewer writes',async()=>{
    const {server,store,authorization}=fixture();try{
      const payload={mutationId:randomUUID(),expectedRevision:1,field:'NAME',value:'Edited place'};
      expect((await server.inject({method:'POST',url:'/v1/climbing/records/region/fields',headers:headers(),payload})).statusCode).toBe(200);
      expect(authorization.authorize).toHaveBeenCalledWith(expect.objectContaining({permission:'rockdev.location.transition',bodySha256:expect.any(String)}));
      expect(store.field).toHaveBeenCalledWith(expect.objectContaining({id:user}),'region',payload);
      store.field.mockClear();
      expect((await server.inject({method:'POST',url:'/v1/climbing/records/region/fields',headers:headers(viewerToken),payload})).statusCode).toBe(403);
      expect(store.field).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('uses existing granular grants and rejects rewritten provenance before a mutation',async()=>{
    const {server,store,authorization}=fixture();try{
      const stage={mutationId:randomUUID(),expectedRevision:1,patch:{stage:'DEVELOPMENT_STARTED'},reset:[]};
      expect((await server.inject({method:'PATCH',url:'/v1/climbing/records/region',headers:headers(),payload:stage})).statusCode).toBe(200);
      expect(authorization.authorize).toHaveBeenCalledWith(expect.objectContaining({permission:'rockdev.location.transition'}));
      expect(vi.mocked(authorization.authorize).mock.calls.some(([input])=>input.permission==='rockdev.curate')).toBe(false);
      store.edit.mockClear();
      for(const patch of [{sources:[]},{generated:true},{establishment:[]},{media:[]}]){
        expect((await server.inject({method:'PATCH',url:'/v1/climbing/records/region',headers:headers(),payload:{...stage,patch}})).statusCode).toBe(409);
      }
      expect(store.edit).not.toHaveBeenCalled();
      const observation={mutationId:randomUUID(),expectedRevision:1,observation:{origin:'FIELD',presence:'PRESENT',position:null,
        horizontalUncertaintyMetres:null,containingArea:null,observedAt:new Date().toISOString()}};
      expect((await server.inject({method:'POST',url:'/v1/climbing/records/region/observations',headers:headers(),payload:observation})).statusCode).toBe(200);
      expect(store.observe).toHaveBeenCalledWith(expect.objectContaining({id:user,scope:['PUBLIC','MEMBERS','PRIVATE']}),'region',observation);
    }finally{await server.close();}
  });
  it('isolates read-only maintenance from human and producer authority',async()=>{
    const token=Buffer.alloc(32,8).toString('base64url'),editor=Buffer.alloc(32,9).toString('base64url'),{server,store,authorization}=fixture(undefined,[
      {id:'rockdb-community',tokenSha256:createHash('sha256').update(token).digest('hex')},
      {id:'rockdev-cache',tokenSha256:createHash('sha256').update(editor).digest('hex')},
    ]);
    try{
      for(const h of [headers(),headers(viewerToken),headers(token),{authorization:'Bearer '+token,cookie:'session=human'}])
        expect((await server.inject({method:'GET',url:'/internal/v1/climbing/replica',headers:h})).statusCode).toBe(401);
      expect(store.replica).not.toHaveBeenCalled();
      expect((await server.inject({method:'GET',url:'/internal/v1/climbing/replica?after=7&limit=20',headers:{authorization:'Bearer '+token}})).statusCode).toBe(200);
      expect(store.replica).toHaveBeenCalledWith('rockdb-community','7',20);expect(authorization.authorize).not.toHaveBeenCalled();
      expect((await server.inject({method:'GET',url:'/internal/v2/climbing/replica?after=7&limit=20',headers:{authorization:'Bearer '+token}})).statusCode).toBe(200);
      expect(store.replica).toHaveBeenCalledWith('rockdb-community','7',20,2);
      for(const h of [headers(),{authorization:'Bearer '+token,cookie:'session=human'}])
        expect((await server.inject({method:'GET',url:'/internal/v2/climbing/replica',headers:h})).statusCode).toBe(401);
      expect((await server.inject({method:'GET',url:'/internal/v2/climbing/replica',headers:{authorization:'Bearer '+editor}})).statusCode).toBe(403);
      expect((await server.inject({method:'GET',url:'/v1/climbing/records',headers:headers(token)})).statusCode).toBe(401);
      expect((await server.inject({method:'POST',url:'/v1/climbing/records',headers:headers(token),payload:{}})).statusCode).toBe(401);
      expect(store.create).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('rejects missing, mixed and forged machine credentials before any data observation',async()=>{
    const {server,store,authorization}=fixture();try{
      for(const h of [{},{...headers(),cookie:'session=x'},headers(Buffer.alloc(32,3).toString('base64url'))]){
        expect((await server.inject({method:'GET',url:'/v1/climbing/records',headers:h})).statusCode).toBe(401);
      }
      expect(store.page).not.toHaveBeenCalled();expect(authorization.authorize).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('uses Platform scope for the viewer and denies viewer mutations',async()=>{
    const {server,store}=fixture();try{
      expect((await server.inject({method:'GET',url:'/v1/climbing/records',headers:headers(viewerToken)})).statusCode).toBe(200);
      expect(store.page).toHaveBeenCalledWith(['PUBLIC','MEMBERS'],'',100,false);
      expect((await server.inject({method:'GET',url:'/v1/climbing/records?includeArchived=true',headers:headers(viewerToken)})).statusCode).toBe(403);
      expect((await server.inject({method:'GET',url:'/v1/climbing/records/region?includeArchived=true',headers:headers(viewerToken)})).statusCode).toBe(403);
      expect(store.page).toHaveBeenCalledTimes(1);expect(store.record).not.toHaveBeenCalled();
      expect((await server.inject({method:'PATCH',url:'/v1/climbing/records/region',headers:headers(viewerToken),payload:{}})).statusCode).toBe(403);
      expect(store.edit).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('authorizes shared explorer reads and resolves old links without trusting caller scope',async()=>{
    const {server,store,authorization}=fixture();try{
      const result=await server.inject({method:'GET',url:'/v1/climbing/explorer/detail?id=old-region',headers:headers(viewerToken)});
      expect(result.statusCode).toBe(200);expect(result.json().id).toBe('region');
      expect(store.explorer).toHaveBeenCalledWith(['PUBLIC','MEMBERS'],false);
      const editor=await server.inject({method:'GET',url:'/v1/climbing/explorer/detail?id=old-region',headers:headers()});
      expect(editor.statusCode).toBe(200);
      expect(store.explorer).toHaveBeenCalledWith(['PUBLIC','MEMBERS','PRIVATE'],'live');
      expect((await server.inject({method:'GET',url:'/v1/climbing/explorer?visibility=PRIVATE',headers:headers(viewerToken)})).statusCode).toBe(400);
      vi.mocked(authorization.authorize).mockRejectedValue(new AuthorizationFailure(403));store.explorer.mockClear();
      expect((await server.inject({method:'GET',url:'/v1/climbing/explorer/snapshot',headers:headers(viewerToken)})).statusCode).toBe(403);
      expect(store.explorer).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('records the verified actor and binds the exact edit bytes; outage fails closed',async()=>{
    const {server,store,authorization}=fixture();try{
      const edit={mutationId:randomUUID(),expectedRevision:1,patch:{name:'Corrected'},reset:[]};
      const result=await server.inject({method:'PATCH',url:'/v1/climbing/records/region',headers:headers(),payload:edit});
      expect(result.statusCode).toBe(200);expect(store.edit).toHaveBeenCalledWith(expect.objectContaining({id:user,decisionId,scope:['PUBLIC','MEMBERS','PRIVATE']}),'region',edit);
      expect(authorization.authorize).toHaveBeenCalledWith(expect.objectContaining({application:'rockdev',permission:'rockdev.curate',method:'PATCH',bodySha256:expect.stringMatching(/^[a-f0-9]{64}$/u)}));
      vi.mocked(authorization.authorize).mockRejectedValue(new AuthorizationFailure(503));
      expect((await server.inject({method:'GET',url:'/v1/climbing/records',headers:headers()})).statusCode).toBe(503);
      expect(store.page).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('authorizes an atomic editor batch and rejects inconsistent edits before the owner transaction',async()=>{
    const {server,store,authorization}=fixture();try{
      const batch={mutationId:randomUUID(),commands:[{operation:'EDIT',id:'region',edit:{expectedRevision:1,patch:{name:'Updated'},reset:[]}}]};
      expect((await server.inject({method:'POST',url:'/v1/climbing/commands',headers:headers(viewerToken),payload:batch})).statusCode).toBe(403);
      expect(store.batch).not.toHaveBeenCalled();
      expect((await server.inject({method:'POST',url:'/v1/climbing/commands',headers:headers(),payload:{contract:'rocksuite.editor-command.v2',command:batch}})).statusCode).toBe(200);
      expect(store.batch).toHaveBeenCalledWith(expect.objectContaining({id:user,decisionId}),batch);
      expect(authorization.authorize).toHaveBeenCalledWith(expect.objectContaining({permission:'rockdev.curate',method:'POST',path:'/v1/climbing/commands'}));
      const invalid={...batch,commands:[{...batch.commands[0]!,edit:{...batch.commands[0]!.edit,reset:['name']}}]};
      expect((await server.inject({method:'POST',url:'/v1/climbing/commands',headers:headers(),payload:{contract:'rocksuite.editor-command.v2',command:invalid}})).statusCode).toBe(400);
      expect(store.batch).toHaveBeenCalledTimes(1);
    }finally{await server.close();}
  });
  it('requires a current administrator decision for a grouping preview or change',async()=>{
    const {server,store,authorization}=fixture();try{
      const request={expectedRevision:1,distances:{sectorMetres:50,areaMetres:500,regionMetres:5000}};
      expect((await server.inject({method:'POST',url:'/v1/climbing/grouping-policy/preview',headers:headers(),payload:request})).statusCode).toBe(200);
      expect(authorization.authorize).toHaveBeenCalledWith(expect.objectContaining({permission:'rockdev.admin',path:'/v1/climbing/grouping-policy/preview'}));
      vi.mocked(authorization.authorize).mockRejectedValue(new AuthorizationFailure(403));
      expect((await server.inject({method:'POST',url:'/v1/climbing/grouping-policy',headers:headers(),
        payload:{...request,mutationId:randomUUID(),stateSha256:'a'.repeat(64)}})).statusCode).toBe(403);
      expect(store.applyGrouping).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
  it('isolates producer intake credentials from editor, viewer and human credentials before parsing',async()=>{
    const token=Buffer.alloc(32,7).toString('base64url'),payload=sourcePayload();
    const service={receive:vi.fn(async()=>({schemaVersion:2 as const,contract:'catalog.approved-delivery.receipt.v2' as const,id:randomUUID(),
      payloadSha256:'a'.repeat(64),idempotencyKey:payload.idempotencyKey,receivedAt:new Date().toISOString(),revisionIds:payload.facts.map(f=>f.revisionId),through:1}))};
    const {server,store,authorization}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],service});
    try{
      for(const requestHeaders of [headers(),headers(viewerToken),{authorization:'Bearer '+token,cookie:'human=session'},headers(token)])
        expect((await server.inject({method:'POST',url:'/v2/catalog/approved-deliveries',headers:{...requestHeaders,'content-type':'application/json'},payload:'invalid json'})).statusCode).toBe(401);
      expect((await server.inject({method:'POST',url:'/v1/catalog/reviewed-deliveries',headers:{authorization:'Bearer '+token},payload:{}})).statusCode).toBe(401);
      expect(service.receive).not.toHaveBeenCalled();expect(authorization.authorize).not.toHaveBeenCalled();expect(store.create).not.toHaveBeenCalled();
      const delivery={schemaVersion:2,contract:'catalog.approved-delivery.v2',authorizationId:randomUUID(),payload};
      expect((await server.inject({method:'POST',url:'/v2/catalog/approved-deliveries',headers:{authorization:'Bearer '+token},payload:delivery})).statusCode).toBe(410);
      expect(service.receive).not.toHaveBeenCalled();
      expect((await server.inject({method:'GET',url:'/v1/climbing/records',headers:headers(token)})).statusCode).toBe(401);
    }finally{await server.close();}
  });
  it('names the refused delivery rule in a stable 422 body, and the approach refusal in a 409',async()=>{
    const token=Buffer.alloc(32,8).toString('base64url');
    const receive=vi.fn(async()=>{throw new ClimbRulesRefusal('climb_processing_not_allowed');});
    const intake={receive,receipt:vi.fn(async()=>undefined)} as unknown as NonNullable<Parameters<typeof fixture>[2]>;
    const {server}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],
      service:{receive:vi.fn()} as unknown as NonNullable<Parameters<typeof fixture>[0]>['service']},undefined,intake);
    try{
      const url='/v1/climbing/climb-deliveries',headers={authorization:'Bearer '+token};
      const refused=await server.inject({method:'POST',url,headers,payload:{}});
      expect(refused.statusCode).toBe(422);expect(refused.json()).toEqual({error:'climb_rules_refused',reason:'climb_processing_not_allowed'});
      receive.mockImplementationOnce(async()=>{throw new SourceLedgerConflict('approach_valhalla_verification_required',409,
        {sourceSystem:'ROCKINGEST',sourceId:'s',idempotencyKey:'k',recordId:'segment',chunkId:'chunk',reason:'graph_mismatch'});});
      const approach=await server.inject({method:'POST',url,headers,payload:{}});
      expect(approach.statusCode).toBe(409);
      expect(approach.json()).toEqual({error:'approach_valhalla_verification_required',detail:{sourceSystem:'ROCKINGEST',sourceId:'s',
        idempotencyKey:'k',recordId:'segment',chunkId:'chunk',reason:'graph_mismatch'}});
    }finally{await server.close();}
  });
  it('bounds climb delivery bytes and authenticates before parsing',async()=>{
    const token=Buffer.alloc(32,7).toString('base64url');
    const service={receive:vi.fn(async()=>({accepted:true}))};
    const intake={receive:service.receive,receipt:vi.fn(async()=>undefined)} as unknown as NonNullable<Parameters<typeof fixture>[2]>;
    const {server,store}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],
      service:service as unknown as NonNullable<Parameters<typeof fixture>[0]>['service']},undefined,intake);
    const delivery={contract:'rocksuite.climb-delivery.v1',description:'x'.repeat(3*1024*1024)};
    try{
      const auth={authorization:'Bearer '+token},url='/v1/climbing/climb-deliveries';
      expect((await server.inject({method:'POST',url,headers:auth,payload:delivery})).statusCode).toBe(200);
      expect(service.receive).toHaveBeenCalledWith(delivery);
      const oversized={padding:'x'.repeat(8*1024*1024)};
      expect((await server.inject({method:'POST',url,payload:oversized})).statusCode).toBe(401);
      expect((await server.inject({method:'POST',url,headers:auth,payload:oversized})).statusCode).toBe(413);
      expect((await server.inject({method:'POST',url:'/v1/climbing/commands',headers:headers(),payload:{padding:'x'.repeat(2*1024*1024)}})).statusCode).toBe(413);
      expect(service.receive).toHaveBeenCalledTimes(1);expect(store.batch).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
});

describe('review receipts',()=>{
  it('pages submit receipts for the rockingest producer and refuses everyone else',async()=>{
    const token=Buffer.alloc(32,9).toString('base64url');
    const receipt={recordId:'climb',revision:2,requestId:randomUUID(),actorId:user,contributionKey:'rocksuite:s:climb',
      fields:[{field:'name',delivered:'Old',accepted:'New',changed:true}],createdAt:'2026-11-24T12:00:00.000Z'};
    const intake={receive:vi.fn(),receipt:vi.fn(async()=>undefined)} as unknown as NonNullable<Parameters<typeof fixture>[2]>;
    const {server,store}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],
      service:{receive:vi.fn()} as unknown as NonNullable<Parameters<typeof fixture>[0]>['service']},undefined,intake);
    store.reviewReceipts.mockResolvedValue([receipt]);
    const auth={authorization:'Bearer '+token},url='/v1/climbing/review-receipts';
    try{
      expect((await server.inject({method:'GET',url})).statusCode).toBe(401);
      expect((await server.inject({method:'GET',url,headers:headers()})).statusCode).toBe(401);
      expect((await server.inject({method:'GET',url,headers:{...auth,cookie:'browser=1'}})).statusCode).toBe(401);
      expect(store.reviewReceipts).not.toHaveBeenCalled();
      const page=await server.inject({method:'GET',url,headers:auth});
      expect(page.statusCode).toBe(200);
      expect(page.json()).toEqual({contract:'rocksuite.review-receipts.v1',receipts:[receipt]});
      expect(store.reviewReceipts).toHaveBeenCalledExactlyOnceWith({});
      const next=await server.inject({method:'GET',url:url+'?after=2026-11-24T12:00:00.000Z&afterRecord=climb&afterRevision=2&limit=10',headers:auth});
      expect(next.statusCode).toBe(200);
      expect(store.reviewReceipts).toHaveBeenLastCalledWith({after:'2026-11-24T12:00:00.000Z',afterRecord:'climb',afterRevision:2,limit:10});
      expect((await server.inject({method:'GET',url:url+'?after=2026-11-24T12:00:00.000Z',headers:auth})).statusCode).toBe(400);
      expect((await server.inject({method:'GET',url:url+'?limit=51',headers:auth})).statusCode).toBe(400);
      expect(store.batch).not.toHaveBeenCalled();
    }finally{await server.close();}
  });
});

describe('the assembly snapshot route',()=>{
  it('answers an unchanged snapshot 304 or from the byte budget, builds only a new tag, and serialises as before',async()=>{
    const token=Buffer.alloc(32,9).toString('base64url'),sourceId='4f643465-c4a3-40e7-9366-c5afbcea65b8';
    const intake={receive:vi.fn(),receipt:vi.fn(async()=>undefined)} as unknown as NonNullable<Parameters<typeof fixture>[2]>;
    const {server,store}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],
      service:{receive:vi.fn()} as unknown as NonNullable<Parameters<typeof fixture>[0]>['service']},undefined,intake);
    let tag='a'.repeat(64);
    const value={sourceId,aliases:[['rocksuite:s:x','x']],boundaryRecords:[],records:[{id:'x',independent:false,note:'Aproximação é'}],heads:[],imports:[]};
    const tagged=vi.fn(async()=>({tag,value,timings:{loadMs:1,closureMs:1,assembleMs:1,records:1,states:1}}));
    const url=`/v1/climbing/sources/${sourceId}/assembly-snapshot`,auth={authorization:'Bearer '+token};
    try{
      // The route before tags: the store's object, serialised by Fastify.
      store.assemblySnapshot.mockResolvedValueOnce(value as never);
      const plain=await server.inject({method:'GET',url,headers:auth});expect(plain.statusCode).toBe(200);expect(plain.headers.etag).toBeUndefined();
      Object.assign(store,{assemblySnapshotTag:vi.fn(async()=>tag),assemblySnapshotTagged:tagged});
      const first=await server.inject({method:'GET',url,headers:auth});
      expect(first.statusCode).toBe(200);expect(first.headers.etag).toBe(`"${tag}"`);expect(first.headers['content-type']).toBe(plain.headers['content-type']);
      expect(first.body).toBe(plain.body);expect(tagged).toHaveBeenCalledTimes(1);
      const cached=await server.inject({method:'GET',url,headers:auth});
      expect(cached.statusCode).toBe(200);expect(cached.body).toBe(first.body);expect(tagged).toHaveBeenCalledTimes(1);
      const same=await server.inject({method:'GET',url,headers:{...auth,'if-none-match':`W/"${tag}"`}});
      expect(same.statusCode).toBe(304);expect(same.body).toBe('');expect(tagged).toHaveBeenCalledTimes(1);
      tag='b'.repeat(64);
      const moved=await server.inject({method:'GET',url,headers:{...auth,'if-none-match':`"${'a'.repeat(64)}"`}});
      expect(moved.statusCode).toBe(200);expect(moved.headers.etag).toBe(`"${tag}"`);expect(tagged).toHaveBeenCalledTimes(2);
      expect((await server.inject({method:'GET',url})).statusCode).toBe(401);expect(tagged).toHaveBeenCalledTimes(2);
    }finally{await server.close();}
  });
});

describe('assembly snapshot builds run one at a time (2.8.4)',()=>{
  it('builds a tag once for concurrent requests; the one that waited answers from the cache',async()=>{
    const token=Buffer.alloc(32,7).toString('base64url'),sourceId='4f643465-c4a3-40e7-9366-c5afbcea65b8';
    const intake={receive:vi.fn(),receipt:vi.fn(async()=>undefined)} as unknown as NonNullable<Parameters<typeof fixture>[2]>;
    const {server,store}=fixture({clients:[{id:'rockingest',tokenSha256:createHash('sha256').update(token).digest('hex')}],
      service:{receive:vi.fn()} as unknown as NonNullable<Parameters<typeof fixture>[0]>['service']},undefined,intake);
    const tag='c'.repeat(64),value={sourceId,aliases:[],boundaryRecords:[],records:[],heads:[],imports:[]};
    let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
    const tagged=vi.fn(async()=>{await gate;return {tag,value,timings:{loadMs:1,closureMs:1,assembleMs:1,records:0,states:0}};});
    Object.assign(store,{assemblySnapshotTag:vi.fn(async()=>tag),assemblySnapshotTagged:tagged});
    const url=`/v1/climbing/sources/${sourceId}/assembly-snapshot`,headers={authorization:'Bearer '+token};
    try{
      const first=server.inject({method:'GET',url,headers}),second=server.inject({method:'GET',url,headers});
      await new Promise(resolve=>setTimeout(resolve,20));release();
      const [a,b]=await Promise.all([first,second]);
      expect([a.statusCode,b.statusCode]).toEqual([200,200]);expect(b.body).toBe(a.body);expect(tagged).toHaveBeenCalledTimes(1);
    }finally{await server.close();}
  });
});

describe('Platform decision verification',()=>{
  const input={application:'catalog' as const,credential:{kind:'BEARER' as const,authorization:'Bearer synthetic-human'},method:'GET' as const,
    path:'/v1/climbing/records',permission:'catalog.view' as const,bodySha256:'a'.repeat(64)};
  function provider(change:(value:ClimbingAuthorizationResponse)=>void=()=>{}){
    const fetcher=vi.fn(async(_url:unknown,init:RequestInit)=>{
      const request=JSON.parse(init.body as string) as ClimbingAuthorizationRequest;
      const response:ClimbingAuthorizationResponse={contract:'topomare.climbing.authorization.v1',requestId:request.requestId,allowed:true,
        actor:{id:user,displayName:'Test'},visibilities:['PUBLIC','MEMBERS'],evidence:{decisionId,issuedAt:new Date().toISOString(),
          expiresAt:new Date(Date.now()+60000).toISOString(),decisionSha256:'0'.repeat(64)}};
      response.evidence.decisionSha256=createHash('sha256').update(climbingDecisionBody(request,response)).digest('hex');change(response);
      return new Response(JSON.stringify(response),{headers:{'content-type':'application/json'}});
    }) as unknown as typeof fetch;
    return new PlatformAuthorization('http://platform.test',editorToken,fetcher);
  }
  it('accepts a fresh request-bound decision',async()=>{expect((await provider().authorize(input)).actor.id).toBe(user);});
  it('verifies the complete bounded encoded search rather than dropping its long query',async()=>{
    const path='/v1/climbing/editor/browse?q='+encodeURIComponent('岩'.repeat(240))+'&cursor='+'a'.repeat(400);
    expect(path.length).toBeGreaterThan(2048);
    expect((await provider().authorize({...input,path})).actor.id).toBe(user);
  });
  it('rejects replayed, altered or expired decisions',async()=>{
    for(const change of [(r:ClimbingAuthorizationResponse)=>{r.requestId=randomUUID();},
      (r:ClimbingAuthorizationResponse)=>{if(r.allowed)r.visibilities.push('PRIVATE');},
      (r:ClimbingAuthorizationResponse)=>{r.evidence.expiresAt='2000-01-01T00:00:00.000Z';}]){
      await expect(provider(change).authorize(input)).rejects.toMatchObject({status:503});
    }
  });
});
