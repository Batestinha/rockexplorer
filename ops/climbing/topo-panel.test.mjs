import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import * as media from '../../dist/climbing/published-media.js'
import {diagnoseTopo,inspectTopo,revise} from './guide-revision.mjs'

const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v
const hash=v=>createHash('sha256').update(JSON.stringify(sorted(v))).digest('hex')

function fixture(ids=['a','b']){
  const sourceId=randomUUID(),sourceDocumentId=randomUUID(),guide='Fixture',original=hash('file')
  const proof={schemaVersion:1,owner:'ROCKINGEST',recipe:'topo-cleanup-v1',sourceId,sourceDocumentId,
    originalSha256:hash('printed'),outputSha256:hash('clean'),sourcePages:[1],cleanupId:randomUUID(),
    verificationId:randomUUID(),outcome:'CLEANED',reason:'fixture',lineMatchingSha256:hash('match')}
  const asset=(id,sha256,provider='ROCKDEV',kind='PHOTO')=>({id,assetId:id,revision:1,sha256,provider,
    kind,status:'READY',byteSize:100,problemIds:[]})
  function topo(id,viewId,photoSha256){
    const sha=hash(id)
    return {...asset(id,sha,'ROCKDEV','TOPO'),versionId:id,publication:{contract:'rocksuite.topo-publication.v2',
      renderer:'rocksuite.topo-renderer.v2',viewId,revisionId:id,imageSha256:sha,photoSha256,originalSha256:photoSha256,
      preparationEvidenceId:null,verificationEvidenceId:id,expectedClimbIds:ids,routes:ids.map((climbId,i)=>({
        climbId,kind:'PROBLEM',number:i+1,color:'#aa0000',start:[i+1,60],inkPixels:15,labelDrawn:true}))}}
  }
  const sources=[{guide,sourceId}]
  const record=(id,kind,parentId,media)=>({id,kind,parentId,media,stage:'ESTABLISHED',revision:4,visibility:'PUBLIC',sources})
  const records=[record('s','SECTOR',null,[topo('sheet','input',proof.outputSha256)]),
    record('h','BOULDER','s',[asset('old',hash('old')),topo('legacy','old',hash('old'))]),
    ...ids.map((id,i)=>({...record(id,'PROBLEM','h',[
      {...asset('clean',proof.outputSha256,'CATALOG'),preparation:proof,imageView:{role:'CLEANED',originalSha256:proof.originalSha256}},
      {...asset('marked',proof.originalSha256,'CATALOG'),imageView:{role:'ORIGINAL',originalSha256:proof.originalSha256}}]),
      printedLabel:String(i+5),name:id,climb:{sectorId:'s',rockId:'h',omissions:[{sourceDocumentId,sourceSha256:original}],
        drawings:[{photoId:'clean',photoSha256:proof.outputSha256,points:[{x:.3+i*.2,y:.8},{x:.3+i*.2,y:.6}]}]}}))]
  const graph=new Map(records.map(record=>[record.id,{record,corrections:{description:'retained'},contributions:[{fields:structuredClone(record)}]}]))
  const p={operation:'AMEND',sourceId,guide,original,plan:{sectorId:'s',subject:'topoRevision'}}
  const view=inspectTopo(graph,p,'h',4,'legacy','sheet',media)
  const value={basis:view.basis,legacyId:'legacy',sheetId:'sheet',
    panel:{receipt:hash('crop'),box:[10,50,90,90],imageSize:[100,100],imageSha256:hash('sheet'),legacyRevision:'legacy',
      backgroundSha256:proof.outputSha256,markedSha256:proof.originalSha256,legacySha256:hash('old'),revisionId:'sheet'},
    lines:view.paths.map(({climbId,revision,printedLabel:label,pathSha256})=>({climbId,revision,label,pathSha256})).reverse()}
  function project(){
    const assessment=hash('decision'),finding=hash([assessment,value])
    p.plan.actions=[{recordId:'h',revision:4,decision:'correct',finding}]
    p.edits=[{field:'topoPanel',value,assessment,finding}]
    return revise(graph,p,media)
  }
  return {graph,p,value,project}
}

