import {describe,it,expect,afterEach} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex,setRecordViewLocation} from '../src/climbing/explorer.js';
import {RecordViewV2Schema} from '../src/climbing/record-view.js';
import {recordUnlocated,recordUnlocatedLocally} from '../src/climbing/unlocated.js';

// 2.9.0 (e7's ruling, 2026-11-21): a climb from a guide's "Por Localizar/Documentar" list, and anything else nothing places on
// the map, reads "Por localizar" instead of looking located. Nothing invents a point.
const point={type:'Point' as const,coordinates:[-8.4,40.9] as [number,number]};
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Record<string,unknown>={}):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,kind,parentId,revision:1,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
}
const placed={spatial:{point,footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:50,evidenceIds:[]}};
const climb=(id:string,parentId:string,rockId:string|null,extra:Record<string,unknown>={})=>record(id,'PROBLEM',parentId,{
  climb:{schemaVersion:1,sectorId:'sector',areaId:'area',regionId:'region',ownership:rockId?'ROCK':'SECTOR',rockId,routeId:null,omissions:[],drawings:[]},...extra});
function graph(rows:ClimbingRecord[]){
  const records=new Map(rows.map(r=>[r.id,r])),children=new Map<string,string[]>();
  for(const r of rows)if(r.parentId)children.set(r.parentId,[...children.get(r.parentId)??[],r.id]);
  return (id:string)=>recordUnlocated(id,records,children);
}
afterEach(()=>setRecordViewLocation(false));

describe('what nothing places on the map',()=>{
  it('marks a sector-owned climb with no point of its own, and its otherwise empty sector',()=>{
    const unlocated=graph([record('region','REGION',null),record('area','AREA','region'),record('sector','SECTOR','area'),climb('listed','sector',null)]);
    expect(unlocated('listed')).toBe(true);expect(unlocated('sector')).toBe(true);
  });
  it('places a climb by its rock, and a container by anything placed inside it',()=>{
    const unlocated=graph([record('area','AREA',null),record('sector','SECTOR','area'),record('rock','BOULDER','sector',placed),climb('on-rock','rock','rock'),
      record('bare','BOULDER','sector'),climb('on-bare','bare','bare')]);
    expect(unlocated('on-rock')).toBe(false);expect(unlocated('sector')).toBe(false);expect(unlocated('area')).toBe(false);
    expect(unlocated('bare')).toBe(true);expect(unlocated('on-bare')).toBe(true);
  });
  it('places a pitch through its route on a placed cliff; an archived child places nothing',()=>{
    const unlocated=graph([record('sector','SECTOR',null),record('cliff','CLIFF','sector',placed),record('route','ROUTE','cliff'),record('pitch','PITCH','route'),
      record('empty','SECTOR',null),record('gone','BOULDER','empty',{...placed,stage:'ARCHIVED'})]);
    expect(unlocated('pitch')).toBe(false);expect(unlocated('route')).toBe(false);expect(unlocated('empty')).toBe(true);
  });
  it('a climb with its own stated point is placed even without a rock',()=>{
    expect(graph([record('sector','SECTOR',null),climb('pinned','sector',null,placed)])('pinned')).toBe(false);
  });
  it('places a segment only by its line without locating the parent or making an approach',()=>{
    const line={type:'LineString',coordinates:[[0,1],[2,3],[4,1]]};
    const path=record('trace','PATH_SEGMENT','area',{line});
    const area=record('area','AREA',null);
    expect(recordUnlocatedLocally(path)).toBe(false);
    expect(recordUnlocatedLocally({...path,spatial:{...path.spatial,point},line:null})).toBe(true);
    setRecordViewLocation(true);
    const index=new ClimbingExplorerIndex([area,path].map(record=>({record,updatedAt:'2026-11-21T00:00:00.000Z'})),new Map(),'paths');
    expect(index.item('area')?.view).toMatchObject({located:false,children:[{id:'trace',located:true}]});
    expect(index.item('trace')?.view?.walks).toBeUndefined();
    const branch={outline:true,parent:'area'};
    expect(index.page(branch).items).toEqual([]);
    expect(index.page({...branch,q:'trace'}).items.map(row=>row.id)).toEqual(['trace']);
    expect(index.page({...branch,kind:'PATH_SEGMENT'}).items.map(row=>row.id)).toEqual(['trace']);
    for(const result of [index.item('trace'),index.page({q:'trace'}).items[0],
      index.page({kind:'PATH_SEGMENT',bounds:'1.5,2.5,2.5,3.5'}).items[0],
      index.snapshot({within:'trace'}).items.find(row=>row.id==='trace')])
      expect(result).toMatchObject({id:'trace',geometry:line,extent:null,details:{certainty:'UNKNOWN'}});
    expect(index.item('trace')?.view).toMatchObject({located:true,record:{line,spatial:{point:null}}});
  });
  it('tells what one record can tell when the owner does not say',()=>{
    expect(recordUnlocatedLocally(climb('listed','sector',null))).toBe(true);
    expect(recordUnlocatedLocally(climb('on-rock','rock','rock'))).toBe(false);
    expect(recordUnlocatedLocally(record('sector','SECTOR',null))).toBe(false);
    expect(recordUnlocatedLocally(record('bare','BOULDER','sector'))).toBe(true);
    expect(recordUnlocatedLocally(record('lot','PARKING','area',placed))).toBe(false);
  });
});
describe('record views say it only with CLIMBING_VIEW_LOCATION on',()=>{
  const rows=()=>[record('region','REGION',null),record('area','AREA','region'),record('sector','SECTOR','area'),
    record('rock','BOULDER','sector',placed),climb('on-rock','rock','rock'),climb('listed','sector',null)];
  const index=()=>new ClimbingExplorerIndex(rows().map(record=>({record,updatedAt:'2026-11-21T00:00:00.000Z'})),new Map(),'unlocated');
  it('sends nothing new while off',()=>{
    const view=index().item('sector')!.view!;
    expect(view.located).toBeUndefined();expect(view.children.every(c=>c.located===undefined)).toBe(true);
  });
  it('sends located for the record and each child while on, and the strict schema accepts it',()=>{
    setRecordViewLocation(true);
    const view=index().item('sector')!.view!;
    expect(view.located).toBe(true);
    expect(Object.fromEntries(view.children.map(c=>[c.id,c.located]))).toEqual({rock:true,listed:false});
    expect(RecordViewV2Schema.safeParse(view).success).toBe(true);
    expect(index().item('listed')!.view!.located).toBe(false);
  });
});
