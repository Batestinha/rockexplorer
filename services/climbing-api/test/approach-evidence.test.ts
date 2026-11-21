import {createHash,randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {ImportApproachNetwork} from '../src/approach-network-client.js';
import {applyRouteStubs} from '../src/route-stubs-gate.js';
import {verifyApproachEvidenceV2 as verifyApproachEvidence,ApproachEvidenceV2Schema as ApproachEvidenceSchema,comparisonTraceSha256} from '../../../src/climbing/approach-evidence.js';
import {computeApproachTerminalWithTrails} from '../../../src/climbing/approach-terminal-routing.js';
import {canonicalJson} from '../../../src/map/canonical-json.js';
import {nearestOnOutline} from '../../../src/climbing/approach-terminal.js';
import {approachLength,approachMetres,type ApproachCoordinate,type ApproachNetworkManifest,type ApproachNetworkShard,type ApproachSection} from '../../../src/climbing/approach-network.js';
import type {SectorPolygon} from '../../../src/map/approach-clip.js';
import type {GeographyTraceReply,GeographyRouteReply} from '../../../src/climbing/approach-evidence.js';
const graph='9'.repeat(64);

const hash=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const p=(x:number,y=0):ApproachCoordinate=>[-8+x/85_180,40+y/111_195];
const sourceId=randomUUID(),request={requestId:randomUUID(),point:p(0)},line=[p(-20),p(0)],
  outline:SectorPolygon={type:'Polygon',coordinates:[[p(60,10),p(100,10),p(100,30),p(60,30),p(60,10)]]};
const shard:ApproachNetworkShard={schemaVersion:1,contract:'topomare.rockdev.approach-network-shard.v1',releaseId:'test-network',shardId:'one',
  bounds:[-8.1,39.9,-7.9,40.1],edges:[{edgeId:'one',wayId:'1',fromNode:'1',toNode:'3',nodeIds:['1','2','3'],
    coordinates:[p(0),p(0,20),p(80,20)],direction:'BOTH',tags:{highway:'path'}}]};
function fixture(){
  // Deliberately non-canonical original bytes: artifact verification must use
  // original bytes, while the fresh transport proof binds the parsed form.
  const bytes=Buffer.from(JSON.stringify(shard,null,2)),manifest:ApproachNetworkManifest={schemaVersion:1,contract:'topomare.rockdev.approach-network.v1',
    releaseId:shard.releaseId,createdAt:'2026-11-14T00:00:00Z',source:{kind:'OSM_HIGHWAY',snapshot:'fixture',sha256:'a'.repeat(64),license:'ODbL-1.0',attribution:'OpenStreetMap contributors'},
    shards:[{shardId:shard.shardId,bounds:shard.bounds,sha256:hash(bytes),byteSize:bytes.length,path:'approach-network/one.json'}]},
    binding={releaseId:shard.releaseId,manifestSha256:hash(canonicalJson(manifest))},
    source={current:vi.fn(async()=>binding),manifest:vi.fn(async()=>({manifest,sha256:binding.manifestSha256})),shard:vi.fn(async()=>bytes),
      traceComparison:vi.fn(async(coordinates:ApproachCoordinate[]):Promise<GeographyTraceReply>=>({status:'MATCHED',graphSha256:graph,
        points:coordinates.map(()=>({wayId:'1',distance:1}))})),
      routeBetween:vi.fn(async(from:ApproachCoordinate,to:ApproachCoordinate):Promise<GeographyRouteReply>=>({status:'ROUTED',graphSha256:graph,
        coordinates:[from,p(1,1),p(25,25),to],distanceMetres:42}))},
    trails={near:vi.fn(async():Promise<ApproachSection[]>=>[])},ledger={record:vi.fn(async()=>{})};
  return {source,trails,ledger,provider:new ImportApproachNetwork(source,()=>{}, {},trails,ledger)};
}
describe('bounded producer approach evidence',()=>{
  it('verifies fresh pinned evidence and uses the same pure OSM terminal rule before import measurements',async()=>{
    const f=fixture(),raw=await f.provider.evidence(sourceId,request),before=structuredClone(raw),
      evidence=await verifyApproachEvidence(raw,{sourceId,request}),result=computeApproachTerminalWithTrails([line],outline,
        {authoredSections:evidence.authoredSections,network:evidence.network!});
    expect(result.terminal).toMatchObject({route:'OSM',outcome:'EXTENDED'});
    expect(result.extension).toContainEqual(p(0,20));
    expect(nearestOnOutline(outline,result.extension!.at(-1)!)!.distance).toBeLessThan(.001);
    expect(result.extensionSections?.some(s=>s.mode==='FOLLOW')).toBe(true);
    expect(approachLength(result.extension!)).toBeGreaterThan(75);expect(raw).toEqual(before);
    expect(f.trails.near).toHaveBeenCalledWith(request.point,undefined);expect(f.source.shard).toHaveBeenCalledTimes(1);
  });
  it('uses full authored sections with the same bends and provenance without OSM',async()=>{
    const f=fixture(),trail:ApproachSection={mode:'FREE',coordinates:shard.edges[0]!.coordinates,topology:{nodeIds:[randomUUID(),randomUUID(),randomUUID()]},
      path:{schemaVersion:1,segmentId:randomUUID(),revision:1,classification:'UNVERIFIED',sources:[{sourceId:'test',edition:'1',kind:'SURVEY',permission:'UNKNOWN',recordedAt:'2026-11-14T00:00:00Z'}],
        evidence:{method:'UNKNOWN',notes:'',photoIds:[]},attributes:{highway:'path'},derivedFrom:[]}};
    f.trails.near.mockResolvedValue([trail]);
    const evidence=await f.provider.evidence(sourceId,request),result=computeApproachTerminalWithTrails([line],outline,{authoredSections:evidence.authoredSections});
    expect(result.terminal.route).toBe('TRAIL');expect(result.extension).toContainEqual(p(0,20));
    expect(result.extensionSections?.some(s=>s.mode==='FREE'&&s.path?.segmentId===trail.path!.segmentId)).toBe(true);
    // A full retained path has the existing 16,384-vertex network bound, even
    // though an individual saved approach Free traversal allows only 4,096.
    const full={...trail,coordinates:Array.from({length:4097},(_,i)=>p(i/100)),topology:{nodeIds:Array.from({length:4097},()=>randomUUID())}};
    f.trails.near.mockResolvedValue([full]);
    expect((await f.provider.evidence(sourceId,request)).authoredSections[0]!.coordinates).toHaveLength(4097);
  });
  it('rejects omitted shards, tampering, wrong source/request and expired proofs',async()=>{
    const raw=await fixture().provider.evidence(sourceId,request);
    expect(()=>ApproachEvidenceSchema.parse({...raw,network:{...raw.network!,shards:[]}})).toThrow();
    await expect(verifyApproachEvidence({...raw,authoredSections:[],proofSha256:'f'.repeat(64)},{sourceId,request})).rejects.toThrow();
    await expect(verifyApproachEvidence(raw,{sourceId:randomUUID(),request})).rejects.toThrow();
    await expect(verifyApproachEvidence(raw,{sourceId,request:{...request,requestId:randomUUID()}})).rejects.toThrow();
    await expect(verifyApproachEvidence(raw,{sourceId,request},Date.parse(raw.expiresAt)+1)).rejects.toThrow();
  });
  it('propagates unavailable providers and byte integrity failures instead of inventing no-trail evidence',async()=>{
    const f=fixture();f.trails.near.mockRejectedValueOnce(Error('trail unavailable'));
    await expect(f.provider.evidence(sourceId,request)).rejects.toThrow('trail unavailable');
    f.source.shard.mockResolvedValueOnce(Buffer.from('{}'));
    await expect(f.provider.evidence(sourceId,request)).rejects.toThrow(/integrity/);
    await expect(new ImportApproachNetwork(f.source).evidence(sourceId,request)).rejects.toMatchObject({status:503});
    await expect(new ImportApproachNetwork(f.source,()=>{},{},f.trails).evidence(sourceId,request))
      .rejects.toMatchObject({status:503,code:'approach_evidence_ledger_unconfigured'});
  });
});

describe('approach evidence v2: definite Valhalla answers only, recorded before they leave the owner',()=>{
  const trace=[p(0),p(10),p(20)];
  it('records a MATCHED trace with its pinned graph and coverage before replying',async()=>{
    const f=fixture(),traced={requestId:randomUUID(),point:p(20),trace};
    const raw=await f.provider.evidence(sourceId,traced),proof=await verifyApproachEvidence(raw,{sourceId,request:traced});
    expect(proof).toMatchObject({contract:'rocksuite.approach-evidence.v2',coverage:'INSIDE',graphSha256:graph,trace:{status:'MATCHED'}});
    expect(f.ledger.record).toHaveBeenCalledWith(raw);expect(f.source.traceComparison).toHaveBeenCalledWith(trace);
    expect(await comparisonTraceSha256(trace)).toBe(hash(canonicalJson(trace)));
  });
  it('states a definite NO_MATCH, but issues nothing for an indefinite Valhalla refusal or an outage',async()=>{
    const f=fixture(),traced={requestId:randomUUID(),point:p(20),trace};
    f.source.traceComparison.mockResolvedValueOnce({status:'NO_MATCH',graphSha256:graph,valhallaErrorCode:443});
    expect(await f.provider.evidence(sourceId,traced)).toMatchObject({coverage:'INSIDE',trace:{status:'NO_MATCH',valhallaErrorCode:443}});
    f.ledger.record.mockClear();
    f.source.traceComparison.mockResolvedValueOnce({status:'NO_MATCH',graphSha256:graph,valhallaErrorCode:154});
    await expect(f.provider.evidence(sourceId,traced)).rejects.toMatchObject({status:503,code:'approach_trace_unavailable'});
    f.source.traceComparison.mockRejectedValueOnce(Error('fetch failed'));
    await expect(f.provider.evidence(sourceId,traced)).rejects.toMatchObject({status:503,code:'approach_trace_unavailable'});
    expect(f.ledger.record).not.toHaveBeenCalled();
  });
  it('says outside coverage explicitly, with no graph, and keeps it distinct from no route',async()=>{
    const f=fixture(),routed={requestId:randomUUID(),point:p(0),route:{from:p(0),to:p(30,30)}};
    f.source.routeBetween.mockResolvedValueOnce({status:'OUTSIDE_COVERAGE'});
    expect(await f.provider.evidence(sourceId,routed)).toMatchObject({coverage:'OUTSIDE',graphSha256:null,route:{status:'OUTSIDE_COVERAGE'}});
    f.source.routeBetween.mockResolvedValueOnce({status:'NO_ROUTE',graphSha256:graph,valhallaErrorCode:442});
    expect(await f.provider.evidence(sourceId,routed)).toMatchObject({coverage:'INSIDE',graphSha256:graph,route:{status:'NO_ROUTE',valhallaErrorCode:442}});
    f.source.routeBetween.mockResolvedValueOnce({status:'NO_ROUTE',graphSha256:graph,valhallaErrorCode:172});
    await expect(f.provider.evidence(sourceId,routed)).rejects.toMatchObject({status:503,code:'approach_route_unavailable'});
  });
  it('routes between two known endpoints exactly, and refuses a route whose snap leg leaves the alignment radius',async()=>{
    const f=fixture(),routed={requestId:randomUUID(),point:p(0),route:{from:p(0),to:p(30,30)}};
    const proof=await f.provider.evidence(sourceId,routed);
    expect(proof.route).toEqual({status:'ROUTED',coordinates:[p(0),p(1,1),p(25,25),p(30,30)],distanceMetres:42});
    f.source.routeBetween.mockResolvedValueOnce({status:'ROUTED',graphSha256:graph,coordinates:[p(0),p(40,0),p(30,30)],distanceMetres:80});
    await expect(f.provider.evidence(sourceId,routed)).rejects.toMatchObject({status:503,code:'approach_route_unavailable'});
    f.source.routeBetween.mockResolvedValueOnce({status:'ROUTED',graphSha256:graph,coordinates:[p(1,1),p(5,5),p(30,30)],distanceMetres:80});
    await expect(f.provider.evidence(sourceId,routed)).rejects.toMatchObject({status:503,code:'approach_route_unavailable'});
    expect(()=>ApproachEvidenceSchema.parse({...proof,route:{status:'NO_ROUTE',valhallaErrorCode:154}})).toThrow();
  });
  // User 2026-11-21: a trail Rockdev materialized from an import (GUIDEBOOK source) never enters a proof; a person's does.
  it('issues proofs without import-made trails, keeping the ones people drew',async()=>{
    const f=fixture(),section=(kind:'GUIDEBOOK'|'SURVEY',segmentId:string):ApproachSection=>({mode:'FREE',coordinates:[p(0),p(30,0)],backing:'ROCKDEV',
      path:{schemaVersion:1,segmentId,revision:1,classification:'UNVERIFIED',sources:[{sourceId:'s',edition:'1',kind,permission:'UNKNOWN',recordedAt:'2026-11-01T00:00:00Z'}],
        evidence:{method:'UNKNOWN',notes:'',photoIds:[]},attributes:{},derivedFrom:[]},topology:{nodeIds:[randomUUID(),randomUUID()]}} as ApproachSection);
    f.trails.near.mockResolvedValueOnce([section('GUIDEBOOK','11111111-1111-4111-8111-111111111111'),section('SURVEY','22222222-2222-4222-8222-222222222222')]);
    const proof=await f.provider.evidence(sourceId,request);
    expect(proof.authoredSections.map(s=>s.mode==='FREE'?s.path?.segmentId:undefined)).toEqual(['22222222-2222-4222-8222-222222222222']);
  });
  // 2.11.0 (rules 7): route stubs only when the asker opts in AND the owner's CLIMBING_ROUTE_STUBS is on.
  it('passes the stubs opt-in only when the owner allows it, and checks each declared stub against its leg',async()=>{
    const f=fixture(),from=p(0),to=p(300,0),asked={requestId:randomUUID(),point:from,route:{from,to,stubs:true as const}};
    const stubbed=(declared:number):GeographyRouteReply=>({status:'ROUTED',graphSha256:graph,coordinates:[from,p(1,0),p(260,0),to],distanceMetres:259,stubs:{from:0,to:declared}});
    try{
      // Off: today's answer, and a stubbed reply nobody may ask for is no answer.
      applyRouteStubs({});
      f.source.routeBetween.mockResolvedValueOnce({status:'ROUTED',graphSha256:graph,coordinates:[from,p(1,0),p(299,0),to],distanceMetres:298});
      await f.provider.evidence(sourceId,asked);expect(f.source.routeBetween).toHaveBeenLastCalledWith(from,to,{});
      f.source.routeBetween.mockResolvedValueOnce(stubbed(40));
      await expect(f.provider.evidence(sourceId,asked)).rejects.toMatchObject({status:503,code:'approach_route_unavailable'});
      // On: asked for, a stub equal to its leg is the answer, and the proof records it.
      applyRouteStubs({CLIMBING_ROUTE_STUBS:'on:readers-checked:test'});
      f.source.routeBetween.mockResolvedValueOnce(stubbed(approachMetres(p(260,0),to)));
      const proof=await f.provider.evidence(sourceId,asked);
      expect(f.source.routeBetween).toHaveBeenLastCalledWith(from,to,{stubs:true});
      expect(proof.route).toMatchObject({status:'ROUTED',stubs:{from:0,to:expect.closeTo(40,0)}});
      // A declared stub that is not its leg, or an end leg beyond the alignment radius without a stub, is no answer.
      f.source.routeBetween.mockResolvedValueOnce(stubbed(30));
      await expect(f.provider.evidence(sourceId,asked)).rejects.toMatchObject({status:503,code:'approach_route_unavailable'});
      f.source.routeBetween.mockResolvedValueOnce({status:'ROUTED',graphSha256:graph,coordinates:[from,p(1,0),p(260,0),to],distanceMetres:259});
      await expect(f.provider.evidence(sourceId,asked)).rejects.toMatchObject({status:503,code:'approach_route_unavailable'});
    }finally{applyRouteStubs({});}
  });
  it('answers one trace or one route, never both',async()=>{
    const f=fixture();
    await expect(f.provider.evidence(sourceId,{requestId:randomUUID(),point:p(0),trace,route:{from:p(0),to:p(1)}})).rejects.toThrow();
  });
});