test('one revision, immutable originals, independent presentation order and current paths',()=>{
  const {graph,value,project}=fixture(),before=structuredClone(graph),changes=project()
  assert.deepEqual(graph,before)
  assert.deepEqual([...changes.keys()],['h'])
  before.get('h').record.revision++
  assert.deepEqual(changes.get('h'),before.get('h'))
  const records=new Map([...graph].map(([id,s])=>[id,s.record]))
  const layer=id=>media.guideLayers(records.get(id),media.mediaForRecord(records.get(id),records),records,[value])[0]
  for(const id of ['a','h'])assert.deepEqual(layer(id).reviewed[0].order,['b','a'])
  records.get('b').revision++
  assert.equal(layer('a').reviewed,undefined)
})
test('the signed presentation carries per-climb label coordinates and leaders without editing drawings',()=>{
  const {graph,value,project}=fixture()
  value.lines[0].placement={x:.86,y:.78,point:0,via:[{x:.71,y:.75}]}
  value.lines[1].placement={x:.12,y:.21}
  project()
  const records=new Map([...graph].map(([id,s])=>[id,s.record]))
  const item=records.get('a')
  const [layer]=media.guideLayers(item,media.mediaForRecord(item,records),records,[JSON.parse(JSON.stringify(value))])
  assert.deepEqual(layer.reviewed[0].placements,{b:value.lines[0].placement,a:value.lines[1].placement})
  assert.deepEqual(layer.lines.find(l=>l.climbId==='a').points,item.climb.drawings[0].points)
})
for(const [reason,alter] of Object.entries({
  outside:({value})=>value.lines[0].placement={x:-.1,y:.3},
  leader:({value})=>value.lines[0].placement={x:.3,y:.1,point:2},
  malformed:({value})=>value.lines[0].placement={x:.3,y:.5,via:[{x:.1,y:.2}]},
  hold:({graph})=>graph.get('a').reviewHold={},
  draft:({graph})=>graph.get('s').pendingCorrections={},
  source:({p})=>p.original=hash('wrong'),
  revision:({graph})=>graph.get('b').record.revision++,
  stale:({graph})=>graph.get('h').record.media[1].versionId='other',
  duplicate:({value})=>value.lines[0]=value.lines[1],
  omitted:({value})=>value.lines.pop(),
  label:({value})=>value.lines[1].label='wrong',
  clipped:({value})=>value.panel.box[2]=40,
  substituted:({value})=>value.panel.backgroundSha256=hash('old'),
  tracing:({graph})=>graph.get('b').record.climb.drawings[0].points[0].x=.55,
  archived:({graph})=>graph.get('b').record.stage='ARCHIVED'
}))test('refuse '+reason,()=>{const f=fixture();alter(f);assert.throws(f.project)})

function gallery(ids){
  const {graph,p,value:panel}=fixture(ids),origins=new Map()
  function input(key){
    const sha256=hash(key)
    const assetId=sha256.slice(0,32).replace(/^(........)(....).(...).(...)(............)$/,'$1-$2-5$3-a$4-$5')
    return {assetId,sha256,crop:hash([key]),receipt:hash([key,1]),width:1600,height:1200,byteSize:100}
  }
  const lines=panel.lines.map(({climbId,revision,label})=>({climbId,revision,label,points:[{x:.6,y:.8},{x:.3,y:.2}]}))
  const frame={clean:input('higher'),original:input('ink'),page:1,verification:'Reviewed both views',lines}
  const {imageSha256,backgroundSha256,revisionId}=panel.panel
  const value={sheetId:'sheet',sectorRevision:4,imageSha256,backgroundSha256,revisionId,frames:[frame]}
  p.plan.subject='geography'
  graph.get('a').record.sources=[{guide:null,title:p.guide,sourceId:p.sourceId}]
  function project(){
    const assessment=hash('decision'),finding=hash([assessment,value])
    p.plan.actions=[{recordId:'h',revision:4,decision:'correct',finding}]
    p.edits=[{field:'guideGallery',value,assessment,finding}]
    return revise(graph,p,{editRecord:(state,{patch})=>({...state,record:{...state.record,...patch,revision:5}})},origins)
  }
  return {graph,value,frame,project,p,origins,input}
}

