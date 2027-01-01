// Synthetic owner projection. Also imported by the isolated signed transaction fixture.
import assert from 'node:assert/strict'
import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {packet,revise} from './guide-revision.mjs'

const sha=raw=>createHash('sha256').update(raw).digest('hex')
const importer=sha(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))

export function sourcePanelFixture(core){
  const digest=v=>sha(core.canonicalValue(v))
  const [regionId,areaId,sectorId,face,legacy,page,sourceId]=Array.from({length:7},()=>uid())
  const guide='Fixture web',url='https://example.test/face',original=sha('capture')
  const graph=new Map()
  function add(id,kind,parentId,printedLabel){
    const source=id===legacy?{kind:'web',sourceId:uid(),subjectId:uid(),title:'Fixture',guide:null,edition:null,
      url:'https://example.test/'}:{kind:'url',sourceId,subjectId:uid(),title:guide,guide,url}
    const fields={kind,name:kind+' '+(printedLabel??''),parentId,stage:'DEVELOPMENT_ADVANCED',visibility:'PUBLIC',
      generated:false,description:'',media:[],grade:null,sources:[source],characteristics:[],establishment:[],
      sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,
      spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]}}
    if(printedLabel)Object.assign(fields,{printedLabel,climb:{schemaVersion:1,sectorId,areaId,regionId,
      ownership:'ROCK',rockId:face,routeId:null,omissions:[],drawings:[],
      locationHint:{description:'Fixture',evidenceIds:[sha(id)]},
      processing:['location','photograph','line','access','container_maps'].map(element=>({
        element,status:'PENDING',key:element,reason:'fixture'}))}})
    if(id===legacy){
      const photoId=uid(),photoSha256=sha('independent background')
      fields.media.push({id:photoId,assetId:photoId,kind:'PHOTO',status:'READY',provider:'CATALOG',
        sha256:photoSha256,problemIds:[],mimeType:'image/jpeg',revision:1,byteSize:500})
      fields.climb.drawings.push({photoId,photoSha256,label:'8',points:[{x:0,y:1},{x:1,y:0}]})
    }
    const key=id===legacy?'rocksuite:'+source.sourceId+':'+id:'guide_index:'+id
    const state=core.newSourceRecord(id,{fields,key,revision:1,withdrawn:false,claimIds:[sha(id)]})
    graph.set(id,state)
  }
  add(regionId,'REGION',null)
  add(areaId,'AREA',regionId)
  add(sectorId,'SECTOR',areaId)
  add(face,'CLIFF',sectorId)
  add(page,'ROUTE',face,'B7')
  add(legacy,'ROUTE',face,'A2')
  const holder=graph.get(face),photoId=uid()
  const provider={id:photoId,assetId:photoId,revision:1,problemIds:[],kind:'PHOTO',provider:'ROCKDEV',
    status:'READY',sha256:sha('old'),mimeType:'image/jpeg',byteSize:412}
  holder.providerMedia=[{provider:'ROCKDEV',placeId:face,revision:'1',assetIds:[photoId],media:[provider]}]
  holder.record={...core.resolveRecordState(holder),revision:1}
  const prior=structuredClone(graph.get(legacy).contributions[0])
  graph.get(legacy).contributions.unshift({...prior,key:'climbing_ingest:'+legacy,withdrawn:true})
  const h=sha('jpeg')
  const item={assetId:[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-'),
    sha256:h,width:120,height:60,mimeType:'image/jpeg',byteSize:332}
  const asset={...item,receipt:digest({schemaVersion:1,contract:'rocksuite.photo-asset.receipt.v1',...item}),
    web:{source:original,url,index:sha('index'),gallery:1,entry:4,variant:'original',original:h,image:sha('rendition')}}
  function project(change=()=>{},stock=false,ids=[legacy,page]){
    const copy=structuredClone(graph)
    const members=ids.map(id=>{
      const {revision,printedLabel:number,sources:[source]}=graph.get(id).record
      return {id,revision,number,...(stock?{subjectId:source.subjectId}:
        {source:structuredClone(source),sourceAssessment:sha('source '+id),panelAssessment:sha('panel '+id)})}
    })
    const value={asset:structuredClone(asset),caption:'Fixture',parent:{id:face,revision:1},sectorRevision:1,members}
    const links=ids.map(id=>({parent:face,id,hash:h}))
    change(copy,value,links)
    const edit=(field,assessment,value)=>({field,assessment,value,finding:digest([assessment,value])})
    const first=edit(stock?'webPanel':'webSourcePanel',sha('photo'),value)
    const edits=[first,...links.map(link=>edit('webLink',sha('panel '+link.id),
      stock?link:{panel:first.finding,...link}))]
    const targets=[face,...ids]
    const actions=edits.map(({finding},i)=>({recordId:targets[i],revision:1,decision:'enrich',finding}))
    const plan={subject:'webGallery',sectorId,job:sha('job'),comparison:sha('review'),actions}
    const p=packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',importer,
      request:uid(),scope:uid(),original,guide,sourceId,operation:'AMEND',plan,review:digest(plan),edits})))
    const before=structuredClone(copy)
    try{return {graph:copy,p,projected:revise(copy,p,core)}}
    finally{assert.deepEqual(copy,before)}
  }
  assert.throws(()=>project(undefined,true),/matching active route source/)
  const stock=project(copy=>{
    const route=copy.get(legacy),subjectId=route.record.sources[0].subjectId
    const source={...copy.get(page).record.sources[0],subjectId}
    route.record.sources=route.contributions[1].fields.sources=[source]
  },true)
  assert.equal(stock.projected.get(face).record.media[0].versionId,undefined)
  const result=project(),plate=result.projected.get(face).record.media[0]
  assert.equal(result.projected.size,3)
  assert.equal(plate.versionId,'web-panel:'+result.p.edits[0].finding)
  assert.deepEqual(plate.problemIds,[legacy,page])
  assert.deepEqual(result.projected.get(face).record.presentation.mediaOrder,[photoId,plate.id])
  assert.match(plate.attribution,/example.test\/face · Gallery 1 · Entry 4 · Original$/)
  for(const [id,next] of result.projected){
    core.RecordStateSchema.parse(next)
    const old=graph.get(id)
    assert.equal(next.record.revision,2)
    assert.deepEqual(next.record.media,id===face?[plate,provider]:[...old.record.media,plate])
    for(const key of ['contributions','providerMedia'])assert.deepEqual(next[key],old[key])
    for(const key of ['climb','sources','printedLabel','parentId'])assert.deepEqual(next.record[key],old.record[key])
  }
  for(const [mutate,failure] of [
    [s=>s.record.parentId=uid(),/placement/],[s=>s.record.climb.rockId=uid(),/placement/],
    [s=>s.record.revision++,/Stale/],[s=>s.reviewHold=true,/hold/],[s=>s.pendingUpdate={},/hold/],
    [s=>s.pendingCorrections={media:[]},/hold/],[s=>s.record.stage='ARCHIVED',/inactive/],
    [s=>s.createdByHuman=true,/protected gallery/],[s=>s.contributions[1].unverified=[{}],/verified active/],
    [s=>s.contributions[1].withdrawn=true,/verified active/],[s=>s.contributions.splice(1),/verified active/],
    [s=>s.contributions[0].withdrawn=false,/verified active/],[s=>s.contributions[1].markedReview=true,/verified active/],
    [s=>s.contributions[1].fields.printedLabel='B',/Printed mark/],
    [s=>s.contributions[1].assertedFields=['name'],/Printed mark/],
    [s=>s.record.sourceResolution={unresolved:['parentId']},/Unresolved/],
    [s=>s.contributions[1].fields.sources[0].title='Changed',/verified active/],
    [s=>s.corrections.sources=s.record.sources,/citation/],[s=>s.suppressedMediaIds=['guide-photo:'+h],/Protected/],
    [s=>s.record.climb.drawings[0].photoSha256=h,/Protected/],
    [s=>s.record.media=[plate],/Existing/],[s=>s.record.verification={unverified:[{field:'printedLabel'}]},/unverified/]
  ])assert.throws(()=>project(copy=>mutate(copy.get(legacy))),failure)
  for(const [mutate,failure] of [
    [m=>delete m.source,/citation/],[m=>m.source.subjectId=legacy,/citation/],
    [m=>m.source.url=url,/citation/],[m=>delete m.source.edition,/citation/],
    [m=>m.revision++,/revision/],[m=>m.number='A3',/Printed mark/],
    [m=>delete m.sourceAssessment,/assessments/],[m=>m.panelAssessment=sha('another'),/assessments/]
  ])assert.throws(()=>project((_,v)=>mutate(v.members[0])),failure)
  assert.throws(()=>project((_,v)=>v.members.reverse()),/assessments/)
  assert.throws(()=>project((_,v)=>v.asset.web.url+='x'),/exact capture/)
  assert.throws(()=>project((_,v)=>Object.assign(v.asset.web,{variant:'image',image:h})),/indexed original/)
  assert.throws(()=>project((_,v)=>v.asset.web.source=sha('other')))
  assert.throws(()=>project((_,v)=>v.members[1].source=v.members[0].source),/Duplicate source/)
  assert.throws(()=>project((copy,v)=>{
    const state=copy.get(page)
    state.record.printedLabel=state.contributions[0].fields.printedLabel=v.members[1].number='a2'
  }),/duplicate or unverified/)
  assert.throws(()=>project((_,v)=>v.asset.receipt=sha('other')),/receipt/)
  assert.throws(()=>project((_,v)=>v.parent.revision++),/stale/)
  assert.throws(()=>project((_,v)=>v.sectorRevision++),/Stale/)
  assert.throws(()=>project((_,v,links)=>links[1].panel=sha('other')),/panel binding/)
  assert.throws(()=>project(copy=>copy.get(face).reviewHold=true),/hold/)
  assert.throws(()=>project(copy=>copy.get(sectorId).reviewHold=true),/hold/)
  // Use an order unrelated to insertion or mark order. A bad final witness
  // must leave even the already projected cliff and earlier routes untouched.
  const extra=Array.from({length:8},(_,i)=>{
    const id=uid()
    add(id,'ROUTE',face,'X'+i)
    return id
  })
  const order=[page,...extra.reverse(),legacy]
  const large=project(undefined,false,order)
  assert.equal(large.projected.size,order.length+1)
  for(const next of large.projected.values()){
    const photos=next.record.media.filter(m=>m.sha256===h)
    assert.equal(photos.length,1)
    assert.deepEqual(photos[0].problemIds,order)
  }
  assert.throws(()=>project(copy=>copy.get(legacy).contributions[1].withdrawn=true,false,order),
    new RegExp('verified active contribution.*'+legacy))
  return result
}

