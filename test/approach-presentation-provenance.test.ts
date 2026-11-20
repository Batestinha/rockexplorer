import {describe,it,expect} from 'vitest';
import {approachGeometry,approachPresentation,presentApproachSections} from '../src/climbing/access-presentation.js';
import {accessRecord,projectAccess} from '../src/climbing/access-projection.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {joinApproachCoordinates,type ApproachCoordinate,type ApproachSection} from '../src/climbing/approach-network.js';
import type {ApproachTerminal} from '../src/climbing/approach-terminal.js';
import {accessLineFeatures} from '../src/map/access-presentation.js';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const point=(x:number,y=0):ApproachCoordinate=>[x/100000,y/100000];
const follow=(coordinates:ApproachCoordinate[],connectors:ApproachCoordinate[][]=[]):ApproachSection=>({
  mode:'FOLLOW',network:{releaseId:'test-network',manifestSha256:'a'.repeat(64)},radiusMetres:10,
  anchors:[coordinates[0]!,coordinates.at(-1)!],steps:[],coordinates,
  connectors:connectors.map(coordinates=>({mode:'FREE',coordinates})),
});
const free=(coordinates:ApproachCoordinate[],offPath=false):ApproachSection=>({mode:'FREE',coordinates,...(offPath?{path:{
  schemaVersion:1,segmentId:id(99),revision:1,classification:'OFF_PATH',
  sources:[{sourceId:'survey',edition:'1',kind:'SURVEY',permission:'ALLOWED',recordedAt:'2026-11-10T00:00:00Z'}],
  evidence:{method:'ON_SITE',notes:'An explicit off-path connection.',photoIds:[]},attributes:{},derivedFrom:[],
}}:{})});
const terminal=(extra:Partial<ApproachTerminal>={}):ApproachTerminal=>({outcome:'CROSSED',cut:null,
  extensionId:null,route:null,gapMetres:null,outlineSha256:'b'.repeat(64),...extra});