test('signed frame geometry and both assets reach the holder and each member together',()=>{
  const {graph,value,frame,project}=gallery(),changes=project()
  assert.deepEqual([...changes.keys()],['h'])
  const records=new Map([...graph,...changes].map(([id,s])=>[id,s.record]))
  const layer=id=>media.guideLayers(records.get(id),media.mediaForRecord(records.get(id),records),records,[value])[0]
  for(const id of ['h','a','b'])assert.deepEqual(layer(id).frames,
    [{clean:frame.clean.sha256,original:frame.original.sha256,size:[1600,1200],lines:frame.lines}])
  records.get('b').revision++
  assert.equal(layer('a').frames,undefined)
  records.get('b').revision--
  records.get('h').media.pop()
  assert.equal(layer('h').frames,undefined)
})
for(const [reason,alter] of Object.entries({
  incomplete:x=>x.frame.lines.pop(),duplicate:x=>x.frame.lines.push(x.frame.lines[0]),
  stale:x=>x.value.sectorRevision++,source:x=>x.frame.page++,wrongAsset:x=>x.frame.clean.assetId=randomUUID(),
  outside:x=>x.frame.lines[0].points[0].x=2,changed:x=>x.graph.get('b').record.revision++,
  label:x=>x.frame.lines[0].label='99',held:x=>x.graph.get('a').reviewHold={}
}))test('reject invalid gallery '+reason,()=>{const x=gallery();alter(x);assert.throws(x.project)})

test('one exposure can retain an independently checked original for each line',()=>{
  const {graph,frame,value,project}=gallery()
  const other=gallery().frame.original
  other.sha256=hash('variant')
  other.assetId=other.sha256.slice(0,32).replace(/^(........)(....).(...).(...)(............)$/,'$1-$2-5$3-a$4-$5')
  other.crop=hash('variant input')
  other.receipt=hash('variant receipt')
  frame.lines[1].original=other
  const records=new Map([...graph,...project()].map(([id,s])=>[id,s.record]))
  const layer=id=>media.guideLayers(records.get(id),media.mediaForRecord(records.get(id),records),records,[value])[0]
  assert.equal(layer('h').frames.length,1)
  assert.equal(layer('b').frames[0].original,frame.original.sha256)
  assert.equal(layer('a').frames[0].original,other.sha256)
  assert.deepEqual(layer('h').frames[0].lines.map(l=>l.originalSha256),[frame.original.sha256,other.sha256])
  assert.ok(!JSON.stringify(layer('h')).includes(other.receipt))
  records.get('h').media.pop()
  assert.equal(layer('b').frames,undefined)
  frame.lines[1].original=frame.clean
  assert.throws(project)
})

test('three marked versions stay bound by member across reordering and readback',()=>{
  const {graph,frame,value,project,input}=gallery(['a','b','c'])
  const prior=structuredClone(graph)
  const ink=new Map([['a',input('first')],['b',frame.original],['c',input('third')]])
  for(const line of frame.lines)if(line.climbId!=='b')line.original=ink.get(line.climbId)
  const changes=project()
  assert.deepEqual(graph,prior)
  assert.deepEqual([...changes.keys()],['h'])
  const records=new Map([...graph,...changes].map(([id,s])=>[id,s.record]))
  const old=prior.get('h').record.media,current=records.get('h').media
  assert.deepEqual(current.slice(0,old.length),old)
  assert.deepEqual(new Set(current.slice(old.length).map(m=>m.sha256)),
    new Set([frame.clean,...ink.values()].map(m=>m.sha256)))
  for(const id of ['h',...ink.keys()]){
    const r=records.get(id)
    const layer=media.guideLayers(r,media.mediaForRecord(r,records),records,[value])[0]
    assert.equal(layer.frames.length,1)
    const [f]=layer.frames
    assert.equal(f.clean,frame.clean.sha256)
    assert.equal(f.original,(ink.get(id)??frame.original).sha256)
    assert.deepEqual(f.lines,frame.lines.map(({original,...l})=>({...l,originalSha256:ink.get(l.climbId).sha256})))
    for(const marked of ink.values())assert(!JSON.stringify(layer).includes(marked.receipt))
  }
  frame.lines.find(l=>l.climbId==='b').original=ink.get('a')
  assert.throws(project,/default original/)
})

