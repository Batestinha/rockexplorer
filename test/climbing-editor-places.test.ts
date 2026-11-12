import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingEditorPlacesIndex} from '../src/climbing/editor-places.js';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,kind,parentId,revision:4,name:id,description:'',visibility:'PRIVATE',stage:'SCOUTED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
const records=()=>[record('root','REGION'),record('nested','AREA','root'),record('sector','SECTOR','nested'),
  record('cliff','LOW_CLIFF','sector'),record('unlocated:source','PLACE','nested')];
function index(rows:ClimbingRecord[],epoch='one'){
  return new ClimbingEditorPlacesIndex(new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-11-06T00:00:00.000Z'})),
    new Map([['saved-cliff','cliff']]),epoch));
}
describe('shared editor place presentation',()=>{
  it('publishes grouped map views in the editor-places.v1 node shape (a 400 on every grouped view, 2026-11-12)',()=>{
    const rows=records();
    for(const [i,[x,y]] of [[-9,38],[-9.0001,38],[-9.0002,38.0001]].entries()){const r=record('area-'+i,'AREA','root');r.stage='DEVELOPMENT_ADVANCED';
      r.spatial.point={type:'Point',coordinates:[x!,y!]};rows.push(r);}
    const page=index(rows).page({view:'VIEWPORT',west:-10,south:37,east:-8,north:39,zoom:6,limit:100},hash);
    const group=page.nodes.find(node=>node.kind==='COUNT_GROUP');
    expect(group).toBeDefined();
    expect(group!.children.every(child=>!('family' in child))).toBe(true);
    expect(Number.isInteger(group!.nextExpansionZoom)).toBe(true);
  });
  it('exports each canonical identity once when a merged record remains in archived history',()=>{
    const rows=records(),retired=record('merged-cliff','LOW_CLIFF','sector');retired.stage='ARCHIVED';rows.push(retired);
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
    expect(detail.place).toMatchObject({placeId:'cliff',kind:'BOULDER',featureKind:'LOW_CLIFF',lifecycle:'SCOUTED',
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
    expect(owner.list({view:'CHILDREN',parent:'sector'},hash).places[0]).toMatchObject({placeId:'cliff',featureKind:'LOW_CLIFF',hasChildren:false});
  });
});
