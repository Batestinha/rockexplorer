import {describe,expect,it} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex,ClimbingExplorerItemSchema} from '../src/climbing/explorer.js';
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null,extra:Partial<ClimbingRecord>={}):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],
    establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
}
const records=[record('region','REGION',null,{description:'Access: Alguns setores têm restrições.'}),
  record('area','AREA','region',{description:'Access: No máximo 12 escaladores por setor.'}),
  record('north','SECTOR','area',{description:'Access: Restrições devido à nidificação.'}),record('south','SECTOR','area'),
  record('cliff','CLIFF','north'),record('parking','PARKING','area',{sectorIds:['north','south']}),
  record('walk','APPROACH','area',{sectorId:'north',parkingId:'parking'}),record('other','APPROACH','area',{sectorId:'south'}),
  record('outside','SECTOR','region'),record('shared','PARKING','area',{sectorIds:['south','outside']}),
  record('closed','APPROACH','area',{sectorId:'north',parkingId:'parking',stage:'ARCHIVED'})];
const index=new ClimbingExplorerIndex(records.map(r=>({record:r,updatedAt:'2026-12-24T00:00:00.000Z'})),new Map(),'1');
const item=(id:string)=>ClimbingExplorerItemSchema.parse(index.item(id));
const ids=(id:string)=>item(id).view!.access.map(a=>a.id).sort();
const notices=(id:string)=>((item(id).details.accessNotices??[]) as {placeId:string}[]).map(n=>n.placeId);
describe('getting there',()=>{
  it('lists a parking’s walks and a walk’s parking',()=>{
    expect(ids('parking')).toEqual(['walk']);expect(ids('walk')).toEqual(['parking']);expect(ids('other')).toEqual([]);
    expect(item('parking').details.accessPlaces).toEqual([{id:'north',kind:'SECTOR',name:'north'},{id:'south',kind:'SECTOR',name:'south'}]);
    expect(item('walk').details).toMatchObject({sectorName:'north',parkingName:'parking',accessPlaces:[{id:'north',kind:'SECTOR',name:'north'}]});
    expect(ids('area')).toEqual(['other','parking','shared','walk']);
    // A shared parking never brings a sector from elsewhere onto the area’s page.
    expect((item('area').details.accessPlaces as {id:string}[]).map(p=>p.id).sort()).toEqual(['north','south']);
  });
  it('carries sector and area restrictions down to what lies in them, never a region’s',()=>{
    expect(notices('cliff')).toEqual(['north','area']);expect(notices('walk').sort()).toEqual(['area','north']);
    expect(notices('south')).toEqual(['area']);expect(notices('parking').sort()).toEqual(['area','north']);
    expect(notices('area')).toEqual(['area']);expect(notices('region')).toEqual(['region']);
  });
  it('keeps page-only facts out of lists and full in saved places',()=>{
    const row=index.page({}).items.find(i=>i.id==='north')!;
    expect(row.details).not.toHaveProperty('accessNotices');expect(row.details).not.toHaveProperty('accessPlaces');
    expect(index.snapshot({within:'north'}).items.find(i=>i.id==='north')!.details).toHaveProperty('accessNotices');
  });
});

it('projects typed practices independently of permission, scope and navigation in detail and offline',()=>{
  const practice={kind:'SITE_PRACTICE' as const,id:'practice',text:'Notice',mandatory:true,sourceId:'guide',
    validFrom:'2026-01-02',validUntil:'2030-10-12',sourceDate:'Edition',evidenceIds:['witness']}
  const permission={...practice,id:'permit',kind:'PERMISSION' as const}
  const advice={...practice,id:'advice',mandatory:false}
  const navigation=['directions','withheld'].map(id=>({...practice,id:'rockingest:'+id,text:id}))
  const area=record('a','AREA',null,{sources:[{sourceId:'guide',subjectId:'a',guide:'Book'}],
    information:{schemaVersion:1,accessRules:[permission,practice,...navigation]}})
  const sector=record('s','SECTOR','a',{information:{schemaVersion:1,accessRules:[advice]}})
  const parent=record('wall','CLIFF','s')
  const view=new ClimbingExplorerIndex([area,sector,parent].map(record=>({record,updatedAt:'2026-12-24T00:00:00.000Z'})),new Map(),'2')
  for(const row of [view.item('wall'),view.snapshot({within:'s'}).items.find(i=>i.id==='wall')]){
    expect(ClimbingExplorerItemSchema.parse(row).details.accessNotices).toMatchObject([
      {placeId:'s',rule:advice},{placeId:'a',rule:permission,guide:'Book'},{placeId:'a',rule:practice,guide:'Book'}])
  }
  expect(view.item('a')!.details.accessNotices).toHaveLength(2)
  expect(view.page({}).items.every(i=>!i.details.accessNotices)).toBe(true)
})
