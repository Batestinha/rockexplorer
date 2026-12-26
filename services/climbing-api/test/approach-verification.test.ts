import {createHash,randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {ApproachLedgerVerification} from '../src/approach-verification.js';
import type {ApproachEvidenceRow} from '../src/approach-ledger.js';
import {SourceLedgerConflict} from '../src/source-ledger.js';
import {canonicalJson} from '../../../dist/map/canonical-json.js';
import {compareGuideTrace} from '../../../dist/climbing/guide-access.js';
import {guideComparisonEvidence} from '../../../dist/climbing/approach-evidence.js';
import type {ApproachCoordinate,ApproachSection} from '../../../dist/climbing/approach-network.js';
import type {RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';
import type {TraceComparison} from '../../../dist/climbing/model.js';
import {emptySourceFields} from '../src/source-record.js';

const sha=(value:unknown)=>createHash('sha256').update(canonicalJson(value)).digest('hex');
const point=(x:number,y=0):ApproachCoordinate=>[-9.4+x/85_000,38.7+y/111_000];
const sourceId=randomUUID(),graph='9'.repeat(64);
type Free=Extract<ApproachSection,{mode:'FREE'}>;
const guideSection=(coordinates:ApproachCoordinate[],segmentId:string,classification:'UNVERIFIED'|'ESTIMATED_CONNECTOR'='UNVERIFIED',kind:'GUIDEBOOK'|'OSM'='GUIDEBOOK'):Free=>
  ({mode:'FREE',coordinates,backing:'ROCKDEV',path:{schemaVersion:1,segmentId,revision:1,classification,
    sources:[{sourceId,edition:'edition',kind,permission:'UNKNOWN',recordedAt:'2026-11-18T00:00:00Z'}],evidence:{method:'UNKNOWN',notes:'',photoIds:[]},attributes:{},derivedFrom:[]}});
function row(over:Partial<ApproachEvidenceRow>&Pick<ApproachEvidenceRow,'proofSha256'|'request'>):ApproachEvidenceRow{
  return {sourceId,coverage:'INSIDE',graphSha256:graph,trace:null,route:null,authoredSections:[],network:null,issuedAt:'2026-11-18T00:00:00.000Z',...over};
}
function payload(line:ApproachCoordinate[],pathSections:ApproachSection[],traceComparisons:TraceComparison[]):RockSuiteClimbDelivery{
  const fields={...emptySourceFields('PATH_SEGMENT','Walk'),line:{type:'LineString' as const,coordinates:line},pathSections,traceComparisons};
  return {operation:'UPSERT',sourceId,idempotencyKey:randomUUID(),records:[{id:'segment',revision:1,aliases:[],replaces:[],evidenceIds:[],fields}]} as unknown as RockSuiteClimbDelivery;
}
const verifier=(rows:ApproachEvidenceRow[])=>new ApproachLedgerVerification({find:async()=>new Map(rows.map(r=>[r.proofSha256,r]))});
async function reason(promise:Promise<unknown>){try{await promise;}catch(error){
  expect(error).toBeInstanceOf(SourceLedgerConflict);expect((error as SourceLedgerConflict).code).toBe('approach_valhalla_verification_required');
  return (error as SourceLedgerConflict).detail?.reason;}return undefined;}

describe('owner verification of delivered approach geometry against its own Valhalla evidence',()=>{
  const from=point(0),to=point(40,20),routed=[from,point(3,1),point(36,19),to];
  const routeRow=(status:'ROUTED'|'NO_ROUTE',over:Partial<ApproachEvidenceRow>={})=>row({proofSha256:'a'.repeat(64),
    request:{requestId:randomUUID(),point:from,route:{from,to}},
    route:status==='ROUTED'?{status,coordinates:routed,distanceMetres:48}:{status,valhallaErrorCode:442},...over});
  const routeComparison=(outcome:'ROUTED'|'NO_ROUTE'):TraceComparison=>({mode:'ROUTE',proofSha256:'a'.repeat(64),graphSha256:graph,
    chunkId:randomUUID(),first:0,last:1,traceSha256:sha([from,to]),outcome});
  it('accepts a ROUTED connector equal to the route and a NO_ROUTE connector equal to the straight line',async()=>{
    expect(await verifier([routeRow('ROUTED')]).verify(payload(routed,[guideSection(routed,'s','UNVERIFIED','OSM')],[routeComparison('ROUTED')])))
      .toEqual(['a'.repeat(64)]);
    expect(await verifier([routeRow('NO_ROUTE')]).verify(payload([from,to],[guideSection([from,to],'s','ESTIMATED_CONNECTOR')],[routeComparison('NO_ROUTE')])))
      .toEqual(['a'.repeat(64)]);
  });
  it('refuses a previously issued route after its walking release changes',async()=>{
    const r=routeRow('ROUTED');
    const changed=new ApproachLedgerVerification({find:async()=>new Map([[r.proofSha256,r]])},{
      manifest:async()=>{throw Error('wrong manifest read');},shard:async()=>{throw Error('wrong shard read');},
      isCurrent:async()=>false,
    });
    const delivery=payload(routed,[guideSection(routed,'s','UNVERIFIED','OSM')],[routeComparison('ROUTED')]);
    expect(await reason(changed.verify(delivery))).toBe('graph_mismatch');
  });
  // Rules 7 (2.11.0): a stubbed route is exactly its ledger split, [from stub] + Valhalla's path + [to stub].
  it('accepts a stubbed ROUTED connector split exactly as its receipt states, and refuses any other split',async()=>{
    const stubbedRow=(stubs:{from:number;to:number})=>routeRow('ROUTED',{request:{requestId:randomUUID(),point:from,route:{from,to,stubs:true}},
      route:{status:'ROUTED',coordinates:routed,distanceMetres:48,stubs}});
    const both=[guideSection(routed.slice(0,2),'a','ESTIMATED_CONNECTOR'),guideSection(routed.slice(1,3),'b','UNVERIFIED','OSM'),guideSection(routed.slice(2),'c','ESTIMATED_CONNECTOR')];
    expect(await verifier([stubbedRow({from:20,to:30})]).verify(payload(routed,both,[routeComparison('ROUTED')]))).toEqual(['a'.repeat(64)]);
    const tail=[guideSection(routed.slice(0,3),'b','UNVERIFIED','OSM'),guideSection(routed.slice(2),'c','ESTIMATED_CONNECTOR')];
    expect(await verifier([stubbedRow({from:0,to:30})]).verify(payload(routed,tail,[routeComparison('ROUTED')]))).toEqual(['a'.repeat(64)]);
    // The receipt states both stubs: one mapped section over the whole line, or only the tail split, is not that route.
    expect(await reason(verifier([stubbedRow({from:20,to:30})]).verify(payload(routed,tail,[routeComparison('ROUTED')])))).toBe('geometry_mismatch');
    expect(await reason(verifier([stubbedRow({from:20,to:30})]).verify(payload(routed,[guideSection(routed,'s','UNVERIFIED','OSM')],[routeComparison('ROUTED')])))).toBe('geometry_mismatch');
    // No stubs on the receipt: a delivered split is refused.
    expect(await reason(verifier([routeRow('ROUTED')]).verify(payload(routed,tail,[routeComparison('ROUTED')])))).toBe('geometry_mismatch');
  });
  it('names every refusal: unknown receipt, other source, graph, coverage, stretch, outcome and geometry',async()=>{
    const good=()=>payload(routed,[guideSection(routed,'s','UNVERIFIED','OSM')],[routeComparison('ROUTED')]);
    expect(await reason(verifier([]).verify(good()))).toBe('receipt_unknown');
    expect(await reason(verifier([routeRow('ROUTED',{sourceId:randomUUID()})]).verify(good()))).toBe('receipt_source_mismatch');
    expect(await reason(verifier([routeRow('ROUTED',{graphSha256:'8'.repeat(64)})]).verify(good()))).toBe('graph_mismatch');
    expect(await reason(verifier([routeRow('ROUTED',{coverage:'OUTSIDE',graphSha256:null,route:{status:'OUTSIDE_COVERAGE'}})]).verify(good()))).toBe('outside_coverage');
    const otherStretch=good();otherStretch.records[0]!.fields.traceComparisons![0]!.traceSha256=sha([from,point(1)]);
    expect(await reason(verifier([routeRow('ROUTED')]).verify(otherStretch))).toBe('stretch_mismatch');
    expect(await reason(verifier([routeRow('NO_ROUTE')]).verify(good()))).toBe('route_mismatch');
    const moved=[from,point(10,1),point(36,19),to];
    expect(await reason(verifier([routeRow('ROUTED')]).verify(payload(moved,[guideSection(moved,'s','UNVERIFIED','OSM')],[routeComparison('ROUTED')])))).toBe('geometry_mismatch');
  });
  it('reproduces a trace comparison: GUIDEBOOK is the rule\'s answer, ALIGNED must equal the owner\'s own alignment',async()=>{
    const stretch=[point(0),point(50)],chunkId=randomUUID(),trail=guideSection([point(-10),point(60)],randomUUID());
    trail.path!.sources=[{sourceId:'rockdev',edition:'1',kind:'SURVEY',permission:'ALLOWED',recordedAt:'2026-11-01T00:00:00Z'}];
    trail.topology={nodeIds:[randomUUID(),randomUUID()]};
    const traceRow=(authored:ApproachSection[])=>row({proofSha256:'b'.repeat(64),request:{requestId:randomUUID(),point:point(50),trace:stretch},
      trace:{status:'MATCHED',points:[null,null]},authoredSections:authored as ApproachEvidenceRow['authoredSections']});
    const comparison=(outcome:'GUIDEBOOK'|'ALIGNED'):TraceComparison=>({mode:'TRACE',proofSha256:'b'.repeat(64),graphSha256:graph,chunkId,
      first:0,last:1,traceSha256:sha(stretch),outcome});
    // Nothing to align with: the guide's own stretch is kept.
    expect(await verifier([traceRow([])]).verify(payload(stretch,[guideSection(stretch,chunkId)],[comparison('GUIDEBOOK')]))).toEqual(['b'.repeat(64)]);
    expect(await reason(verifier([traceRow([])]).verify(payload(stretch,[guideSection(stretch,chunkId)],[comparison('ALIGNED')])))).toBe('geometry_mismatch');
    // A unique authored trail within the radius replaces the stretch; claiming GUIDEBOOK instead is refused.
    const aligned=compareGuideTrace(stretch,guideComparisonEvidence({network:null,authoredSections:[trail] as ApproachEvidenceRow['authoredSections'],
      trace:{status:'MATCHED',points:[null,null]}}),guideSection(stretch,chunkId),key=>key);
    expect(aligned.some(s=>s.mode==='FREE'&&s.traversal)).toBe(true);
    const line=aligned.flatMap((s,i)=>s.coordinates.slice(i?1:0));
    expect(await verifier([traceRow([trail])]).verify(payload(line,aligned,[comparison('ALIGNED')]))).toEqual(['b'.repeat(64)]);
    expect(await reason(verifier([traceRow([trail])]).verify(payload(stretch,[guideSection(stretch,chunkId)],[comparison('GUIDEBOOK')])))).toBe('geometry_mismatch');
  });
  // User 2026-11-21 ("clear out all invented trails from imports"): the same line as an import-made trail (GUIDEBOOK
  // source) in an old receipt never vouches. A delivery that followed it is refused; the guide's own stretch is the answer.
  it('never lets an import-made trail in a receipt vouch for a delivered walk',async()=>{
    const stretch=[point(0),point(50)],chunkId=randomUUID(),trail=guideSection([point(-10),point(60)],randomUUID());
    trail.path!.sources=[{sourceId:'rockdev',edition:'1',kind:'SURVEY',permission:'ALLOWED',recordedAt:'2026-11-01T00:00:00Z'}];
    trail.topology={nodeIds:[randomUUID(),randomUUID()]};
    const aligned=compareGuideTrace(stretch,guideComparisonEvidence({network:null,authoredSections:[trail] as ApproachEvidenceRow['authoredSections'],
      trace:{status:'MATCHED',points:[null,null]}}),guideSection(stretch,chunkId),key=>key),line=aligned.flatMap((s,i)=>s.coordinates.slice(i?1:0));
    const imported={...trail,path:{...trail.path!,sources:[{sourceId:'4f643465-c4a3-40e7-9366-c5afbcea65b8',edition:'guide',kind:'GUIDEBOOK' as const,permission:'UNKNOWN' as const,recordedAt:'2026-11-19T00:00:00Z'}]}};
    const receipt=row({proofSha256:'c'.repeat(64),request:{requestId:randomUUID(),point:point(50),trace:stretch},
      trace:{status:'MATCHED',points:[null,null]},authoredSections:[imported] as ApproachEvidenceRow['authoredSections']});
    const comparison=(outcome:'GUIDEBOOK'|'ALIGNED'):TraceComparison=>({mode:'TRACE',proofSha256:'c'.repeat(64),graphSha256:graph,chunkId,
      first:0,last:1,traceSha256:sha(stretch),outcome});
    expect(await reason(verifier([receipt]).verify(payload(line,aligned,[comparison('ALIGNED')])))).toBe('geometry_mismatch');
    expect(await verifier([receipt]).verify(payload(stretch,[guideSection(stretch,chunkId)],[comparison('GUIDEBOOK')]))).toEqual(['c'.repeat(64)]);
  });
  // Rules 7 (2.11.0): the stated gaps are the rule's own. With nothing to align with, the whole chunk is one OFF_NETWORK gap.
  it('reproduces the gaps a rules-7 delivery states, and refuses gaps before rules 7',async()=>{
    const stretch=[point(0),point(50)],chunkId=randomUUID();
    const receipt=row({proofSha256:'d'.repeat(64),request:{requestId:randomUUID(),point:point(50),trace:stretch},trace:{status:'MATCHED',points:[null,null]}});
    const comparison=(gaps?:TraceComparison['gaps']):TraceComparison=>({mode:'TRACE',proofSha256:'d'.repeat(64),graphSha256:graph,chunkId,
      first:0,last:1,traceSha256:sha(stretch),outcome:'GUIDEBOOK',...(gaps?{gaps}:{})});
    const delivery=(rules:number,gaps?:TraceComparison['gaps'])=>({...payload(stretch,[guideSection(stretch,chunkId)],[comparison(gaps)]),assembly:{rulesVersion:rules}}) as never;
    const whole=[{first:0,last:1,reason:'OFF_NETWORK' as const}];
    expect(await verifier([receipt]).verify(delivery(7,whole))).toEqual(['d'.repeat(64)]);
    expect(await reason(verifier([receipt]).verify(delivery(7)))).toBe('geometry_mismatch');
    expect(await reason(verifier([receipt]).verify(delivery(7,[{first:0,last:1,reason:'NO_NETWORK_LINK'}])))).toBe('geometry_mismatch');
    expect(await verifier([receipt]).verify(delivery(6))).toEqual(['d'.repeat(64)]);
    expect(await reason(verifier([receipt]).verify(delivery(6,whole)))).toBe('geometry_mismatch');
  });
  it('refuses chunks that do not chain end to start',async()=>{
    const a=[point(0),point(10),point(20)],b=[point(21),point(30)];
    const rows=[row({proofSha256:'c'.repeat(64),request:{requestId:randomUUID(),point:point(20),trace:a},trace:{status:'MATCHED',points:[null,null,null]}}),
      row({proofSha256:'d'.repeat(64),request:{requestId:randomUUID(),point:point(30),trace:b},trace:{status:'NO_MATCH',valhallaErrorCode:443}})];
    const comparisons:TraceComparison[]=[{mode:'TRACE',proofSha256:'c'.repeat(64),graphSha256:graph,chunkId:randomUUID(),first:0,last:2,traceSha256:sha(a),outcome:'GUIDEBOOK'},
      {mode:'TRACE',proofSha256:'d'.repeat(64),graphSha256:graph,chunkId:randomUUID(),first:2,last:3,traceSha256:sha(b),outcome:'GUIDEBOOK'}];
    expect(await reason(verifier(rows).verify(payload([...a,...b],[guideSection(a,'x'),guideSection(b,'y')],comparisons)))).toBe('chain_broken');
  });
});
