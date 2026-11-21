import {describe,expect,it} from 'vitest';
import {guideSection,compareGuideTrace,compareGuideTraceWithGaps,estimatedEntry} from '../src/climbing/guide-access.js';
import {presentApproachSections} from '../src/climbing/access-presentation.js';
import {guideWalk} from '../src/climbing/guide-walk.js';
import type {ApproachEvidence} from '../src/climbing/approach-evidence.js';
import {approachLength,type ApproachCoordinate as Point,type ApproachSection} from '../src/climbing/approach-network.js';
import {readFileSync} from 'node:fs';
const p=(x:number,y=0):Point=>[x/111195,y/111195];
const basis={sourceId:'bbbbbbbb-1111-4111-8111-111111111111',edition:'bbbbbbbb-2222-4222-8222-222222222222',recordedAt:'2025-01-01T00:00:00Z',evidenceId:'bbbbbbbb-3333-4333-8333-333333333333'};
const id='bbbbbbbb-4444-4444-8444-444444444444',other='bbbbbbbb-5555-4555-8555-555555555555';
const road=(id:string,wayId:string,line:Point[],from=`${id}:0`,to=`${id}:1`)=>({edgeId:id,wayId,fromNode:from,toNode:to,
  nodeIds:[from,...line.slice(1,-1).map((_,i)=>`${id}:v${i}`),to],coordinates:line,direction:'BOTH',tags:{highway:'path'}});
type Match={wayId:string;distance:number}|null;
function fixture(line:Point[],...edges:ReturnType<typeof road>[]){
  const proof={network:{binding:{releaseId:'r',manifestSha256:'f'.repeat(64)},shards:[{edges}]},authoredSections:[],
    trace:{graphSha256:'e'.repeat(64),points:line.map(():Match=>({wayId:'1',distance:6}))}} as unknown as ApproachEvidence;
  return {proof,run:()=>compareGuideTrace(line,proof,guideSection(line,id,basis),key=>key)};
}
const metres=(sections:ApproachSection[],mode:'FOLLOW'|'FREE')=>sections.filter(s=>s.mode===mode).reduce((m,s)=>m+approachLength(s.coordinates),0);
const chained=(sections:ApproachSection[])=>sections.every((s,i)=>!i||s.coordinates[0]![0]===sections[i-1]!.coordinates.at(-1)![0]&&
  s.coordinates[0]![1]===sections[i-1]!.coordinates.at(-1)![1]);
