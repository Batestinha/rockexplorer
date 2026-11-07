import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {snapLineToSegments,nearestOnLine} from '../src/approach-snap.js';
import {reusablePathSegments,sourceAccessContributions} from '../src/source-access.js';
import {planSourceProjection,type SourceHead} from '../src/source-projection.js';
import {approachMetres,type ApproachCoordinate} from '../../../src/climbing/approach-network.js';
import {accessRecord} from '../../../src/climbing/access-projection.js';
import {assertClimbingGraph,type ClimbingRecord} from '../../../src/climbing/model.js';
import {contribute,newHumanRecord,newSourceRecord,type RecordState} from '../../../src/climbing/record-state.js';
import {sourcePayload} from './source-fixtures.js';

// Positions are arbitrary test geometry near 40°N; one degree of longitude is about 85 km here.
const LON_METRE=1/(111_195*Math.cos(40*Math.PI/180)),LAT_METRE=1/111_195;
/** A point `east`/`north` metres from the test origin. */
const at=(east:number,north:number):ApproachCoordinate=>[-8+east*LON_METRE,40+north*LAT_METRE];
const trail=(id:string,coordinates:ApproachCoordinate[])=>({id,coordinates});

describe('imported approach lines follow existing trails',()=>{
  it('projects a point onto the nearest span and measures the great-circle offset',()=>{
    const projection=nearestOnLine(at(50,8),[at(0,0),at(100,0)])!;
    expect(projection.fraction).toBeCloseTo(0.5,3);expect(projection.distance).toBeCloseTo(8,1);
    expect(approachMetres(projection.coordinate,at(50,0))).toBeLessThan(0.05);
    expect(nearestOnLine(at(-30,0),[at(0,0),at(100,0)])!.fraction).toBe(0);
  });
  it('keeps a line that has no trail nearby as one new segment',()=>{
    const line=[at(0,0),at(100,0),at(200,50)];
    expect(snapLineToSegments(line,[])).toEqual([{kind:'NEW',coordinates:line}]);
    expect(snapLineToSegments(line,[trail('far',[at(0,500),at(100,500)])])).toEqual([{kind:'NEW',coordinates:line}]);
  });
  it('references a trail the line runs along within the radius and keeps only the trail-less stretches new',()=>{
    const existing=trail('trail',[at(100,0),at(200,0),at(300,0)]);
    // Drawn 6 m beside the trail for its whole length, with a free start and a free finish.
    const line=[at(0,40),at(95,6),at(200,6),at(305,6),at(400,40)];
    const parts=snapLineToSegments(line,[existing]);
    expect(parts.map(p=>p.kind)).toEqual(['NEW','EXISTING','NEW']);
    const [head,followed,tail]=parts as [{kind:'NEW';coordinates:ApproachCoordinate[]},{kind:'EXISTING';segmentId:string},{kind:'NEW';coordinates:ApproachCoordinate[]}];
    expect(followed.segmentId).toBe('trail');
    // Each new stretch joins the followed trail at its exact endpoint, so the chain stays continuous.
    expect(head.coordinates[0]).toEqual(line[0]);expect(head.coordinates.at(-1)).toEqual(existing.coordinates[0]);
    expect(tail.coordinates[0]).toEqual(existing.coordinates.at(-1));expect(tail.coordinates.at(-1)).toEqual(line.at(-1));
    // Nothing of the trail's own geometry is copied into the new stretches.
    for(const point of [...head.coordinates.slice(0,-1),...tail.coordinates.slice(1)])
      expect(approachMetres(point,at(200,0))).toBeGreaterThan(50);
  });
  it('does not follow a trail the line only runs along partly, or in the wrong direction, or beyond the radius',()=>{
    const existing=trail('trail',[at(100,0),at(300,0)]);
    const partly=[at(0,0),at(100,2),at(200,2),at(200,80)];
    expect(snapLineToSegments(partly,[existing])).toEqual([{kind:'NEW',coordinates:partly}]);
    const backwards=[at(320,4),at(200,4),at(90,4)];
    expect(snapLineToSegments(backwards,[existing])).toEqual([{kind:'NEW',coordinates:backwards}]);
    const beside=[at(90,14),at(200,14),at(310,14)];
    expect(snapLineToSegments(beside,[existing])).toEqual([{kind:'NEW',coordinates:beside}]);
    // Within a wider radius the whole line is the trail: its ends land on the trail's ends.
    expect(snapLineToSegments(beside,[existing],20)).toEqual([{kind:'EXISTING',segmentId:'trail'}]);
    // A trail that wanders away between two points of the line is not followed.
    const detour=trail('detour',[at(100,0),at(200,60),at(300,0)]);
    const straight=[at(90,0),at(200,0),at(310,0)];
    expect(snapLineToSegments(straight,[detour])).toEqual([{kind:'NEW',coordinates:straight}]);
  });
  it('chains two trails and a whole line that is one trail, without copying geometry',()=>{
    const first=trail('first',[at(0,0),at(100,0)]),second=trail('second',[at(100,0),at(200,0)]);
    // Starting and finishing within the radius of the trail ends lands exactly on them: no stub connectors.
    expect(snapLineToSegments([at(0,3),at(100,3),at(200,3)],[second,first])).toEqual([{kind:'EXISTING',segmentId:'first'},{kind:'EXISTING',segmentId:'second'}]);
    expect(snapLineToSegments([at(-40,0),at(0,3),at(100,3),at(200,3)],[second,first]).map(p=>p.kind)).toEqual(['NEW','EXISTING','EXISTING']);
    const apart=trail('apart',[at(260,0),at(400,0)]);
    const parts=snapLineToSegments([at(0,3),at(100,3),at(230,3),at(400,3)],[first,apart]);
    expect(parts.map(p=>p.kind==='EXISTING'?p.segmentId:'NEW')).toEqual(['first','NEW','apart']);
    const connector=parts[1] as {kind:'NEW';coordinates:ApproachCoordinate[]};
    expect(connector.coordinates[0]).toEqual(first.coordinates.at(-1));expect(connector.coordinates.at(-1)).toEqual(apart.coordinates[0]);
    expect(connector.coordinates).toContainEqual(at(230,3));
  });
});

