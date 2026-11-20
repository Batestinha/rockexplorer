import {describe,it,expect} from 'vitest';
import {evaluateImportPolicy,ringsOverlap,HOLDING_CODES} from '../src/import-policy.js';
import {newHumanRecord,newSourceRecord,type RecordState} from '../../../src/climbing/record-state.js';
import type {ClimbingRecord,RecordFields} from '../../../src/climbing/model.js';

const fields=(kind:ClimbingRecord['kind'],name:string,parentId:string|null,extra:Partial<RecordFields>={}):RecordFields=>({
  kind,name,description:'',parentId,visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},
  sources:[{sourceId:'guide',subjectId:name}],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
const imported=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Partial<RecordFields>={}):RecordState=>
  newSourceRecord(id,{key:'climbing_ingest:guide:'+id,revision:1,withdrawn:false,fields:fields(kind,id,parentId,extra),claimIds:[]});
const human=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Partial<RecordFields>={}):RecordState=>
  newHumanRecord({...fields(kind,id,parentId,{sources:[],...extra}),id,revision:1});
const at=(x:number,y:number,precision:'PRECISE'|'APPROXIMATE'|'SKETCH'='PRECISE'):Partial<RecordFields>=>
  ({spatial:{point:{type:'Point',coordinates:[x,y]},footprint:null,horizontalUncertaintyMetres:precision==='PRECISE'?5:precision==='APPROXIMATE'?40:1000,precision,evidenceIds:[]}});
const graph=(...states:RecordState[])=>new Map(states.map(s=>[s.record.id,s]));
const codes=(policy:ReturnType<typeof evaluateImportPolicy>,id:string)=>policy.findings.filter(f=>f.recordId===id).map(f=>f.code).sort();
const complete=()=>[imported('r','REGION',null),imported('a','AREA','r'),imported('s','SECTOR','a'),imported('b','BOULDER','s',at(-8,39)),
  imported('p','PROBLEM','b',{description:'Sit start on the crimps.'}),
  imported('park','PARKING','a',{sectorIds:['s'],...at(-8.002,39)}),imported('way','APPROACH','a',{sectorId:'s',parkingId:'park',segmentIds:['seg']}),
  imported('seg','PATH_SEGMENT','a',{line:{type:'LineString',coordinates:[[-8.002,39],[-8,39]]}})];

