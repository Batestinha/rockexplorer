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
  it('keeps parking associations without downloading every associated sector',()=>{
    const parking=index.snapshot({within:'shared'}).items;
    expect(parking.map(row=>row.id)).toEqual(['area','region','shared']);
    expect(parking.find(row=>row.id==='shared')!.details.accessPlaces).toEqual([
      {id:'south',kind:'SECTOR',name:'south'},{id:'outside',kind:'SECTOR',name:'outside'}]);
    const sector=index.snapshot({within:'south'}).items.map(row=>row.id);
    expect(sector).toContain('shared');
    expect(sector).toContain('south');
    expect(sector).not.toContain('outside');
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
      {placeId:'s',rule:advice},{placeId:'a',rule:permission,guide:'Book'},{placeId:'a',rule:practice,guide:'Book'},
      {placeId:'a',rule:navigation[1],guide:'Book'}])
  }
  expect(view.item('a')!.details.accessNotices).toHaveLength(3)
  expect(view.page({}).items.every(i=>!i.details.accessNotices)).toBe(true)
})

it('binds notice references to the exact public owner and rule in detail and partial downloads',async()=>{
  const {createHash}=await import('node:crypto')
  const {canonicalValue}=await import('../src/climbing/canonical-value.js')
  const id='12345678-1234-4345-8123-123456789012'
  const rule={id:'road',kind:'PERMISSION' as const,text:'Fixture',sourceId:'guide',mandatory:true,validUntil:'2030-10-10'}
  const citation={recordId:id,ruleId:rule.id,evidenceSha256:'b'.repeat(64),
    ruleSha256:createHash('sha256').update(canonicalValue(rule)).digest('hex'),
    supporting:[{authority:'Second office',reference:'Arrival',url:'https://public.example/access',observed:'2026-02-21'}],
    authority:'Fixture authority',reference:'Section 2',observed:'2026-01-02',url:'https://public.example/notice'}
  const area=record(id,'AREA',null,{sources:[{sourceId:'guide',subjectId:id,guide:'Earlier guide'}],
    information:{schemaVersion:1,accessRules:[rule]}})
  const sector=record('s','SECTOR',id,{information:area.information!})
  const parent=record('wall','CLIFF','s')
  const view=(source=area)=>new ClimbingExplorerIndex([source,sector,parent].map(record=>({
    record,updatedAt:'2026-12-24T00:00:00.000Z',noticeCitations:[citation]})),new Map(),'2')
  const {matchesNoticeCitation}=await import('../src/climbing/notice-citation.js')
  const [page]=citation.supporting
  for(const url of [citation.url,'javascript:alert(1)','https://private.local/x','https://public.example/a?token=2'])
    expect(matchesNoticeCitation({...citation,supporting:[{...page!,url}]},id,rule)).toBe(false)
  const current=view()
  expect(current.item(id)!.details.noticeCitations).toEqual([citation])
  const filename='Old export.pdf'
  const legacy=view({...area,sources:[id,'second'].map(subjectId=>({
    sourceId:'guide',subjectId,guide:null,title:filename,kind:'file' as const,url:null
  }))})
  const full=legacy.snapshot({within:id}).items
  const partial=legacy.snapshot({within:'s'}).items
  for(const row of [legacy.item(id),full.find(x=>x.id===id)]){
    const details=ClimbingExplorerItemSchema.parse(row).details
    expect(details.noticeCitations).toEqual([citation])
    expect(details.information).toMatchObject({accessRules:[rule]})
  }
  for(const row of [legacy.item('wall'),full.find(x=>x.id==='wall'),partial.find(x=>x.id==='wall')]){
    const details=ClimbingExplorerItemSchema.parse(row).details
    expect(details.accessNotices).toContainEqual(expect.objectContaining({placeId:id,rule,citation,guide:filename}))
    expect(details.noticeCitations).toBeUndefined()
  }
  expect(current.item('s')!.details.noticeCitations).toBeUndefined()
  for(const row of [current.item('wall'),current.snapshot({within:'s'}).items.find(x=>x.id==='wall')]){
    const notices=ClimbingExplorerItemSchema.parse(row).details.accessNotices as {citation?:unknown}[]
    expect(notices[0]?.citation).toBeUndefined()
    expect(notices[1]).toMatchObject({placeId:id,rule,citation,guide:'Earlier guide'})
  }
  const changed=view({...area,information:{schemaVersion:1,accessRules:[{...rule,mandatory:false}]}})
  expect(JSON.stringify(changed.item('wall'))).not.toContain(citation.url)
  expect(JSON.stringify(view({...area,stage:'ARCHIVED'}).item('wall'))).not.toContain(citation.url)
  for(const sources of [[{sourceId:'other',subjectId:id,guide:'Unrelated'}],
    [...area.sources,{sourceId:'guide',subjectId:'another',guide:'Conflicting title'}]]){
    const snapshot=view({...area,sources}).snapshot({within:'wall'}).items.find(x=>x.id==='wall')
    const inherited=(snapshot?.details.accessNotices as {guide?:string}[])[1]
    expect(inherited).toMatchObject({placeId:id,rule,citation})
    expect(inherited).not.toHaveProperty('guide')
  }
})

