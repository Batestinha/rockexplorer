const {test}=process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {accessStatus,record,verify} from './verify.mjs'
import {projectCoverage,projectCurrent} from './coverage.mjs'

const p=x=>({type:'Point',coordinates:[x,0]})
const directions={status:'directions',evidenceIds:['page'],restrictionsChecked:true,start:'park',destination:'wall',directions:'Along the track'}
const mapped={...directions,status:'mapped',startId:'a',entranceId:'b',networkChecked:true,ownerProof:'d'.repeat(64),
  parkingVerified:true,boundaryVerified:true,memberVisible:true,nodes:{a:p(0),b:p(.01)},
  segments:[{from:'a',to:'b',points:[p(0),p(.01)],verified:true,restricted:false}]}
test('directions are sufficient. Disconnected, restricted, reversed and unproven approaches are withheld',()=>{
  assert.equal(accessStatus(directions),'directions')
  assert.equal(accessStatus(mapped),'mapped')
  for(const override of [{networkChecked:false},{ownerProof:null},{memberVisible:false},{entranceId:'a'},
    {segments:[...mapped.segments,...mapped.segments]},{segments:[{...mapped.segments[0],restricted:true}]},
    {segments:[{...mapped.segments[0],points:[p(.01),p(0)]}]}]){
    assert.equal(accessStatus({...mapped,...override}),'unresolved')
  }
})
const sha='a'.repeat(64)
const photo={id:'guide-photo:'+sha,sha256:sha,kind:'PHOTO',status:'READY',provider:'CATALOG',problemIds:['c']}
const fixture=()=>({
  records:[{record:{id:'s',revision:1,name:'test',kind:'SECTOR'}},{record:{id:'r',kind:'BOULDER',revision:2,
    spatial:{point:p(0),precision:'PRECISE'},parentId:'s',media:[photo]}},
    {record:{id:'c',revision:1,printedLabel:'1',name:'test climb',kind:'PROBLEM',parentId:'r',climb:{rockId:'r',sectorId:'s'}}}],
  member:{directions:[{sectorId:'s',text:directions.directions,desktop:true,mobile:true}],ok:true,mobile:true,allRocks:[['r']],drilldown:[{id:'s',desktop:true,mobile:true}],
    catalog:[{sector:'test',geometry:p(0),rocks:1,located:1,geometryCompared:1,problems:1}],
    checks:[{url:'?selected=s',urlMap:'?view=map&selected=s'}],marked:[{id:'r',sha,rows:[['1','test climb']],width:412},{id:'r',sha,rows:[['1','test climb']],width:1280}]},
  receipt:{committed:true,ownerMutation:'m',verified:3,hash:sha},mutation:'m',sectorId:'s',
  access:[directions],expected:{climbIds:['c'],maps:0}
})
test('original visible and eligible for tracing independently of verification',()=>{
  const report=verify(fixture()),db=new DatabaseSync(':memory:')
  assert.equal(report.verified,true)
  assert.equal(record(db,report),true)
  assert.equal(record(db,report),false)
  assert.equal(db.prepare('select count(*) n from trace').get().n,1)
  const scope={book:['s','other']}
  const checks=projectCoverage({books:[{id:'book',checks:{}}]},[report],scope).books[0].checks
  assert.equal(checks.guide_directions,1)
  assert.equal(checks.guide_verified,1)
  assert.equal(checks.guide_sectors,2)
  db.close()
})
test('projection defects return to Explorer. Source gaps return to the investigator',()=>{
  const f=fixture()
  f.member.drilldown=[]
  f.records[1].record.spatial.point=null
  f.records[1].record.media=[{...photo,problemIds:['other']}]
  const result=verify(f)
  assert.equal(result.verified,false)
  assert.equal(result.tasks.length,0)
  assert.deepEqual(new Set(result.findings.map(x=>x.owner)),new Set(['RockExplorer','Rockingest']))
  assert.throws(()=>verify({...f,mutation:'replayed'}))
})
test('a repeated intermediate point, unsupported access or a different URL cannot verify a sector',()=>{
  assert.equal(accessStatus({...mapped,segments:[{...mapped.segments[0],points:[p(0),p(.1),p(0),p(.01)]}]}),'unresolved')
  const f=fixture()
  f.member.checks[0].url='?selected=ss'
  f.member.directions=[]
  assert.deepEqual(verify(f).approaches,['unresolved'])
  assert.ok(verify(f).findings.some(x=>x.code==='sector-not-confirmed-on-map'))
  f.access=[mapped]
  assert.deepEqual(verify(f).approaches,['unresolved'])
})
test('new owner bindings retire old drafts and replay never resurrects them',()=>{
  const db=new DatabaseSync(':memory:'),f=fixture(),before=verify(f)
  record(db,before)
  f.records[1].record.revision++
  const after=verify(f)
  record(db,after)
  record(db,before)
  const state=db.prepare('select state from trace where id=?')
  assert.equal(state.get(before.tasks[0].key).state,'superseded')
  assert.equal(state.get(after.tasks[0].key).state,'pending')
  db.close()
})
test('a wrong mobile legend is a projection error and stale readbacks cannot replace new bindings',()=>{
  const f=fixture()
  f.member.marked[0].rows=[['2','test climb']]
  const db=new DatabaseSync(':memory:')
  f.records[2].record.revision=7
  const report=verify(f)
  assert.ok(report.findings.some(x=>x.code==='photo-render-unconfirmed'))
  record(db,report)
  assert.throws(()=>record(db,verify(fixture())),/stale readback/)
  db.close()
})
test('only current verification counts cross the private manifest boundary',()=>{
  const db=new DatabaseSync(':memory:')
  const r=verify(fixture())
  record(db,r)
  const manifest={contract:'rockdb.private-topos.v1',coverage:{books:[{id:'b',checks:{}}]}}
  const show=versions=>projectCurrent(db,manifest,{b:['s']},versions).coverage.books[0].checks
  assert.equal(show(r.revisions).guide_verified,1)
  assert.equal(show({...r.revisions,c:2}).guide_checked,0)
  assert.ok(Object.values(show(r.revisions)).every(Number.isInteger))
  db.close()
})
test('a live approach needs the same owner parking, ordered segments, boundary and rendered geometry',async()=>{
  const {createHash}=await import('node:crypto')
  const f=fixture()
  f.records[0].record.spatial={footprint:{type:'Polygon',coordinates:[[[.01,0],[.02,0],[.02,.01],[.01,0]]]}}
  const coordinates=[[0,0],[.01,0]]
  f.records.push({record:{id:'park',kind:'PARKING',revision:1,spatial:{point:p(0)}}},
    {record:{id:'seg',revision:1,kind:'PATH_SEGMENT',line:{type:'LineString',coordinates}}},
    {record:{id:'approach',kind:'APPROACH',sectorId:'s',parkingId:'park',revision:1,segmentIds:['seg']}})
  f.receipt.verified=f.records.length
  f.access=[{...mapped,id:'approach',parkingId:'park',segments:[{...mapped.segments[0],id:'seg'}]}]
  f.member.approaches=[{id:'approach',sectorId:'s',proofSha256:mapped.ownerProof,mobile:true,desktop:true,
    geometrySha256:createHash('sha256').update(JSON.stringify([coordinates])).digest('hex')}]
  assert.deepEqual(verify(f).approaches,['mapped'])
  f.records[3].record.spatial.point=p(.0001)
  assert.deepEqual(verify(f).approaches,['unresolved'])
  f.records[3].record.spatial.point=p(0)
  f.records[0].record.spatial.footprint=null
  assert.deepEqual(verify(f).approaches,['unresolved'])
})