describe('import policy',()=>{
  it('accepts a complete import without findings',()=>{
    const policy=evaluateImportPolicy(graph(...complete()));
    expect(policy.findings).toEqual([]);expect(policy.held.size).toBe(0);
  });
  it('holds a problem that is not on a boulder, and the boulder and sector left without acceptable content',()=>{
    const states=graph(...complete(),imported('loose','PROBLEM','s',{description:'Described, but filed under the sector.'}));
    const policy=evaluateImportPolicy(states);
    expect(codes(policy,'loose')).toEqual(['problem_without_boulder']);expect(policy.held.get('loose')).toEqual(['problem_without_boulder']);
    expect(policy.held.has('s')).toBe(false);
    const alone=graph(imported('r','REGION',null),imported('a','AREA','r'),imported('s','SECTOR','a'),imported('b','BOULDER','s',at(-8,39)),imported('p','PROBLEM','b'));
    const held=evaluateImportPolicy(alone);
    // A named problem with no description or topo is reported, never held: the guide states it exists.
    expect(codes(held,'p')).toEqual(['problem_without_description_or_topo']);
    expect(codes(held,'b')).toEqual([]);
    expect(codes(held,'s')).toEqual(['sector_without_approach','sector_without_parking']);
    expect(codes(held,'a')).toEqual([]);expect(codes(held,'r')).toEqual([]);
    expect([...held.held.keys()].sort()).toEqual([]);
  });
  it('takes a topo on the boulder as the problem\'s description',()=>{
    const topo={id:'t',kind:'TOPO' as const,assetId:'t',revision:1,problemIds:['p'],status:'READY' as const};
    const states=graph(...complete().filter(s=>s.record.id!=='p'&&s.record.id!=='b'),imported('b','BOULDER','s',{...at(-8,39),media:[topo]}),imported('p','PROBLEM','b'));
    expect(evaluateImportPolicy(states).findings).toEqual([]);
  });
  it('counts a person\'s own problems and boulders as content, and never holds or flags them',()=>{
    const states=graph(imported('r','REGION',null),imported('a','AREA','r'),imported('s','SECTOR','a'),human('hb','BOULDER','s'),human('hp','PROBLEM','hb'),
      imported('park','PARKING','a',{sectorIds:['s'],...at(-8.002,39)}),imported('way','APPROACH','a',{sectorId:'s',parkingId:'park',segmentIds:['seg']}),
      imported('seg','PATH_SEGMENT','a',{line:{type:'LineString',coordinates:[[-8.002,39],[-8,39]]}}));
    const policy=evaluateImportPolicy(states);
    expect(policy.findings).toEqual([]);
  });
  it('reports unplaced and sketch-placed boulders and bare approaches without holding them',()=>{
    const states=graph(...complete(),imported('b2','BOULDER','s'),imported('p2','PROBLEM','b2',{description:'x'}),
      imported('b3','BOULDER','s',at(-8.0001,39,'SKETCH')),imported('p3','PROBLEM','b3',{description:'y'}),
      imported('way2','APPROACH','a',{sectorId:'s'}));
    const policy=evaluateImportPolicy(states);
    expect(codes(policy,'b2')).toEqual(['boulder_unplaced']);expect(codes(policy,'b3')).toEqual(['boulder_sketch_position']);
    expect(codes(policy,'way2')).toEqual(['approach_without_parking','approach_without_path']);
    expect(policy.held.size).toBe(0);
    for(const code of ['boulder_unplaced','boulder_sketch_position','approach_without_path','approach_without_parking'] as const)expect(HOLDING_CODES.has(code)).toBe(false);
  });
  it('holds a parking inside the ground its sector\'s fixed boulders cover, but not one beside it or one judged by sketch positions',()=>{
    const boulders=(precision:'PRECISE'|'SKETCH')=>[imported('b1','BOULDER','s',at(-8.0010,39.0000,precision)),imported('b2','BOULDER','s',at(-8.0000,39.0010,precision)),
      imported('b3','BOULDER','s',at(-7.9990,39.0000,precision)),imported('b4','BOULDER','s',at(-8.0000,38.9990,precision)),
      ...['b1','b2','b3','b4'].map(b=>imported('p'+b,'PROBLEM',b,{description:'d'}))];
    const base=complete().filter(s=>!['b','p','park'].includes(s.record.id));
    const inside=evaluateImportPolicy(graph(...base,...boulders('PRECISE'),imported('park','PARKING','a',{sectorIds:['s'],...at(-8.0000,39.0000)})));
    expect(codes(inside,'park')).toEqual(['parking_inside_sector']);expect(inside.held.get('park')).toEqual(['parking_inside_sector']);
    const beside=evaluateImportPolicy(graph(...base,...boulders('PRECISE'),imported('park','PARKING','a',{sectorIds:['s'],...at(-8.0030,39.0000)})));
    expect(codes(beside,'park')).toEqual([]);
    const sketched=evaluateImportPolicy(graph(...base,...boulders('SKETCH'),imported('park','PARKING','a',{sectorIds:['s'],...at(-8.0000,39.0000)})));
    expect(codes(sketched,'park')).toEqual([]);
    expect(codes(evaluateImportPolicy(graph(...base,...boulders('PRECISE'),imported('park','PARKING','a',{sectorIds:['s']}))),'park')).toEqual(['parking_unplaced']);
  });
  it('reports sectors of different areas whose fixed boulders cover the same ground, and leaves siblings to the display',()=>{
    const cluster=(sector:string,dx:number)=>[imported(sector+'-b1','BOULDER',sector,at(-8.0010+dx,39.0000)),imported(sector+'-b2','BOULDER',sector,at(-8.0000+dx,39.0010)),
      imported(sector+'-b3','BOULDER',sector,at(-7.9990+dx,39.0000)),...[1,2,3].map(n=>imported(sector+'-p'+n,'PROBLEM',sector+'-b'+n,{description:'d'}))];
    const shared=[imported('r','REGION',null),imported('a','AREA','r'),imported('a2','AREA','r'),imported('sa','SECTOR','a'),imported('sb','SECTOR','a2'),imported('sc','SECTOR','a')];
    const foreign=evaluateImportPolicy(graph(...shared,...cluster('sa',0),...cluster('sb',0.0005),...cluster('sc',0.0500)));
    expect(codes(foreign,'sa')).toContain('sector_overlaps_foreign_sector');expect(codes(foreign,'sb')).toContain('sector_overlaps_foreign_sector');
    expect(codes(foreign,'sc')).not.toContain('sector_overlaps_foreign_sector');
    expect(foreign.held.has('sa')).toBe(false);
    const siblings=evaluateImportPolicy(graph(...shared,...cluster('sa',0),...cluster('sc',0.0005)));
    expect(siblings.findings.filter(f=>f.code==='sector_overlaps_foreign_sector')).toEqual([]);
  });
  it('reports a sector drawn only where its sketch hangs, with its boulders arranged inside, and never holds it for that',()=>{
    const circle={type:'Polygon' as const,coordinates:[[[-8.02,39],[-8,39.02],[-7.98,39],[-8,38.98],[-8.02,39]]]};
    const base=complete().filter(s=>!['b','p','s'].includes(s.record.id));
    const states=graph(...base,imported('s','SECTOR','a',{spatial:{point:{type:'Point',coordinates:[-8,39]},footprint:circle,horizontalUncertaintyMetres:1800,precision:'SKETCH',evidenceIds:[]}}),
      imported('b','BOULDER','s',at(-8.001,39,'SKETCH')),imported('p','PROBLEM','b',{description:'Sit start.'}));
    const policy=evaluateImportPolicy(states);
    expect(codes(policy,'s')).toEqual(['sector_whereabouts_only']);expect(codes(policy,'b')).toEqual(['boulder_sketch_position']);expect(policy.held.size).toBe(0);
    // Once a boulder of it is placed for real, the sector is no longer only whereabouts.
    const fixed=graph(...states.values(),imported('b2','BOULDER','s',at(-8.0005,39)),imported('p2','PROBLEM','b2',{description:'d'}));
    expect(codes(evaluateImportPolicy(fixed),'s')).toEqual([]);
  });
  it('raises a boulder whose position contradicts its sector, stated or calculated, without holding it',()=>{
    const metresEast=(x:number,m:number)=>x+m/(111_320*Math.cos(39*Math.PI/180));
    const base=complete();
    // Sector s2 next door; boulder b sits 10 m from it but 400 m from s's other boulder: a misread coordinate or a wrong sector.
    const states=graph(...base,imported('s2','SECTOR','a'),imported('n','BOULDER','s2',at(metresEast(-8,410),39)),imported('pn','PROBLEM','n',{description:'d'}),
      imported('b0','BOULDER','s',at(metresEast(-8,400),39)),imported('p0','PROBLEM','b0',{description:'d'}),
      // A sketch calculation 2 km out from s's located boulders.
      imported('k','BOULDER','s',{spatial:{point:{type:'Point',coordinates:[metresEast(-8,2000),39]},footprint:null,precision:'SKETCH',horizontalUncertaintyMetres:1500,evidenceIds:[]}}),
      imported('pk','PROBLEM','k',{description:'d'}));
    const policy=evaluateImportPolicy(states);
    expect(codes(policy,'b0')).toEqual(['boulder_position_contradicts_sector']);
    expect(policy.findings.find(f=>f.recordId==='b0')!.detail).toMatchObject({reading:'stated',otherSectorId:'s2'});
    expect(codes(policy,'k')).toEqual(['boulder_position_contradicts_sector','boulder_sketch_position']);
    expect(policy.findings.find(f=>f.recordId==='k'&&f.code==='boulder_position_contradicts_sector')!.detail).toMatchObject({reading:'calculated'});
    expect(codes(policy,'b')).toEqual([]);expect(policy.held.has('b0')).toBe(false);expect(policy.held.has('k')).toBe(false);
  });
  it('ignores archived records and gives a stable, sorted result',()=>{
    const states=graph(...complete(),{...imported('old','PROBLEM','s',{description:'gone'}),record:{...imported('old','PROBLEM','s').record,stage:'ARCHIVED'}});
    const policy=evaluateImportPolicy(states);
    expect(policy.findings).toEqual([]);
    const shuffled=new Map([...graph(...complete(),imported('loose','PROBLEM','s'))].reverse());
    expect(evaluateImportPolicy(shuffled).findings).toEqual(evaluateImportPolicy(new Map([...shuffled].reverse())).findings);
  });
  it('tells overlapping rings from touching boxes',()=>{
    const square=(x:number,y:number,size:number):[number,number][]=>[[x,y],[x+size,y],[x+size,y+size],[x,y+size],[x,y]];
    expect(ringsOverlap(square(0,0,1),square(0.5,0.5,1))).toBe(true);
    expect(ringsOverlap(square(0,0,1),square(2,2,1))).toBe(false);
    expect(ringsOverlap(square(0,0,3),square(1,1,1))).toBe(true);
    // Edges cross without either holding the other's corner.
    expect(ringsOverlap([[0,1],[3,1],[3,2],[0,2],[0,1]],[[1,0],[2,0],[2,3],[1,3],[1,0]])).toBe(true);
  });
});
describe('rock_kind_doubtful (2.6.5, user rule 2026-11-20: trad and sport always are on cliffs)',()=>{
  it('reports a boulder holding routes (Boulder Azul) and a cliff holding only problems, without holding either',()=>{
    const states=graph(...complete(),imported('azul','BOULDER','s',at(-8.0001,39)),imported('via','ROUTE','azul'),
      imported('face','CLIFF','s',at(-8.0002,39)),imported('base','PROBLEM','face',{description:'At the base.'}));
    const policy=evaluateImportPolicy(states);
    expect(policy.findings.filter(f=>f.code==='rock_kind_doubtful').map(f=>[f.recordId,f.detail]).sort()).toEqual([
      ['azul',{kind:'BOULDER',routes:1,problems:0}],['face',{kind:'CLIFF',routes:0,problems:1}]]);
    expect(HOLDING_CODES.has('rock_kind_doubtful')).toBe(false);
    expect(policy.held.has('azul')).toBe(false);expect(policy.held.has('face')).toBe(false);
  });
  it('is silent for a cliff with routes and problems, and for a boulder with problems',()=>{
    const states=graph(...complete(),imported('face','CLIFF','s',at(-8.0002,39)),imported('via','ROUTE','face'),imported('base','PROBLEM','face',{description:'x'}));
    expect(evaluateImportPolicy(states).findings.some(f=>f.code==='rock_kind_doubtful')).toBe(false);
  });
});
