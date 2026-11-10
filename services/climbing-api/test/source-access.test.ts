import {createHash,randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {snapLineToSegments,nearestOnLine} from '../src/approach-snap.js';
import {ImportApproachNetwork,type ApproachNetworkSource} from '../src/approach-network-client.js';
import {reusablePathSegments,sourceAccessContributions} from '../src/source-access.js';
import {importedApproachLines,planSourceProjection,type SourceHead} from '../src/source-projection.js';
import {canonicalJson} from '../../../src/map/canonical-json.js';
import {ApproachNetworkManifestSchema,ApproachNetworkShardSchema,approachMetres,joinApproachCoordinates,type ApproachCoordinate} from '../../../src/climbing/approach-network.js';
import {routeApproachLine} from '../../../src/climbing/approach-pathfinding.js';
import {accessRecord,projectAccess} from '../../../src/climbing/access-projection.js';
import {approachConnectorRanges} from '../../../src/climbing/path-endpoints.js';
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
  it('makes one parking for the sectors a source says it serves, and keeps differently placed parkings apart',()=>{
    const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
    const [a,b,c]=['A','B','C'].map(name=>({...accessRecord(randomUUID(),'SECTOR','Sector '+name,'PUBLIC'),parentId:area.id}));
    const base=new Map<string,RecordState>([region,area,a!,b!,c!].map(human));
    const aliases=new Map([['climbing_ingest:guide:a',a!.id],['climbing_ingest:guide:b',b!.id],['climbing_ingest:guide:c',c!.id]]);
    // Sectors A and B are served by the same printed parking; C names a parking of the same name elsewhere.
    const elsewhere=sourceFacts('c','guide',null);(elsewhere[1]!.fact.value as {parking:{point:unknown}}).parking.point=at(900,0);
    const heads=[...sourceFacts('a','guide',null),...sourceFacts('b','guide',null),...elsewhere];
    const first=apply(planSourceProjection(heads,base,aliases),base);
    const parkings=[...first.states.values()].filter(s=>s.record.kind==='PARKING'&&s.record.stage!=='ARCHIVED').map(s=>s.record);
    expect(parkings).toHaveLength(2);
    const shared=parkings.find(p=>p.sectorIds.length===2)!,apart=parkings.find(p=>p.sectorIds.length===1)!;
    expect(shared.sectorIds).toEqual([a!.id,b!.id].sort());expect(apart.sectorIds).toEqual([c!.id]);
    // Both approaches leave from the one shared parking.
    const approaches=[...first.states.values()].filter(s=>s.record.kind==='APPROACH').map(s=>s.record);
    expect(approaches.filter(r=>r.parkingId===shared.id).map(r=>r.sectorId).sort()).toEqual([a!.id,b!.id].sort());
    expect(planSourceProjection(heads,first.states,new Map([...aliases,...first.aliases]))).toEqual([]);
  });
  it('joins an imported approach to its parking pin with a parking connection where the line starts elsewhere',()=>{
    const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
    const sector={...accessRecord(randomUUID(),'SECTOR','Sector','PUBLIC'),parentId:area.id};
    const base=new Map<string,RecordState>([region,area,sector].map(human)),aliases=new Map([['climbing_ingest:guide:sector',sector.id]]);
    // The parking is printed at (0,0); the linked map's trail starts 80 m east of it.
    const heads=sourceFacts('sector','guide',[at(80,0),at(200,0),at(200,150)]);
    const first=apply(planSourceProjection(heads,base,aliases),base);
    const approach=[...first.states.values()].find(s=>s.record.kind==='APPROACH')!.record;
    const parking=[...first.states.values()].find(s=>s.record.kind==='PARKING')!.record;
    expect(approach.segmentIds).toHaveLength(2);
    const connection=first.states.get(approach.segmentIds[0]!)!.record,trail=first.states.get(approach.segmentIds[1]!)!.record;
    expect(connection.generated).toBe(true);expect(connection.name).toBe('Parking connection');
    expect(connection.line!.coordinates).toEqual([parking.spatial.point!.coordinates,trail.line!.coordinates[0]]);
    expect(connection.pathSections).toHaveLength(1);
    expect(connection.pathSections![0]).toMatchObject({mode:'FREE',path:{classification:'OFF_PATH',segmentId:connection.id,
      sources:[{sourceId:'parking-attachment',recordedAt:'2026-11-07T12:00:00.000Z'}]}});
    // The joined path is continuous from the pin, and Rockdev reads the first stretch as a connector.
    const projected=projectAccess([...first.states.values()].map(s=>s.record)).approaches[0]!;
    expect(projected.paths[0]!.coordinates[0]).toEqual(parking.spatial.point!.coordinates);
    expect(approachConnectorRanges(projected.paths[0]!.segmentIds.flatMap(id=>projected.segments.find(s=>s.segmentId===id)!.sections))).toEqual([[0,1]]);
    // Replays converge; an approach that already starts at its parking gets no connection.
    expect(planSourceProjection(heads,first.states,new Map([...aliases,...first.aliases]))).toEqual([]);
    const direct=apply(planSourceProjection(sourceFacts('sector','guide',[at(0,0),at(200,0)]),base,aliases),base);
    expect([...direct.states.values()].find(s=>s.record.kind==='APPROACH')!.record.segmentIds).toHaveLength(1);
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
    // The editor's trail starts 2 m from the parking pin: a parking connection joins them.
    const [joint,...followed]=next.states.get(approach.id)!.record.segmentIds;
    expect(followed).toEqual([drawn.id]);expect(next.states.get(joint!)!.record.name).toBe('Parking connection');
    expect(next.states.get(copy)!.record.stage).toBe('ARCHIVED');
    expect(planSourceProjection(heads,next.states,new Map([...aliases,...first.aliases]))).toEqual([]);
  });
});