test('withheld guidance requires a visible reason and no route',()=>{
  const f=fixture()
  const reason='No permission'
  f.access=[{status:'withheld',reason,evidenceIds:['notice'],restrictionsChecked:true}]
  assert.deepEqual(verify(f).approaches,['unresolved'])
  f.member.withheld=[{sectorId:'s',reason,desktop:true,mobile:true}]
  const report=verify(f)
  assert.deepEqual(report.approaches,['withheld'])
  assert.equal(projectCoverage({books:[{id:'b',checks:{}}]},[report],{b:['s']}).books[0].checks.guide_withheld,1)
  assert.equal(accessStatus({...f.access[0],directions:'walk anyway'}),'unresolved')
  assert.equal(accessStatus({...f.access[0],segments:[]}), 'unresolved')
})

test('numbered spreads count once and require ordered page hashes, both views and current rocks',()=>{
  const f=fixture(),left='b'.repeat(64),right='c'.repeat(64),spread='d'.repeat(64)
  const base={kind:'SOURCE_MAP',provider:'CATALOG',status:'READY'}
  f.records[0].record.media=[
    {...base,sha256:left,source:{page:5,role:'PAGE',mapId:'map'}},
    {...base,sha256:right,source:{page:6,role:'PAGE',mapId:'map'}},
    {...base,sha256:spread,source:{page:5,role:'FIGURE',mapId:'map'}}]
  f.expected.maps=1
  const view={mapIds:['map'],pages:[5,6],sha:spread,joinProof:'e'.repeat(64),inputs:[left,right],
    numbered:true,keys:[{id:'r',label:'1',revision:2}]}
  f.expected.mapViews=[view]
  f.member.maps=[{id:'s',sha:spread,width:1280},{id:'s',sha:spread,width:412}]
  const ok=verify(f)
  assert.deepEqual(ok.findings,[])
  assert.equal(ok.counts.maps,1)
  view.inputs.reverse()
  assert.equal(verify(f).verified,false)
  view.inputs.reverse()
  view.keys[0].revision=1
  assert.equal(verify(f).verified,false)
  view.keys[0].revision=2
  f.member.maps.pop()
  assert.equal(verify(f).verified,false)
})