it('keeps a cited passage scoped to its sector in detail and partial downloads',async()=>{
  const {createHash}=await import('node:crypto')
  const {canonicalValue}=await import('../src/climbing/canonical-value.js')
  const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
  const id='12345678-1234-4345-8123-123456789012'
  const description='Access: Earlier restrictions\n\nAccess: Other restrictions'
  const rule={kind:'SITE_PRACTICE' as const,sourceId:'guide',text:'Notice',evidenceIds:[hash('a'),hash('b')],
    id:`rockingest:passages:v1:${id}:north:1:${hash(description)}:0`}
  const citation={recordId:id,ruleId:rule.id,ruleSha256:hash(canonicalValue(rule)),evidenceSha256:hash('c'),
    authority:'Fixture authority',reference:'Notice 4',observed:'2026-01-02',url:'https://public.example/doc?id=2'}
  const view=(text=rule.text)=>new ClimbingExplorerIndex([
    record(id,'AREA',null,{sources:[{sourceId:'guide',subjectId:id,guide:'Earlier guide'}],
      information:{schemaVersion:1,accessRules:[{...rule,text}]}}),
    record('north','SECTOR',id,{description}),record('south','SECTOR',id,{description}),record('wall','CLIFF','north'),
  ].map(record=>({record,updatedAt:'2026-12-24T00:00:00.000Z',...(record.id===id?{noticeCitations:[citation]}:{})})),new Map(),'4')
  const current=view()
  for(const row of [current.item('north'),current.item('wall'),current.snapshot({within:'wall'}).items.find(x=>x.id==='wall')]){
    expect(ClimbingExplorerItemSchema.parse(row).details.accessNotices).toMatchObject([
      {placeId:'north',text:'Other restrictions'},{placeId:id,rule,citation,guide:'Earlier guide'}])
  }
  expect(current.item('south')!.details.accessNotices).toMatchObject([
    {placeId:'south',text:'Earlier restrictions'},{placeId:'south',text:'Other restrictions'}])
  expect(JSON.stringify(view('Changed').item('wall')!.details.accessNotices)).not.toContain(citation.url)
})

it('keeps the dated factual advisory subset separate from catalogue-only links',async()=>{
  const {createHash}=await import('node:crypto')
  const {advisoryLinks}=await import('../src/climbing/notice-citation.js')
  const original='e'.repeat(64), owner='sector'
  const assessment=createHash('sha256').update(JSON.stringify([original,owner])).digest('hex')
  const first='2025-03-01 https://a.example/notice',second='2025-03-05 https://a.example/other'
  const credit=(...rows:string[])=>['Rockingest observations',...rows].join(' · ')
  const rule={id:'rockingest:advisory:'+original,kind:'SITE_PRACTICE',mandatory:false,sourceId:'guide',
    evidenceIds:[assessment,original],reason:credit(first)}
  const guide=credit(first,second)
  expect(advisoryLinks(owner,rule,guide)).toEqual({total:2,links:[{observed:'2025-03-01',url:'https://a.example/notice'}],
    additional:[{observed:'2025-03-05',url:'https://a.example/other'}]})
  expect(advisoryLinks('other',rule,guide)).toBeUndefined()
  expect(advisoryLinks(owner,{...rule,id:'ordinary'},guide)).toBeUndefined()
  for(const reason of ['Read '+first,credit(second+' extra'),credit('2024-02-31 https://a.example/other'),
    credit('2025-03-01 https://user@a.example/notice'),credit('2025-03-01 https://b.example/notice'),credit(first,first)])
    expect(advisoryLinks(owner,{...rule,reason},guide)).toBeUndefined()
})

it('retains the physical owner credit in a child-only save without crossing to a sibling',async()=>{
  const {createHash}=await import('node:crypto')
  const {canonicalValue}=await import('../src/climbing/canonical-value.js')
  const rockId='12345678-1234-4345-8123-123456789012'
  const rule={id:'restriction',kind:'PERMISSION' as const,text:'Fixture',sourceId:'guide'}
  const citation={recordId:rockId,ruleId:rule.id,evidenceSha256:'c'.repeat(64),
    ruleSha256:createHash('sha256').update(canonicalValue(rule)).digest('hex'),
    authority:'Fixture authority',reference:'Notice 4',observed:'2026-01-02',url:'https://public.example/doc?id=2'}
  const rock=record(rockId,'BOULDER','sector',{description:'Access: Legacy restrictions.',
    sources:[{sourceId:'guide',subjectId:rockId,guide:'Earlier guide'}],information:{schemaVersion:1,accessRules:[rule]}})
  const child=(id:string,parent:string)=>record(id,'PROBLEM',parent,{climb:{
    schemaVersion:1,ownership:'ROCK',sectorId:'sector',areaId:'area',regionId:'region',rockId:parent,routeId:null,
    omissions:[],drawings:[],processing:[]}})
  const build=(owner=rock)=>new ClimbingExplorerIndex([record('sector','SECTOR'),owner,record('other','BOULDER','sector'),
    child('problem',rockId),child('sibling','other')].map(record=>({record,updatedAt:'2026-12-24T00:00:00.000Z',
    ...(record.id===rockId?{noticeCitations:[citation]}:{})})),new Map(),'3')
  const view=build()
  for(const row of [view.item('problem'),view.snapshot({within:'problem'}).items.find(x=>x.id==='problem')]){
    expect(row?.details.accessNotices).toMatchObject([{placeId:rockId,placeKind:'BOULDER',rule,citation}])
  }
  expect(JSON.stringify(view.item('sibling'))).not.toContain(citation.url)
  expect(JSON.stringify(build({...rock,stage:'ARCHIVED'}).item('problem'))).not.toContain(citation.url)
})