function sourceFacts(sectorSubject:string,sourceId:string,line:ApproachCoordinate[]|null,visibility:'PUBLIC'|'MEMBERS'|'PRIVATE'='MEMBERS'){
  const p=sourcePayload(),name={...p.facts[0]!,sourceSubjectId:sectorSubject,subjectKind:'sector',visibility};
  const route={...name,field:'approach_route',observationId:'printed-access:'+sectorSubject,revisionId:randomUUID(),
    value:{schemaVersion:1,name:'Northern approach',parking:{name:'Lower parking',point:at(0,0),where:null},
      directions:'Follow the signed path',minutes:10,metres:400,steepnessStars:null,safetyStars:null,
      line:line?{type:'LineString',coordinates:line}:null,lineOrigin:line?'linked-map':null}};
  const base={sourceSystem:'CLIMBING_INGEST' as const,sourceId,receivedAt:'2026-11-07T12:00:00Z'};
  return [{...base,sequence:1,fact:name},{...base,sequence:2,fact:route}] as SourceHead[];
}
function apply(plan:ReturnType<typeof planSourceProjection>,previous:ReadonlyMap<string,RecordState>=new Map()){
  const states=new Map(previous),aliases=new Map<string,string>();
  for(const item of plan){const before=states.get(item.id);states.set(item.id,before?contribute(before,item.contribution):newSourceRecord(item.id,item.contribution));
    for(const alias of [item.id,...item.aliases])aliases.set(alias,item.id);}
  assertClimbingGraph([...states.values()].map(s=>s.record));return {states,aliases};
}
const human=(record:ClimbingRecord):[string,RecordState]=>[record.id,newHumanRecord(record)];

