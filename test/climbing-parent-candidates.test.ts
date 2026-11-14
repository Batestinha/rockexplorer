import {describe,it,expect,vi} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {parentCandidates,type ParentMeasurements} from '../src/climbing/parent-candidates.js';
const record=(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord=>ClimbingRecordSchema.parse({
  id,kind,parentId,name:id,description:'',revision:7,stage:'SCOUTED',visibility:'PUBLIC',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],establishment:[],media:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
const index=(records:ClimbingRecord[])=>new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-06T00:00:00Z'})),
  new Map([['saved:parent','selected-sector']]),'epoch');
describe('owner parent choices',()=>{
  it('filters blocked ancestry and incompatible kinds before geometry or limits, and resolves a selected alias',async()=>{
    const root=record('root','REGION'),blocked={...record('blocked','AREA','root'),stage:'ARCHIVED' as const},
      rows=[root,blocked,record('private-under-blocked','SECTOR','blocked'),record('area','AREA','root'),
        record('sector','SECTOR','area'),record('selected-sector','SECTOR','area'),record('search','SEARCH_AREA','root')];
    const measure=vi.fn<ParentMeasurements>(async rows=>rows.map(r=>({id:r.id,covers:r.id==='sector',distanceMetres:r.id==='sector'?0:90})));
    const page=await parentCandidates(index(rows),{kind:'BOULDER',longitude:0,latitude:0,selectedParentPlaceId:'saved:parent',limit:1},measure);
    expect(measure.mock.calls[0]![0].map(r=>r.id)).toEqual(['sector','selected-sector']);
    expect(page.candidates.map(c=>c.placeId)).toEqual(['selected-sector']);
    expect(page.recommendation).toEqual({parentPlaceId:'selected-sector',basis:'SELECTED_CONTEXT',outsideFootprint:true});
    expect(page.candidates[0]!.breadcrumbs.map(c=>c.placeId)).toEqual(['root','area','selected-sector']);
    const incompatible=await parentCandidates(index(rows),{kind:'BOULDER',longitude:0,latitude:0,selectedParentPlaceId:'search'},measure);
    expect(incompatible.recommendation?.parentPlaceId).toBe('sector');
  });
  it('offers no parent for a region and only regions for an area',async()=>{
    const rows=[record('root','REGION'),record('child','AREA','root'),record('grandchild','SECTOR','child'),record('other','REGION')];
    const measure:ParentMeasurements=async rows=>rows.map(r=>({id:r.id,covers:false,distanceMetres:null}));
    const result=await parentCandidates(index(rows),{kind:'REGION',longitude:0,latitude:0,childPlaceId:'child'},measure);
    expect(result.candidates).toEqual([]);expect(result.recommendation).toBeUndefined();
    const area=await parentCandidates(index(rows),{kind:'AREA',longitude:0,latitude:0,childPlaceId:'child'},measure);
    expect(area.candidates.map(c=>c.placeId).sort()).toEqual(['other','root']);
    expect(area.candidates.every(c=>c.distanceMetres===null&&c.containmentStatus==='UNLOCATED')).toBe(true);
    expect((await parentCandidates(index(rows),{kind:'REGION',longitude:0,latitude:0,childPlaceId:'unavailable'},measure)).candidates).toEqual([]);
  });
  it('ranks deepest covering candidates before nearer outlines and rejects incomplete measurements',async()=>{
    const rows=[record('root','REGION'),record('area','AREA','root'),record('nested','AREA','root')];
    const page=await parentCandidates(index(rows),{kind:'SECTOR',longitude:0,latitude:0,limit:1},async rows=>rows.map(r=>({id:r.id,covers:true,distanceMetres:0})));
    expect(page.recommendation).toMatchObject({parentPlaceId:'area',basis:'DEEPEST_COVERING'});
    await expect(parentCandidates(index(rows),{kind:'SECTOR',longitude:0,latitude:0},async()=>[])).rejects.toThrow(/Incomplete/);
  });
});