const sha=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
/** A pinned OSM release with one residential way from 100 m to 300 m east of the test origin, served by a counting fake of the geography RPC. */
function networkFixture(extraEdges:object[]=[]){
  const shard=ApproachNetworkShardSchema.parse({schemaVersion:1,contract:'topomare.rockdev.approach-network-shard.v1',releaseId:'osm-test-release',shardId:'cell-1',
    bounds:[-9,39,-7,41],edges:[{edgeId:'way-1',wayId:'1',fromNode:'1',toNode:'2',nodeIds:['1','2'],coordinates:[at(100,0),at(300,0)],direction:'BOTH',tags:{highway:'residential',surface:'asphalt'}},...extraEdges]});
  const bytes=Buffer.from(canonicalJson(shard));
  const manifest=ApproachNetworkManifestSchema.parse({schemaVersion:1,contract:'topomare.rockdev.approach-network.v1',releaseId:shard.releaseId,createdAt:'2026-11-07T00:00:00Z',
    source:{kind:'OSM_HIGHWAY',snapshot:'test-snapshot',sha256:'c'.repeat(64),license:'ODbL-1.0',attribution:'OpenStreetMap contributors'},
    shards:[{shardId:shard.shardId,bounds:shard.bounds,sha256:sha(bytes),byteSize:bytes.length,path:'approach-network/osm-test-release/cell-1.json'}]});
  const binding={releaseId:manifest.releaseId,manifestSha256:sha(canonicalJson(manifest))},calls={current:0,manifest:0,shard:0};
  const served={current:binding as typeof binding|null,manifestSha256:binding.manifestSha256,bytes};
  const source:ApproachNetworkSource={
    async current(){calls.current++;return served.current;},
    async manifest(releaseId){calls.manifest++;if(releaseId!==manifest.releaseId)throw Error('network_release_unavailable');return {manifest,sha256:served.manifestSha256};},
    async shard(releaseId,shardId){calls.shard++;if(releaseId!==shard.releaseId||shardId!==shard.shardId)throw Error('network_shard_unavailable');return served.bytes;}};
  const events:Record<string,unknown>[]=[];
  return {shard,manifest,binding,served,source,calls,events,network:new ImportApproachNetwork(source,event=>events.push(event))};
}
// Drawn 3 m beside the mapped way for its middle, with a free start and a free finish.
const importedLine=()=>[at(0,40),at(95,3),at(200,3),at(305,3),at(400,40)];