describe('source access contributions',()=>{
  it('puts an imported approach and its parking beside the sector, under the sector\'s parent, linked to the sector',()=>{
    const rows=sourceFacts('sector','guide',[at(0,0),at(100,0)]).map(({sequence,receivedAt,fact})=>({sequence,receivedAt,fact}));
    const made=sourceAccessContributions({key:'climbing_ingest:guide:sector',sourceId:'guide',subjectId:'sector',sectorId:'sector-id',parentId:'area-id',
      visibility:'MEMBERS',rows,identity:key=>key});
    const approach=made.find(m=>m.contribution.fields.kind==='APPROACH')!.contribution.fields,parking=made.find(m=>m.contribution.fields.kind==='PARKING')!.contribution.fields;
    expect(approach).toMatchObject({parentId:'area-id',sectorId:'sector-id'});
    expect(parking).toMatchObject({parentId:'area-id',sectorIds:['sector-id']});
    expect(made.filter(m=>m.contribution.fields.kind==='PATH_SEGMENT')).toHaveLength(1);
  });
  it('follows an editor-authored trail and makes new segments only for the uncovered stretches',()=>{
    const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
    const sector={...accessRecord(randomUUID(),'SECTOR','Sector','PUBLIC'),parentId:area.id};
    const trailRecord={...accessRecord(randomUUID(),'PATH_SEGMENT','Trail','PUBLIC'),line:{type:'LineString' as const,coordinates:[at(100,0),at(300,0)]}};
    const states=new Map<string,RecordState>([region,area,sector,trailRecord].map(human));
    const segments=reusablePathSegments(states);expect(segments.map(s=>s.id)).toEqual([trailRecord.id]);
    const rows=sourceFacts('sector','guide',[at(0,30),at(95,4),at(200,4),at(305,4),at(400,30)]).map(({sequence,receivedAt,fact})=>({sequence,receivedAt,fact}));
    const made=sourceAccessContributions({key:'climbing_ingest:guide:sector',sourceId:'guide',subjectId:'sector',sectorId:sector.id,parentId:area.id,
      visibility:'MEMBERS',rows,identity:key=>key,segments});
    const approach=made.find(m=>m.contribution.fields.kind==='APPROACH')!.contribution.fields;
    const fresh=made.filter(m=>m.contribution.fields.kind==='PATH_SEGMENT');
    expect(fresh).toHaveLength(2);expect(new Set(fresh.map(m=>m.id)).size).toBe(2);
    expect(approach.segmentIds).toEqual([fresh[0]!.id,trailRecord.id,fresh[1]!.id]);
    // A members-only trail is not followed by a public approach, whose readers could not resolve it.
    const members=reusablePathSegments(new Map([...states,human({...trailRecord,visibility:'MEMBERS'})]));
    const publicMade=sourceAccessContributions({key:'climbing_ingest:guide:sector',sourceId:'guide',subjectId:'sector',sectorId:sector.id,parentId:area.id,
      visibility:'PUBLIC',rows,identity:key=>key,segments:members});
    expect(publicMade.filter(m=>m.contribution.fields.kind==='PATH_SEGMENT')).toHaveLength(1);
  });
  it('never follows a segment another import made, so replays converge',()=>{
    const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
    const sectorA={...accessRecord(randomUUID(),'SECTOR','A','PUBLIC'),parentId:area.id},sectorB={...accessRecord(randomUUID(),'SECTOR','B','PUBLIC'),parentId:area.id};
    const base=new Map<string,RecordState>([region,area,sectorA,sectorB].map(human));
    const shared=[at(0,0),at(100,0),at(200,0)];
    const heads=[...sourceFacts('a','guide-one',shared),...sourceFacts('b','guide-two',shared).map(h=>({...h,sequence:h.sequence+2}))];
    for(const head of heads)head.fact.sourceSubjectId=head.sourceId==='guide-one'?'a':'b';
    const aliases=new Map([['climbing_ingest:guide-one:a',sectorA.id],['climbing_ingest:guide-two:b',sectorB.id]]);
    const first=apply(planSourceProjection(heads,base,aliases),base);
    const segments=[...first.states.values()].filter(s=>s.record.kind==='PATH_SEGMENT');
    expect(segments).toHaveLength(2);
    expect(planSourceProjection(heads,first.states,new Map([...aliases,...first.aliases]))).toEqual([]);
    const approaches=[...first.states.values()].filter(s=>s.record.kind==='APPROACH').map(s=>s.record);
    expect(new Set(approaches.map(a=>a.sectorId))).toEqual(new Set([sectorA.id,sectorB.id]));
    // Each approach sits where its sector actually sits (the editor's area here, which the source does not know).
    for(const a of approaches){expect(a.parentId).toBe(first.states.get(a.sectorId!)!.record.parentId);expect(a.parentId).toBe(area.id);}
  });
  it('re-snaps an older import onto a trail the editor drew later, withdrawing its copy',()=>{
    const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
    const sector={...accessRecord(randomUUID(),'SECTOR','Sector','PUBLIC'),parentId:area.id};
    const base=new Map<string,RecordState>([region,area,sector].map(human));
    const heads=sourceFacts('sector','guide',[at(0,0),at(100,0),at(200,0)]);
    const aliases=new Map([['climbing_ingest:guide:sector',sector.id]]);
    const first=apply(planSourceProjection(heads,base,aliases),base);
    const approach=[...first.states.values()].find(s=>s.record.kind==='APPROACH')!.record,copy=approach.segmentIds[0]!;
    const drawn={...accessRecord(randomUUID(),'PATH_SEGMENT','Trail','PUBLIC'),line:{type:'LineString' as const,coordinates:[at(0,2),at(200,2)]}};
    const withTrail=new Map([...first.states,human(drawn)]);
    const next=apply(planSourceProjection(heads,withTrail,new Map([...aliases,...first.aliases])),withTrail);
    expect(next.states.get(approach.id)!.record.segmentIds).toEqual([drawn.id]);
    expect(next.states.get(copy)!.record.stage).toBe('ARCHIVED');
    expect(planSourceProjection(heads,next.states,new Map([...aliases,...first.aliases]))).toEqual([]);
  });
});
