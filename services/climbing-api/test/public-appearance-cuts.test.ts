import {createHash,randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {expect,it,vi} from 'vitest';
import {ClimbingExplorerIndex} from '../../../dist/climbing/explorer.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../dist/climbing/model.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {createClimbingServer,type CoreStore} from '../src/server.js';
import {ClimbingStore} from '../src/store.js';

type Media=ClimbingRecord['media'][number];
const sha=(digit:string)=>digit.repeat(64);

function fixture(){
  const sourceId=randomUUID(),sourceDocumentId=randomUUID(),sourceSha256=sha('1');
  const target={climbId:'one',subjectId:'printed-one',receiptId:randomUUID(),idempotencyKey:randomUUID(),revisionId:randomUUID(),
    revision:2,payloadSha256:sha('2'),originalAssetId:'original',originalSha256:sha('3'),
    cleanedAssetId:'prepared',backgroundSha256:sha('4'),preparationId:randomUUID()};
  const imageView={id:'original',originalSha256:target.originalSha256,processing:'READY' as const};
  const image:Media={id:'original',assetId:'original',kind:'PHOTO',status:'READY',provider:'CATALOG',revision:1,problemIds:[],
    sha256:target.originalSha256,byteSize:100,mimeType:'image/jpeg',imageView:{...imageView,role:'ORIGINAL'}};
  const cleaned:Media={...image,id:'prepared',assetId:'prepared',sha256:target.backgroundSha256,imageView:{...imageView,role:'CLEANED'},
    preparation:{owner:'ROCKINGEST',schemaVersion:1,recipe:'topo-cleanup-v1',sourceId,sourceDocumentId,sourcePages:[1],
      originalSha256:target.originalSha256,outputSha256:target.backgroundSha256,verificationId:target.preparationId,
      cleanupId:randomUUID(),outcome:'CLEANED',reason:'Printed markings removed',lineMatchingSha256:sha('5')}};
  const topo=(id:string,digit:string,ids:string[]):Media=>({id,assetId:id+'-asset',provider:'ROCKDEV',revision:1,kind:'TOPO',
    versionId:id+'-revision',sha256:sha(digit),byteSize:321,mimeType:'image/png',status:'READY',problemIds:ids,
    publication:{contract:'rocksuite.topo-publication.v2',renderer:'rocksuite.topo-renderer.v2',viewId:'native-view',
      revisionId:id+'-revision',imageSha256:sha(digit),photoSha256:target.backgroundSha256,
      originalSha256:target.backgroundSha256,preparationEvidenceId:null,verificationEvidenceId:'native-proof',
      expectedClimbIds:ids,routes:ids.map((climbId,i)=>({climbId,kind:'PROBLEM',number:i+1,
        color:'#ff0010',start:[10+i*20,20],inkPixels:15,labelDrawn:true}))}});
  const sector=topo('sector-render','6',['one','two']),old=topo('rock-render','7',['one']);
  const record=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,media:Media[]=[])=>ClimbingRecordSchema.parse({
    id,kind,parentId,media,revision:1,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    grade:null,characteristics:[],sources:[],establishment:[],sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
    ...(kind==='PROBLEM'?{climb:{schemaVersion:1,sectorId:'sector',areaId:null,regionId:null,rockId:'rock',routeId:null,omissions:[],
      drawings:[{label:id,photoId:'prepared',photoSha256:target.backgroundSha256,points:[{x:0.1,y:0.8},{x:0.2,y:0.1}]}]}}:{}),
  });
  const graph=[
    record('sector','SECTOR',null,[sector]),record('rock','BOULDER','sector',[old]),
    record('one','PROBLEM','rock',[image,cleaned]),record('two','PROBLEM','rock',[image,cleaned]),
  ];
  let sequence='4';
  const makeIndex=(rows:ClimbingRecord[],epoch=sequence)=>{
    // The store supplies a projection with only authorized records/media before Explorer resolves an item.
    const entries=rows.filter(r=>r.visibility==='PUBLIC'&&r.stage!=='ARCHIVED').map(record=>({
      record:{...record,media:record.media.filter(m=>m.status!=='ARCHIVED'&&(!m.visibility||m.visibility==='PUBLIC'))},
      updatedAt:'2026-12-04T00:00:00Z',
    }));
    return new ClimbingExplorerIndex(entries,new Map(),canonicalHash({sequence:epoch,visibilities:['PUBLIC'],
      includeArchived:false,projection:'source-attribution-v1'}));
  };
  const rows=[{id:target.receiptId,idempotency_key:target.idempotencyKey,climb_id:target.climbId,revision:'2',
    revision_id:target.revisionId,payload_sha256:target.payloadSha256,sources:[{sourceId,subjectId:target.subjectId}]}];
  const query=vi.fn(async(sql:string,parameters?:unknown[])=>{
    if(sql.startsWith('SELECT coalesce(max(sequence)'))return {rows:[{sequence}]};
    if(sql.includes('climbing.climb_deliveries')){
      expect(parameters).toEqual([sourceId,[target.idempotencyKey],sourceDocumentId,sourceSha256]);
      return {rows};
    }
    if(!['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',"SET LOCAL statement_timeout='15s'",'COMMIT','ROLLBACK'].includes(sql))
      throw new Error('Unexpected query');
    return {rows:[]};
  });
  const release=vi.fn();
  const pool={connect:async()=>({query,release})} as unknown as Pool;
  const store=new ClimbingStore(pool);
  const explorer=vi.spyOn(store,'explorer').mockImplementation(async()=>makeIndex(graph));
  const body={schemaVersion:1 as const,sourceDocumentId,sourceSha256,targets:[target]};
  const token=Buffer.alloc(32,7).toString('base64url'),otherToken=Buffer.alloc(32,9).toString('base64url');
  const tokenSha256=(token:string)=>createHash('sha256').update(token).digest('hex');
  const create=(enabled=true)=>createClimbingServer({store:store as CoreStore,
    authorization:{authorize:vi.fn(async()=>{throw new Error('No user privilege needed');})},
    clients:[{id:'rockdb',tokenSha256:tokenSha256(Buffer.alloc(32,10).toString('base64url'))}],
    sourceIntake:{clients:[{id:'rockingest',tokenSha256:tokenSha256(token)},{id:'rockdev',tokenSha256:tokenSha256(otherToken)}],
      service:{receive:vi.fn(async()=>{throw new Error('No source write needed');})}},
    ...(enabled?{publicAppearance:store}:{}),
  });
  const url='/v1/climbing/sources/'+sourceId+'/public-appearance-cuts';
  const headers={authorization:'Bearer '+token};
  return {sourceId,sourceDocumentId,sourceSha256,target,graph,rows,body,topo,makeIndex,query,release,explorer,
    create,url,headers,otherToken,advance:()=>{sequence=String(Number(sequence)+1);}};
}