export function checkSourcePanel(index,p){
  const {members,parent,asset}=p.edits[0].value
  const saved=index.snapshot({within:p.plan.sectorId}).items
  const exported=index.exportPage({within:p.plan.sectorId}).items
  for(const id of [parent.id,...members.map(m=>m.id)]){
    const live=index.item(id),offline=saved.find(item=>item.id===id)
    assert.deepEqual(offline,live)
    assert.deepEqual(exported.find(item=>item.id===id),live)
    const [image]=live.media.filter(m=>m.sha256===asset.sha256)
    assert.equal(image.revisionId,'web-panel:'+p.edits[0].finding)
    const bindings=live.view.media.filter(m=>m.id===image.id)
    assert.equal(bindings.length,1)
    assert.equal(bindings[0].versionId,image.revisionId)
    assert.deepEqual(bindings[0].problemIds,members.map(m=>m.id))
  }
}

async function roundTrip(){
  const core=await import('../../dist/climbing/record-state.js')
  const {ClimbingExplorerIndex}=await import('../../dist/climbing/explorer.js')
  const {assertClimbingGraph}=await import('../../dist/climbing/model.js')
  const {graph,projected,p}=sourcePanelFixture(core)
  const entries=[...new Map([...graph,...projected]).values()].map(s=>({...s,updatedAt:'2026-01-01T00:00:00Z'}))
  assertClimbingGraph(entries.map(s=>s.record))
  const index=new ClimbingExplorerIndex(entries,new Map(),'1')
  checkSourcePanel(index,p)
  // Exercise the real record-view and compact media shapes through JSON,
  // including the different version field names on the two wire objects.
  const {photos,printedMembers,printedNumber}=await import('../../packages/rock-explorer/src/album.ts')
  const {members,parent,asset}=p.edits[0].value
  for(const rows of [[parent,...members].map(({id})=>index.item(id)),index.snapshot({within:p.plan.sectorId}).items]){
    const records=JSON.parse(JSON.stringify(rows)),face=records.find(r=>r.id===parent.id)
    const plate=photos(face).find(m=>m.sha256===asset.sha256)
    assert.deepEqual(printedMembers(face,plate),members.map(m=>m.id))
    for(const member of members){
      const route=records.find(r=>r.id===member.id)
      assert.equal(printedNumber(route,face.id,plate,face),member.number)
      assert.equal(photos(route).at(-1).id,plate.id)
      assert.deepEqual(route.view.record.sources,[member.source])
    }
  }
}

if(process.env.VITEST||process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {test}=process.env.VITEST?await import('vitest'):await import('node:test')
  test('mixed and stock web panels, negative witnesses, order and snapshot parity',roundTrip)
}
