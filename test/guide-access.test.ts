import {describe,expect,it} from 'vitest';
import {guideSection,compareGuideTrace,estimatedEntry} from '../src/climbing/guide-access.js';
import {presentApproachSections} from '../src/climbing/access-presentation.js';
import {guideWalk} from '../src/climbing/guide-walk.js';
import type {ApproachEvidence} from '../src/climbing/approach-evidence.js';
import type {ApproachCoordinate as Point} from '../src/climbing/approach-network.js';
const p=(x:number,y=0):Point=>[x/111195,y/111195];
const basis={sourceId:'bbbbbbbb-1111-4111-8111-111111111111',edition:'bbbbbbbb-2222-4222-8222-222222222222',recordedAt:'2025-01-01T00:00:00Z',evidenceId:'bbbbbbbb-3333-4333-8333-333333333333'};
const id='bbbbbbbb-4444-4444-8444-444444444444',other='bbbbbbbb-5555-4555-8555-555555555555';
const road=(id:string,wayId:string,line:Point[])=>({edgeId:id,wayId,coordinates:line,direction:'BOTH',tags:{highway:'path'}});
function fixture(line:Point[],...edges:ReturnType<typeof road>[]){
  const proof={network:{binding:{releaseId:'r',manifestSha256:'f'.repeat(64)},shards:[{edges}]},authoredSections:[],
    trace:{graphSha256:'e'.repeat(64),points:line.map(()=>({wayId:'1',distance:6}))}} as unknown as ApproachEvidence;
  return {proof,run:()=>compareGuideTrace(line,proof,guideSection(line,id,basis),()=>other)};
}
describe('guidebook access',()=>{
  it('accepts the unique pedestrian way six metres away and keeps the original anchors',()=>{
    const line=[p(0),p(50),p(100)],f=fixture(line,road('a','1',[p(0,6),p(100,6)]));
    const sections=f.run();expect(sections.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(sections[0]?.coordinates[0]).toEqual(line[0]);expect(sections.at(-1)?.coordinates.at(-1)).toEqual(line[2]);
    expect(sections[1]).toMatchObject({network:{releaseId:'r'},steps:[{edgeId:'a'}]});
  });
  it('retains guide geometry beside two parallel paths, a different fork, or an unsupported detour',()=>{
    const line=[p(0),p(100)],a=road('a','1',[p(0,6),p(100,6)]);
    for(const f of [fixture(line,a,road('b','2',[p(0,-5),p(100,-5)])),fixture(line,road('a','1',[p(0),p(50,25),p(100)])),
      fixture(line,road('b','2',[p(0),p(100)]))])expect(f.run()).toEqual([guideSection(line,id,basis)]);
  });
  it('traverses the same physical trail backwards and ignores an estimated connector as corroboration',()=>{
    const line=[p(70),p(30)],f=fixture(line);
    const path=guideSection([p(0),p(100)],other,basis);
    f.proof.authoredSections=[{...path,topology:{nodeIds:[id,other]}}];
    expect(f.run().find(s=>s.mode==='FREE'&&s.traversal)).toMatchObject({path:{segmentId:other,revision:1},traversal:{fromFraction:expect.closeTo(.7),toFraction:expect.closeTo(.3)}});
    path.path!.classification='ESTIMATED_CONNECTOR';expect(f.run()).toEqual([guideSection(line,id,basis)]);
  });
  it('shows one dashed and spoken estimate between supported legs, ending at the first sector edge',()=>{
    const outline={type:'Polygon' as const,coordinates:[[p(90,-20),p(120,-20),p(120,20),p(90,20),p(90,-20)]]};
    const found=estimatedEntry(p(60),outline)!;expect(found[1]![0]).toBeCloseTo(p(90)[0],8);
    const sections=[guideSection([p(0),p(20)],id,basis),guideSection([p(20),p(40),p(60)],other,basis,true),guideSection(found,id,basis)];
    const presented=presentApproachSections([sections])!;expect(presented.connectorRanges).toEqual([[1,3]]);
    expect(guideWalk(presented).legs.map(l=>l.instruction)).toEqual(['FOLLOW','ESTIMATED','FOLLOW']);
  });
});
