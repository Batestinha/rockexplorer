import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {accessRecord,projectAccess} from '../../../src/climbing/access-projection.js';
import {approachPresentation} from '../../../src/climbing/access-presentation.js';
import {newHumanRecord,type RecordState} from '../../../src/climbing/record-state.js';
import {nearestOnOutline} from '../../../src/climbing/approach-terminal.js';
import {approachLength,type ApproachCoordinate,type ApproachSection} from '../../../src/climbing/approach-network.js';
import type {SectorPolygon} from '../../../src/map/approach-clip.js';
import {canonicalJson} from '../../../src/map/canonical-json.js';
import {planApproachTerminals} from '../src/approach-terminals.js';
import {RockdevApproachTrails} from '../src/approach-network-client.js';

const fixture=JSON.parse(readFileSync(new URL('../../../test/fixtures/california-trail-terminal.json',import.meta.url),'utf8')) as {
  approach:ApproachCoordinate[];trail:{coordinates:ApproachCoordinate[];topology:{nodeIds:string[]}};outline:SectorPolygon};
function setup(){
  const sector=accessRecord(randomUUID(),'SECTOR','Praia da Califórnia','PUBLIC'),segment=accessRecord(randomUUID(),'PATH_SEGMENT','Beach approach','PUBLIC'),
    approach=accessRecord(randomUUID(),'APPROACH','Beach approach','PUBLIC');
  segment.line={type:'LineString',coordinates:fixture.approach};approach.sectorId=sector.id;approach.segmentIds=[segment.id];
  sector.spatial.footprint=fixture.outline;
  const trail:ApproachSection={mode:'FREE',...structuredClone(fixture.trail),path:{schemaVersion:1,segmentId:randomUUID(),revision:4,
    classification:'UNVERIFIED',sources:[{sourceId:'retained-trail',edition:'4',kind:'SURVEY',permission:'UNKNOWN',recordedAt:'2026-11-14T00:00:00Z'}],
    evidence:{method:'ON_SITE',notes:'',photoIds:[]},attributes:{highway:'path',access:'yes',surface:'sand'},derivedFrom:[]}};
  const graph=new Map([sector,segment,approach].map(r=>[r.id,newHumanRecord(r)])),outlines=new Map([[sector.id,{footprint:fixture.outline,sha256:'a'.repeat(64)}]]);
  return {graph,outlines,approach,segment,trail};
}
describe('full authored trail continuation',()=>{
  it('replaces the California beach shortcut with its existing trail, retaining bends, path provenance and the authored approach',async()=>{
    const {graph,outlines,approach,segment,trail}=setup(),only=new Set([approach.id]);
    const old=await planApproachTerminals(graph,outlines,undefined,only);
    expect(old.entries[0]!.route).toBe('FREE');expect(old.entries[0]!.gapMetres).toBeCloseTo(9.8,1);
    const before=structuredClone(graph),router={forLines:vi.fn(async()=>undefined),authoredTrails:vi.fn(async()=>[trail])},
      plan=await planApproachTerminals(new Map([...graph,...old.changed]),outlines,router,only);
    expect(plan.entries[0]).toMatchObject({route:'TRAIL',outcome:'EXTENDED',extensionId:old.entries[0]!.extensionId});
    const extension=plan.changed.get(plan.entries[0]!.extensionId!)!.record;
    expect(extension.line!.coordinates.slice(0,3)).toEqual(fixture.trail.coordinates.slice(1,4));
    expect(nearestOnOutline(fixture.outline,extension.line!.coordinates.at(-1)!)!.distance).toBeLessThan(.001);
    expect(approachLength(extension.line!.coordinates)).toBeGreaterThan(old.entries[0]!.gapMetres!);
    expect(extension.pathSections?.some(s=>s.mode==='FREE'&&s.path?.segmentId===trail.path!.segmentId)).toBe(true);
    expect(plan.changed.has(segment.id)).toBe(false);expect(graph).toEqual(before);expect(router.forLines).not.toHaveBeenCalled();
    const updated=new Map([...graph,...old.changed,...plan.changed]),records=new Map([...updated].map(([id,s])=>[id,s.record]));
    expect(approachPresentation(records.get(approach.id)!,records)!.connectorRanges).toEqual([]);
    expect(()=>projectAccess([...records.values()])).not.toThrow();
    expect((await planApproachTerminals(updated,outlines,router,only)).changed.size).toBe(0);
  });
  it.each(['OFF_PATH','private','no','use_sidepath'])('never uses an ineligible continuation (%s)',async restriction=>{
    const {graph,outlines,approach,trail}=setup();
    if(restriction==='OFF_PATH')trail.path!.classification='OFF_PATH';else trail.path!.attributes.tags={foot:restriction};
    const plan=await planApproachTerminals(graph,outlines,{forLines:async()=>undefined,authoredTrails:async()=>[trail]},new Set([approach.id]));
    expect(plan.entries[0]!.route).toBe('FREE');
  });
  it('retains the current stored route when its authored network cannot be read',async()=>{
    const {graph,outlines,approach}=setup(),before=structuredClone(graph);
    await expect(planApproachTerminals(graph,outlines,{forLines:async()=>undefined,authoredTrails:async()=>{throw Error('unavailable');}},new Set([approach.id])))
      .rejects.toThrow('unavailable');expect(graph).toEqual(before);
  });
});

describe('authored trail provider evidence',()=>{
  const endpoint={origin:'http://rockdev-api:3000',token:'x'.repeat(43)};
  const request=(alter:(proof:Record<string,unknown>)=>void=()=>{})=>(async(url:URL|string|Request,init?:RequestInit)=>{
    expect(String(url)).toBe(endpoint.origin+'/v1/providers/rockdb-explorer/approach-trails');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+endpoint.token);
    const proof:Record<string,unknown>={schemaVersion:1,request:JSON.parse(String(init?.body)),issuedAt:new Date().toISOString(),
      expiresAt:new Date(Date.now()+60_000).toISOString(),sections:[]};alter(proof);
    return Response.json({...proof,proofSha256:createHash('sha256').update(canonicalJson(proof)).digest('hex')});
  }) as typeof fetch;
  it('accepts only a fresh, request-bound proof over the existing provider boundary',async()=>{
    expect(await new RockdevApproachTrails(endpoint,request()).near(fixture.approach[1]!)).toEqual([]);
    await expect(new RockdevApproachTrails(endpoint,request(p=>{p.request={requestId:randomUUID(),point:fixture.approach[0]};})).near(fixture.approach[1]!)).rejects.toThrow();
    await expect(new RockdevApproachTrails(endpoint,request(p=>{p.expiresAt=new Date(Date.now()-1000).toISOString();})).near(fixture.approach[1]!)).rejects.toThrow();
  });
  it('rejects missing/truncated providers instead of treating failure as an empty trail network',async()=>{
    for(const status of [401,413,503])await expect(new RockdevApproachTrails(endpoint,(async()=>new Response('',{status})) as typeof fetch).near(fixture.approach[1]!)).rejects.toThrow();
  });
});