it('reads the same complete card as Explorer while another stored cut omits a current neighbour',async()=>{
  const f=fixture(),server=f.create();
  try{
    const options={method:'POST' as const,url:f.url,headers:f.headers,payload:f.body};
    const first=await server.inject(options);
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('no-store');
    const data=first.json();
    expect(data).toMatchObject({schemaVersion:1,sourceId:f.sourceId,sourceDocumentId:f.sourceDocumentId,
      targets:[{target:f.target,status:'ready',cut:{mediaId:'sector-render',assetId:'sector-render-asset',
        revisionId:'sector-render-revision',pngSha256:sha('6'),byteSize:321,route:{climbId:'one',number:1}}}]});
    expect((await server.inject(options)).json()).toEqual(data);
    expect(f.explorer).toHaveBeenCalledWith(['PUBLIC'],false,false);
    expect(f.query.mock.calls.filter(([sql])=>sql==='COMMIT')).toHaveLength(2);
    expect(f.release).toHaveBeenCalledTimes(2);
  }finally{await server.close();}
});

it('holds two eligible public cuts but ignores private or archived alternatives',async()=>{
  const f=fixture(),server=f.create();
  try{
    const options={method:'POST' as const,url:f.url,headers:f.headers,payload:f.body};
    const status=async()=>((await server.inject(options)).json().targets[0]);
    const alternate=f.topo('complete-rock-render','8',['one','two']);
    f.graph[1]!.media=[alternate];
    expect(await status()).toMatchObject({status:'public_card_ambiguous',count:2,
      cuts:expect.arrayContaining([{mediaId:'complete-rock-render',assetId:'complete-rock-render-asset',
        revisionId:'complete-rock-render-revision',pngSha256:sha('8')}])});
    f.graph[1]!.media=[{...alternate,visibility:'MEMBERS'}];
    expect(await status()).toMatchObject({status:'ready',cut:{mediaId:'sector-render'}});
    f.graph[1]!.media=[{...alternate,status:'ARCHIVED'}];
    expect(await status()).toMatchObject({status:'ready'});
    f.graph[0]!.media=[];
    expect(await status()).toMatchObject({status:'public_card_unavailable'});
    f.graph[2]!.stage='ARCHIVED';
    expect(await status()).toMatchObject({status:'public_record_unavailable'});
  }finally{await server.close();}
});