function direct(){
  const f=gallery(),{graph,p,origins,value}=f
  const holder=graph.get('h').record
  graph.get('s').record.media=[]
  const [photo,render]=holder.media
  photo.imageView={id:'old',role:'ORIGINAL',originalSha256:photo.sha256}
  render.imageView={...photo.imageView,role:'PROCESSED',processing:'READY'}
  for(const id of ['a','b']){
    const {record,contributions}=graph.get(id)
    delete contributions[0].fields.climb.omissions
    origins.set(id,{document:record.media[0].preparation.sourceDocumentId,digest:p.original,delivery:hash(id)})
  }
  const v=inspectTopo(graph,p,'h',4,'legacy',null,media,origins)
  Object.assign(value,{sheetId:'legacy',imageSha256:render.sha256,revisionId:'legacy',backgroundSha256:photo.sha256,
    direct:{basis:v.basis,sourceBox:[.12,.15,.86,.75]}})
  return f
}
test('direct frame preserves unprepared publication and full source coordinates',()=>{
  const {graph,value,frame,project}=direct(),before=structuredClone(graph)
  const changes=project(),records=new Map([...graph,...changes].map(([id,s])=>[id,s.record]))
  assert.deepEqual(graph,before)
  assert.deepEqual(records.get('h').media.slice(0,2),before.get('h').record.media)
  media.publicationIndex(records,new Map([['old',hash('old')]]))
  const layer=id=>media.guideLayers(records.get(id),media.mediaForRecord(records.get(id),records),records,[value])[0]
  for(const id of ['h','a','b']){
    assert.equal(layer(id).direct,true)
    assert.deepEqual(layer(id).frames[0].lines,frame.lines)
  }
  records.get('b').revision++
  assert.equal(layer('a'),undefined)
})
for(const [reason,alter] of Object.entries({
  delivery:f=>f.origins.delete('a'),digest:f=>f.origins.get('b').digest=hash('other'),
  geometry:f=>f.graph.get('b').record.climb.drawings[0].points[0].x=.52,
  source:f=>f.graph.get('b').contributions[0].withdrawn=true,hold:f=>f.graph.get('s').pendingUpdate={},
  bounds:f=>f.value.direct.sourceBox[0]=1,dimensions:f=>f.frame.clean.height++,
  page:f=>f.frame.page++,label:f=>f.frame.lines[0].label='wrong',basis:f=>f.value.direct.basis=hash('other')
}))test('direct frame refuses '+reason,()=>{const f=direct();alter(f);assert.throws(f.project)})
test('completed sheet needs matching delivery witnesses when no omissions remain',()=>{
  const {graph,p}=fixture(),origins=new Map()
  for(const id of ['a','b']){
    const {record,contributions}=graph.get(id)
    delete contributions[0].fields.climb.omissions
    origins.set(id,{document:record.media[0].preparation.sourceDocumentId,digest:p.original,delivery:hash(id)})
  }
  const inspect=()=>inspectTopo(graph,p,'h',4,'legacy','sheet',media,origins)
  assert.deepEqual(inspect().deliveries,[hash('a'),hash('b')])
  origins.delete('b')
  assert.throws(inspect,/Missing current delivery/)
})

function inspection(){
  const {graph,p,value}=fixture(),origins=new Map(),inspectionId=randomUUID()
  const request={guide:p.guide,sourceId:p.sourceId,original:p.original,sectorId:'s',
    inspectTopo:{id:'h',revision:4,legacyId:'legacy',sheetId:'sheet',inspectionId}}
  const inspect=()=>diagnoseTopo(graph,request,media,origins)
  const strict=()=>inspectTopo(graph,p,'h',4,'legacy','sheet',media,origins)
  const claim=id=>graph.get(id).contributions[0].fields.climb
  const head=id=>({document:graph.get(id).record.media[0].preparation.sourceDocumentId,digest:p.original,delivery:hash(id)})
  return {graph,origins,inspect,strict,claim,head,request,value}
}

