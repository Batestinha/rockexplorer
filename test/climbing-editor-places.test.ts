import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingEditorPlacesIndex} from '../src/climbing/editor-places.js';
import {disciplineMixes} from '../src/map/discipline-mix.js';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,kind,parentId,revision:4,name:id,description:'',visibility:'PUBLIC',stage:'SCOUTED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
const records=()=>[record('root','REGION'),record('nested','AREA','root'),record('sector','SECTOR','nested'),
  record('cliff','BOULDER','sector'),record('unlocated:source','PLACE','nested')];
function index(rows:ClimbingRecord[],epoch='one'){
  return new ClimbingEditorPlacesIndex(new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-11-06T00:00:00.000Z'})),
    new Map([['saved-cliff','cliff']]),epoch));
}
describe('shared editor place presentation',()=>{
  it('retains exact pending sector map on legacy place list and descendant breadcrumbs without inferring neighboring state',()=>{
    const rows=records(),sector=rows[2]!;
    const pending={status:'PENDING' as const,reason:'Full original scope still under review',source:{
      sourceDocumentId:'00000000-0000-4000-8000-000000000001',sourceSha256:'a'.repeat(64),scopeSha256:'b'.repeat(64),
      questionKey:'c'.repeat(64),originalsSha256:'d'.repeat(64),evidenceIds:['claim'],sectorId:'sector'}};
    sector.container={schemaVersion:1,neighbourEvidenceIds:['claim'],boundary:{basis:'UNKNOWN',evidenceIds:[]},guideMaps:pending};
    const owner=index(rows);
    expect(owner.detail('cliff')?.ancestorChain.find(part=>part.placeId==='sector')?.guideMaps).toEqual(pending);
    expect(owner.place('sector')?.guideMaps).toEqual(pending);
    expect(owner.place('nested')?.guideMaps).toBeUndefined();
    const list=owner.list({view:'TREE',maximumDepth:5,limit:20},hash);
    expect(list.places.find(place=>place.placeId==='sector')?.guideMaps).toEqual(pending);
    expect(list.places.find(place=>place.placeId==='cliff')?.breadcrumbs.find(part=>part.placeId==='sector')?.guideMaps).toEqual(pending);
    expect(list.places.find(place=>place.placeId==='unlocated:source')?.breadcrumbs.some(part=>part.guideMaps)).toBe(false);
  });
  it('projects only the actual displayed name mark in old editor search and breadcrumbs',()=>{
    const rows=records(),sector=rows[2]!;
    const nameMark={field:'name' as const,reason:'DOUBTFUL' as const,sourceIds:['source'],since:'2026-11-06T00:00:00Z'};
    const descMark={...nameMark,field:'description' as const};
    sector.verification={unverified:[nameMark,descMark]};
    const owner=index(rows);
    expect(owner.detail('cliff')?.ancestorChain.find(part=>part.placeId===sector.id)?.verification).toEqual({unverified:[nameMark]});
    const entries=owner.list({view:'INVENTORY',q:'sector'},hash).places;
    expect(entries.find(place=>place.placeId===sector.id)?.verification).toEqual({unverified:[nameMark]});
    const all=owner.list({view:'INVENTORY'},hash).places;
    expect(all.find(place=>place.placeId==='cliff')?.breadcrumbs.find(part=>part.placeId===sector.id)?.verification).toEqual({unverified:[nameMark]});
    expect(all.find(place=>place.placeId==='unlocated:source')?.breadcrumbs.some(part=>part.verification)).toBe(false);
  });
  it('gives editor viewports and viewer detail the same complete discipline mix, including unlocated cliffs',()=>{
    const rows=records(),boulder=rows[3]!;rows.push(record('confirmed-problem','PROBLEM',boulder.id));
    boulder.spatial.point={type:'Point',coordinates:[-9,38]};
    const cliff=record('unlocated-cliff','CLIFF','sector');cliff.cliff={schemaVersion:1,heightMetres:null,aspectDegrees:null,notes:'',routeKinds:['sport','trad']};rows.push(cliff);for(const [id,style] of [['sport','SPORT'],['trad','TRAD']] as const){const route=record(id,'ROUTE',cliff.id);route.roped={schemaVersion:1,protectionStyle:style,obligatoryGrade:null,aidGrade:null,seriousness:null,lengthMetres:null,boltCount:null,gearNotes:'',firstAscent:'',equipmentObservations:[]};rows.push(route);}
    const archived=record('archived-cliff','CLIFF','sector');archived.stage='ARCHIVED';rows.push(archived);
    const busted=record('busted-sector','SECTOR','nested');busted.stage='ARCHIVED';rows.push(busted,record('inactive-rock','BOULDER',busted.id));
    const merged=record('merged-rock','BOULDER','sector');rows.push(merged);
    const explorer=new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-11-14T00:00:00.000Z'})),new Map([['merged-rock','cliff']]),'same-epoch');
    const owner=new ClimbingEditorPlacesIndex(explorer),mix={BOULDERING:1,SPORT:1,TRAD:1,UNKNOWN:0};
    const page=owner.page({view:'VIEWPORT',west:-10,south:37,east:-8,north:39,zoom:10,limit:4},hash);
    expect(page.places.some(p=>p.placeId===cliff.id)).toBe(false);
    for(const id of ['root','nested','sector']){
      expect(explorer.item(id)?.details.disciplineMix).toEqual(mix);
      expect(owner.detail(id)?.place.disciplineMix).toEqual(mix);
      expect(disciplineMixes(page.places).get(id)).toEqual(mix);
    }
  });
  it('supplies editor and viewer sectors with all linked active parking bounds before access is loaded',()=>{
    const rows=records(),parking=record('parking','PARKING');parking.sectorIds=['sector'];parking.spatial.point={type:'Point',coordinates:[-9.2,38.1]};
    const second={...parking,id:'second',spatial:{...parking.spatial,point:{type:'Point' as const,coordinates:[-8.9,38.2] as [number,number]}}};
    const retired={...parking,id:'retired',stage:'ARCHIVED' as const,spatial:{...parking.spatial,point:{type:'Point' as const,coordinates:[-20,40] as [number,number]}}};
    const explorer=new ClimbingExplorerIndex([...rows,parking,second,retired].map(record=>({record,updatedAt:'2026-11-14T00:00:00Z'})),new Map(),'parking');
    const bounds=[[-9.2,38.1],[-8.9,38.2]];
    expect(explorer.item('sector')!.details.parkingBounds).toEqual(bounds);
    expect(new ClimbingEditorPlacesIndex(explorer).place('sector')!.parkingBounds).toEqual(bounds);
  });
  it('publishes grouped map views in the editor-places.v1 node shape (a 400 on every grouped view, 2026-11-12)',()=>{
    const rows=records();
    for(const [i,[x,y]] of [[-9,38],[-9.0001,38],[-9.0002,38.0001]].entries()){const r=record('region-'+i,'REGION');r.stage='DEVELOPMENT_ADVANCED';
      r.spatial.point={type:'Point',coordinates:[x!,y!]};rows.push(r);}
    const page=index(rows).page({view:'VIEWPORT',west:-10,south:37,east:-8,north:39,zoom:6,limit:100},hash);
    const group=page.nodes.find(node=>node.kind==='COUNT_GROUP');
    expect(group).toBeDefined();
    expect(group!.children.map(child=>child.placeId).sort()).toEqual(['region-0','region-1','region-2']);
    expect(group!.children.every(child=>!('family' in child))).toBe(true);
    expect(Number.isInteger(group!.nextExpansionZoom)).toBe(true);
  });
  it('exports each canonical identity once when a merged record remains in archived history',()=>{
    const rows=records(),retired=record('merged-cliff','BOULDER','sector');retired.stage='ARCHIVED';rows.push(retired);
    const owner=new ClimbingEditorPlacesIndex(new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-11-06T00:00:00.000Z'})),
      new Map([['merged-cliff','cliff']]),'merged-workspace'));
    expect(owner.detail('merged-cliff')?.place.placeId).toBe('cliff');
    const workspace=owner.workspace();
    expect(workspace.places.filter(place=>place.placeId==='cliff')).toHaveLength(1);
    expect(new Set(workspace.places.map(place=>place.placeId)).size).toBe(workspace.places.length);
    expect(workspace.places.some(place=>place.placeId==='merged-cliff')).toBe(false);
  });
  it('exports places and problems from one owner snapshot, including archived and unlocated records',()=>{
    const rows=records(),problem=record('problem','PROBLEM','cliff');problem.stage='ARCHIVED';rows.push(problem);
    const snapshot=index(rows,'workspace-revision').workspace();
    expect(snapshot.revision).toBe('workspace-revision');
    expect(snapshot.places.find(place=>place.placeId==='unlocated:source')?.record.spatial.point).toBeNull();
    expect(snapshot.problems).toEqual([{record:problem,updatedAt:'2026-11-06T00:00:00.000Z'}]);
  });
  it('keeps canonical identity, independent lifecycle, nesting and unknown position without inventing native metadata',()=>{
    const rows=records();rows[3]!.spatial={point:{type:'Point',coordinates:[-9,38]},footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:250,evidenceIds:['claim']};
    rows[2]!.characteristics=[{key:'TIDE_DEPENDENT',valueSchemaVersion:1,value:{}}];
    const owner=index(rows),detail=owner.detail('saved-cliff')!;
    expect(detail.place).toMatchObject({placeId:'cliff',kind:'BOULDER',featureKind:'BOULDER',lifecycle:'SCOUTED',
      createdAt:null,aggregateRevision:4,geometryRevision:4,record:rows[3],
      characteristics:[]});
    expect(owner.place('sector')!.characteristics).toMatchObject([
      {key:'TIDE_DEPENDENT',resolution:'DIRECT',sourceSubject:{kind:'PLACE',subjectId:'sector'}}]);
    expect(detail.ancestorChain.map(p=>p.placeId)).toEqual(['root','nested','sector']);
    expect(owner.place('nested')).toMatchObject({parentPlaceId:'root',depth:1,lifecycle:'SCOUTED'});
    expect(owner.place('unlocated:source')).toMatchObject({kind:'PLACE',labelPoint:null,footprint:null});
    expect(owner.detail('missing')).toBeNull();
  });
  it('filters before limits and includes complete map context without changing a parent stage',()=>{
    const rows=records(),cliff=rows[3]!;cliff.stage='DEVELOPMENT_ADVANCED';cliff.spatial.point={type:'Point',coordinates:[-9,38]};
    for(let i=0;i<50;i++)rows.push(record('aaa-unlocated-'+i,'REGION'));
    const page=index(rows).page({view:'VIEWPORT',west:-10,south:37,east:-8,north:39,zoom:19,limit:4,stage:'DEVELOPMENT_ADVANCED'},hash);
    expect(page.places.map(p=>p.placeId)).toEqual(['root','nested','sector','cliff']);
    expect(page.nodes.map(p=>p.kind==='PLACE'?p.placeId:null)).toEqual(['cliff']);
    expect(page.places[0]).toMatchObject({lifecycle:'SCOUTED',groupCounts:{eligible:1,advanced:1}});
    expect(page.nextCursor).toBeNull();
  });
  it('uses the same descendant characteristic match as inventory and does not combine separate problems',()=>{
    const rows=records();rows[3]!.spatial.point={type:'Point',coordinates:[-9,38]};
    const a=record('a','PROBLEM','cliff'),b=record('b','PROBLEM','cliff');
    a.characteristics=[{key:'LANDING',valueSchemaVersion:1,value:{stars:3}}];
    b.characteristics=[{key:'HIGHBALL',valueSchemaVersion:1,value:{heightMetres:8}}];rows.push(a,b);
    const query={view:'VIEWPORT',west:-10,south:37,east:-8,north:39,zoom:19,
      characteristicFilters:[{key:'LANDING',facetId:'stars',value:[3]},{key:'HIGHBALL'}]};
    expect(index(rows).page(query,hash).places).toEqual([]);
    a.characteristics.push(b.characteristics[0]!);
    expect(index(rows).page(query,hash).places.map(p=>p.placeId)).toEqual(['root','nested','sector','cliff']);
  });
  it('keeps child continuations bound to their exact scope and authorized snapshot',()=>{
    const rows=records(),owner=index(rows),query={view:'CHILDREN',parent:'nested',limit:1},first=owner.page(query,hash);
    expect(first.places).toHaveLength(1);expect(first.nextCursor).not.toBeNull();
    const second=owner.page({...query,cursor:first.nextCursor},hash);
    expect(new Set([...first.places,...second.places].map(p=>p.placeId))).toEqual(new Set(['sector','unlocated:source']));
    expect(second.nextCursor).toBeNull();
    expect(()=>owner.page({...query,q:'changed',cursor:first.nextCursor},hash)).toThrow(/refresh/);
    expect(()=>index(rows,'two').page({...query,cursor:first.nextCursor},hash)).toThrow(/refresh/);
    rows[1]!.stage='ARCHIVED';
    expect(index(rows).page({view:'CHILDREN',parent:'nested'},hash).places).toEqual([]);
    expect(index(rows).page({view:'CHILDREN',parent:'nested',archive:'ARCHIVED'},hash).places).toHaveLength(2);
  });
  it('presents navigation entries without native UUID, nesting or coordinate assumptions',()=>{
    const owner=index(records()),page=owner.list({view:'CHILDREN',parent:'nested'},hash);
    expect(page.places).toMatchObject([{placeId:'sector',hasChildren:true},{placeId:'unlocated:source',kind:'PLACE',location:null,hasChildren:false}]);
    expect(page.places[1]!.breadcrumbs.map(p=>p.placeId)).toEqual(['root','nested']);
    expect(owner.list({view:'CHILDREN',parent:'sector'},hash).places[0]).toMatchObject({placeId:'cliff',featureKind:'BOULDER',hasChildren:false});
  });
});

it('projects certainty for a sector and preserves individual estimated markers',()=>{
  const rows=records();
  for(const entry of [rows[2]!,rows[3]!]){
    entry.spatial={point:{type:'Point',coordinates:[-9,38]},footprint:null,precision:'SKETCH',
      horizontalUncertaintyMetres:entry.kind==='SECTOR'?550:35,evidenceIds:[]};
  }
  const owner=index(rows);
  expect(owner.place('sector')?.certainty).toBe('VERY_UNCERTAIN');
  expect(owner.place('cliff')).toMatchObject({certainty:'ESTIMATED',location:{coordinates:[-9,38]}});
});