describe('approach geometry and connector provenance stay aligned',()=>{
  it('retains a short mapped hairpin and marks only the declared FOLLOW connector',()=>{
    const a=point(0),b=point(10),c=point(0,2),d=point(100,2),e=point(110,2),
      coordinates=[a,b,c,d,e],parts=[[follow(coordinates,[[d,e]])]],before=structuredClone(parts);
    const shown=presentApproachSections(parts)!;
    expect(shown).toEqual({coordinates,connectorRanges:[[3,4]]});
    expect(parts).toEqual(before);
    const pieces=accessLineFeatures({id:'walk',name:'Walk',...shown});
    expect(pieces.map(p=>[p.properties?.connector,(p.geometry as GeoJSON.LineString).coordinates])).toEqual([
      [false,[a,b,c,d]],[true,[d,e]],
    ]);
  });

  it('distinguishes explicit OFF_PATH from ordinary authored FREE geometry',()=>{
    const a=point(0),b=point(10),c=point(20),d=point(30),e=point(40),
      parts=[[free([a,b]),free([b,c],true),follow([c,d,e],[[c,d]])]];
    expect(presentApproachSections(parts)).toEqual({coordinates:[a,b,c,d,e],connectorRanges:[[1,3]]});
  });

  it('keeps a partly cut connector dashed and drops every connector after the cut',()=>{
    const a=point(0),b=point(10),c=point(20),d=point(30),e=point(40),at=point(15),
      parts=[[follow([a,b,c,d,e],[[b,c],[d,e]])]];
    expect(presentApproachSections(parts,terminal({cut:{segment:0,at}}))).toEqual({
      coordinates:[a,b,at],connectorRanges:[[1,2]],
    });
  });

  it.each([{start:point(15)},{start:point(20)}])('carries start/cut ranges through an exact suffix from $start',({start})=>{
    const a=point(0),b=point(10),c=point(20),d=point(30),e=point(40),cut=point(35),
      parts=[[follow([a,b,c,d,e],[[a,b],[c,d]])]],coordinates=start[0]===c[0]?[a,c,d,cut]:[a,start,c,d,cut];
    expect(presentApproachSections(parts,terminal({start:{segment:0,at:start},cut:{segment:0,at:cut}}))).toEqual({
      coordinates,connectorRanges:start[0]===c[0]?[[0,2]]:[[0,1],[2,3]],
    });
  });

  it('retains rounding-only snap vertices without dashes while preserving a real five-millimetre connector',()=>{
    const a=point(0),b=point(10),rounding:ApproachCoordinate=[b[0]+1e-13,b[1]],c=point(20),
      short:ApproachCoordinate=[c[0]+4.5e-8,c[1]],coordinates=[a,b,rounding,c,short];
    expect(presentApproachSections([[follow(coordinates,[[b,rounding],[c,short]])]]))
      .toEqual({coordinates,connectorRanges:[[3,4]]});
    // Even a negligible connector must belong to its declared section.
    expect(presentApproachSections([[follow([a,b],[[point(40),point(40+1e-8)]])]])).toBeUndefined();
  });

  it('keeps adopted attachment indices while omitting skipped segments and adding an OSM extension',()=>{
    const a=point(0),b=point(10),c=point(20),tail=point(30),join=point(15),d=point(20,10),e=point(30,10),f=point(40,10),
      parts=[[follow([a,b,c],[[b,c]])],[free([c,tail],true)],[follow([join,d,e],[[d,e]])],[follow([e,f])]],
      metadata=terminal({outcome:'EXTENDED',extensionId:'new-extension',route:'OSM',
        adoptedIds:['edited'],adoptedJoins:[{segment:0,nextSegment:2,at:join}]}),before=structuredClone(parts);
    expect(presentApproachSections(parts,metadata)).toEqual({coordinates:[a,b,join,d,e,f],connectorRanges:[[1,2],[3,4]]});
    expect(parts).toEqual(before);
  });

  it('marks a generated FREE extension even when its old segment has no path metadata',()=>{
    const a=point(0),b=point(10),c=point(20),d=point(30),
      parts=[[follow([a,b,c])],[free([b,d])]];
    expect(presentApproachSections(parts,terminal({outcome:'EXTENDED',cut:{segment:0,at:b},extensionId:'extension',route:'FREE'})))
      .toEqual({coordinates:[a,b,d],connectorRanges:[[1,2]]});
  });

  it('does not invent a duplicate edge when an extension attaches at the first vertex',()=>{
    const a=point(0),b=point(10),c=point(0,10),parts=[[follow([a,b])],[free([a,c])]];
    expect(presentApproachSections(parts,terminal({outcome:'EXTENDED',cut:{segment:0,at:a},extensionId:'extension',route:'FREE'})))
      .toEqual({coordinates:[a,c],connectorRanges:[[0,1]]});
  });

  it('ignores a stale start, draws nothing for a stale cut, and refuses disconnected segments or undeclared connector geometry',()=>{
    const a=point(0),b=point(10),c=point(20),d=point(30),parts=[[follow([a,b,c],[[b,c]])],[follow([c,d])]];
    // A stale start is ignored; a stale cut draws nothing (2.5.1): the whole walk would run past the border.
    expect(presentApproachSections(parts,terminal({cut:null,start:{segment:0,at:point(5,1)}})))
      .toEqual({coordinates:[a,b,c,d],connectorRanges:[[1,2]]});
    expect(presentApproachSections(parts,terminal({cut:{segment:0,at:point(10,1)},start:{segment:0,at:point(5,1)}}))).toBeUndefined();
    expect(presentApproachSections([[follow([a,b])],[follow([c,d])]])).toBeUndefined();
    expect(presentApproachSections([[follow([a,b,c],[[a,c]])]])).toBeUndefined();
  });

  it('publishes the same exact mapped hairpin and ranges through strict projection and explorer',()=>{
    const a=point(0),b=point(10),c=point(0,2),d=point(100,2),e=point(110,2),coordinates=[a,b,c,d,e],
      sector=accessRecord(id(1),'SECTOR','Sector','PUBLIC'),segment={...accessRecord(id(2),'PATH_SEGMENT','Trail','PUBLIC'),
        line:{type:'LineString' as const,coordinates},pathSections:[follow(coordinates,[[d,e]])]},
      approach={...accessRecord(id(3),'APPROACH','Walk','PUBLIC'),sectorId:sector.id,segmentIds:[segment.id]},
      records=[sector,segment,approach],graph=new Map(records.map(r=>[r.id,r])),
      expected={coordinates,connectorRanges:[[3,4]]};
    expect(joinApproachCoordinates(segment.pathSections.map(s=>s.coordinates))).toEqual(segment.line.coordinates);
    expect(approachPresentation(approach,graph)).toEqual(expected);
    expect(approachGeometry(approach,graph)).toEqual({type:'LineString',coordinates});
    const path=projectAccess(records).approaches[0]!.paths[0]!;
    expect(path.coordinates).toEqual(coordinates);expect(path.presentedCoordinates).toEqual(coordinates);
    const item=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-10T00:00:00Z'})),new Map(),'1').item(approach.id)!;
    expect(item.geometry).toEqual({type:'LineString',coordinates});expect(item.details.connectorRanges).toEqual([[3,4]]);
  });
});