test('document diagnostics preserve the signed basis and associate witnesses with the exact members',()=>{
  const {origins,inspect,strict,claim,head,request,value}=inspection()
  const result=inspect()
  assert.equal(result.readOnly,true)
  assert.equal(result.inspectionId,request.inspectTopo.inspectionId)
  assert.equal(result.document.status,'OMISSION_WITNESS')
  assert.equal(result.evidence.basis,value.basis)
  for(const id of ['a','b']){delete claim(id).omissions;origins.set(id,head(id))}
  const {document,evidence}=inspect()
  assert.equal(document.status,'CURRENT_DELIVERIES')
  assert.deepEqual(document.members.map(m=>[m.climbId,m.omissions,m.head,m.delivery]),
    ['a','b'].map(id=>[id,0,'MATCH',hash(id)]))
  assert.deepEqual(evidence,strict())
  assert.notEqual(evidence.basis,value.basis)
})

for(const [reason,alter,status,headStatus] of [
  ['absent',()=>{},'MISSING','ABSENT'],
  ['unrelated',f=>f.origins.set('b',{...f.head('b'),document:randomUUID()}),'MISSING','OTHER_DOCUMENT'],
  ['incomplete',f=>f.origins.set('b',{...f.head('b'),delivery:null}),'MISSING','INCOMPLETE'],
  ['conflicting',f=>f.origins.set('b',{...f.head('b'),digest:hash('wrong')}),'CONFLICT','CONFLICT']
])test('no binding or foreign digest for '+reason+' head',()=>{
  const f=inspection()
  for(const id of ['a','b'])delete f.claim(id).omissions
  f.origins.set('a',f.head('a'))
  alter(f)
  const result=f.inspect()
  assert.equal(result.document.status,status)
  assert.equal(result.document.members[1].head,headStatus)
  assert(!('evidence' in result)&&!JSON.stringify(result).includes(hash('wrong')))
  assert.throws(f.strict)
})

test('an omission cannot mask a conflicting document digest in either direction',()=>{
  const f=inspection()
  f.origins.set('a',{...f.head('a'),digest:hash('wrong')})
  assert.equal(f.inspect().document.status,'CONFLICT')
  assert.throws(f.strict,/Conflicting/)
  f.origins.set('a',f.head('a'))
  f.claim('a').omissions[0].sourceSha256=hash('wrong')
  assert.equal(f.inspect().document.members[0].conflictingOmissions,1)
  assert.throws(f.strict,/Conflicting/)
})
test('inspection stays read-only and respects exact scope, drafts, holds and before revisions',()=>{
  for(const change of [f=>f.request.plan={},f=>f.request.inspectTopo.revision++,
    f=>f.graph.get('b').pendingCorrections={},f=>f.graph.get('h').reviewHold={},
    f=>f.request.sourceId=randomUUID(),f=>f.request.inspectTopo.sheetId=null]){
    const f=inspection()
    change(f)
    assert.throws(f.inspect)
  }
})

test('signed exposure does not promote an unattested native image to a camera upload',()=>{
  const {graph,value,frame,project}=direct()
  const records=new Map([...graph,...project()].map(([id,s])=>[id,s.record]))
  const layer=(id,d=value)=>{
    const r=records.get(id),visible=media.mediaForRecord(r,records)
    assert(!visible.some(m=>m.id==='legacy'))
    return media.guideLayers(r,visible,records,[d])[0]
  }
  for(const id of ['h','a','b']){
    assert.deepEqual(layer(id).frames[0].lines,frame.lines)
    assert.equal(layer(id).selection.sheetId,'legacy')
    assert.equal(layer(id).selection.basis,value.direct.basis)
    assert.equal(layer(id,{...value,direct:undefined}),undefined)
  }
  const b=records.get('b')
  b.revision+=2
  assert.equal(layer('h'),undefined)
  const continued=[{id:'b',pinned:b.revision-2,head:b.revision}]
  assert.deepEqual(layer('a',{...value,continued}).selection.members.find(m=>m.id==='b'),continued[0])
  b.printedLabel='changed'
  assert.equal(layer('h',{...value,continued}),undefined)
  b.printedLabel='6'
  b.revision++
  assert.equal(layer('h',{...value,continued}),undefined)
  b.revision-=3
  records.get('h').media[0].status='ARCHIVED'
  assert.equal(layer('h'),undefined)
})
