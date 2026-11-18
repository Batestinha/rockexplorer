import {createHash,randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {ImportApproachNetwork} from '../src/approach-network-client.js';
import {verifyApproachEvidence,ApproachEvidenceSchema} from '../../../src/climbing/approach-evidence.js';
import {computeApproachTerminalWithTrails} from '../../../src/climbing/approach-terminal-routing.js';
import {canonicalJson} from '../../../src/map/canonical-json.js';
import {nearestOnOutline} from '../../../src/climbing/approach-terminal.js';
import {approachLength,type ApproachCoordinate,type ApproachNetworkManifest,type ApproachNetworkShard,type ApproachSection} from '../../../src/climbing/approach-network.js';
import type {SectorPolygon} from '../../../src/map/approach-clip.js';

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
    source={current:vi.fn(async()=>binding),manifest:vi.fn(async()=>({manifest,sha256:binding.manifestSha256})),shard:vi.fn(async()=>bytes)},
    trails={near:vi.fn(async():Promise<ApproachSection[]>=>[])};
  return {source,trails,provider:new ImportApproachNetwork(source,()=>{}, {},trails)};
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
  });
});