it('rejects mismatched delivery or photo and a graph built before the ledger read',async()=>{
  const f=fixture(),server=f.create();
  try{
    const options={method:'POST' as const,url:f.url,headers:f.headers,payload:f.body};
    f.rows[0]!.payload_sha256=sha('a');
    expect((await server.inject(options)).json().targets[0]).toMatchObject({status:'delivery_not_current'});
    f.rows[0]!.payload_sha256=f.target.payloadSha256;
    f.rows[0]!.sources.push({sourceId:f.sourceId,subjectId:'other-row'});
    expect((await server.inject(options)).json().targets[0]).toMatchObject({status:'delivery_not_current'});
    f.rows[0]!.sources.pop();
    const wrong={...f.body,targets:[{...f.target,preparationId:randomUUID()}]};
    expect((await server.inject({...options,payload:wrong})).json().targets[0]).toMatchObject({status:'public_card_binding_mismatch'});
    const stale=f.makeIndex(f.graph);
    f.advance();
    f.explorer.mockResolvedValueOnce(stale);
    const raced=await server.inject(options);
    expect(raced.statusCode).toBe(503);
    expect(raced.json()).toEqual({error:'public_appearance_epoch_changed'});
    expect((await server.inject(options)).json().targets[0]).toMatchObject({status:'ready'});
  }finally{await server.close();}
});

it('only enables read-only public targets for the opted-in Rockingest producer',async()=>{
  const f=fixture(),disabled=f.create(false),server=f.create();
  try{
    const options={method:'POST' as const,url:f.url,headers:f.headers,payload:f.body};
    expect((await disabled.inject(options)).statusCode).toBe(404);
    for(const headers of [{},{authorization:'Bearer '+f.otherToken},{...f.headers,cookie:'session=private'},
      {...f.headers,'x-topomare-climbing-credential':'human'}])
      expect((await server.inject({...options,headers})).statusCode).toBe(401);
    expect((await server.inject({...options,payload:{...f.body,audience:['PRIVATE']}})).statusCode).toBe(400);
    expect((await server.inject({...options,payload:{...f.body,targets:[f.target,f.target]}})).statusCode).toBe(400);
    expect((await server.inject({...options,payload:{...f.body,targets:Array(25).fill(f.target)}})).statusCode).toBe(400);
    expect((await server.inject({...options,url:f.url.replace(f.sourceId,'not-a-source-id')})).statusCode).toBe(400);
    expect(f.query).not.toHaveBeenCalled();
  }finally{await disabled.close();await server.close();}
});
