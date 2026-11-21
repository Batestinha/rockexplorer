import {describe,it,expect} from 'vitest';
import {approachPresentation,connectorKind} from '../src/climbing/access-presentation.js';
import {guideWalk} from '../src/climbing/guide-walk.js';
import {walkLegLabel} from '../src/ApproachDirections.js';
import {accessLineFeatures} from '../src/map/access-presentation.js';
import type {ApproachCoordinate} from '../src/climbing/approach-network.js';
import type {ClimbingRecord,TraceComparison} from '../src/climbing/model.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const point=(x:number,y=0):ApproachCoordinate=>[-9.4+x/85_000,38.7+y/111_000];
const comparison=(mode:'TRACE'|'ROUTE',outcome:TraceComparison['outcome']):TraceComparison=>({mode,proofSha256:'1'.repeat(64),
  graphSha256:'9'.repeat(64),chunkId:id(90),first:0,last:mode==='ROUTE'?1:2,traceSha256:'2'.repeat(64),outcome});
function segment(n:number,coordinates:ApproachCoordinate[],classification:'UNVERIFIED'|'ESTIMATED_CONNECTOR',kind:'GUIDEBOOK'|'OSM',traceComparisons:TraceComparison[]):ClimbingRecord{
  return {...emptySourceFields('PATH_SEGMENT','Walk'),id:id(n),revision:1,parentId:id(2),line:{type:'LineString',coordinates},traceComparisons,
    pathSections:[{mode:'FREE',coordinates,path:{schemaVersion:1,segmentId:id(n),revision:1,classification,
      sources:[{sourceId:'guide',edition:'1',kind,permission:'UNKNOWN',recordedAt:'2026-11-18T00:00:00Z'}],
      evidence:{method:'UNKNOWN',notes:'',photoIds:[]},attributes:{},derivedFrom:[]}}]} as ClimbingRecord;
}
function fixture(connector:'ROUTED'|'NO_ROUTE'){
  const a=point(0),b=point(5,2),c=point(20,6),d=point(60,10),e=point(90,30);
  const parkingLeg=connector==='ROUTED'?segment(10,[a,b,c],'UNVERIFIED','OSM',[comparison('ROUTE','ROUTED')]):
    segment(10,[a,c],'ESTIMATED_CONNECTOR','GUIDEBOOK',[comparison('ROUTE','NO_ROUTE')]);
  const guide=segment(11,[c,d,e],'UNVERIFIED','GUIDEBOOK',[comparison('TRACE','GUIDEBOOK')]);
  const sector={...emptySourceFields('SECTOR','Sector'),id:id(1),revision:1,parentId:id(2)} as ClimbingRecord;
  const approach={...emptySourceFields('APPROACH','Walk in'),id:id(3),revision:1,parentId:id(2),sectorId:id(1),segmentIds:[parkingLeg.id,guide.id]} as ClimbingRecord;
  return {approach,records:new Map([sector,approach,parkingLeg,guide].map(r=>[r.id,r]))};
}
const t=(text:string)=>text;

describe('connectors routed over Valhalla are walking paths; definite no-route connectors are unverified',()=>{
  it('draws a ROUTED connector solid, as a walking path from OpenStreetMap via Valhalla',()=>{
    const {approach,records}=fixture('ROUTED'),shown=approachPresentation(approach,records)!;
    expect(connectorKind(records.get(id(10))!)).toBe('ROUTED');
    expect(shown.connectorRanges).toEqual([]);expect(shown.routedRanges).toEqual([[0,2]]);expect(shown.unverifiedRanges).toBeUndefined();
    const walk=guideWalk(shown),routed=walk.legs.filter(leg=>leg.basis==='OSM_VALHALLA');
    expect(routed.length).toBeGreaterThan(0);expect(routed.every(leg=>leg.to<=2&&leg.instruction!=='UNVERIFIED')).toBe(true);
    expect(walk.legs.some(leg=>leg.from>=2&&leg.basis===undefined)).toBe(true);
    expect(walkLegLabel(t,routed[0]!)).toBe('Follow the path · Walking path from OpenStreetMap via Valhalla');
    const pieces=accessLineFeatures({id:approach.id,name:'Walk in',coordinates:shown.coordinates,connectorRanges:shown.connectorRanges});
    expect(pieces.every(p=>p.properties?.connector===false&&!p.properties?.unverified)).toBe(true);
  });
  it('draws a NO_ROUTE connector dashed and labels it Unverified, in the walk and on the map',()=>{
    const {approach,records}=fixture('NO_ROUTE'),shown=approachPresentation(approach,records)!;
    expect(shown.connectorRanges).toEqual([[0,1]]);expect(shown.unverifiedRanges).toEqual([[0,1]]);expect(shown.routedRanges).toBeUndefined();
    const walk=guideWalk(shown);
    expect(walk.legs[0]).toMatchObject({instruction:'UNVERIFIED',from:0,to:1});expect(walk.legs.some(leg=>leg.basis)).toBe(false);
    expect(walkLegLabel(t,walk.legs[0]!)).toBe('Unverified');
    const pieces=accessLineFeatures({id:approach.id,name:'Walk in',coordinates:shown.coordinates,connectorRanges:shown.connectorRanges,
      unverifiedRanges:shown.unverifiedRanges},'Não verificado');
    expect(pieces.map(p=>[p.properties?.connector,p.properties?.unverified??false,p.properties?.label])).toEqual([
      [true,true,'Não verificado'],[false,false,'Walk in']]);
  });
  it('keeps an ordinary estimated connector labelled as estimated, not unverified',()=>{
    const {approach,records}=fixture('NO_ROUTE');(records.get(id(10)) as ClimbingRecord).traceComparisons=[comparison('TRACE','GUIDEBOOK')];
    const shown=approachPresentation(approach,records)!;
    expect(shown.unverifiedRanges).toBeUndefined();expect(guideWalk(shown).legs[0]?.instruction).toBe('ESTIMATED');
  });
});

// 2.11.0 (rules 7; user 2026-11-21, Altos Picos): a ROUTED connector with a route stub at its sector end. The mapped path
// is drawn solid (walking path from OpenStreetMap via Valhalla); only the stub is dashed and labelled unverified.
describe('a routed connector with a route stub',()=>{
  it('draws the mapped part as a walking path and only the stub as unverified',()=>{
    const a=point(0),b=point(5,2),c=point(20,6),d=point(60,10);
    const leg=segment(10,[a,b,c,d],'UNVERIFIED','OSM',[comparison('ROUTE','ROUTED')]);
    const mapped=leg.pathSections![0]!,path=(mapped as {path:object}).path;
    leg.pathSections=[{...mapped,coordinates:[a,b,c]},{mode:'FREE',coordinates:[c,d],path:{...path,classification:'ESTIMATED_CONNECTOR'}}] as never;
    const sector={...emptySourceFields('SECTOR','Sector'),id:id(1),revision:1,parentId:id(2)} as ClimbingRecord;
    const approach={...emptySourceFields('APPROACH','Walk in'),id:id(3),revision:1,parentId:id(2),sectorId:id(1),segmentIds:[leg.id]} as ClimbingRecord;
    const shown=approachPresentation(approach,new Map([sector,approach,leg].map(r=>[r.id,r])))!;
    expect(shown.coordinates).toEqual([a,b,c,d]);
    expect(shown.routedRanges).toEqual([[0,2]]);expect(shown.connectorRanges).toEqual([[2,3]]);expect(shown.unverifiedRanges).toEqual([[2,3]]);
  });
});
