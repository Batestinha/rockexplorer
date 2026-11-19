import {describe,it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {createClimbingServer,type CoreStore} from '../src/server.js';
import {FacilityLedgerConflict} from '../src/facility-ledger.js';
import {HttpFacilityProof} from '../src/facility-proof.js';
import {SourceProofFailure} from '../src/source-proof.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {FacilityRulesRefusal} from '../../../dist/climbing/facility-contribution.js';
import {facilityContribution,facilityWithdrawal} from '../../../test/fixtures/facility-contribution.js';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
function server(intake:{receive:(raw:unknown)=>Promise<unknown>;receipt:(id:string,sha:string)=>Promise<unknown>;snapshot:()=>Promise<unknown>}){
  const producer='p'.repeat(43),viewer='v'.repeat(43);
  const app=createClimbingServer({store:{} as CoreStore,authorization:{authorize:vi.fn()},clients:[{id:'rockdb',tokenSha256:hash(viewer)}],
    sourceIntake:{clients:[{id:'rockingest',tokenSha256:hash(producer)}],service:{receive:vi.fn()}},
    facilityIntake:intake as never});
  return {app,producer:{authorization:'Bearer '+producer},viewer:{authorization:'Bearer '+viewer}};
}
describe('facility delivery routes',()=>{
  it('admit only the producer and keep the refusal bodies stable',async()=>{
    const receive=vi.fn(async(raw:unknown)=>({received:raw}));
    const {app,producer,viewer}=server({receive,receipt:vi.fn(async()=>undefined),snapshot:vi.fn(async()=>({contract:'rocksuite.facility-snapshot.v1'}))});
    try{
      for(const headers of [{},viewer,{...producer,cookie:'session=1'}])
        expect((await app.inject({method:'POST',url:'/v1/climbing/facility-deliveries',headers,payload:{}})).statusCode).toBe(401);
      expect(receive).not.toHaveBeenCalled();
      expect((await app.inject({method:'POST',url:'/v1/climbing/facility-deliveries',headers:producer,payload:{a:1}})).json()).toEqual({received:{a:1}});
      receive.mockRejectedValueOnce(new FacilityRulesRefusal('facility_position_required'));
      const rules=await app.inject({method:'POST',url:'/v1/climbing/facility-deliveries',headers:producer,payload:{}});
      expect([rules.statusCode,rules.json()]).toEqual([422,{error:'facility_rules_refused',reason:'facility_position_required'}]);
      receive.mockRejectedValueOnce(new FacilityLedgerConflict('facility_identity_conflict',409,{reason:'aliases_span_venues',recordIds:['a','b']}));
      const identity=await app.inject({method:'POST',url:'/v1/climbing/facility-deliveries',headers:producer,payload:{}});
      expect([identity.statusCode,identity.json()]).toEqual([409,{error:'facility_identity_conflict',detail:{reason:'aliases_span_venues',recordIds:['a','b']}}]);
      receive.mockRejectedValueOnce(new SourceProofFailure());
      expect((await app.inject({method:'POST',url:'/v1/climbing/facility-deliveries',headers:producer,payload:{}})).json()).toEqual({error:'source_evidence_unavailable'});
      const missing=await app.inject({method:'GET',url:`/v1/climbing/facility-deliveries/${crypto.randomUUID()}/receipt?payloadSha256=${'a'.repeat(64)}`,headers:producer});
      expect([missing.statusCode,missing.json()]).toEqual([404,{error:'facility_receipt_unavailable'}]);
      expect((await app.inject({method:'GET',url:'/v1/climbing/facility-snapshot',headers:producer})).json()).toEqual({contract:'rocksuite.facility-snapshot.v1'});
      expect((await app.inject({method:'GET',url:'/v1/climbing/facility-snapshot?all=1',headers:producer})).statusCode).toBe(400);
      expect((await app.inject({method:'GET',url:'/v1/climbing/facility-snapshot',headers:viewer})).statusCode).toBe(401);
    }finally{await app.close();}
  });
});

function proofFixture(operation:'UPSERT'|'WITHDRAW'='UPSERT'){
  const first=facilityContribution(),payload=operation==='UPSERT'?first:facilityWithdrawal(first),sha=canonicalHash(payload);
  const unsigned={schemaVersion:1,contract:'rocksuite.facility-seal.v1',idempotencyKey:payload.idempotencyKey,payloadSha256:sha,
    assemblyId:payload.assembly.id,dependencySha256:payload.assembly.dependencySha256,
    generatedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()};
  const source={sourceDocumentId:payload.sources[0]!.sourceDocumentId,sha256:payload.sources[0]!.sha256};
  const responses:{seal:Record<string,unknown>;source:Record<string,unknown>}={seal:{...unsigned,evidenceSha256:canonicalHash(unsigned)},
    source:{...source,receiptSha256:canonicalHash(source)}};
  const requests:{url:string;body:unknown}[]=[];
  const transport=vi.fn(async(url:URL|RequestInfo,init?:RequestInit)=>{
    expect(init?.redirect).toBe('error');requests.push({url:String(url),body:init?.body?JSON.parse(String(init.body)):undefined});
    return new Response(JSON.stringify(String(url).includes('climb-seal')?responses.seal:responses.source),{headers:{'content-type':'application/json'}});
  });
  const approvals={verifyReference:vi.fn(async()=>({producer:'rockingest' as const,authorizationId:'a',actorId:'b',payloadSha256:'c'}))};
  const proof=new HttpFacilityProof({rockingest:{origin:'https://producer.test',token:'producer'},archive:{origin:'https://archive.test',token:'archive'}},approvals,transport);
  return {payload,sha,responses,requests,transport,proof,approvals};
}
describe('facility producer seal',()=>{
  it('asks the producer to seal the exact payload on its climb seal endpoint and checks each source copy',async()=>{
    const f=proofFixture();expect(await f.proof.verify(f.payload,f.sha)).toEqual(f.responses.seal);
    expect(f.requests[0]).toEqual({url:'https://producer.test/internal/v1/climb-seal',body:{schemaVersion:1,contract:'rocksuite.facility-seal.request.v1',
      idempotencyKey:f.payload.idempotencyKey,payloadSha256:f.sha}});
    expect(f.requests[1]!.url).toBe(`https://archive.test/v1/source-copies/${f.payload.sources[0]!.sourceDocumentId}/receipt?sha256=${f.payload.sources[0]!.sha256}`);
    expect(f.approvals.verifyReference).not.toHaveBeenCalled();
  });
  it('checks no source copy for a withdrawal',async()=>{
    const f=proofFixture('WITHDRAW');await f.proof.verify(f.payload,f.sha);expect(f.requests).toHaveLength(1);
  });
  it.each(['expired','assembly','payload','signature','source','climb contract'] as const)('fails closed (503) on a %s mismatch',async scenario=>{
    const f=proofFixture();
    if(scenario==='expired')f.responses.seal.expiresAt=new Date(Date.now()-1000).toISOString();
    if(scenario==='assembly')f.responses.seal.dependencySha256='b'.repeat(64);
    if(scenario==='payload')f.responses.seal.payloadSha256='b'.repeat(64);
    if(scenario==='signature')f.responses.seal.evidenceSha256='b'.repeat(64);
    if(scenario==='source')f.responses.source.sha256='b'.repeat(64);
    if(scenario==='climb contract')f.responses.seal.contract='rocksuite.climb-seal.v1';
    await expect(f.proof.verify(f.payload,f.sha)).rejects.toMatchObject({status:503});
  });
  it('treats a timeout or refused connection as unavailable evidence, not an owner failure',async()=>{
    const f=proofFixture();f.transport.mockRejectedValueOnce(new DOMException('The operation timed out','TimeoutError'));
    await expect(f.proof.verify(f.payload,f.sha)).rejects.toBeInstanceOf(SourceProofFailure);
  });
  it('confirms a human approval with Platform when one is cited',async()=>{
    const f=proofFixture();f.payload.approvals=[{requestId:crypto.randomUUID(),authorizationId:crypto.randomUUID(),payloadSha256:'c'.repeat(64),
      actorId:crypto.randomUUID(),kind:'HUMAN'}];
    await f.proof.verify(f.payload,f.sha);expect(f.approvals.verifyReference).toHaveBeenCalledOnce();
  });
});