describe('guidebook access',()=>{
  it('follows the unique pedestrian way six metres away and keeps the original ends',()=>{
    const line=[p(0),p(50),p(100)],f=fixture(line,road('a','1',[p(0,6),p(100,6)]));
    const sections=f.run();expect(sections.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(sections[0]?.coordinates[0]).toEqual(line[0]);expect(sections.at(-1)?.coordinates.at(-1)).toEqual(line[2]);
    expect(sections[1]).toMatchObject({network:{releaseId:'r'},steps:[{edgeId:'a',fromFraction:0,toFraction:1}]});
  });
  it('follows the path Valhalla matched beside a parallel one: the drawing and that path are one physical trail',()=>{
    const line=[p(0),p(100)],f=fixture(line,road('a','1',[p(0,6),p(100,6)]),road('b','2',[p(0,-5),p(100,-5)]));
    const sections=f.run();expect(sections.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(sections[1]).toMatchObject({steps:[{edgeId:'a',fromFraction:0,toFraction:1}],radiusMetres:60});
    expect(chained(sections)).toBe(true);
  });
  it('keeps the drawing only for a massive discrepancy: a fork far beyond 100 m, or a detour',()=>{
    const line=[p(0),p(100)],loop=[road('l1','1',[p(0,5),p(0,200)],'s','u'),road('l2','1',[p(0,200),p(100,200)],'u','w'),road('l3','1',[p(100,200),p(100,5)],'w','e')];
    for(const f of [fixture(line,road('a','1',[p(0),p(50,150),p(100)])),fixture(line,...loop)])
      expect(f.run()).toEqual([guideSection(line,id,basis)]);
  });
  it('follows a hand-drawn bend 60 m off the drawing: no massive discrepancy (user, Arribas Direitas)',()=>{
    const line=[p(0),p(100)],sections=fixture(line,road('a','1',[p(0),p(50,60),p(100)])).run();
    expect(sections.map(s=>s.mode)).toContain('FOLLOW');expect(metres(sections,'FOLLOW')).toBeGreaterThan(150);
  });
  it('anchors vertices Valhalla left unmatched, or matched to a way outside the selection, to the nearest path',()=>{
    const line=[p(0),p(100)],f=fixture(line,road('b','2',[p(0),p(100)]));
    expect(f.run().find(s=>s.mode==='FOLLOW')).toMatchObject({steps:[{edgeId:'b'}]});
    const g=fixture([p(0),p(50),p(100),p(150),p(200)],road('a','1',[p(0,20),p(200,20)]));
    for(const k of [1,2,3])(g.proof.trace!.points as Match[])[k]=null;
    const sections=g.run();expect(sections.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect((sections[1] as Extract<ApproachSection,{mode:'FOLLOW'}>).anchors).toHaveLength(5);
  });
  it('puts a vertex Valhalla left unmatched on the path too, in one Follow section',()=>{
    const line=[p(0),p(50),p(100),p(150)],f=fixture(line,road('a','1',[p(0,6),p(150,6)]));
    (f.proof.trace!.points as Match[])[1]=null;
    const sections=f.run();expect(sections.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(sections[1]).toMatchObject({steps:[{edgeId:'a',fromFraction:0,toFraction:1}]});
    expect((sections[1] as Extract<ApproachSection,{mode:'FOLLOW'}>).anchors).toHaveLength(4);
  });
  it('keeps a stretch off the mapped paths as drawn, meeting the followed path where it ends',()=>{
    const line=[p(0),p(50),p(100),p(150,80),p(200,120),p(250,160),p(300,200)],f=fixture(line,road('a','1',[p(0,6),p(120,6)]));
    for(const k of [3,4,5,6])(f.proof.trace!.points as Match[])[k]=null;
    const sections=f.run();expect(sections.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    const drawn=sections[2] as Extract<ApproachSection,{mode:'FREE'}>;
    expect(drawn.path?.classification).toBe('UNVERIFIED');expect(drawn.coordinates.slice(1)).toEqual(line.slice(3));
    expect(chained(sections)).toBe(true);expect(sections.at(-1)!.coordinates.at(-1)).toEqual(line.at(-1));
  });
  it('puts a real guide trail on the existing paths Valhalla matched (Arribas Direitas, Cabo da Roca)',()=>{
    const fx=JSON.parse(readFileSync(new URL('./fixtures/approach-arribas-direitas.json',import.meta.url),'utf8'));
    const proof={network:{binding:fx.binding,shards:[{edges:fx.edges}]},authoredSections:[],trace:{points:fx.trace.points}} as unknown as ApproachEvidence;
    const sections=compareGuideTrace(fx.line,proof,guideSection(fx.line,id,basis),key=>key);
    // Rule v2 aligned 110 m of this 1,558 m trail and drew the rest beside Azoia trails 4 and 5. Rule v4 (user:
    // "entirely replaced by valhala's path") follows the paths everywhere a path is near; the guide's own drawing is
    // left only where it crosses between paths the network doesn't connect, and a dashed join reaches the crag.
    expect(metres(sections,'FOLLOW')).toBeGreaterThan(1450);
    const drawn=sections.filter(s=>s.mode==='FREE'&&s.path?.classification==='UNVERIFIED').reduce((m,s)=>m+approachLength(s.coordinates),0);
    expect(drawn).toBeLessThan(100);
    const ways=new Set(sections.flatMap(s=>s.mode==='FOLLOW'?s.steps.map(t=>t.edgeId.split('-')[2]):[]));
    expect([...ways]).toEqual(expect.arrayContaining(['162614249','1060650594']));
    expect(sections[0]!.coordinates[0]).toEqual(fx.line[0]);expect(sections.at(-1)!.coordinates.at(-1)).toEqual(fx.line.at(-1));
    expect(chained(sections)).toBe(true);
    expect(compareGuideTrace(fx.line,proof,guideSection(fx.line,id,basis),key=>key)).toEqual(sections);
  });
  it('traverses the same physical trail backwards and ignores an estimated connector as corroboration',()=>{
    const line=[p(70),p(30)],f=fixture(line);
    const path=guideSection([p(0),p(100)],other,basis),source=path.path!.sources[0]!;
    // A person's surveyed Rockdev trail (user 2026-11-21: a guide-drawn section is never trail evidence).
    path.path!.sources=[{...source,kind:'SURVEY'}];
    f.proof.authoredSections=[{...path,topology:{nodeIds:[id,other]}}];
    expect(f.run().find(s=>s.mode==='FREE'&&s.traversal)).toMatchObject({path:{segmentId:other,revision:1},traversal:{fromFraction:expect.closeTo(.7),toFraction:expect.closeTo(.3)}});
    // The same line materialized from an import (a GUIDEBOOK source) is the guide's drawing: nothing follows it.
    path.path!.sources=[{...source,kind:'GUIDEBOOK'}];expect(f.run()).toEqual([guideSection(line,id,basis)]);
    path.path!.sources=[{...source,kind:'SURVEY'},{...source,kind:'GUIDEBOOK'}];expect(f.run()).toEqual([guideSection(line,id,basis)]);
    // 2.11.0: Rockdev's origin marker decides when present: the importer's section never counts, a person's does.
    const traced=(origin:'IMPORTER'|'PERSON',kind:'SURVEY'|'GUIDEBOOK')=>{path.path!.sources=[{...source,kind}];
      f.proof.authoredSections=[{...path,topology:{nodeIds:[id,other]},origin} as never];return f.run().some(s=>s.mode==='FREE'&&Boolean(s.traversal));};
    expect(traced('IMPORTER','SURVEY')).toBe(false);expect(traced('PERSON','GUIDEBOOK')).toBe(true);expect(traced('PERSON','SURVEY')).toBe(true);
    // The followed section carries the trail's path, never the read's origin.
    expect(f.run().find(s=>s.mode==='FREE'&&s.traversal)).not.toHaveProperty('origin');
    f.proof.authoredSections=[{...path,topology:{nodeIds:[id,other]}}];
    path.path!.sources=[{...source,kind:'SURVEY'}];path.path!.classification='ESTIMATED_CONNECTOR';expect(f.run()).toEqual([guideSection(line,id,basis)]);
  });
  it('shows one dashed and spoken estimate between supported legs, ending at the first sector edge',()=>{
    const outline={type:'Polygon' as const,coordinates:[[p(90,-20),p(120,-20),p(120,20),p(90,20),p(90,-20)]]};
    const found=estimatedEntry(p(60),outline)!;expect(found[1]![0]).toBeCloseTo(p(90)[0],8);
    const sections=[guideSection([p(0),p(20)],id,basis),guideSection([p(20),p(40),p(60)],other,basis,true),guideSection(found,id,basis)];
    const presented=presentApproachSections([sections])!;expect(presented.connectorRanges).toEqual([[1,3]]);
    expect(guideWalk(presented).legs.map(l=>l.instruction)).toEqual(['FOLLOW','ESTIMATED','FOLLOW']);
  });
});

// Rules 7 (2.11.0; user 2026-11-21, "the roads are also foot navigable"; Baia Assentiz 57d312ff): a stretch the guide drew
// between two network pieces gets one more network leg, end to start; it stays drawn only when none qualifies, with why.
describe('gaps between network pieces',()=>{
  const way=(id:string,wayId:string,line:Point[],from:string,to:string)=>({...road(id,wayId,line,from,to)});
  // Way A ends where way B starts (node n1); C is an isolated way the guide's middle vertex lies beside.
  const A=way('a','10',[p(0),p(100)],'n0','n1'),B=way('b','20',[p(100),p(200)],'n1','n2'),C=way('c','30',[p(100,40),p(110,40)],'c0','c1');
  const line=[p(0,3),p(80,3),p(105,38),p(130,3),p(200,3)];
  const points=[{wayId:'10',distance:3},{wayId:'10',distance:3},{wayId:'30',distance:2},{wayId:'20',distance:3},{wayId:'20',distance:3}];
  const proof=(edges:ReturnType<typeof road>[],trace=points,l=line)=>({network:{binding:{releaseId:'r',manifestSha256:'f'.repeat(64)},shards:[{edges}]},
    authoredSections:[],trace:{graphSha256:'e'.repeat(64),points:trace}} as unknown as ApproachEvidence);
  const run=(edges:ReturnType<typeof road>[],options?:{bridges:boolean},l=line,trace=points)=>compareGuideTraceWithGaps(l,proof(edges,trace,l),guideSection(l,id,basis),key=>key,options);
  it('routes the gap when both ends are on linked ways, and only under rules 7',()=>{
    const v5=run([A,B,C]);
    expect(v5.gaps).toEqual([]);expect(v5.sections.filter(s=>s.mode==='FOLLOW')).toHaveLength(3);
    expect(v5.sections.some(s=>s.mode==='FREE'&&s.path?.classification==='UNVERIFIED')).toBe(false);expect(chained(v5.sections)).toBe(true);
    // Rules 6 and earlier keep the v4 answer: the guide's drawing between the two runs.
    const v4=compareGuideTrace(line,proof([A,B,C]),guideSection(line,id,basis),key=>key);
    expect(v4.filter(s=>s.mode==='FOLLOW')).toHaveLength(2);expect(v4.some(s=>s.mode==='FREE'&&s.path?.classification==='UNVERIFIED')).toBe(true);
    expect(run([A,B,C],{bridges:false}).gaps).toEqual([]);
  });
  it('keeps the drawing and says why: no link, a detour, or an end off the network',()=>{
    const B2=way('b','20',[p(100.5),p(200)],'m1','n2');
    expect(run([A,B2,C]).gaps).toEqual([{first:1,last:3,reason:'NO_NETWORK_LINK'}]);
    // The only link leaves the corridor (300 m south and back).
    const out=way('d','40',[p(100),p(100,-300)],'n1','far'),back=way('e','41',[p(100,-300),p(100.5)],'far','m1');
    expect(run([A,B2,C,out,back]).gaps).toEqual([{first:1,last:3,reason:'DETOUR_TOO_LONG'}]);
    // A tail that leaves the network (into the beach): off the network.
    const tail=[...line,p(260,80)],tailPoints=[...points,null];
    expect(run([A,B,C],undefined,tail,tailPoints).gaps).toEqual([{first:4,last:5,reason:'OFF_NETWORK'}]);
    // Nothing matched at all: the whole chunk.
    expect(run([],undefined,line,line.map(()=>null))).toEqual({sections:[guideSection(line,id,basis)],gaps:[{first:0,last:4,reason:'OFF_NETWORK'}]});
  });
});