describe('imported approaches follow the OSM network',()=>{
  it('fetches, verifies and caches the current release, then routes a line exactly as the shared drawing rules do',async()=>{
    const f=networkFixture(),line=importedLine();
    const router=(await f.network.forLines([line]))!;
    expect(router.binding).toEqual(f.binding);
    const sections=router.route(line,10)!;
    expect(sections.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(sections).toEqual(routeApproachLine([f.shard],f.binding,line,10));
    const followed=sections[1]!;if(followed.mode!=='FOLLOW')throw Error('Expected a Follow section');
    expect(followed.network).toEqual(f.binding);expect(followed.radiusMetres).toBe(10);expect(followed.anchors).toEqual([line[1],line[2],line[3]]);
    expect(followed.steps.map(s=>s.edgeId)).toEqual(['way-1','way-1']);
    const joined=joinApproachCoordinates(sections.map(s=>s.coordinates));
    expect(joined[0]).toEqual(line[0]);expect(joined.at(-1)).toEqual(line.at(-1));
    expect(joined.some(c=>approachMetres(c,at(100,0))<0.01)&&joined.some(c=>approachMetres(c,at(300,0))<0.01)).toBe(true);
    // Nothing mapped within the radius: the line stays as drawn.
    expect(router.route([at(0,500),at(200,500)],10)).toEqual([{mode:'FREE',coordinates:[at(0,500),at(200,500)]}]);
    // The second run re-reads only which release is current; manifest and shard come from the process cache.
    await f.network.forLines([line,[at(0,500),at(200,500)]]);
    expect(f.calls).toEqual({current:2,manifest:1,shard:1});expect(f.events).toEqual([]);
  });
  it('keeps lines free, and says so, when there is no release, the service fails or its bytes do not match',async()=>{
    const f=networkFixture(),line=importedLine();
    f.served.current=null;
    expect(await f.network.forLines([line])).toBeUndefined();expect(await f.network.forLines([line])).toBeUndefined();
    expect(f.events).toEqual([{event:'climbing-approach-network-missing'}]);
    f.source.current=async()=>{throw Error('fetch failed');};
    expect(await f.network.forLines([line])).toBeUndefined();
    expect(f.events.at(-1)).toMatchObject({event:'climbing-approach-network-unavailable'});
    const tampered=networkFixture();tampered.served.bytes=Buffer.from(tampered.served.bytes.toString().replace('asphalt','aspholt'));
    const router=(await tampered.network.forLines([line]))!;
    expect(tampered.events).toEqual([{event:'climbing-approach-network-shard-unavailable',shardId:'cell-1',reason:'Pinned approach network shard integrity'}]);
    expect(router.route(line,10)).toBeUndefined();
    const altered=networkFixture();altered.served.manifestSha256='d'.repeat(64);
    expect(await altered.network.forLines([line])).toBeUndefined();
    expect(altered.events).toEqual([{event:'climbing-approach-network-unavailable',reason:'Pinned approach network manifest digest does not match'}]);
    // A slow service cannot hold a delivery: once the run's fetch budget is spent, lines whose shards are not cached yet wait for the next replay.
    const slow=networkFixture();let clock=0;
    const late=(await slow.network.forLines([line,[at(0,500),at(200,500)]],()=>{clock+=20_000;return clock;}))!;
    expect(slow.calls.shard).toBe(0);expect(late.route(line,10)).toBeUndefined();
    expect(slow.events).toEqual([{event:'climbing-approach-lines-after-network-time-budget',lines:2}]);
    expect((await slow.network.forLines([line]))!.route(line,10)?.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
  });
  it('stores a routed stretch as the editor stores a drawn segment: Follow sections bound to the release, Free elsewhere, line = joined sections',async()=>{
    const f=networkFixture(),line=importedLine(),router=(await f.network.forLines([line]))!;
    const rows=sourceFacts('sector','guide',line).map(({sequence,receivedAt,fact})=>({sequence,receivedAt,fact}));
    const made=sourceAccessContributions({key:'climbing_ingest:guide:sector',sourceId:'guide',subjectId:'sector',sectorId:'sector-id',parentId:'area-id',
      visibility:'MEMBERS',rows,identity:key=>key,network:router});
    const approach=made.find(m=>m.contribution.fields.kind==='APPROACH')!.contribution.fields,segments=made.filter(m=>m.contribution.fields.kind==='PATH_SEGMENT');
    expect(segments).toHaveLength(1);
    const segment=segments[0]!.contribution.fields;expect(approach.segmentIds).toEqual([segments[0]!.id]);
    expect(segment.pathSections?.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(segment.pathSections![1]).toMatchObject({mode:'FOLLOW',network:f.binding,radiusMetres:10});
    expect(segment.line?.coordinates).toEqual(joinApproachCoordinates(segment.pathSections!.map(s=>s.coordinates)));
    // A line with no mapped path within the radius is stored exactly as before: the plain line, no sections.
    const far=[at(0,500),at(100,500),at(200,560)];
    const plain=sourceAccessContributions({key:'climbing_ingest:guide:sector',sourceId:'guide',subjectId:'sector',sectorId:'sector-id',parentId:'area-id',
      visibility:'MEMBERS',rows:sourceFacts('sector','guide',far).map(({sequence,receivedAt,fact})=>({sequence,receivedAt,fact})),identity:key=>key,network:router})
      .find(m=>m.contribution.fields.kind==='PATH_SEGMENT')!.contribution.fields;
    expect(plain.pathSections).toBeUndefined();expect(plain.line?.coordinates).toEqual(far);
  });
  it('reuses an authored trail first and routes only the remaining stretch, joined to the trail\'s exact end',async()=>{
    const f=networkFixture(),line=[at(-100,3),at(0,3),at(95,3),at(200,3),at(305,3)],router=(await f.network.forLines([line]))!;
    const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
    const sector={...accessRecord(randomUUID(),'SECTOR','Sector','PUBLIC'),parentId:area.id};
    const authored={...accessRecord(randomUUID(),'PATH_SEGMENT','Trail','PUBLIC'),line:{type:'LineString' as const,coordinates:[at(-100,0),at(0,0)]}};
    const states=new Map<string,RecordState>([region,area,sector,authored].map(human)),segments=reusablePathSegments(states);
    const rows=sourceFacts('sector','guide',line).map(({sequence,receivedAt,fact})=>({sequence,receivedAt,fact}));
    const made=sourceAccessContributions({key:'climbing_ingest:guide:sector',sourceId:'guide',subjectId:'sector',sectorId:sector.id,parentId:area.id,
      visibility:'MEMBERS',rows,identity:key=>key,segments,network:router});
    const approach=made.find(m=>m.contribution.fields.kind==='APPROACH')!.contribution.fields,fresh=made.filter(m=>m.contribution.fields.kind==='PATH_SEGMENT');
    expect(fresh).toHaveLength(1);expect(approach.segmentIds).toEqual([authored.id,fresh[0]!.id]);
    const stretch=fresh[0]!.contribution.fields;
    expect(stretch.line?.coordinates[0]).toEqual(at(0,0));expect(stretch.line?.coordinates.at(-1)).toEqual(at(300,0));
    expect(line.at(-1)).toEqual(at(305,3)); // Only the derived outer attachment moves; source geometry stays exact.
    expect(stretch.pathSections?.map(s=>s.mode)).toEqual(['FREE','FOLLOW']);
    expect(stretch.pathSections![1]).toMatchObject({mode:'FOLLOW',network:f.binding,anchors:[at(95,3),at(200,3),at(300,0)]});
  });
  it('plans imported approaches over the network as a valid graph, converges on replay, and names the lines to prepare',async()=>{
    const f=networkFixture(),line=importedLine();
    const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
    const sector={...accessRecord(randomUUID(),'SECTOR','Sector','PUBLIC'),parentId:area.id};
    const base=new Map<string,RecordState>([region,area,sector].map(human)),heads=sourceFacts('sector','guide',line),aliases=new Map([['climbing_ingest:guide:sector',sector.id]]);
    expect(importedApproachLines(heads)).toEqual([line]);
    const router=(await f.network.forLines(importedApproachLines(heads)))!;
    const first=apply(planSourceProjection(heads,base,aliases,{approachNetwork:router}),base);
    // The line starts 40 m from the parking pin: a parking connection comes first, then the routed stretch.
    const approach=[...first.states.values()].find(s=>s.record.kind==='APPROACH')!.record,segment=first.states.get(approach.segmentIds[1]!)!.record;
    expect(approach.segmentIds).toHaveLength(2);expect(first.states.get(approach.segmentIds[0]!)!.record.name).toBe('Parking connection');
    expect(segment.pathSections?.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(segment.pathSections![1]).toMatchObject({mode:'FOLLOW',network:f.binding});
    const all=new Map([...aliases,...first.aliases]);
    expect(planSourceProjection(heads,first.states,all,{approachNetwork:router})).toEqual([]);
    // Without the network (unconfigured or unreachable) the same facts plan the plain line again; the next replay with it restores the routing.
    const unrouted=planSourceProjection(heads,first.states,all);
    expect(unrouted.map(p=>p.contribution.fields.kind)).toEqual(['PATH_SEGMENT']);
    expect(unrouted[0]!.contribution.fields.pathSections).toBeUndefined();
    const back=apply(unrouted,first.states);
    expect(planSourceProjection(heads,back.states,all,{approachNetwork:router}).map(p=>p.contribution.fields.pathSections?.length)).toEqual([3]);
  });
  it('completes access a source states but does not place: the named parking goes on the nearest road, the described approach is walked to the sector\'s border',async()=>{
    // A residential road along y=0 and a footpath leaving it at its western end towards the boulders.
    const f=networkFixture([{edgeId:'way-2',wayId:'2',fromNode:'1',toNode:'3',nodeIds:['1','3'],coordinates:[at(100,0),at(100,200)],direction:'BOTH',tags:{highway:'path'}}]);
    const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
    const sector={...accessRecord(randomUUID(),'SECTOR','Sector','PUBLIC'),parentId:area.id};
    const rock=(east:number,north:number)=>({...accessRecord(randomUUID(),'BOULDER','Rock','PUBLIC'),parentId:sector.id,
      spatial:{point:{type:'Point' as const,coordinates:at(east,north)},footprint:null,precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:30,evidenceIds:[]}});
    const base=new Map<string,RecordState>([region,area,sector,rock(180,240),rock(200,260),rock(220,240)].map(human));
    const heads=sourceFacts('sector','guide',null);
    (heads[1]!.fact.value as {parking:{point:unknown}}).parking.point=null; // the guide names the parking but prints no coordinates
    const aliases=new Map([['climbing_ingest:guide:sector',sector.id]]);
    // The first projection knows no access record yet, so it holds no shards for it: the parking stays unplaced, the approach without a path.
    const first=apply(planSourceProjection(heads,base,aliases,{approachNetwork:(await f.network.forLines(importedApproachLines(heads,base)))!}),base);
    const parkingId=[...first.states.values()].find(s=>s.record.kind==='PARKING')!.record.id,approachId=[...first.states.values()].find(s=>s.record.kind==='APPROACH')!.record.id;
    expect(first.states.get(parkingId)!.record.spatial.point).toBeNull();expect(first.states.get(approachId)!.record.segmentIds).toEqual([]);
    const all=new Map([...aliases,...first.aliases]);
    // The next projection holds the shards around that sector and completes what the source stated.
    const anchors=importedApproachLines(heads,first.states);expect(anchors).toHaveLength(2);
    const router=(await f.network.forLines(anchors))!;
    const second=apply(planSourceProjection(heads,first.states,all,{approachNetwork:router}),first.states);
    const parking=second.states.get(parkingId)!.record,approach=second.states.get(approachId)!.record;
    expect(parking.generated).toBe(true);expect(parking.spatial.precision).toBe('APPROXIMATE');
    expect(approachMetres(parking.spatial.point!.coordinates,at(200,0))).toBeLessThan(1); // the road point nearest the boulders
    expect(approach.segmentIds).toHaveLength(1);
    const segment=second.states.get(approach.segmentIds[0]!)!.record;
    expect(segment.kind).toBe('PATH_SEGMENT');expect(segment.generated).toBe(true);expect(segment.pathSections).toBeUndefined();
    const line=segment.line!.coordinates;
    expect(approachMetres(line[0]!,parking.spatial.point!.coordinates)).toBeLessThan(1); // from the parking
    expect(line.some(p=>approachMetres(p,at(100,200))<1)).toBe(true); // along the footpath
    expect(approachMetres(line.at(-1)!,at(190,230))).toBeLessThan(60); // to the sector's border, not into it
    expect(approachMetres(line.at(-1)!,at(200,250))).toBeGreaterThan(20);
    assertClimbingGraph([...second.states.values()].map(s=>s.record));
    expect(planSourceProjection(heads,second.states,new Map([...all,...second.aliases]),{approachNetwork:router})).toEqual([]);
    // A road running through the boulders is not a parking: nothing is placed inside the sector's ground.
    const through=networkFixture([{edgeId:'way-3',wayId:'3',fromNode:'7',toNode:'8',nodeIds:['7','8'],coordinates:[at(150,250),at(250,250)],direction:'BOTH',tags:{highway:'service'}}]);
    const throughRouter=(await through.network.forLines(anchors))!;
    const notPlaced=apply(planSourceProjection(heads,first.states,all,{approachNetwork:throughRouter}),first.states);
    expect(notPlaced.states.get(parkingId)!.record.spatial.point).toBeNull();
    // A sector whose source states no access gets none.
    const silent=sourceFacts('sector','guide',null).slice(0,1);
    expect(planSourceProjection(silent,base,aliases,{approachNetwork:router}).map(p=>p.contribution.fields.kind)).not.toContain('PARKING');
  });
});
