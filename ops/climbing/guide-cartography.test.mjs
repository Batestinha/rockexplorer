import {independentPackets} from './guide-independent-access.mjs'
import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as core from '../../dist/climbing/record-state.js'
import {assertClimbingGraph} from '../../dist/climbing/model.js'
import {assertImportedBoundaries} from '../../dist/climbing/imported-boundaries.js'
import {projectTree,mapDocumentSQL,mapDocument,packet,revise,checkTrace,inspectSpatialSQL,spatialSQL,retiredPositionSQL,retainedRockSQL} from './guide-revision.mjs'
import {sectorOutlines} from '../../services/climbing-api/dist/sector-outlines.js'
import {planApproachTerminals,rockTargetOutline} from '../../services/climbing-api/dist/approach-terminals.js'
import {planApproachDerivations} from '../../services/climbing-api/dist/approach-derivations.js'
import {ClimbingExplorerIndex,setRecordViewLocation} from '../../dist/climbing/explorer.js'
import {projectAccess} from '../../dist/climbing/access-projection.js'

const sha=x=>createHash('sha256').update(x).digest('hex')
const digest=x=>sha(core.canonicalValue(x))
const importer=sha(read(new URL('./guide-revision.mjs',import.meta.url)))
const [sourceId,region,area,sectorId,rock,other,lot,edge,walk]=Array.from({length:9},()=>uid())
const point={type:'Point',coordinates:[10,20]}
const empty={precision:'UNKNOWN',point:null,footprint:null,horizontalUncertaintyMetres:null,evidenceIds:[]}
function state(id,kind,parentId,name){
  const record={id,kind,parentId,name,revision:1,stage:'SCOUTED',visibility:'PUBLIC',generated:false,
    description:'',spatial:empty,sources:[],characteristics:[],media:[],establishment:[],grade:null,
    sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null}
  const {id:key,revision,...fields}=record
  const s=core.RecordStateSchema.parse({record,createdByHuman:false,contributions:[{key,revision,fields,withdrawn:false,claimIds:[]}],corrections:{}})
  return [id,{...s,record:{...core.resolveRecordState(s),revision:1}}]
}
const graph=new Map([state(region,'REGION',null,'Serra da Estrela'),state(area,'AREA',region,'Azóia'),
  state(sectorId,'SECTOR',area,'Pico'),state(other,'SECTOR',area,'Vietcong'),state(rock,'BOULDER',sectorId,'X')])
function make(subject,rows,anchor=sectorId,namespace=sourceId){
  const edits=rows.map(([id,value])=>{
    const assessment=sha(id)
    return {field:subject,assessment,value,finding:digest([assessment,value])}
  })
  const actions=rows.map(([recordId,,revision=1],i)=>({recordId,revision,decision:revision?'correct':'enrich',finding:edits[i].finding}))
  const plan={subject,sectorId:anchor,actions,comparison:sha('comparison'),job:sha('job')}
  if(subject==='placeTree')plan.context={revision:1,seal:null}
  return packet(Buffer.from(JSON.stringify({contract:'rockingest.guide-revision.v1',request:uid(),scope:uid(),operation:'AMEND',
    original:sha('guide'),guide:'Example',sourceId:namespace,importer,plan,edits,review:digest(plan)})))
}
const base={sectorRevision:1,basis:'inferred',precision:'APPROXIMATE',horizontalUncertaintyMetres:22}
const pos={...base,point,footprint:null}
const unknown={...base,basis:'unknown',precision:'UNKNOWN',horizontalUncertaintyMetres:null,point:null,footprint:null}
const footprint={type:'MultiPolygon',coordinates:[[[[9,19],[11,19],[11,21],[9,19]]],[[[1,1],[2,1],[2,2],[1,1]]]]}
const amend=rows=>make('cartography',rows)
const isolated=uid()
const self=(value,revision=1,id=isolated,parent={id:region,revision:1})=>{
  const {sectorRevision,...geometry}=value
  return make('cartography',[[id,{...geometry,kind:parent?'AREA':'REGION',anchor:'SELF',parent},revision]],id)
}
test('a direct scope binds one container without a live child branch and its exact parent',()=>{
  const entry=state(isolated,'AREA',region,'Island')
  const g=new Map([...graph,entry])
  assert.deepEqual([...revise(g,self(pos),core).keys()],[isolated])
  assert.deepEqual([...revise(new Map([[region,g.get(region)]]),self(unknown,1,region,null),core).keys()],[region])
  assert.throws(()=>revise(g,self(pos,1,area),core),/active child/)
  assert.throws(()=>revise(g,self(pos,1,isolated,{id:region,revision:2}),core))
  assert.throws(()=>revise(g,self(pos,2),core),/Stale/)
  const v=self(pos).edits[0].value
  assert.throws(()=>revise(g,make('cartography',[[area,v]],isolated),core))
  assert.throws(()=>revise(g,make('cartography',[[isolated,v],[area,v]],isolated),core))
  assert.throws(()=>revise(g,make('cartography',[[isolated,v]],sectorId),core))
  assert.throws(()=>revise(g,make('cartography',[[isolated,{...pos,kind:'AREA'}]],isolated),core))
  for(const delta of [{pendingCorrections:{}},{corrections:{spatial:empty}},{reviewHold:{}},{pendingUpdate:{}}])
    assert.throws(()=>revise(new Map(g).set(isolated,{...entry[1],...delta}),self(pos),core))
  assert.throws(()=>revise(new Map(g).set(region,{...g.get(region),reviewHold:{}}),self(pos),core))
  assert.throws(()=>revise(g,self({...pos,precision:'PRECISE',horizontalUncertaintyMetres:null}),core))
})

test('a region without positioned children, disjoint sector, point-only area, rock and deliberate absence retain the exact decision',async()=>{
  const changes=revise(graph,amend([[region,{...pos,kind:'REGION'}],[area,{...pos,kind:'AREA'}],
    [sectorId,{...pos,kind:'SECTOR',footprint}],[rock,{...pos,kind:'BOULDER'}]]),core)
  const records=[...changes.values()].map(s=>s.record)
  assertImportedBoundaries(records)
  assertClimbingGraph([...new Map([...graph,...changes]).values()].map(s=>s.record))
  const db={query:async()=>({rows:[{key:'test',sequence:'1',id:sectorId,point,footprint:null}]})}
  assert.deepEqual(await sectorOutlines(db,records,['PUBLIC']),records)
  const next=revise(graph,amend([[sectorId,{...unknown,kind:'SECTOR'}]]),core).get(sectorId).record
  assert.deepEqual(await sectorOutlines(db,[next],['PUBLIC']),[next])
})
test('unrelated identities and names have the same authority and an adjacent sector needs its own anchor',()=>{
  for(const name of ['Pico','Vietcong','Casal Pianos','Farol da Guia','Outão','未命名']){
    const g=new Map(graph).set(...state(sectorId,'SECTOR',area,name))
    const result=revise(g,amend([[sectorId,{...pos,kind:'SECTOR'}]]),core)
    assert.deepEqual(result.get(sectorId).record.spatial.point,point)
  }
  assert.throws(()=>revise(graph,amend([[other,{...pos,kind:'SECTOR'}]]),core),/branch/)
})
test('stale, held, tampered, overbroad and human edits cannot pass',()=>{
  const v={...pos,kind:'AREA'},p=amend([[area,v]])
  assert.throws(()=>revise(graph,amend([[area,v,2]]),core),/Stale/)
  assert.throws(()=>revise(graph,amend([[area,{...v,stage:'ARCHIVED'}]]),core))
  for(const patch of [{reviewHold:{}},{corrections:{spatial:empty}},{confirmations:[{field:'spatial'}]}])
    assert.throws(()=>revise(new Map(graph).set(area,{...graph.get(area),...patch}),p,core))
  p.edits[0].value.point=null
  assert.throws(()=>revise(graph,p,core),/finding/)
})
const proofSha256=sha('proof'),graphSha256=sha('graph'),line={type:'LineString',coordinates:[[10,20],[10,21],[10,22]]}
const row={proof_sha256:proofSha256,source_id:sourceId,coverage:'INSIDE',graph_sha256:graphSha256,request:{trace:line.coordinates},trace:{status:'NO_MATCH'}}
const histories=new Map([[proofSha256,row]])
const common={...base,stage:'SCOUTED',name:'Walk',description:'Inferred from map. Unverified.'}
const path={...common,kind:'PATH_SEGMENT',line,proofSha256,graphSha256}
const parking={...common,kind:'PARKING',point}
const route={...common,kind:'APPROACH',parking:{id:lot,revision:0},segments:[{id:edge,revision:0}]}
const network=(p=parking,s=path,w=route)=>make('walkingNetwork',[[walk,w,0],[edge,s,0],[lot,p,0]])
function areaEvidence({sectorRevision,...v},id=area,regionRevision=1){
  return {...v,anchor:'AREA',areaRevision:1,witness:{id,revision:1},region:{id:region,revision:regionRevision},association:'UNLINKED'}
}
function citeWeb(holder,exact=false){
  const url='https://www.example.org/archive/a',subjectId=uid()
  const citationUrl=exact?url:'https://example.org/'
  const ref={kind:'web',sourceId,subjectId,url:citationUrl,title:'Example',guide:null,edition:null}
  const c=holder.contributions[0]
  c.key='rocksuite:'+sourceId+':'+holder.record.id
  c.fields.sources=[ref,{...ref,subjectId:uid()}]
  c.claimIds=[uid()]
  holder.record={...core.resolveRecordState(holder),revision:1}
  return {id:holder.record.id,revision:1,webCapture:{document:sha('guide'),url,citationUrl,subjectId,
    binding:exact?'EXACT_PAGE':'REVIEWED_ROOT',excerpts:[{path:['prose',0],sha256:sha('Excerpt')}]}}
}
test('checked publisher-root subject and exact page survive AREA browse, map and offline export without a journey',()=>{
  for(const holder of [area,sectorId]){
    const g=structuredClone(graph),witness=citeWeb(g.get(holder),holder===area)
    const proof=new Map([...histories,['arrivalInUse',false]])
    const p=make('walkingNetwork',[[edge,{...areaEvidence(path),witness},0]],area)
    const before=structuredClone(g),changes=revise(g,p,core,proof)
    assert.deepEqual(g,before)
    assert.deepEqual([...changes.keys()],[edge])
    const r=changes.get(edge).record,all=new Map([...g,...changes]),index=viewer(all)
    assert.deepEqual(r.sources,[{...g.get(holder).record.sources.find(s=>s.subjectId===witness.webCapture.subjectId),
      url:witness.webCapture.url}])
    assert.deepEqual([r.parentId,r.sectorId,r.parkingId,r.sectorIds,r.segmentIds],[area,null,null,[],[]])
    assert(r.spatial.evidenceIds.includes('webWitness:'+holder))
    assert(!r.spatial.evidenceIds.some(id=>/^(access|direction|scope|sector|start|end):/.test(id)))
    for(const item of [index.item(edge),index.page({bounds:'9.9,20.9,10.1,21.1',mode:'FLAT'}).items.find(x=>x.id===edge),
        index.snapshot({within:area}).items.find(x=>x.id===edge),index.exportPage({within:area}).items.find(x=>x.id===edge)]){
      assert.deepEqual(item.geometry,line)
      assert.equal(item.details.arrivalEvidence,true)
      assert.equal(item.details.journey,undefined)
      assert.equal(item.details.accessPlaces,undefined)
    }
    assert(!index.snapshot({within:sectorId}).items.some(x=>x.id===edge))
    assert(!index.item(sectorId).view.access.length)
    const correction=make('walkingNetwork',[[edge,{...areaEvidence(path),witness,description:'Revised extent'}]],area)
    assert.equal(revise(all,correction,core,proof).get(edge).record.revision,2)
    const drift=structuredClone(all)
    drift.get(edge).contributions[0].claimIds[1]=sha('other page')
    assert.throws(()=>revise(drift,correction,core,proof),/original web walking witness/)
    const switched=structuredClone(witness)
    switched.webCapture.subjectId=g.get(holder).record.sources.find(s=>s.subjectId!==witness.webCapture.subjectId).subjectId
    assert.throws(()=>revise(all,make('walkingNetwork',[[edge,{...areaEvidence(path),witness:switched}]],area),core,proof),
      /original web walking witness/)
  }
})
test('web walks reject stale, substituted, ambiguous and missing evidence before changing any line',()=>{
  const g=structuredClone(graph),witness=citeWeb(g.get(sectorId)),c=witness.webCapture
  const proof=new Map([...histories,['arrivalInUse',false]])
  const packet=(patch={})=>make('walkingNetwork',[[edge,{...areaEvidence(path),witness,...patch},0]],area)
  assert.throws(()=>revise(g,packet({witness:{...witness,chapter:{}}}),core,proof),/either a chapter/)
  assert.throws(()=>revise(g,packet({descriptionRole:'GEOMETRY_CONTEXT'}),core,proof),/descriptionRole/)
  const mixed=make('walkingNetwork',[[edge,{...areaEvidence(path),witness},0],
    [uid(),{...areaEvidence(path),witness:{...witness,webCapture:{...c,subjectId:uid()}}},0]],area)
  assert.throws(()=>revise(g,mixed,core,proof),/one web witness/)
  for(const bad of [{revision:2},{id:area},{id:region},{webCapture:undefined},{webCapture:null}])
    assert.throws(()=>revise(g,packet({witness:{...witness,...bad}}),core,proof))
  for(const patch of [{subjectId:uid()},{subjectId:undefined},{excerpts:[]},{document:sha('other')},
      {citationUrl:c.url},{binding:'EXACT_PAGE'},{url:'https://elsewhere.example/archive/a'}])
    assert.throws(()=>revise(g,packet({witness:{...witness,webCapture:{...c,...patch}}}),core,proof))
  const exact=structuredClone(g),page=citeWeb(exact.get(sectorId),true)
  page.webCapture.url+='-sibling'
  page.webCapture.binding='REVIEWED_ROOT'
  assert.throws(()=>revise(exact,packet({witness:page}),core,proof),/cannot replace/)
  for(const patch of [{region:{id:region,revision:2}},{areaRevision:2},{kind:'PARKING'},{status:'OPEN'},
      {association:'LINK'},{previousAnchor:{id:sectorId,revision:1}},{destinations:[]},{journey:{}},
      {line:{...line,coordinates:line.coordinates.slice(1)}},{graphSha256:sha('stale')}])
    assert.throws(()=>revise(g,packet(patch),core,proof))
  for(const mutate of [s=>s.reviewHold={},s=>s.pendingCorrections={},s=>s.corrections.sources=[],
      s=>s.record.parentId=other,s=>s.record.sourceResolution={unresolved:['sources']},
      s=>s.record.sources.push({...s.record.sources.find(x=>x.subjectId===c.subjectId)}),
      s=>s.contributions.push(structuredClone(s.contributions[0])),s=>s.contributions[0].fields.sources=[],
      s=>s.contributions[0].key='rocksuite:'+uid()+':'+s.record.id,
      s=>s.contributions[0].assertedFields=['name'],s=>s.contributions[0].claimIds=[],
      s=>s.contributions[0].withdrawn=true,s=>s.contributions[0].markedReview=true,s=>s.contributions[0].unverified=true]){
    const copy=structuredClone(g)
    mutate(copy.get(sectorId))
    assert.throws(()=>revise(copy,packet(),core,proof))
  }
  const changed=packet()
  changed.edits[0].value.line.coordinates[0][0]+=0.01
  assert.throws(()=>revise(g,changed,core,proof),/finding/)
  assert.throws(()=>revise(g,packet(),core,new Map([['arrivalInUse',false]])),/trace proof/)
  assert.throws(()=>revise(g,packet(),core,histories),/dependency check/)
})
function reappraise(id,child,revision=1){
  return {...areaEvidence({kind:'PATH_SEGMENT'},id,revision),previousAnchor:{id:child,revision:1},
    previousRevision:1,line,proofSha256,graphSha256}
}
test('an earlier sector comparison can be reviewed intact only when unused',()=>{
  const g=structuredClone(graph)
  citeMap(g.get(area))
  const proof=new Map([...histories,['arrivalDocuments',[]],['arrivalInUse',false]])
  const original=revise(g,make('walkingNetwork',[[edge,{...path,status:'UNKNOWN',direction:'BOTH'},0]]),core,proof).get(edge)
  g.set(edge,original)
  const packet=(patch={})=>make('walkingNetwork',[[edge,{...reappraise(area,sectorId),...patch}]],area)
  const next=revise(g,packet(),core,proof).get(edge)
  assert.deepEqual(next.record.line,original.record.line)
  assert(next.record.spatial.evidenceIds.includes('direction:BOTH'))
  assert(!next.record.spatial.evidenceIds.includes('sector:'+sectorId))
  assert.equal(viewer(new Map(g).set(edge,next)).item(edge).details.arrivalEvidence,true)
  for(const bad of [{line:{...line,coordinates:line.coordinates.slice(1)}},{previousRevision:2},
      {previousAnchor:{id:other,revision:1}},{status:'OPEN'}])assert.throws(()=>revise(g,packet(bad),core,proof))
  proof.set('arrivalInUse',true)
  assert.throws(()=>revise(g,packet(),core,proof),/already referenced/)
})
function parkingLink(id,child,revision=1){
  return {...areaEvidence({kind:'PARKING'},id,revision),association:'LINK',previousRevision:1,sector:{id:child,revision:1}}
}
test('area arrival evidence has no inferred destination, route, permission or connection',()=>{
  const g=structuredClone(graph),w=citeMap(g.get(area))
  const proof=new Map([...histories,['arrivalDocuments',[]],['arrivalInUse',false]])
  const packet=(p={},s={})=>make('walkingNetwork',[[lot,{...areaEvidence(parking),...p},0],[edge,{...areaEvidence(path),...s},0]],area)
  const changes=revise(g,packet(),core,proof),all=new Map([...g,...changes]),index=viewer(all)
  assert.deepEqual([...changes.keys()],[lot,edge])
  for(const [id,{record:r}] of changes){
    assert.equal(r.parentId,area)
    assert.deepEqual([r.sectorId,r.sectorIds,r.parkingId,r.segmentIds],[null,[],null,[]])
    assert(!r.spatial.evidenceIds.some(k=>/^(access|direction|sector):/.test(k)))
    for(const item of [index.item(id),index.page({within:area,mode:'FLAT'}).items.find(x=>x.id===id),
        index.page({parent:area,outline:true}).items.find(x=>x.id===id),index.snapshot({within:area}).items.find(x=>x.id===id),
        index.exportPage({within:area}).items.find(x=>x.id===id)]){
      assert.deepEqual(item.geometry,id===lot?point:line)
      assert.equal(item.details.arrivalEvidence,true)
      assert.equal(item.details.accessPlaces,undefined)
    }
    assert(!index.snapshot({within:sectorId}).items.some(x=>x.id===id))
  }
  assert(!index.item(sectorId).view.access.length)
  assert(index.page({bounds:'9.9,20.9,10.1,21.1',mode:'FLAT'}).items.some(x=>x.id===edge))
  for(const bad of [{status:'OPEN'},{direction:'BOTH'},{areaRevision:2},{region:{id:region,revision:2}},
      {kind:'APPROACH'},{sectorRevision:1},{association:'UNKNOWN'},{witness:{id:other,revision:1}},
      {segments:[]},{destinations:[]},{sectorIds:[sectorId]}])assert.throws(()=>revise(g,packet(bad),core,proof))
  assert.throws(()=>revise(g,packet({},{line:{...line,coordinates:line.coordinates.slice(1)}}),core,proof),/another line/)
  assert.throws(()=>revise(g,packet(),core,histories),/document history/)
  assert.throws(()=>revise(g,packet(),core,new Map([...proof,['arrivalDocuments',[{active:false,digest:sha('guide')}]]])),/retired/)
  for(const patch of [{reviewHold:{}},{pendingCorrections:{}},{corrections:{sources:[]}}])
    assert.throws(()=>revise(new Map(g).set(area,{...w,...patch}),packet(),core,proof))
  const link=make('walkingNetwork',[[lot,parkingLink(area,sectorId)]],area)
  const linked=revise(all,link,core,proof).get(lot)
  assert.deepEqual(linked.record,{...changes.get(lot).record,revision:2,sectorIds:[sectorId]})
  assert.throws(()=>revise(new Map(all).set(lot,{...changes.get(lot),corrections:{sectorIds:[]}}),link,core,proof),/correction/)
  assert.throws(()=>revise(new Map(all).set(sectorId,{...g.get(sectorId),reviewHold:{}}),link,core,proof),/hold/)
  const approach={...fragment,parking:{id:lot,revision:2},segments:[{id:edge,revision:1,shared:true}]}
  const walks=make('walkingNetwork',[[walk,approach,0]])
  assert.throws(()=>revise(all,walks,core,proof))
  all.set(lot,linked)
  const joined=revise(all,walks,core,proof)
  assert.deepEqual(joined.get(walk).record.segmentIds,[edge])
  assert.equal(viewer(new Map([...all,...joined])).item(edge).details.arrivalEvidence,undefined)
})
function migratedSector(id){
  const before=structuredClone(graph.get(id))
  const legacy={...empty,precision:'APPROXIMATE',point:{type:'Point',coordinates:[3,4]},
    footprint:{type:'Polygon',coordinates:[[[2,3],[4,3],[4,5],[2,5],[2,3]]]}}
  const page={id:uid(),kind:'SOURCE_MAP',assetId:uid(),provider:'CATALOG',revision:1,problemIds:[],
    status:'READY',sha256:sha('original'),byteSize:128,mimeType:'image/jpeg',
    source:{sourceId,sourceDocumentId:uid(),mapId:uid(),role:'PAGE',page:4,crop:null,order:0}}
  before.corrections={spatial:legacy,media:[page]}
  before.record={...core.resolveRecordState(before),revision:9}
  assert.deepEqual(before.record.media,[page])
  return before
}
test('one spatial packet preserves a legacy map and mixed membership across physical children',()=>{
  const legacy={membership:'AUTOMATIC',nameComponents:[]}
  const manual={membership:'EXPLICIT',nameComponents:[]}
  const g=structuredClone(graph)
  g.set(sectorId,migratedSector(sectorId))
  const ids=[rock,uid(),uid(),uid()]
  for(const [i,id] of ids.entries()){
    const [,child]=state(id,i===2?'CLIFF':'BOULDER',sectorId,'Fixture')
    if(i===1)child.corrections.grouping=manual
    if(i!==2)child.derivations={grouping:legacy}
    child.record={...core.resolveRecordState(child),revision:5+i}
    if(i===3)delete child.record.grouping
    g.set(id,child)
  }
  const audit=new Map([[sectorId,[{head:9,revision:3,field:'spatial',machine:true}]]])
  const plan=amend([sectorId,...ids].map(id=>{
    const {kind,revision}=g.get(id).record
    return [id,{...pos,kind,sectorRevision:9},revision]
  }))
  const before=structuredClone(g)
  const changes=revise(g,plan,core,audit)
  assert.deepEqual([...changes.keys()],[sectorId,...ids])
  for(const [id,next] of changes){
    const old=g.get(id)
    assert.deepEqual(next.record,{...old.record,
      revision:old.record.revision+1,spatial:next.record.spatial})
    assert.deepEqual(next.record.spatial.point,point)
    assert.equal(next.record.spatial.footprint,null)
    assert.deepEqual(next.contributions,old.contributions)
    assert.deepEqual(next.corrections,{...old.corrections,spatial:next.record.spatial})
  }
  assert.deepEqual(g,before)
  const id=ids[3]
  for(const [field,change] of [['grouping',{derivations:{grouping:manual}}],
    ['grouping',{corrections:{grouping:legacy}}],['description',{corrections:{description:'private fixture'}}]]){
    const bad=new Map(g).set(id,{...g.get(id),...change})
    assert.throws(()=>revise(bad,plan,core,audit),e=>e.message===
      'Unexpected change outside spatial amendment for '+id+' r8: '+field)
  }
  const altered={...core,resolveRecordState:s=>({...core.resolveRecordState(s),
    ...(s.record.id===id?{grouping:s.corrections.spatial?legacy:manual}:{})})}
  assert.throws(()=>revise(g,plan,altered,audit),/r8: grouping/)
  assert.throws(()=>revise(new Map(g).set(id,{...g.get(id),pendingUpdate:{}}),plan,core,audit),/hold/)
})
test('a verified migrated sector can lose or replace its old border without moving a walk or changing original maps',async()=>{
  const before=migratedSector(sectorId),legacy=before.record.spatial
  const g=new Map([...graph,...revise(graph,network(),core,histories),[sectorId,before]])
  const original=structuredClone(g)
  const event={head:9,revision:3,field:'spatial',machine:true}
  const audit=(...events)=>new Map([[sectorId,events]])
  const plan=border=>amend([[sectorId,{...pos,kind:'SECTOR',sectorRevision:9,footprint:border},9]])
  for(const border of [null,footprint]){
    const p=plan(border)
    const changes=revise(g,p,core,audit(event))
    assert.deepEqual([...changes.keys()],[sectorId])
    const next=changes.get(sectorId)
    assert.deepEqual(next.record,{...before.record,revision:10,spatial:{...empty,point,footprint:border,
      precision:base.precision,horizontalUncertaintyMetres:base.horizontalUncertaintyMetres,
      evidenceIds:['rockingest:cartography:v1','basis:inferred',p.edits[0].assessment,p.original]}})
    assert.deepEqual(next.contributions,before.contributions)
    assert.deepEqual(next.corrections,{...before.corrections,spatial:next.record.spatial})
    const db={query:async()=>({rows:[{key:'old',sequence:'1',id:sectorId,point:legacy.point,footprint:legacy.footprint}]})}
    for(const editor of [false,true])assert.deepEqual(await sectorOutlines(db,[next.record],['PUBLIC'],editor),[next.record])
    const all=new Map([...g,...changes])
    assertClimbingGraph([...all.values()].map(s=>s.record))
    const borders=border?new Map([[sectorId,{footprint:border,sha256:digest(border)}]]):new Map()
    assert.equal((await planApproachTerminals(all,borders)).changed.size,0)
    assert.deepEqual(all.get(edge).record.line,line)
    assert.notDeepEqual(line.coordinates.at(-1),point.coordinates)
  }
  assert.deepEqual(g,original)
  for(const evidence of [audit(),audit({...event,head:8}),audit(event,{...event,revision:8,machine:false})])
    assert.throws(()=>revise(g,plan(null),core,evidence),/unresolved spatial correction/)
  for(const method of ['MANUAL','GPS','MERGIN']){
    const measured=structuredClone(g)
    measured.get(sectorId).record.spatial.measurement={method,observedAt:null}
    assert.throws(()=>revise(measured,plan(null),core,audit(event)),/measured geometry/)
  }
})

test('resident chooses a compared off-network walk, parking and actual end in one unordered transaction',async()=>{
  const changes=revise(graph,network(),core,histories)
  const all=new Map([...graph,...changes])
  assertClimbingGraph([...all.values()].map(s=>s.record))
  assert.deepEqual(changes.get(edge).record.line,line)
  assert.equal(changes.get(walk).record.parkingId,lot)
  const plan=await planApproachTerminals(all,new Map([[sectorId,{footprint,sha256:sha('border')}]]))
  assert.equal(plan.changed.size,0)
  assert.throws(()=>revise(all,network(),core,histories),/new walking identity/)
  assert.equal(revise(graph,make('walkingNetwork',[[edge,path,0]]),core,histories).size,1)
})
test('proof substitution, broken lines, missing legs and stale references fail',()=>{
  for(const bad of [{source_id:uid()},{graph_sha256:sha('stale')},{request:{trace:[]}},{coverage:'OUTSIDE'},{trace:null}])
    assert.throws(()=>checkTrace(path,sourceId,{...row,...bad}))
  assert.throws(()=>revise(graph,network(),core),/trace proof/)
  assert.throws(()=>revise(graph,network({...parking,point:{type:'Point',coordinates:[11,20]}}),core,histories),/Disconnected/)
  assert.throws(()=>revise(graph,network(parking,path,{...route,segments:[]}),core,histories))
  assert.throws(()=>revise(graph,network(parking,path,{...route,parking:{id:lot,revision:1}}),core,histories),/Stale/)
})

const open={basis:'field-verified',status:'OPEN'}
const journey={scope:'PARTIAL',start:'PARKING',end:'GAP',from:[10,20],to:[10,22]}
const fragment={...route,...open,journey}
const sharedPath={...path,...open,direction:'BOTH'}
function originalClimb(kind='PROBLEM',host=rock){
  const id=uid(),subjectId=uid(),previous={...empty,point:{type:'Point',coordinates:[11,21]},
    precision:'PRECISE',horizontalUncertaintyMetres:10,evidenceIds:[uid()]}
  const fields={...state(id,kind,host,'Leaf')[1].contributions[0].fields,
    sources:[{guide:'Example',sourceId,subjectId,kind:'file'}],spatial:previous,
    climb:{schemaVersion:1,sectorId,areaId:area,regionId:region,ownership:'ROCK',rockId:host,routeId:null,omissions:[],drawings:[]}}
  const entry={id,fields,revision:1,evidenceIds:previous.evidenceIds}
  const s=core.RecordStateSchema.parse({record:{...fields,id,revision:1},createdByHuman:false,corrections:{},
    contributions:[{key:'rocksuite:'+sourceId+':'+id,revision:1,fields,withdrawn:false,claimIds:entry.evidenceIds}]})
  s.record={...core.resolveRecordState(s),revision:1}
  const value={...unknown,kind,placement:'ROCK',rock:{id:host,revision:1},subjectId,previous}
  const proof={id,head:1,field:'placementSource',source:sourceId,delivery:sha('delivery'),document:exampleDocument(),digest:sha('guide'),entry}
  return {id,s,value,proof}
}
for(const kind of ['PROBLEM','ROUTE'])test(kind+' placement needs an exact sealed decision and retains the original and host',()=>{
  const {id,s,value,proof}=originalClimb(kind)
  const g=new Map([...graph,[id,s]]),history=new Map([[id,[proof]]])
  const apply=v=>revise(g,amend([[id,v]]),core,history).get(id)
  const next=apply(value)
  assert.equal(next.record.spatial.point,null)
  assert.equal(next.record.parentId,rock)
  assert.deepEqual(next.contributions,s.contributions)
  assert.deepEqual(apply({...value,...pos,placement:'INDEPENDENT'}).record.spatial.point,point)
  for(const delta of [{rock:{id:rock,revision:2}},{previous:empty},{subjectId:uid()},{placement:'AUTO'},
    {point},{placement:'INDEPENDENT'},{footprint},{sectorRevision:2}])
    assert.throws(()=>apply({...value,...delta}))
  for(const change of [
    (s,w,host)=>host.reviewHold=true,s=>s.pendingUpdate={},s=>s.createdByHuman=true,
    s=>s.confirmations=[{field:'spatial'}],s=>s.record.spatial.measurement={method:'MANUAL',observedAt:null},
    s=>s.corrections.spatial=s.record.spatial,(s,w)=>w.digest=sha('other'),(s,w)=>w.entry.revision++,
    s=>s.contributions[0].withdrawn=true
  ]){
    const copy=structuredClone(g),w=structuredClone(proof)
    change(copy.get(id),w,copy.get(rock))
    assert.throws(()=>revise(copy,amend([[id,value]]),core,new Map([[id,[w]]])))
  }
  assert.throws(()=>revise(g,amend([[id,value]]),core),/sealed placement/)
})
const compared=()=>new Map([...graph,...revise(graph,network({...parking,...open},sharedPath,fragment),core,histories)])
function viewer(g){
  setRecordViewLocation(true)
  return new ClimbingExplorerIndex([...g.values()].map(s=>({...s,updatedAt:'2026-01-01T00:00:00Z'})),new Map(),'1')
}
test('membership changes move only the camera and never become a boundary or navigation point',async()=>{
  const legacy={...empty,point,footprint,precision:'APPROXIMATE'}
  const manual={...legacy,point:null,measurement:{method:'MANUAL',observedAt:null}}
  const frozen={query:async()=>assert.fail('read historical dependency geometry')}
  for(const scope of [false,true,'pending']){
    const originals=[...graph.values()].map(({record})=>({...record,spatial:legacy}))
    const records=await sectorOutlines(frozen,originals,['PUBLIC'],scope)
    for(const r of records){
      assert.deepEqual(r.spatial,r.kind==='BOULDER'?legacy:empty)
      assert.deepEqual(originals.find(o=>o.id===r.id).spatial,legacy)
    }
    for(const spatial of [manual,{...manual,point},{...empty,evidenceIds:['rockingest:cartography:v1']}]){
      const exact=originals.map(r=>({...r,spatial}))
      assert.deepEqual(await sectorOutlines(frozen,exact,['PUBLIC'],scope),exact)
    }
  }
  for(const x of [10,11]){
    const g=structuredClone(graph)
    g.get(rock).record.spatial={...empty,precision:'APPROXIMATE',point:{type:'Point',coordinates:[x,20]}}
    const index=viewer(g)
    const saved=index.snapshot({within:region}).items
    for(const id of [region,area,sectorId]){
      const current=index.item(id)
      assert.deepEqual(current.details.openingBounds,[[x,20],[x,20]])
      for(const row of [current,saved.find(r=>r.id===id)]){
        assert.equal(row.geometry,null)
        assert.equal(row.extent,null)
        assert.equal(row.view.record.spatial.point,null)
      }
    }
    assert.equal(index.item(other).details.openingBounds,undefined)
    assert(index.page({mode:'TREE'}).items.some(r=>r.id===region))
  }
})

test('signed arrival scope survives independent rendering, closures and offline selection',async()=>{
  const all=compared(),index=viewer(all),result=index.item(walk)
  assert.deepEqual(result.geometry,line)
  assert.equal(result.details.journey.scope,'PARTIAL')
  assert.equal(result.details.preferred,false)
  assert.deepEqual(result.view.walks[walk].legs.map(l=>l.instruction),['UNVERIFIED'])
  assert.equal(index.item(edge).view.located,true)
  assert(index.page({kind:'PATH_SEGMENT',q:'Walk'}).items.some(v=>v.id===edge))
  const saved=index.snapshot({within:sectorId}).items
  for(const id of [walk,lot,edge])assert.deepEqual(saved.find(s=>s.id===id).geometry,index.item(id).geometry)
  assert.equal((await planApproachDerivations(all,undefined)).changed.size,0)
  const old=all.get(walk).record
  old.approachPreference={preferred:true,basis:'SINGLE_CANDIDATE',revision:1,tier:null}
  old.approachMetrics={safetyStars:2}
  const projected=viewer(all).item(walk)
  assert.equal(projected.view.record.approachMetrics,undefined)
  assert.equal(projected.view.record.approachPreference,undefined)
  assert.equal(old.approachMetrics.safetyStars,2)
  assert(!projected.details.characteristics.some(x=>x.key==='APPROACH_SAFETY'))
})
function enrichedWalk(state){
  const approachMetrics={schemaVersion:1,distanceMetres:125,
    elevation:{status:'PARTIAL',ascentMetres:5,descentMetres:0,sampledFraction:0.6},
    steepnessStars:null,safetyStars:2,toblerSeconds:null,
    exposure:{rating:'MODERATE',highMetres:0,moderateMetres:35,sampledFraction:0.6},
    basis:{method:'APPROACH_DERIVATIONS_V1',demSourceId:null,demSha256:null,slopeMethod:null,walkSha256:sha('old')}}
  const derivations={approachMetrics,approachPreference:{preferred:true,tier:null,basis:'SINGLE_CANDIDATE',revision:1}}
  return core.RecordStateSchema.parse({...state,record:{...state.record,...derivations,revision:2},derivations})
}
test('a legacy recommendation cannot transfer to another candidate or make a gap navigable',async()=>{
  const second=uid(),alt=uid(),proof=sha('next')
  const coords=[[10,22],[10,23]]
  const audit=new Map([...histories,[proof,{...row,proof_sha256:proof,request:{trace:coords}}]])
  const legs=[edge,second].map(id=>({id,revision:0}))
  const initial=make('walkingNetwork',[[edge,path,0],
    [second,{...path,proofSha256:proof,line:{...line,coordinates:coords}},0],
    [walk,{...route,parking:null,segments:legs},0]])
  const g=new Map([...graph,...revise(graph,initial,core,audit)])
  g.set(walk,enrichedWalk(g.get(walk)))
  const before=structuredClone(g)
  const value={...route,status:'UNKNOWN',parking:null,segments:legs.map(({id})=>({id,revision:1})),
    journey:{...journey,start:'TRAILHEAD',to:coords[1]}}
  const correct=v=>revise(g,make('walkingNetwork',[[walk,v,2]]),core,audit)
  assert.throws(()=>correct({...value,journey:{...value.journey,to:coords[0]}}),/end/i)
  assert.throws(()=>correct({...value,segments:legs}),/Stale/)
  for(const scope of ['PARTIAL','UNKNOWN']){
    const changed=correct({...value,journey:{...value.journey,scope}})
    assert.deepEqual([...changed.keys()],[walk])
    const next=changed.get(walk)
    assert.deepEqual(next.contributions,g.get(walk).contributions)
    assert.equal(next.record.revision,3)
    for(const k of ['approachMetrics','approachPreference']){
      assert.equal(next.record[k],undefined)
      assert.equal(next.derivations[k],undefined)
    }
    const partial=new Map([...g,...changed])
    const newCandidate=make('walkingNetwork',[[alt,{...value,segments:value.segments.slice(0,1),
      journey:{...value.journey,scope:'COMPLETE',end:'DESTINATION',to:coords[0]}},0]])
    const choices=new Map([...partial,...revise(partial,newCandidate,core,audit)])
    for(const records of [g,choices]){
      assert.equal((await planApproachDerivations(records,undefined)).changed.size,0)
      const index=viewer(records),saved=index.snapshot({within:sectorId}).items
      for(const id of records.has(alt)?[walk,alt]:[walk]){
        for(const entry of [index.item(id),saved.find(s=>s.id===id)]){
          assert.equal(entry.details.journey.scope,id===alt?'COMPLETE':records===g?'UNKNOWN':scope)
          assert.equal(entry.details.journey.navigation,false)
          assert.equal(entry.details.preferred,false)
          assert.equal(entry.view.record.approachMetrics,undefined)
          assert.equal(entry.view.record.approachPreference,undefined)
          assert(entry.view.walks[id].legs.every(l=>l.instruction==='UNVERIFIED'))
          assert.deepEqual(entry.geometry.coordinates,id===alt?line.coordinates:[...line.coordinates,coords[1]])
        }
      }
    }
  }
  assert.deepEqual(g,before)
})
test('shared reverse traversal is explicit and never reverses the underlying source',()=>{
  const all=compared(),alt=uid()
  const back={...fragment,parking:null,segments:[{id:edge,revision:1,reverse:true,shared:true}],
    journey:{scope:'COMPLETE',start:'TRAILHEAD',end:'DESTINATION',from:journey.to,to:journey.from}}
  const add=(g,v)=>revise(g,make('walkingNetwork',[[alt,v,0]],other),core,histories)
  const ready=new Map([...all,...add(all,back)])
  assertClimbingGraph([...ready.values()].map(s=>s.record))
  const item=viewer(ready).item(alt)
  assert.equal(item.details.journey.navigation,true)
  assert.deepEqual(item.geometry.coordinates,line.coordinates.slice().reverse())
  assert.deepEqual(ready.get(edge).record.line,line)
  assert.equal(viewer(ready).item(walk).details.journey.navigation,false)
  assert.doesNotThrow(()=>projectAccess([...ready.values()].map(s=>s.record)))
  for(const mutate of [v=>delete v.segments[0].shared,v=>v.segments[0].revision++,v=>v.journey.to=[10,20.1],
    v=>v.journey.end='GAP',v=>delete v.segments[0].reverse]){
    const copy=structuredClone(back);mutate(copy);assert.throws(()=>add(all,copy))
  }
  const oneWay=structuredClone(all)
  oneWay.get(edge).record.spatial.evidenceIds=oneWay.get(edge).record.spatial.evidenceIds.filter(k=>k!=='direction:BOTH')
  assert.throws(()=>add(oneWay,back),/bidirectional/)
  for(const id of [sectorId,other,area,edge]){
    const blocked=structuredClone(ready)
    blocked.get(id).record.information={schemaVersion:1,accessRules:[{id:'restriction',sourceId,evidenceIds:[sha(id)],text:'Fixture',kind:'CLOSURE'}]}
    const closed=viewer(blocked).item(alt)
    assert.equal(closed.details.journey.navigation,false)
    assert.equal(closed.view.walks[alt].legs[0].instruction,'UNVERIFIED')
  }
  all.get(edge).reviewHold=true
  assert.throws(()=>add(all,back),/hold/)
})
test('junction alternatives bind exact vertices without traversing or modifying the connected path',()=>{
  const all=compared(),before=structuredClone(all),proofs=new Map(histories)
  const branches=[0,1].map(vertex=>{
    const id=uid(),leg=uid(),from=[9,20+vertex],to=line.coordinates[vertex],trace=[from,to]
    const proof=sha(leg)
    proofs.set(proof,{...row,request:{trace},proof_sha256:proof})
    const path={...sharedPath,line:{...line,coordinates:trace},proofSha256:proof,status:'WITHHELD'}
    const startJunction={assessment:sha(id+' start')}
    const endJunction={assessment:sha(id+' end'),segment:{id:edge,revision:1,vertex}}
    const value={...fragment,parking:null,status:'WITHHELD',segments:[{id:leg,revision:0}],
      journey:{scope:'PARTIAL',start:'NETWORK_JUNCTION',end:'NETWORK_JUNCTION',from,to,startJunction,endJunction}}
    return {id,leg,path,value}
  })
  const publish=(rows,g=all,anchor=sectorId)=>revise(g,make('walkingNetwork',rows,anchor),core,proofs)
  const added=publish(branches.flatMap(({id,leg,path,value})=>[[id,value,0],[leg,path,0]]))
  assert.deepEqual(all,before)
  assert.equal(added.size,4)
  const ready=new Map([...all,...added]),index=viewer(ready),saved=index.snapshot({within:sectorId}).items
  assertClimbingGraph([...ready.values()].map(s=>s.record))
  assert.deepEqual(index.item(walk).geometry,line)
  for(const {id,leg,path,value} of branches){
    for(const entry of [index.item(id),saved.find(x=>x.id===id)]){
      const {journey:j}=entry.details
      assert.equal(j.navigation,false)
      assert.equal(j.blocked,true)
      assert.equal(j.start,'NETWORK_JUNCTION')
      assert.equal(j.end,'NETWORK_JUNCTION')
      assert.deepEqual(j.startJunction,value.journey.startJunction)
      assert.deepEqual(j.endJunction,{...value.journey.endJunction,segment:{
        ...value.journey.endJunction.segment,current:true,shared:false,name:all.get(edge).record.name}})
      assert.deepEqual(entry.geometry,path.line)
      assert.deepEqual(entry.view.record.segmentIds,[leg])
      assert.equal(entry.view.record.parkingId,null)
      assert(!entry.view.record.rockIds?.length)
      assert.deepEqual(entry.view.walks[id].legs.map(l=>l.instruction),['UNVERIFIED'])
    }
  }
  const {id,leg,value,path}=branches[1]
  const changed=structuredClone(ready)
  changed.get(edge).record.revision++
  const stale=viewer(changed).item(id)
  assert.equal(stale.details.journey.endJunction.segment.current,false)
  assert.equal(stale.details.journey.endJunction.segment.name,undefined)
  assert.deepEqual(stale.geometry,path.line)
  const alt=uid(),reverse={...value,segments:[{id:leg,revision:1,reverse:true,shared:true}],
    journey:{scope:'PARTIAL',start:'NETWORK_JUNCTION',end:'GAP',from:value.journey.to,to:value.journey.from,
      startJunction:{assessment:sha(alt),segment:{id:edge,revision:1,vertex:1,shared:true}}}}
  const sibling=new Map([...ready,...publish([[alt,reverse,0]],ready,other)])
  const item=viewer(sibling).item(alt)
  assert.equal(item.details.journey.startJunction.segment.current,true)
  assert.equal(item.details.journey.end,'GAP')
  assert.equal(item.details.journey.navigation,false)
  assert.deepEqual(item.geometry.coordinates,path.line.coordinates.slice().reverse())
  for(const mutate of [j=>delete j.startJunction,j=>j.endJunction.assessment='invalid',
    j=>j.endJunction.segment.vertex=0,j=>j.endJunction.segment.vertex=1.5,j=>j.endJunction.segment.vertex=3,
    j=>j.endJunction.segment.revision++,j=>j.endJunction.segment.shared=true,j=>j.endJunction.segment.id=leg,
    j=>j.endJunction.segment.id=rock,j=>j.end='DESTINATION',j=>j.start='GAP',j=>j.scope='COMPLETE',
    j=>j.to=[10,21.00000001],j=>j.startJunction.permission=true]){
    const copy=structuredClone(value);mutate(copy.journey)
    assert.throws(()=>publish([[id,copy,0],[leg,path,0]]))
  }
  for(const patch of [{parking:{id:lot,revision:1}},{destinations:[{id:rock,revision:1}]},
    {toward:[{id:rock,revision:1}]}])assert.throws(()=>publish([[id,{...value,...patch},0],[leg,path,0]]))
  const held=structuredClone(all)
  held.get(edge).reviewHold=true
  assert.throws(()=>publish([[id,value,0],[leg,path,0]],held),/hold/)
  const foreign=structuredClone(all)
  foreign.get(edge).record.spatial.evidenceIds=foreign.get(edge).record.spatial.evidenceIds.filter(k=>k!==sha('guide'))
  assert.throws(()=>publish([[id,value,0],[leg,path,0]],foreign),/Unresolved segment source/)
  // Even an OPEN, field-verified branch has no authority for onward directions.
  const opened=publish([[id,{...value,status:'OPEN'},0],[leg,{...path,status:'OPEN'},0]])
  const exposed=viewer(new Map([...all,...opened])).item(id)
  assert.equal(exposed.details.journey.blocked,false)
  assert.equal(exposed.details.journey.navigation,false)
  assert.deepEqual(exposed.view.walks[id].legs.map(l=>l.instruction),['UNVERIFIED'])
})
test('a pinned split serves a sibling partial walk without moving the original or recording arrival',()=>{
  const all=structuredClone(compared()),part=uid(),alt=uid(),target=uid(),another=uid()
  all.set(...state(target,'CLIFF',other,'A'))
  all.set(...state(another,'BOULDER',other,'B'))
  const proof=sha('prefix'),coords=line.coordinates.slice(0,2)
  const evidence=new Map(histories).set(proof,{...row,request:{trace:coords},proof_sha256:proof})
  const splitFrom={id:edge,revision:1,first:0,last:1}
  const leg={...sharedPath,line:{...line,coordinates:coords},proofSha256:proof,splitFrom}
  const split=(v,g=all)=>revise(g,make('walkingNetwork',[[part,v,0]]),core,evidence)
  const legacy=new Map([...graph,...revise(graph,network(),core,histories)])
  assert(split({...leg,status:'UNKNOWN',direction:'FORWARD'},legacy).has(part))
  assert.throws(()=>split({...path,splitFrom,line:leg.line,proofSha256:proof},legacy))
  const before=structuredClone(all),ready=new Map([...all,...split(leg)])
  assert.deepEqual(all,before)
  assert(ready.get(part).record.spatial.evidenceIds.includes('split:'+edge+':1:0:1'))
  const toward=[target,another].map(id=>({id,revision:1}))
  const via={...fragment,toward,parking:null,segments:[{id:part,revision:1,shared:true}],
    journey:{...journey,start:'TRAILHEAD',to:coords[1]}}
  const add=(v,g=ready)=>revise(g,make('walkingNetwork',[[alt,v,0]],other),core,evidence)
  const published=new Map([...ready,...add(via)])
  assertClimbingGraph([...published.values()].map(s=>s.record))
  const index=viewer(published),item=index.item(alt)
  assert.equal(item.details.journey.navigation,false)
  assert.deepEqual(item.geometry.coordinates,coords)
  assert.deepEqual(index.item(walk).geometry,line)
  assert(!item.view.record.rockIds?.length)
  for(const id of [target,another]){
    const tag='toward:'+id+':1'
    assert(item.view.record.spatial.evidenceIds.includes(tag))
    assert(index.item(id).view.access.some(r=>r.id===alt&&r.spatial.evidenceIds.includes(tag)))
    assert(index.snapshot({within:other}).items.find(x=>x.id===alt).view.record.spatial.evidenceIds.includes(tag))
  }
  for(const mutate of [v=>v.splitFrom.revision++,v=>v.splitFrom.last++,v=>v.splitFrom.first++,
    v=>v.line.coordinates.reverse(),v=>v.proofSha256=proofSha256,v=>v.splitFrom.last=1.5]){
    const copy=structuredClone(leg);mutate(copy);assert.throws(()=>split(copy))
  }
  for(const [a,b] of [['access:OPEN','access:CLOSED'],['direction:BOTH','direction:FORWARD']]){
    const blocked=structuredClone(all),e=blocked.get(edge).record.spatial
    e.evidenceIds=e.evidenceIds.map(t=>t===a?b:t)
    assert.throws(()=>split(leg,blocked),/Preserve split/)
  }
  for(const mutate of [v=>v.toward[0].revision++,v=>v.toward[0].id=rock,v=>v.toward.push(v.toward[0]),
    v=>v.destinations=toward,v=>v.journey.end='DESTINATION',v=>v.journey.to=journey.to,
    v=>v.journey.scope='COMPLETE',v=>delete v.segments[0].shared]){
    const copy=structuredClone(via);mutate(copy);assert.throws(()=>add(copy))
  }
  ready.get(target).reviewHold=true
  assert.throws(()=>add(via),/hold/)
  all.get(edge).reviewHold=true
  assert.throws(()=>split(leg),/hold/)
})
test('named arrivals preserve the junction, destination scope and other alternatives',()=>{
  const all=structuredClone(compared()),second=uid(),side=uid(),arrival=uid(),otherRock=uid()
  all.set(...state(otherRock,'CLIFF',sectorId,'Other'))
  const run=(start,revision=1,status='OPEN')=>{
    const proof=sha('second'),coords=[start,[10,23]]
    const evidence=new Map(histories).set(proof,{...row,request:{trace:coords},proof_sha256:proof})
    const leg={...sharedPath,status,direction:'FORWARD',proofSha256:proof,line:{...line,coordinates:coords}}
    const via={...fragment,parking:{id:lot,revision:1},segments:[{id:edge,revision:1},{id:second,revision:0}],
      destinations:[{id:rock,revision}],journey:{...journey,scope:'COMPLETE',end:'DESTINATION',to:coords[1]}}
    const alternate={...fragment,segments:[{id:second,revision:0}],parking:null,
      journey:{scope:'PARTIAL',start:'GAP',end:'DESTINATION',from:start,to:coords[1]}}
    const changes=revise(all,make('walkingNetwork',[[arrival,via,0],[second,leg,0],[side,alternate,0]]),core,evidence)
    return viewer(new Map([...all,...changes]))
  }
  const index=run([10,22])
  assert.equal(index.item(arrival).details.journey.navigation,true)
  assert.equal(index.item(side).details.journey.navigation,false)
  assert.deepEqual(index.item(arrival).view.record.rockIds,[rock])
  assert(index.item(rock).view.walks[arrival])
  assert(!index.item(otherRock).view.walks[arrival])
  assert.deepEqual(index.item(arrival).geometry.coordinates,[...line.coordinates,[10,23]])
  assert.throws(()=>run([10,22.001]),/Disconnected/)
  assert.throws(()=>run([10,22],2),/destination/)
  for(const status of ['UNKNOWN','CLOSED','WITHHELD']){
    const blocked=run([10,22],1,status)
    assert.equal(blocked.item(arrival).details.journey.navigation,false)
    assert.equal(blocked.item(rock).view.walks[arrival].legs[0].instruction,'UNVERIFIED')
  }
  all.get(rock).pendingCorrections={}
  assert.throws(()=>run([10,22]),/hold/)
})
test('changed endpoints, hidden shared dependants, human edits and stale references block',()=>{
  const g=compared()
  const reviseWalk=(v=fragment)=>revise(g,make('walkingNetwork',[[walk,{...v,parking:{id:lot,revision:1},segments:[{id:edge,revision:1}]}]]),core,histories)
  assert.equal(reviseWalk().get(walk).record.revision,2)
  assert.throws(()=>reviseWalk({...fragment,journey:{...journey,to:[10,21]}}),/endpoint/)
  assert.throws(()=>revise(g,make('walkingNetwork',[[edge,sharedPath]]),core,histories),/affected/)
  g.get(walk).corrections.segmentIds=[edge]
  assert.throws(()=>reviseWalk(),/Human or unresolved/)
})

// The signed test can commit. Give each run its own database and never
// accept connection-string options that override the host or database.
async function isolatedPublication(run,raw=process.env.CLIMBING_TEST_DATABASE_URL){
  const url=new URL(raw)
  assert(['postgres:','postgresql:'].includes(url.protocol)&&url.hostname==='127.0.0.1'&&
    url.pathname==='/climbing_test'&&!url.search&&!url.hash,'Isolated publication database required')
  const {default:pg}=await import('pg')
  const admin=new pg.Pool({connectionString:url.href})
  const name='cartography_'+uid().replaceAll('-','')
  try{
    await admin.query('CREATE DATABASE '+name)
    try{
      url.pathname='/'+name
      const db=new pg.Pool({connectionString:url.href})
      try{
        assert.equal((await db.query('SELECT current_database() db')).rows[0].db,name)
        await run(db,url)
      }finally{await db.end()}
    }finally{
      await admin.query('DROP DATABASE '+name)
      assert.equal((await admin.query('SELECT FROM pg_database WHERE datname=$1',[name])).rowCount,0)
    }
  }finally{await admin.end()}
}

test('fixture isolation rejects shared or redirected database targets before connecting',async()=>{
  for(const raw of ['postgres://owner/climbing_test','postgres://127.0.0.1/live',
    'postgres://127.0.0.1/climbing_test?host=owner','postgres://127.0.0.1/climbing_test?database=live'])
    await assert.rejects(isolatedPublication(assert.fail,raw),/Isolated publication/)
})

test('a failed run after a committed public fixture removes its database',
  {skip:!process.env.CLIMBING_TEST_DATABASE_URL},async()=>{
    const failure=new Error('synthetic interruption after commit')
    await assert.rejects(isolatedPublication(async db=>{
      await db.query(read(new URL('../../db/climbing/001_core.sql',import.meta.url),'utf8'))
      const [id,fixture]=state(uid(),'BOULDER',sectorId,'Isolated publication')
      await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,fixture])
      assert.equal((await db.query("SELECT state#>>'{record,visibility}' AS visibility FROM climbing.records WHERE id=$1",[id])).rows[0].visibility,'PUBLIC')
      throw failure
    }),error=>error===failure)
  })

test('the owner persists, reconciles and reads back the precise decision and walk without extra edits',
  {skip:!process.env.CLIMBING_TEST_DATABASE_URL},async()=>{
    const {ClimbingStore}=await import('../../services/climbing-api/dist/store.js')
    const {reconcileOutlines}=await import('../../services/climbing-api/dist/outline-reconciler.js')
    const {readdirSync}=await import('node:fs')
    await isolatedPublication(async(db,url)=>{
      const store=new ClimbingStore(db)
      await db.query('CREATE EXTENSION postgis')
      const dir=new URL('../../db/climbing/',import.meta.url)
      for(const file of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)).sort())
        await db.query(read(new URL(file,dir),'utf8'))
      await db.query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
      const migrated=migratedSector(other),snapshot=uid(),seal=digest(migrated)
      migrated.contributions[0].key='climbing_ingest:'+sourceId+':'+other
      for(const [id,s] of new Map(graph).set(other,migrated))
        await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[id,s.record.revision,s])
      await db.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
        VALUES($1,9,$2,'CREATE','migration:climbing-core',$3,$4)`,[other,migrated,snapshot,seal])
      const client=await db.connect()
      try{
        const protocol=read(new URL('./guide-cartography.md',import.meta.url),'utf8')
        const example=JSON.parse(protocol.split('### Correct an existing sector')[1].split('```json')[1].split('```')[0])
        const correction=make('cartography',[[other,example,migrated.record.revision]],other)
        await client.query('BEGIN')
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
        const before=await store.loadGraph(client)
        const audit=async()=>new Map([[other,(await client.query(spatialSQL,[[other]])).rows]])
        const missing=await audit()
        assert.throws(()=>revise(before,correction,core,missing),/unresolved spatial correction/)
        await client.query("INSERT INTO climbing.backfills(snapshot_id,snapshot_sha256,receipt) VALUES($1,$2,'{}')",[snapshot,seal])
        const origin=async()=> (await client.query(inspectSpatialSQL,[[other]])).rows[0].result
        const original=async(origin,key,type,data)=>{
          const payload={type,data}
          await client.query('INSERT INTO climbing.imported_records(record_id,origin,legacy_id,legacy_revision,payload_sha256,payload,snapshot_id) VALUES($1,$2,$3,1,$4,$5,$6)',
            [other,origin,key,digest(payload),payload,snapshot])
        }
        const blocked=async()=>{
          assert.equal((await origin()).historyCheck,'PROTECTED_OR_UNRESOLVED')
          const rows=await audit()
          assert.throws(()=>revise(before,correction,core,rows),/unresolved spatial correction/)
        }
        await blocked()
        const native={id:other,source_kind:'CATALOG',footprint_mode:'AUTOMATIC',created_by_service:'fixture'}
        const spatial=migrated.record.spatial
        const key='places:MEMBERS:'+sourceId+':'+other
        await original('rockdb',key,'places',{position:spatial.point,footprint:spatial.footprint,boulder_count:3})
        for(const flags of [{footprint_mode:'CURATED'},{last_human_editor_id:uid()},{created_by:uid()},
          {projection_actor_user_id:uid()},{last_human_edit_at:'later'}]){
          await client.query('SAVEPOINT protected')
          await original('rockdev','containers:'+other,'containers',{...native,...flags})
          await blocked()
          await client.query('ROLLBACK TO protected')
        }
        await original('rockdev','containers:'+other,'containers',native)
        const history=await origin()
        assert.equal(history.firstObserved,9)
        assert.equal(history.migration.verifiedProviderCopy,true)
        assert.equal(history.migration.memberDerived,true)
        assert.equal(history.events[0].origin,'MIGRATION')
        console.log('PASS provider geometry origin, unverified migration and legacy human guards')
        const changes=revise(before,correction,core,await audit())
        await store.persistGraph(client,{id:'service:rockingest',decisionId:uid()},correction.request,before,changes,new Map(),'EDIT',correction.request,true)
        assert.deepEqual([...changes.keys()],[other])
        await client.query('COMMIT')
        for(const p of [amend([[region,{...pos,kind:'REGION'}],[area,{...pos,kind:'AREA'}],
          [sectorId,{...pos,kind:'SECTOR',footprint}],[rock,{...pos,kind:'BOULDER'}]]),network()]){
          await client.query('BEGIN')
          const before=await store.loadGraph(client)
          if(p.plan.subject==='walkingNetwork')for(const e of p.edits){
            e.value.sectorRevision=before.get(sectorId).record.revision
            p.plan.actions.find(a=>a.finding===e.finding).finding=e.finding=digest([e.assessment,e.value])
          }
          const changes=revise(before,p,core,histories)
          const ids=[...changes.keys()]
          await store.persistGraph(client,{id:'service:rockingest',decisionId:uid()},p.request,before,changes,new Map(),'EDIT',p.request,true)
          assert.deepEqual([...changes.keys()],ids)
          await client.query('COMMIT')
        }
      }finally{await client.query('ROLLBACK');client.release()}
      assert.equal((await reconcileOutlines(db)).bumped,0)
      const visible=async id=>store.record(id,['PUBLIC'])
      const corrected=await visible(other)
      assert.equal(corrected.revision,10)
      assert.deepEqual(corrected.spatial.point,point)
      assert.equal(corrected.spatial.footprint,null)
      assert.equal(corrected.spatial.horizontalUncertaintyMetres,25)
      assert.deepEqual(corrected.media,migrated.record.media)
      assert.deepEqual((await db.query('SELECT state FROM climbing.changes WHERE record_id=$1 AND revision=9',[other])).rows[0].state,migrated)
      assert.deepEqual((await visible(region)).spatial.point,point)
      assert.deepEqual((await visible(sectorId)).spatial.footprint,footprint)
      assert.deepEqual((await visible(edge)).line,line)
      assert.deepEqual((await visible(walk)).segmentIds,[edge])
      assert.equal((await visible(walk)).parkingId,lot)
      const index=await store.explorer(['PUBLIC'])
      assert(index)
      if(process.env.CHECK_SIGNED_CARTOGRAPHY){
        const {signedCartography}=await import('./guide-cartography-signed.mjs')
        const plain=uid(),child=uid(),destination=uid(),webHolder=uid()
        let webWitness
        for(const [key,s] of [state(isolated,'AREA',region,'Island'),state(plain,'AREA',region,'Plateau'),
            state(webHolder,'SECTOR',plain,'Web fixture'),
            state(child,'SECTOR',plain,'Headland'),state(destination,'SECTOR',plain,'Approach fixture')]){
          if(key===plain)citeMap(s)
          if(key===webHolder)webWitness=citeWeb(s)
          await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[key,s])
          await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CREATE','service:rockingest',$3,$4)",[key,s,uid(),uid()])
        }
        const parent={id:region,revision:(await visible(region)).revision}
        const packets=[pos,{...pos,point:null,footprint},unknown].map((v,i)=>self(v,i+1,isolated,parent))
        // Recreate a pre-scope owner enrichment in the disposable database.
        const old=(await db.query('SELECT state FROM climbing.records WHERE id=$1',[walk])).rows[0].state
        const inherited=enrichedWalk(old)
        await db.query('UPDATE climbing.records SET state=$2,revision=2 WHERE id=$1 AND revision=1',[walk,inherited])
        await db.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
          VALUES($1,2,$2,'EDIT','service:rockexplorer:approach-derivations',$3,'approach-derivations:v1')`,[walk,inherited,uid()])
        const sql=read(new URL('./guide-walk-history-authority.patch',import.meta.url),'utf8')
          .replace(/^\+/gm,'').split('walk_sql="""')[1].split('"""')[0]
        const inspect=async(source=sourceId,original=network().original)=>
          (await db.query(sql,[walk,source,original])).rows[0]?.audit
        assert.equal(await inspect(uid()),undefined)
        assert.equal(await inspect(sourceId,sha('wrong')),undefined)
        const audit=await inspect()
        assert.deepEqual(audit.legs,[{id:edge,revision:1}])
        assert.equal(audit.events[1].derivedOnly,true)
        assert.equal(audit.events[1].storedSafetyScore,true)
        packets.push(make('walkingNetwork',[[walk,{...fragment,sectorRevision:(await visible(sectorId)).revision,
          parking:{id:lot,revision:1},segments:[{id:edge,revision:1}]},2]]))
        packets.push(make('cartography',[[plain,{...pos,kind:'AREA'}]],child),
          make('cartography',[[child,{...pos,kind:'SECTOR',precision:'SKETCH'}]],child))
        const arrival=uid()
        const leg=uid(),legValue={...sharedPath,basis:'documented',status:'UNKNOWN',
          sectorRevision:(await visible(sectorId)).revision}
        await db.query(`INSERT INTO climbing.approach_evidence_receipts(proof_sha256,source_id,request,
          coverage,graph_sha256,trace,authored_sections,issued_at,expires_at)
          VALUES($1,$2,$3,'INSIDE',$4,'{"status":"MATCHED"}','[]',now(),now()+interval '1 day')`,
          [proofSha256,sourceId,row.request,graphSha256])
        const oldLine=uid()
        packets.unshift(make('walkingNetwork',[[oldLine,{...path,status:'UNKNOWN',direction:'BOTH'},0]],child),
          make('walkingNetwork',[[oldLine,reappraise(plain,child,parent.revision)]],plain))
        packets.unshift(make('walkingNetwork',[[uid(),{...areaEvidence(path,plain,parent.revision),witness:webWitness},0]],plain))
        const arrivalLot=uid(),arrivalLine=uid()
        packets.unshift(make('walkingNetwork',[[arrivalLine,areaEvidence(path,plain,parent.revision),0],
          [arrivalLot,areaEvidence(parking,plain,parent.revision),0]],plain),
          make('walkingNetwork',[[arrivalLot,parkingLink(plain,destination,parent.revision)]],plain))
        packets.push(make('walkingNetwork',[[leg,legValue,0]]))
        const part=uid(),prefix=line.coordinates.slice(0,2),prefixProof=sha('prefix')
        await db.query(`INSERT INTO climbing.approach_evidence_receipts(proof_sha256,source_id,request,
          coverage,graph_sha256,trace,authored_sections,issued_at,expires_at)
          VALUES($1,$2,$3,'INSIDE',$4,'{"status":"MATCHED"}','[]',now(),now()+interval '1 day')`,
          [prefixProof,sourceId,{trace:prefix},graphSha256])
        packets.push(make('walkingNetwork',[[part,{...legValue,proofSha256:prefixProof,line:{...line,coordinates:prefix},
          splitFrom:{id:leg,revision:1,first:0,last:1}},0]]))
        packets.push(make('walkingNetwork',[[uid(),{...fragment,status:'WITHHELD',sectorRevision:legValue.sectorRevision,
          parking:null,segments:[{id:part,revision:1}],journey:{...journey,start:'NETWORK_JUNCTION',end:'NETWORK_JUNCTION',
            startJunction:{assessment:sha('external')},to:prefix[1],
            endJunction:{assessment:sha('interior'),segment:{id:leg,revision:1,vertex:1}}}},0]]))
        const {id,s,value,proof}=originalClimb()
        await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,s])
        await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CLIMB_DELIVERY','service:rockingest',$3,$4)",[id,s,uid(),uid()])
        const revisionId=uid(),idempotencyKey=uid(),assembly={id:uid(),dependencySha256:sha('dependency')}
        const payload={contract:'rocksuite.source-contribution.v2',schemaVersion:2,operation:'UPSERT',sourceId,
          climbId:id,revision:1,revisionId,idempotencyKey,assembly,sourceDocumentId:proof.document,sourceSha256:proof.digest,
          sources:[{sourceDocumentId:proof.document,sha256:proof.digest}],records:[proof.entry]}
        const payloadSha256=digest(payload)
        const receipt={contract:'rocksuite.climb-receipt.v1',idempotencyKey,revisionId,payloadSha256}
        const seal={contract:'rocksuite.climb-seal.v1',idempotencyKey,payloadSha256,assemblyId:assembly.id,
          evidenceSha256:sha('evidence'),dependencySha256:assembly.dependencySha256}
        await db.query(`INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,
          payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,$9)`,
          [uid(),idempotencyKey,sourceId,id,revisionId,payloadSha256,payload,seal,receipt])
        await db.query("INSERT INTO climbing.climb_heads VALUES($1,$2,1,$3,'UPSERT','{}')",[sourceId,id,revisionId])
        value.sectorRevision=legValue.sectorRevision
        value.rock.revision=(await visible(rock)).revision
        const releasePoint=amend([[id,value]])
        const previous={...empty,evidenceIds:['rockingest:cartography:v1','basis:unknown',
          releasePoint.edits[0].assessment,releasePoint.original]}
        packets.push(releasePoint,amend([[id,{...value,previous,placement:'INDEPENDENT',
          basis:'documented',point,precision:'APPROXIMATE',horizontalUncertaintyMetres:22},2]]))
        packets.push(make('walkingNetwork',[[arrival,{...fragment,toward:[{id:rock,revision:(await visible(rock)).revision}],sectorRevision:(await visible(sectorId)).revision,
          journey:{...journey,to:prefix[1]},parking:{id:lot,revision:(await visible(lot)).revision},segments:[{id:part,revision:1}]},0]]))
        packets.push(make('walkingNetwork',[[uid(),{...fragment,sectorRevision:(await visible(sectorId)).revision,
          parking:null,segments:[{id:edge,revision:(await visible(edge)).revision}],
          journey:{...journey,start:'GAP',end:'DESTINATION'},destinations:[{id:rock,revision:(await visible(rock)).revision}]},0]]))
        packets.push(make('sourceMapSpread',[[plain,{...firstMap(plain,2,2),initialPurpose:'HISTORICAL'},2]],child))
        const witnessed=pageExample()
        await seedPageProof(db,url,witnessed)
        const extra=firstMap(plain,3,2)
        extra.edition={basis:'EDITION_DELIVERY',sourceDocumentId:witnessed.doc.document,purpose:'HISTORICAL'}
        for(const v of extra.views)Object.assign(v.source,{sourceId:witnessed.namespace,sourceDocumentId:witnessed.doc.document,order:2})
        packets.push(make('sourceMapSpread',[[plain,extra,3]],child,witnessed.namespace))
        for(const repair of [legacyMap(),retainedMap(),mixedMap(),explicitAssembly(),explicitAssembly(true),webExample(),witnessed]){
        if(repair.isAssembly)await seedPageProof(db,url,repair)
        const seeds=[[repair.target,repair.initial??repair.before],[repair.anchor,repair.g.get(repair.anchor)]]
        if(repair.before.record.kind==='SECTOR')seeds.reverse()
        for(const [key,seed] of seeds){
          await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[key,seed])
          await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CREATE','service:rockingest',$3,$4)",[key,seed,uid(),uid()])
        }
        if(repair.prior)await seedSignedSpread(db,repair)
        if(repair===witnessed){
          const {target,anchor,namespace,before}=repair
          const show=displayValue(anchor,1,1,before.record.media)
          const edit=make('sourceMapSpread',[[target,show]],target,namespace)
          const undo={...show,sectorRevision:2,mapPresentation:{...show.mapPresentation,display:null,previous:edit.edits[0].finding}}
          packets.push(edit,make('sourceMapSpread',[[target,undo,2]],target,namespace))
          repair.value.sectorRevision=3
          packets.push(make('sourceMapSpread',[[target,repair.value,3]],target,namespace))
        }else packets.push(repair.packet())
        if(repair.isAssembly){
          const assembled=repair.apply()
          const refs=assembled.record.media.filter(m=>m.source.mapId===repair.value.mapId)
            .map(({id,assetId,revision,sha256:hash,source})=>({id,assetId,revision,hash,source}))
          const decision=artworkValue({...repair.value,areaRevision:assembled.record.revision},refs,'OVERVIEW')
          packets.push(make('sourceMapSpread',[[repair.target,decision,assembled.record.revision]],repair.anchor,repair.namespace))
        }
        }
        let previousFinding=null
        for(const [revision,purpose] of [[4,'ROUTE_DIAGRAM'],[5,'ACCESS_DRAWING'],[6,'UNCLASSIFIED']]){
          const artwork=artworkValue({...witnessed.value,sectorRevision:revision},[witnessed.value.documentPage],purpose,previousFinding)
          const change=make('sourceMapSpread',[[witnessed.target,artwork,revision]],witnessed.target,witnessed.namespace)
          packets.push(change)
          previousFinding=change.edits[0].finding
        }
        const {fixtureTest}=await import('./guide-fixture-test.mjs')
        packets.push(await fixtureTest(db,store,url,region,area))
        packets.push(make('administrative',[[isolated,{kind:'AREA',previous:null,status:'ASSIGNED',
          members:[{country:'country:FR',region:null}],citation:'Test edition, p. 5'},4]],isolated))
        // Exercise both public and editor views through the real signed importer.
        const holder=uid(),branch=state(holder,'SECTOR',plain,'Withdrawal fixtures')[1]
        const b=rockExample('BOULDER',holder),c=rockExample('CLIFF',holder)
        for(const seed of [branch,b.s,c.s]){
          await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[seed.record.id,seed])
          await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CREATE','service:rockingest',$3,$4)",[seed.record.id,seed,uid(),uid()])
        }
        packets.push(make('cartography',[[b.id,{kind:'BOULDER',...unknown,withdraw:b.withdraw}]],holder))
        const {sectorRevision,...geometry}={...unknown,withdraw:c.withdraw}
        const tree=make('placeTree',[[c.id,{mode:'locate',kind:'CLIFF',geometry}]],holder)
        // Earlier signed packets in this fixture also revise the parent area.
        packets.push(async()=>{
          const treeGraph=await store.loadGraph(db)
          tree.plan.context.seal=projectTree(treeGraph,tree,core).tree.seal
          tree.review=digest(tree.plan)
          return tree
        })
        packets.push(()=>signedRetiredFixture(db,store))
        const independent=await independentPackets(db,id)
        packets.unshift(...independent.packets,...await chapterPackets(db,region))
        packets.push(()=>seedRetainedRock(db,url))
        await signedCartography(db,store,url,packets)
        const history=await inspect()
        assert.equal(history.head,3)
        assert.deepEqual(history.events.slice(0,2),audit.events)
        assert.equal(history.events[2].origin,'RESIDENT')
        assert.equal(history.events[2].storedSafetyScore,false)
        assert.equal(history.events[2].preferenceBasis,null)
        assert.deepEqual(history.legs,audit.legs)
        assert.deepEqual((await db.query('SELECT state FROM climbing.changes WHERE record_id=$1 AND revision=2',[walk])).rows[0].state,inherited)
        console.log('PASS signed legacy scope correction and independent walk history')
        // The new fixture has a separate undecided region. Its inherited
        // display anchor alone needs a replica refresh, never the signed AREA.
        const prior=await visible(independent.region)
        const refresh=await reconcileOutlines(db)
        assert.equal(refresh.bumped,1)
        const events=await db.query('SELECT record_id FROM climbing.changes WHERE mutation_id=$1',[refresh.mutationId])
        assert.deepEqual(events.rows,[{record_id:independent.region}])
        assert.deepEqual(await visible(independent.region),{...prior,revision:prior.revision+1})
        assert.equal((await reconcileOutlines(db)).bumped,0)
        assert.equal((await visible(isolated)).spatial.point,null)
      }
    })
  })

function citeMap(state){
  const [claim]=state.contributions
  claim.key='guide_index:'+state.record.id
  claim.claimIds=[sha('earlier evidence')]
  claim.fields.sources=[{sourceId,subjectId:uid(),guide:'Example',kind:'file'}]
  state.record={...core.resolveRecordState(state),revision:state.record.revision}
  return state
}
function rockExample(kind,parent=sectorId){
  const id=uid(),s=citeMap(state(id,kind,parent,'Position witness')[1])
  const previous={...empty,point,precision:'APPROXIMATE',horizontalUncertaintyMetres:27,evidenceIds:[sha('point')]}
  s.contributions[0].fields.spatial=previous
  s.record={...core.resolveRecordState(s),revision:1}
  const withdraw={subjectId:s.record.sources[0].subjectId,previous}
  return {id,s,withdraw}
}
for(const kind of ['CLIFF','BOULDER'])test('explicit source-bound position withdrawal '+kind,()=>{
  const {id,s,withdraw}=rockExample(kind)
  const g=new Map(graph).set(id,s)
  const v={kind,...unknown,withdraw}
  const packet=value=>amend([[id,value]])
  const apply=(value,state=s)=>revise(new Map(g).set(id,state),packet(value),core).get(id)
  const next=apply(v)
  assert.deepEqual(next.contributions,s.contributions)
  assert.deepEqual(next.record.sources,s.record.sources)
  assert.equal(next.record.spatial.point,null)
  assert.equal(next.record.spatial.precision,'UNKNOWN')
  assert.equal(next.record.spatial.horizontalUncertaintyMetres,null)
  assert.equal(next.record.spatial.footprint,null)
  assert.deepEqual(next.record.spatial.evidenceIds.slice(0,2),['rockingest:cartography:v1','basis:unknown'])
  for(const change of [{withdraw:null},{withdraw:{...withdraw,subjectId:uid()}},
      {withdraw:{...withdraw,previous:{...withdraw.previous,horizontalUncertaintyMetres:50}}},
      {footprint},{point},{horizontalUncertaintyMetres:0},{basis:'documented'}])
    assert.throws(()=>apply({...v,...change}))
  assert.throws(()=>apply({kind,...unknown}))
  assert.throws(()=>revise(g,amend([[id,v,2]]),core),/Stale/)
  assert.throws(()=>revise(g,make('cartography',[[id,v]],sectorId,uid()),core),/source subject/)
  for(const protectedFields of [{reviewHold:{}},{pendingCorrections:{}},{createdByHuman:true},
      {corrections:{spatial:s.record.spatial}},{confirmations:[{field:'spatial'}]},
      {record:{...s.record,spatial:{...s.record.spatial,measurement:{}}}},
      {contributions:s.contributions.map(c=>({...c,withdrawn:true}))}])
    assert.throws(()=>apply(v,{...s,...protectedFields}))
  const {sectorRevision,...geometry}={...unknown,withdraw}
  const tree=make('placeTree',[[id,{mode:'locate',kind,geometry}]])
  assert.deepEqual(projectTree(g,tree,core).changes.get(id).record.spatial,next.record.spatial)
  assert.throws(()=>projectTree(new Map(g).set(id,{...s,confirmations:[{field:'spatial'}]}),tree,core),/Human/)
})

for(const kind of ['BOULDER','CLIFF'])test('withdrawal preserves unresolved source evidence on '+kind,()=>{
  const {id,s,withdraw}=rockExample(kind)
  const alternate={...withdraw.previous,point:{type:'Point',coordinates:[11,20]}}
  for(const [field,value,alternateWins] of [
    ['spatial',alternate,false],['spatial',alternate,true],
    ['parentId',other],['sources',[{...s.record.sources[0],subjectId:uid()}]],['name','Second name']
  ]){
    const disputed=structuredClone(s),first=disputed.contributions[0],second=structuredClone(first)
    // Resolve both source orders without a prior point breaking the tie.
    const low='guide_index:10000000-0000-4000-8000-000000000000'
    const high='guide_index:20000000-0000-4000-8000-000000000000'
    first.key=alternateWins?high:low
    second.key=alternateWins?low:high
    if(field==='spatial')disputed.record.spatial=empty
    second.fields[field]=value
    disputed.contributions.push(second)
    disputed.record={...core.resolveRecordState(disputed),revision:1}
    assert.deepEqual(disputed.record.sourceResolution.unresolved,[field])
    const g=new Map(graph).set(id,disputed),before=structuredClone(disputed)
    const check=(previous,error)=>{
      const observation={...withdraw,previous}
      const {sectorRevision,...geometry}={...unknown,withdraw:observation}
      const cartography=amend([[id,{kind,...unknown,withdraw:observation}]])
      const tree=make('placeTree',[[id,{mode:'locate',kind,geometry}]])
      for(const run of [()=>revise(g,cartography,core),()=>projectTree(g,tree,core).changes]){
        if(error)assert.throws(run,error)
        else assert.deepEqual(run().get(id).record.sourceResolution.unresolved,[field])
        assert.deepEqual(g.get(id),before)
      }
    }
    const current=disputed.record.spatial
    if(field==='spatial'){
      assert.deepEqual(current,alternateWins?alternate:withdraw.previous)
      check(alternateWins?withdraw.previous:alternate,/Refresh the exact former rock observation/)
    }
    check(current,field==='name'?null:new RegExp('Unresolved rock '+field+' on '+id+' at revision 1'))
  }
})

test('withdrawing a position seals the branch, dependent climbs and named walk without rewriting them',()=>{
  const {id,s,withdraw}=rockExample('BOULDER')
  const {sectorRevision,...geometry}={...unknown,withdraw}
  const p=make('placeTree',[[id,{mode:'locate',kind:'BOULDER',geometry}]])
  const baseGraph=new Map(graph).set(id,s)
  const child=originalClimb('PROBLEM',id)
  const problem=child.s.record
  baseGraph.set(problem.id,child.s)
  const approach={...fragment,toward:[{id,revision:1}]}
  const g=new Map([...baseGraph,...revise(baseGraph,network({...parking,...open},sharedPath,approach),core,histories)])
  assertClimbingGraph([...g.values()].map(s=>s.record))
  const before=structuredClone(g)
  p.plan.context.seal=projectTree(g,p,core).tree.seal
  p.review=digest(p.plan)
  const sealed=packet(Buffer.from(JSON.stringify(p)))
  for(const key of [area,region,problem.id,walk,edge,lot]){
    const changed=structuredClone(g)
    changed.get(key).record.revision++
    assert.throws(()=>revise(changed,sealed,core),/changed since preview/)
  }
  const held=structuredClone(g)
  held.get(edge).record.visibility='PRIVATE'
  held.get(edge).reviewHold={}
  assert.throws(()=>revise(held,sealed,core),e=>e.message.includes('held')&&!e.message.includes(edge))
  const sibling=structuredClone(g)
  sibling.get(other).record.revision++
  const changes=revise(sibling,sealed,core)
  assert.deepEqual([...changes.keys()],[id])
  const index=viewer(new Map([...sibling,...changes]))
  assert.equal(index.item(walk).details.journey.navigation,false)
  assert.deepEqual(index.item(walk).geometry,line)
  assert.deepEqual(index.item(problem.id).view.record.spatial,problem.spatial)
  assert.deepEqual(g,before)
})

test('a withdrawal can move a formation and its problem only into the sealed destination',()=>{
  const {id,s,withdraw}=rockExample('BOULDER'),child=originalClimb('PROBLEM',id)
  const g=new Map(graph).set(id,s).set(child.id,child.s)
  const {sectorRevision,...geometry}={...unknown,withdraw}
  const to={id:other,revision:1}
  const p=make('placeTree',[[id,{mode:'move',kind:'BOULDER',to,geometry}]])
  assert.throws(()=>projectTree(g,p,core),/second signed/)
  p.plan.context.destination={sectorId:other,revision:1,scope:uid(),request:uid(),
    area:{id:area,revision:1},region:{id:region,revision:1}}
  p.plan.context.seal=projectTree(g,p,core).tree.seal
  p.review=digest(p.plan)
  const sealed=packet(Buffer.from(JSON.stringify(p)))
  const drift=structuredClone(g)
  drift.get(other).record.revision++
  assert.throws(()=>revise(drift,sealed,core),/Stale destination/)
  const changes=revise(g,sealed,core)
  assert.equal(changes.get(id).record.parentId,other)
  assert.equal(changes.get(id).record.spatial.point,null)
  assert.deepEqual(changes.get(child.id).record.climb,{...child.s.record.climb,sectorId:other})
  assert.deepEqual(changes.get(child.id).record.spatial,child.s.record.spatial)
  assertClimbingGraph([...new Map([...g,...changes]).values()].map(s=>s.record))
})

test('coincident source points in sibling sectors remain independent across both origin scopes',()=>{
  const first=rockExample('BOULDER'),second=rockExample('BOULDER',other)
  const g=new Map(graph).set(first.id,first.s).set(second.id,second.s)
  const row=({id,withdraw})=>[id,{mode:'locate',kind:'BOULDER',geometry:{
    withdraw,basis:'unknown',precision:'UNKNOWN',point:null,footprint:null,horizontalUncertaintyMetres:null}}]
  const wrong=make('placeTree',[row(first),row(second)])
  wrong.plan.context.destination={sectorId:other,revision:1,scope:uid(),request:uid(),
    area:{id:area,revision:1},region:{id:region,revision:1}}
  wrong.review=digest(wrong.plan)
  assert.throws(()=>projectTree(g,packet(Buffer.from(JSON.stringify(wrong))),core),/source branch/)
  const target=r=>({rockIds:[r.id]})
  const bounded=index=>index.page({bounds:'9.9,19.9,10.1,20.1'}).items.map(x=>x.id)
  const changes=revise(g,amend([[first.id,{kind:'BOULDER',...unknown,withdraw:first.withdraw}]]),core)
  assert.deepEqual([...changes.keys()],[first.id])
  const half=new Map([...g,...changes]),partial=viewer(half)
  assert(!bounded(partial).includes(first.id))
  assert(bounded(partial).includes(second.id))
  assert.equal(rockTargetOutline(target(first),half),undefined)
  assert(rockTargetOutline(target(second),half))
  assert.equal(partial.item(sectorId).details.openingBounds,undefined)
  assert(partial.item(other).details.openingBounds)
  const tree=make('placeTree',[row(second)],other)
  tree.plan.context.seal=projectTree(half,tree,core).tree.seal
  tree.review=digest(tree.plan)
  const sealed=packet(Buffer.from(JSON.stringify(tree)))
  const final=new Map([...half,...projectTree(half,sealed,core).changes]),index=viewer(final)
  assert.throws(()=>projectTree(final,sealed,core))
  for(const {id,s} of [first,second]){
    assert.deepEqual(final.get(id).contributions,s.contributions)
    assert.equal(rockTargetOutline({rockIds:[id]},final),undefined)
    for(const item of [index.item(id),index.snapshot({within:area}).items.find(x=>x.id===id),
        index.exportPage({within:area}).items.find(x=>x.id===id)]){
      assert.equal(item.geometry,null)
      assert.equal(item.extent,null)
      assert.equal(item.view.record.spatial.point,null)
      assert.equal(item.view.ancestors.at(-1).id,s.record.parentId)
      assert.deepEqual(item.view.record.sources,s.record.sources)
    }
  }
  for(const id of [sectorId,other,area,region])assert.equal(index.item(id).details.openingBounds,undefined)
})

function exampleDocument(){
  const original=sha('guide'),h=sha('rockingest:pdf:'+original)
  return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
}
function firstMap(areaId,areaRevision,sectorRevision){
  const mapId=uid(),sourceDocumentId=exampleDocument()
  const view=(role,crop)=>({hash:sha(uid()),receipt:sha(uid()),assetId:uid(),byteSize:90,crop:sha(uid()),
    source:{sourceId,sourceDocumentId,mapId,order:1,role,page:4,printedPage:83,crop}})
  return {areaId,areaRevision,sectorRevision,mapId,views:[view('PAGE',null),view('FIGURE',[0.1,0.2,0.7,0.4])]}
}
test('first map binds an authorized index document, keeps corrections and rejects stale or unsupported identity',()=>{
  for(const id of [region,area,sectorId]){
    const g=structuredClone(graph),state=citeMap(g.get(id))
    const value=firstMap(area,1,1)
    const apply=()=>revise(g,make('sourceMapSpread',[[id,value]]),core,new Map([[sourceId,[]]])).get(id)
    const result=apply()
    assert.equal(result.record.revision,2)
    assert.deepEqual(result.record.media.map(m=>m.source),value.views.map(v=>v.source))
    assert.deepEqual(result.contributions,state.contributions)
    assert.deepEqual(state.record.media,[])
    value.areaRevision++
    assert.throws(apply,/Changed map ancestry/)
    value.areaRevision--
    const old=value.views[0].source.sourceDocumentId
    value.views[0].source.sourceDocumentId=uid()
    assert.throws(apply,/Inspect the current map document/)
    value.views[0].source.sourceDocumentId=old
    state.contributions[0].withdrawn=true
    assert.throws(apply)
    state.contributions[0].withdrawn=false
    g.get(sectorId).pendingCorrections={}
    assert.throws(apply)
  }
})
test('map witness rejects wrong editions, conflicting document IDs, withdrawn heads and uncited sources',()=>{
  const s=citeMap(structuredClone(graph.get(area)))
  const original=sha('guide'),doc={document:uid(),digest:original,active:true}
  const inspect=documents=>mapDocument(s,1,sourceId,'Example',original,documents)
  assert.deepEqual(inspect([doc]),{sourceDocumentId:doc.document,basis:'DELIVERY'})
  assert.equal(inspect([]).basis,'INDEX_PDF')
  for(const rows of [undefined,[{...doc,active:false}],[{...doc,digest:sha('other')}],
    [doc,{...doc,digest:sha('other')}],[doc,{...doc,document:uid()}]])assert.throws(()=>inspect(rows))
  s.contributions[0].claimIds.push(sha('other'))
  assert.throws(()=>inspect([]))
  assert.throws(()=>mapDocument(s,2,sourceId,'Example',original,[doc]))
  assert.throws(()=>mapDocument(s,1,uid(),'Example',original,[doc]))
  assert.throws(()=>mapDocument(s,1,sourceId,'Different',original,[doc]))
  s.reviewHold={}
  assert.throws(()=>inspect([doc]))
})

function legacyMap(reuse=false){
  const target=uid(),anchor=uid(),mapId=uid()
  const before=citeMap(state(target,'AREA',region,'Atlas')[1])
  const source={sourceId,sourceDocumentId:exampleDocument(),mapId:uid(),order:0,page:4,role:'PAGE',crop:null}
  const old={id:uid(),assetId:uid(),kind:'SOURCE_MAP',provider:'CATALOG',revision:3,status:'READY',
    sha256:sha(uid()),byteSize:120,mimeType:'image/jpeg',problemIds:[],source}
  const extra=reuse?[4,5].map(page=>({...old,id:uid(),assetId:uid(),revision:1,sha256:sha(uid()),
    source:{...source,page,mapId:uid(),order:page,printedPage:page+10}})):[]
  const fields=before.contributions[0].fields
  fields.media=extra
  fields.container={schemaVersion:1,neighbourEvidenceIds:[uid()],boundary:{basis:'UNKNOWN',evidenceIds:[]},
    guideMaps:{status:'PRESENT',mapIds:reuse?extra.map(m=>m.source.mapId):[source.mapId]}}
  before.providerMedia=[{provider:'CATALOG',placeId:target,revision:'3',media:[old],assetIds:[old.id]}]
  before.record={...core.resolveRecordState(before),revision:1}
  const g=new Map([...graph,[target,before],state(anchor,'SECTOR',target,'Anchor')])
  const events=[{head:1,revision:1,fields:[],automated:false,retained:[]}]
  const doc={document:source.sourceDocumentId,digest:sha('guide'),active:true}
  const audit=new Map([[sourceId,[doc]],['mapRepair',events]])
  const staged=s=>({assetId:uid(),hash:sha(uid()),byteSize:222,crop:sha(uid()),receipt:sha(uid()),source:{...source,mapId,...s}})
  const value={areaId:target,areaRevision:1,sectorRevision:1,mapId,
    replacePage:{id:old.id,assetId:old.assetId,revision:old.revision,hash:old.sha256,source:structuredClone(source)},
    adjoin:extra.map(m=>m.source.mapId),
    views:[...reuse?[]:[4,5].map(page=>staged({page,printedPage:page+10})),
      staged({role:'FIGURE',joinedPages:[4,5],joins:[{pages:[4,5],reason:'Shared drawing',evidence:'Continuous grid'}]})]}
  const packet=()=>make('sourceMapSpread',[[target,value,1]],anchor)
  const apply=()=>revise(g,packet(),core,audit).get(target)
  return {target,anchor,g,packet,apply,before,value,events,doc,extra}
}
function providerAssembly(x,originals){
  const {before,value,g,target,anchor,events}=x
  const namespace=uid(),placeId=namespace+':'+target
  const doc={...x.doc,legacy:true}
  for(const m of originals){
    m.source.sourceId=namespace
    const h=digest(['rockdb.source-map.v1',placeId,m.source.mapId,m.source.role,m.sha256])
    m.id=m.assetId=[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
  }
  for(const v of value.views)v.source.sourceId=namespace
  before.providerMedia=[{provider:'CATALOG',placeId,revision:'3',media:structuredClone(originals),assetIds:originals.map(m=>m.id)}]
  before.contributions[0].withdrawn=true
  before.corrections={name:'Holder',stage:'DEVELOPMENT_ADVANCED'}
  before.record={...core.resolveRecordState(before),revision:1}
  const pin=m=>({id:m.id,assetId:m.assetId,revision:m.revision,hash:m.sha256,source:structuredClone(m.source)})
  if(value.retainAsFigure){
    value.retainAsFigure.sourceId=namespace
    value.replacePage=pin(originals[0])
  }else value.sharePages=originals.filter(m=>m.source.role==='PAGE').map(pin)
  const packet=()=>make('sourceMapSpread',[[target,value,1]],anchor,namespace)
  const documents=[doc,{...doc,legacy:false,active:false}]
  const apply=()=>revise(g,packet(),core,new Map([[namespace,documents],['mapRepair',events]])).get(target)
  return {...x,apply,packet,namespace,doc,documents,isAssembly:true}
}
function retainedMap(){
  const x=legacyMap()
  x.value.retainAsFigure=x.value.views.pop().source
  return providerAssembly(x,x.before.record.media)
}
function mixedMap(bare=false){
  const x=legacyMap(true),{value,before,extra}=x
  delete value.replacePage
  const originals=[...extra,...extra.map(m=>({...m,id:uid(),assetId:uid(),sha256:sha(uid()),
    source:{...m.source,role:'FIGURE',crop:[0,0,.5,.5]}}))]
  value.adjoin=bare?[extra[1].source.mapId]:[]
  if(bare)originals.pop()
  const result=providerAssembly(x,originals)
  if(bare)value.sharePages.pop()
  return result
}
const mapPin=m=>({id:m.id,assetId:m.assetId,revision:m.revision,hash:m.sha256,source:structuredClone(m.source)})
function explicitAssembly(reuse=false){
  const x=legacyMap(true),{value,before,extra,target,anchor,g}=x
  delete value.replacePage
  delete value.adjoin
  const approach={...extra[0],source:{...extra[0].source,page:3,printedPage:13,mapId:uid()},sha256:sha(uid())}
  const originals=[approach,...extra,...extra.map(m=>({...m,sha256:sha(uid()),
    source:{...m.source,role:'FIGURE',crop:[0,0,.5,.5]}}))]
  const result=providerAssembly(x,originals)
  const {namespace,events,documents}=result
  const claim=before.contributions[0]
  claim.withdrawn=false
  claim.fields.media=[]
  claim.fields.sources[0].sourceId=namespace
  claim.fields.container.guideMaps.mapIds.push(approach.source.mapId)
  before.record={...core.resolveRecordState(before),revision:1}
  delete value.sharePages
  const leaves=extra.map((m,i)=>({page:mapPin(m),retireFigure:mapPin(originals[i+3])}))
  value.assembly={leaves}
  if(reuse){
    // Historical one-action service amendment. Different JPEGs of the same
    // PDF pages, and the original container still lists only the old cards.
    const views=[...extra.map(m=>({...value.views[0],assetId:uid(),hash:sha(uid()),crop:sha(uid()),
      receipt:sha(uid()),source:{...m.source,mapId:value.mapId,order:0}})),value.views[0]]
    const prior=make('climbing',[[target,{views}]],anchor,namespace)
    prior.edits[0].field='sourceMapSpread'
    const added=views.map(v=>({...approach,id:v.assetId,assetId:v.assetId,sha256:v.hash,source:v.source,byteSize:v.byteSize}))
    result.initial=structuredClone(before)
    result.prior=prior
    Object.assign(before,core.editRecord(before,{expectedRevision:1,mutationId:prior.request,
      patch:{media:[...before.record.media,...added]},reset:[]}))
    events.splice(0,1,{head:2,revision:2,fields:['media'],automated:false,retained:originals.map(m=>m.id),
      spread:{sourceId:namespace,original:prior.original,guide:prior.guide,edit:structuredClone(prior.edits[0]),added:added.map(m=>m.id)}})
    value.areaRevision=2
    value.views=[]
    value.assembly.reuseFigure=mapPin(added[2])
    leaves.forEach((l,i)=>Object.assign(l,{page:mapPin(added[i]),retireDisplay:l.page,evidence:sha(uid())}))
  }
  const packet=()=>make('sourceMapSpread',[[target,value,reuse?2:1]],anchor,namespace)
  const apply=()=>revise(g,packet(),core,new Map([[namespace,documents],['mapRepair',events]])).get(target)
  return {...result,packet,apply,approach}
}

test('a provider-only sector keeps the full approach without reviving a withdrawn citation',()=>{
  const {before,namespace,value,target,anchor,g,events,documents}=explicitAssembly()
  const r=state(target,'SECTOR',area,'Owner')[1]
  r.providerMedia=before.providerMedia
  r.contributions[0].withdrawn=true
  r.corrections={name:'Holder',stage:'DEVELOPMENT_ADVANCED',parentId:area,kind:'SECTOR'}
  r.record={...core.resolveRecordState(r),revision:1}
  value.areaId=area
  g.set(target,r)
  g.delete(anchor)
  const p=make('sourceMapSpread',[[target,value]],target,namespace)
  const proof=new Map([[namespace,documents],['mapRepair',events]])
  const next=revise(g,p,core,proof).get(target)
  assert.deepEqual(next.record.sources,[])
  assert.deepEqual(next.record.container,r.record.container)
  assert.deepEqual(next.record.media.filter(m=>m.source.mapId!==value.mapId),r.record.media.slice(0,1))
  assert.throws(()=>revise(new Map(g).set(target,next),p,core,proof),/Changed map ancestry/)
  p.edits[0].value.assembly.leaves.reverse()
  assert.throws(()=>revise(g,p,core,proof))
})

async function seedSignedSpread(db,x){
  const {prior:p,before,target}=x
  const grant={contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',actor:uid(),id:uid(),
    sector:p.plan.sectorId,scope:p.scope,request:p.request,operation:p.operation,importer:p.importer,
    original:p.original,actions:1,manifest:digest(p)}
  await db.query("INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,request,response) VALUES('service:rockingest',$1,$2,$3,'{}')",
    [p.request,digest(p),{p,grant}])
  await db.query('UPDATE climbing.records SET revision=2,state=$2 WHERE id=$1',[target,before])
  await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,2,$2,'EDIT','service:rockingest',$3,$4)",
    [target,before,p.request,grant.id])
}

for(const reuse of [false,true]){
  test('explicit mixed map repair keeps pinned originals, presentation and approach, reuse '+reuse,()=>{
    const {apply,before,value,approach}=explicitAssembly(reuse)
    const snapshot=structuredClone(before),next=apply()
    assert.deepEqual(before,snapshot)
    assert.deepEqual(next.record.container.guideMaps.mapIds,[approach.source.mapId,value.mapId])
    assert.deepEqual(next.record.media.filter(m=>m.source.mapId!==value.mapId),[approach])
    const members=next.record.media.filter(m=>m.source.mapId===value.mapId)
    assert.equal(members.length,3)
    const {leaves,reuseFigure}=value.assembly
    assert.deepEqual(members.filter(m=>m.source.role==='PAGE').map(m=>[m.assetId,m.sha256,m.source.printedPage]),
      leaves.map(l=>[l.page.assetId,l.page.hash,l.page.source.printedPage]))
    assert.equal(members.find(m=>m.source.role==='FIGURE').sha256,reuse?reuseFigure.hash:value.views[0].hash)
    if(reuse)assert.deepEqual(members,before.record.media.filter(m=>m.source.mapId===value.mapId))
    assert.deepEqual(new Set(next.suppressedMediaIds),new Set(leaves.flatMap(l=>[l.retireFigure.id,(l.retireDisplay??l.page).id])))
    assert.deepEqual(next.providerMedia,before.providerMedia)
    assert.deepEqual(next.contributions,before.contributions)
    assert.deepEqual(core.resolveRecordState(next).media,next.record.media)
  })
  test('reject incomplete and protected mixed map selections without changing the owner, reuse '+reuse,()=>{
    for(const change of [
      x=>x.before.reviewHold={requestId:uid()},x=>x.before.pendingCorrections={media:[]},
      x=>x.before.createdByHuman=true,x=>x.doc.active=false,
      x=>x.before.corrections.presentation=x.before.record.presentation,
      x=>x.before.confirmations=[{field:'media'}],x=>x.events[0].head++,
      x=>x.events.unshift({head:x.before.record.revision,fields:['media'],automated:false}),
      x=>x.before.providerMedia[0].placeId=x.namespace+':'+uid(),x=>x.value.areaRevision++,
      x=>x.value.adjoin=[],x=>x.value.views.push({}),x=>x.value.mapId=x.approach.source.mapId,
      (x,l)=>l.page.hash=sha(uid()),(x,l)=>l.retireFigure.revision++,
      (x,l)=>l.retireFigure=mapPin(x.approach),(x,l)=>l.page=mapPin(x.approach),
      (x,l)=>x.value.assembly.leaves[1]=l,x=>x.value.assembly.leaves.reverse(),
      (x,l)=>delete l.retireFigure,
      ...reuse?[x=>delete x.events[0].spread,x=>x.events[0].retained.pop(),x=>x.events[0].spread.added.pop(),
        x=>x.events[0].spread.original=sha(uid()),x=>x.events[0].spread.edit.value.views[2].source.joins=[],
        x=>x.value.assembly.reuseFigure.hash=sha(uid()),(x,l)=>delete l.evidence,
        (x,l)=>l.retireDisplay.hash=sha(uid()),(x,l)=>l.retireDisplay=x.value.assembly.leaves[1].retireDisplay]:
        [x=>x.value.views[0].source.joins=[],x=>x.value.views[0].hash=x.approach.sha256,
          x=>x.value.views[0].source.sourceDocumentId=uid(),x=>x.value.views=[]]
    ]){
      const x=explicitAssembly(reuse)
      change(x,x.value.assembly.leaves[0])
      const frozen=structuredClone(x.before)
      assert.throws(x.apply,String(change))
      assert.deepEqual(x.before,frozen)
    }
  })
}
test('retained joined figure reuses the served bytes with two full original leaves',()=>{
  const {before,apply,value}=retainedMap(),old=before.record.media[0]
  const next=apply(),figure=next.record.media.find(m=>m.source.role==='FIGURE')
  assert.deepEqual(figure,{...old,id:figure.id,source:value.retainAsFigure})
  assert.notEqual(figure.id,old.id)
  assert.deepEqual(next.suppressedMediaIds,[old.id])
  assert.deepEqual(next.providerMedia,before.providerMedia)
  assert.deepEqual(core.resolveRecordState(next).media,next.record.media)
})
test('mixed pages retain each original inset and share only explicitly pinned leaves',()=>{
  const {before,apply,value}=mixedMap(),next=apply()
  assert.deepEqual(next.record.media.filter(m=>m.source.mapId!==value.mapId),before.record.media)
  assert.deepEqual(next.record.media.filter(m=>m.id.startsWith('guide-leaf:')).map(m=>m.sha256).sort(),
    value.sharePages.map(m=>m.hash).sort())
  assert.deepEqual(core.resolveRecordState(next).media,next.record.media)
})
test('adjoin a bare provider sheet beside a shared inset leaf',()=>{
  const {before,apply,value}=mixedMap(true),next=apply()
  const assembled=next.record.media.filter(m=>m.source.mapId===value.mapId)
  assert.equal(assembled.length,3)
  assert.equal(assembled.filter(m=>m.id.startsWith('guide-leaf:')).length,1)
  assert.equal(assembled.filter(m=>m.id.startsWith('guide-page:')).length,1)
  assert.deepEqual(next.providerMedia,before.providerMedia)
  assert.deepEqual(next.record.media.filter(m=>m.source.mapId!==value.mapId),
    before.record.media.filter(m=>m.source.mapId!==value.adjoin[0]))
})
test('reclassification and shared leaves reject drift, holds, ambiguous scope and incomplete joins',()=>{
  for(const create of [retainedMap,mixedMap]){
    for(const change of [x=>x.before.reviewHold={},x=>x.doc.active=false,x=>x.documents[1].digest=sha('other'),
      x=>x.before.providerMedia[0].placeId=x.namespace+':'+uid(),x=>x.events[0].fields=['media'],
      x=>x.value.areaRevision++,x=>x.value.unexpected=true,x=>x.value.views.pop(),
      x=>x.value.retainAsFigure?x.value.retainAsFigure.joins=[]:x.value.sharePages[0].hash=sha('other'),
      x=>x.value.retainAsFigure?x.value.retainAsFigure.sourceDocumentId=uid():x.value.sharePages.push(x.value.sharePages[0])]){
      const x=create()
      change(x)
      const before=structuredClone(x.before)
      assert.throws(x.apply)
      assert.deepEqual(x.before,before)
    }
  }
})
for(const reuse of [false,true])test('replace one provider card and keep original links, reuse '+reuse,()=>{
  const {before,apply,extra,value}=legacyMap(reuse)
  const frozen=structuredClone(before),next=apply()
  assert.deepEqual(before,frozen)
  assert.deepEqual(next.record.container.guideMaps.mapIds,[value.mapId])
  assert.deepEqual(next.record.media.map(m=>m.assetId),[...extra,...value.views].map(m=>m.assetId))
  assert.deepEqual(next.providerMedia,before.providerMedia)
  assert.deepEqual(next.record.media.map(m=>m.source.page),[4,5,4])
  assert.deepEqual(core.resolveRecordState(next).media,next.record.media)
})
test('a provider replacement rejects drift, mixed source, unproved corrections, holds and incomplete views',()=>{
  for(const change of [
    x=>x.value.replacePage.revision++,x=>x.value.replacePage.hash=sha('wrong'),x=>x.value.replacePage.id=uid(),
    x=>x.value.replacePage.source.page++,x=>x.value.mapId=x.value.replacePage.source.mapId,
    x=>x.value.areaRevision++,x=>x.value.sectorRevision++,x=>x.doc.active=false,x=>x.doc.digest=sha('other'),
    x=>x.before.contributions[0].withdrawn=true,x=>x.before.contributions[0].unverified=true,
    x=>x.value.deleteMedia=true,x=>x.before.providerMedia=[],x=>x.before.reviewHold={},x=>x.before.pendingCorrections={},
    x=>x.events[0].fields=['media'],x=>x.events.splice(0),x=>x.events[0].head++,
    x=>x.value.views[0].source.order++,x=>x.value.views[1].source.sourceDocumentId=uid(),
    x=>x.value.views[1].hash=x.value.views[0].hash,x=>x.value.views[0].hash=x.value.replacePage.hash,
    x=>x.value.views.pop(),x=>x.value.views.shift(),x=>delete x.value.views[2].source.joins
  ]){
    const x=legacyMap()
    change(x)
    const prior=structuredClone(x.g)
    assert.throws(x.apply)
    assert.deepEqual(x.g,prior)
  }
})

function spread(id){
  const before=migratedSector(id),source=before.record.media[0].source
  const g=new Map([...structuredClone(graph),[id,before]])
  const view=(part)=>({hash:sha(uid()),crop:sha(uid()),receipt:sha(uid()),byteSize:90,assetId:uid(),source:{...source,...part}})
  const value={areaId:area,sectorRevision:g.get(sectorId).record.revision,areaRevision:g.get(area).record.revision,mapId:source.mapId,
    views:[view({page:5}),view({role:'FIGURE',joinedPages:[4,5],joins:[{pages:[4,5],evidence:'path and labels continue',reason:'one map'}]})]}
  const apply=()=>revise(g,make('sourceMapSpread',[[id,value,9]]),core).get(id)
  return {before,g,value,apply}
}
test('complete an existing original map at each place level without replacing its page',()=>{
  for(const id of [region,area,sectorId]){
    const {apply,before}=spread(id),after=apply()
    assert.equal(after.record.revision,10)
    assert.equal(after.record.media.length,3)
    assert.deepEqual(after.record.media[0],before.record.media[0])
    assert.deepEqual(after.record.media[2].source.joinedPages,[4,5])
  }
})
test('unrelated place, stale anchor, hold, mixed document, missing original and missing seam fail independently',()=>{
  const x=spread(other)
  assert.throws(x.apply,/Wrong map owner/)
  for(const change of [
    ({value})=>value.sectorRevision++,
    ({g})=>g.get(sectorId).reviewHold=true,
    ({value})=>value.views[0].source.sourceDocumentId=uid(),
    ({value})=>value.views.shift(),
    ({value})=>delete value.views[1].source.joins
  ]){
    const fixture=spread(area)
    change(fixture)
    assert.throws(fixture.apply)
  }
})
for(const managed of [false,true])test('join separate cards preserving both assets, provider managed '+managed,()=>{
  const {before,value,apply}=spread(area)
  const [page]=value.views.splice(0,1)
  const second=uid()
  before.corrections.media.push({...before.record.media[0],id:page.assetId,assetId:page.assetId,sha256:page.hash,
    source:{...page.source,mapId:second,order:1}})
  if(managed)before.providerMedia=[{provider:'CATALOG',placeId:area,revision:'1',
    media:structuredClone(before.corrections.media),assetIds:before.corrections.media.map(m=>m.id)}]
  before.record={...core.resolveRecordState(before),revision:9}
  value.adjoin=[second]
  const next=apply()
  assert.equal(next.record.media.length,3)
  assert(next.record.media.some(m=>m.sha256===page.hash&&m.assetId===page.assetId))
  assert.deepEqual(next.providerMedia,before.providerMedia)
  assert(next.record.media.every(m=>m.source.mapId===value.mapId))
})

test('administrative decisions have independent grant, status, catalogue membership and revision guards',async()=>{
  const {checkAdministrative}=await import('./guide-revision.mjs')
  const one={country:'country:ES',region:'region:nuts:ES24'},two={country:'country:FR',region:null}
  const choice={kind:'REGION',status:'MIXED',members:[one,two],citation:'Synthetic register, sheet 1',previous:null}
  const amend=(value,revision=1,anchor=region)=>make('administrative',[[region,value,revision]],anchor)
  const p=amend(choice)
  await checkAdministrative(p,core)
  const next=revise(graph,p,core).get(region)
  assert.deepEqual(next.record,{...graph.get(region).record,revision:2})
  assert.deepEqual(next.administrative.members,[one,two])
  const live=new Map(graph).set(region,next)
  assert.throws(()=>revise(live,p,core),/Stale/)
  assert.throws(()=>revise(live,amend(choice,2),core),/superseded/)
  assert.throws(()=>revise(graph,amend(choice,1,area),core),/grant/)
  assert.throws(()=>revise(graph,amend({...choice,members:[one,one]}),core),/distinct administrative/)
  assert.throws(()=>revise(graph,amend({...choice,status:'UNKNOWN'}),core))
  assert.throws(()=>revise(new Map(graph).set(region,{...graph.get(region),createdByHuman:true}),p,core))
  assert.throws(()=>revise(new Map(graph).set(region,{...graph.get(region),reviewHold:{requestId:uid()}}),p,core))
  await assert.rejects(checkAdministrative(amend({...choice,members:[{...one,country:two.country}]}),core),/mismatched/)
  const reset=revise(live,amend({...choice,previous:p.request,status:'UNKNOWN',members:[]},2),core).get(region)
  assert.equal(reset.administrative.status,'UNKNOWN')
  assert.deepEqual(reset.record.spatial,graph.get(region).record.spatial)
})

function webExample(repair=true){
  const x=legacyMap(),{value,before,events,target,anchor,g}=x
  const subjectId=uid(),[claim]=before.contributions
  claim.fields.sources=[{kind:'web',guide:null,title:'Example',sourceId,subjectId,url:'https://guide.example/'}]
  claim.key='rocksuite:'+sourceId+':'+target
  claim.fields.media=repair?before.record.media:[]
  if(!repair){
    delete value.replacePage
    delete claim.fields.container
  }
  delete before.providerMedia
  before.record={...core.resolveRecordState(before),revision:1}
  delete value.adjoin
  delete value.views
  const h=sha(uid()),item={sha256:h,assetId:[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-'),
    width:200,height:100,byteSize:322,mimeType:'image/jpeg'}
  const web={url:'https://www.guide.example/plate',gallery:1,entry:3,index:sha('archive'),source:sha('guide'),
    variant:'original',original:h,image:sha('rendition')}
  const asset={...item,web,receipt:digest({schemaVersion:1,contract:'rocksuite.photo-asset.receipt.v1',...item})}
  value.webMap={subjectId,caption:'Archive example',asset,purpose:'HISTORICAL',order:0}
  const create=()=>{
    const p=make('sourceMapSpread',[[target,value]],anchor)
    if(!repair){
      p.plan.actions[0].decision='enrich'
      p.review=digest(p.plan)
    }
    return packet(Buffer.from(JSON.stringify(p)))
  }
  return {...x,packet:create,apply:()=>revise(g,create(),core,new Map([['mapRepair',events]])).get(target)}
}
for(const repair of [false,true])test('one direct web original, explicit context and role, repair '+repair,()=>{
  const {before,apply,value}=webExample(repair),old=structuredClone(before)
  const next=apply(),[m]=next.record.media
  assert.deepEqual(before,old)
  assert.deepEqual(next.contributions,before.contributions)
  if(repair)assert.deepEqual(next.record.container.guideMaps.mapIds,[value.mapId])
  assert.equal(next.record.media.length,1)
  assert.equal(m.kind,'SOURCE_MAP')
  assert.equal(m.source.role,'WEB')
  assert.equal(m.source.purpose,'HISTORICAL')
  assert.equal(m.sha256,value.webMap.asset.web.original)
  assert.deepEqual(m.source.web,value.webMap.asset.web)
  assert(!('page' in m.source||'sourceDocumentId' in m.source||m.attribution.includes('PDF')))
  assert.throws(()=>core.editRecord(before,{expectedRevision:1,mutationId:uid(),patch:{media:[m]},reset:[]}),/archive receipt/)
  assert.throws(()=>core.RecordStateSchema.parse({...next,record:{...next.record,media:[{...m,source:{...m.source,page:1}}]}}))
})
test('web map requires exact archive, source, receipt, scope, ancestry and intact history',()=>{
  for(const mutate of [
    x=>x.value.webMap.asset.web.source=sha('other'), x=>x.value.webMap.asset.web.url='https://other.example/plate',
    x=>x.value.webMap.asset.web.variant='image', x=>x.value.webMap.asset.receipt=sha('wrong'),
    x=>x.value.webMap.asset.web.gallery=0,x=>x.value.webMap.subjectId=uid(),x=>x.value.webMap.order++,
    x=>x.value.webMap.purpose='SAFE',x=>x.value.replacePage.hash=sha('wrong'),x=>x.value.views=[],
    x=>x.value.areaRevision++,x=>x.value.sectorRevision++,x=>x.before.createdByHuman=true,
    x=>x.before.contributions[0].withdrawn=true,x=>x.events[0].fields=['media'],x=>x.events.length=0,
    x=>x.g.get(x.anchor).reviewHold={},x=>x.before.reviewHold={},x=>x.value.mapId=x.value.replacePage.source.mapId
  ]){
    const x=webExample()
    mutate(x)
    const snapshot=structuredClone(x.g)
    assert.throws(x.apply,undefined,String(mutate))
    assert.deepEqual(x.g,snapshot)
  }
})

function pageExample(){
  const target=uid(),anchor=uid(),namespace=uid(),document=uid()
  const before=state(target,'SECTOR',anchor,'Owner')[1],parent=state(anchor,'AREA',region,'Parent')[1]
  const placeId=namespace+':'+uid(),hash=sha(uid()),old=uid()
  const h=digest(['rockdb.source-map.v1',placeId,old,'PAGE',hash])
  const id=[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
  const source={sourceId:namespace,sourceDocumentId:document,mapId:old,order:0,page:8,role:'PAGE',crop:null}
  const page={id,assetId:id,kind:'SOURCE_MAP',provider:'CATALOG',versionId:null,status:'READY',
    sha256:hash,revision:2,byteSize:100,mimeType:'image/jpeg',problemIds:[],source}
  before.providerMedia=[{provider:'CATALOG',placeId,revision:'2',assetIds:[id],media:[structuredClone(page)]}]
  before.contributions[0].withdrawn=true
  before.corrections={name:'Owner',stage:'DEVELOPMENT_ADVANCED'}
  before.record={...core.resolveRecordState(before),revision:1}
  const g=new Map([...graph,[target,before],[anchor,parent]])
  const value=firstMap(anchor,1,1)
  for(const v of value.views)Object.assign(v.source,{sourceId:namespace,sourceDocumentId:document})
  const doc={document,digest:sha('guide'),active:true,legacy:true}
  const documents=[doc]
  const inspect=()=>mapDocument(before,1,namespace,'Example',sha('guide'),documents)
  value.documentPage={id,assetId:id,revision:2,hash,source:structuredClone(source)}
  const packet=()=>make('sourceMapSpread',[[target,value]],target,namespace)
  const apply=()=>revise(g,packet(),core,new Map([[namespace,documents]])).get(target)
  return {doc,documents,namespace,inspect,packet,value,apply,before,target,anchor,g}
}

function retainedExample(kind,precision='PRECISE',horizontalUncertaintyMetres=12){
  const {namespace,target,anchor,g,documents,value:{documentPage}}=pageExample()
  const {id,s}=rockExample(kind,target),claim=s.contributions[0],subjectId=uid()
  claim.key='climbing_ingest:'+namespace+':'+subjectId
  claim.fields.sources=[{sourceId:namespace,subjectId}]
  claim.withdrawn=true
  const previous={...claim.fields.spatial,precision,horizontalUncertaintyMetres}
  claim.fields.spatial=previous
  s.record.sources=[]
  const asset=uid()
  s.corrections={spatial:previous,stage:'DEVELOPMENT_ADVANCED',media:[
    {id:asset,kind:'PHOTO',provider:'ROCKDEV',assetId:asset,revision:1,problemIds:[],
      sha256:sha(asset),mimeType:'image/jpeg',byteSize:123,status:'READY'}]}
  s.derivations={parentId:target,grouping:{membership:'AUTOMATIC',nameComponents:[]}}
  s.record={...core.resolveRecordState(s),revision:6}
  g.set(id,s)
  const first=structuredClone(s)
  first.contributions[0].withdrawn=false
  delete first.corrections.spatial
  first.record=JSON.parse(JSON.stringify({...core.resolveRecordState(first),revision:5}))
  claim.revision++
  const plan={contract:'rockexplorer.retire-legacy-inputs.v1',items:{[id]:{rev:5,kind,parent:target,children:[]}}}
  const request={operation:'RETIRE_LEGACY_INPUTS',plan,before:{[id]:digest(first)},after:{[id]:digest(s)}}
  const receipt=digest(request)
  const audit=new Map([[id,[{head:6,revision:6,field:'spatial',machine:true}]],
    ['rockDocuments',documents],['retainedRock',[{id,head:6,sector:target,claim:claim.key,retired:6,receipt,
      prior:first,withdrawn:structuredClone(s),before_hash:digest(first),after_hash:digest(s)}]]])
  const withdrawal={previous,providerRetirement:{revision:6,receipt},sectorPage:documentPage,area:{id:anchor,revision:1},region:{id:region,revision:1}}
  const value={kind,...unknown,withdraw:structuredClone(withdrawal)}
  const apply=()=>revise(g,make('cartography',[[id,value,6]],target,namespace),core,audit)
  return {id,s,g,value,apply,audit,target,anchor,namespace,doc:documents[0],first,request}
}

async function seedRetainedRock(db,url){
  const fixture=retainedExample('BOULDER')
  await seedPageProof(db,url,fixture)
  const {id,s,g,target,anchor,value,namespace}=fixture
  for(const key of [anchor,target]){
    const seed=g.get(key)
    await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[key,seed])
    await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CREATE','service:rockingest',$3,$4)",[key,seed,uid(),uid()])
  }
  const {first,request}=fixture
  const snapshot=uid(),seal=digest(first),mutation=uid(),actor='service:rockexplorer:retire-legacy-inputs'
  const payload={type:'places',data:{position:first.record.spatial.point,footprint:null}}
  await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,6,$2)',[id,s])
  await db.query("INSERT INTO climbing.backfills(snapshot_id,snapshot_sha256,receipt) VALUES($1,$2,'{}')",[snapshot,seal])
  await db.query("INSERT INTO climbing.imported_records VALUES($1,'rockdb',$2,'1',$3,$4,$5)",
    [id,'places:PUBLIC:'+first.contributions[0].key.slice('climbing_ingest:'.length),digest(payload),payload,snapshot])
  await db.query("INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,request,response) VALUES($1,$2,$3,$4,$5)",
    [actor,mutation,digest(request),request,{mutationId:mutation,hash:digest(request),records:[id]}])
  await db.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
    VALUES($1,5,$2,'CREATE','migration:climbing-core',$3,$4),($1,6,$5,'SOURCE_WITHDRAWAL',$6,$7,$8)`,
    [id,first,snapshot,seal,s,actor,mutation,'owner-cutover:'+digest(request)])
  const native={id,position_source:'CATALOG',location:first.record.spatial.point}
  const client=await db.connect()
  try{
    for(const delta of [{last_human_editor_id:uid()},{position_source:'MANUAL'},{}]){
      await client.query('BEGIN')
      try{
        const row={type:'boulders',data:{...native,...delta}}
        await client.query("INSERT INTO climbing.imported_records VALUES($1,'rockdev',$2,'1',$3,$4,$5)",
          [id,'boulders:'+id,digest(row),row,snapshot])
        assert.equal((await client.query(retainedRockSQL,[id])).rowCount,Object.keys(delta).length?0:1)
      }finally{await client.query('ROLLBACK')}
    }
  }finally{client.release()}
  value.withdraw.region.revision=Number((await db.query('SELECT revision FROM climbing.records WHERE id=$1',[region])).rows[0].revision)
  return make('cartography',[[id,value,6]],target,namespace)
}

for(const kind of ['CLIFF','BOULDER'])test('retained rock withdrawal requires independent active sector evidence '+kind,()=>{
  const {id,s,g,apply,target,anchor}=retainedExample(kind)
  const children=[originalClimb(),originalClimb()]
  for(const [i,child] of children.entries()){
    const r=child.s.record
    r.parentId=id
    Object.assign(r.climb,{rockId:id,sectorId:target,areaId:anchor})
    if(!i)r.spatial=empty
    g.set(child.id,child.s)
  }
  const before=structuredClone(g)
  const changes=apply(),next=changes.get(id)
  assert.deepEqual(g,before)
  assert.deepEqual([...changes.keys()],[id])
  assert.deepEqual(next.contributions,s.contributions)
  assert.deepEqual(next.record,{...s.record,revision:7,spatial:{...empty,
    evidenceIds:['rockingest:cartography:v1','basis:unknown',sha(id),sha('guide')]}})
  const index=viewer(new Map([...g,...changes]))
  assert.deepEqual(index.item(id).media.map(m=>m.sha256),s.record.media.map(m=>m.sha256))
  const [unplaced,independent]=children
  for(const items of [[id,...children.map(c=>c.id)].map(k=>index.item(k)),
      index.snapshot({within:target}).items,index.exportPage({within:target}).items]){
    for(const key of [id,unplaced.id]){
      const row=items.find(item=>item.id===key)
      assert.equal(row.geometry,null)
      assert.equal(row.extent,null)
      assert.equal(row.view.located,false)
      assert.equal(row.view.record.spatial.point,null)
    }
    const leaf=items.find(item=>item.id===independent.id)
    assert.equal(leaf.view.located,true)
    assert.deepEqual(leaf.view.record.spatial.point,independent.s.record.spatial.point)
  }
  assert(!index.page({bounds:'9.9,19.9,10.1,20.1'}).items.some(item=>item.id===id))
})

test('a retained position with no reported uncertainty stays in history without a guessed replacement',()=>{
  for(const kind of ['BOULDER','CLIFF']){
    const {id,apply,s}=retainedExample(kind,'APPROXIMATE',null)
    const next=apply().get(id)
    assert.deepEqual(next.contributions,s.contributions)
    assert.equal(next.contributions[0].fields.spatial.horizontalUncertaintyMetres,null)
    assert.deepEqual(next.contributions[0].fields.spatial.point,point)
    assert.equal(next.record.spatial.point,null)
    assert.equal(next.record.spatial.horizontalUncertaintyMetres,null)
  }
})

test('retirement evidence cannot cross from a sealed tree to cartography or back',()=>{
  const {id,g,value,target,namespace,audit}=retainedExample('CLIFF')
  const {kind,sectorRevision,...geometry}=value
  const p=make('placeTree',[[id,{mode:'locate',kind,geometry},6]],target,namespace)
  assert.throws(()=>projectTree(g,p,core,audit),/separate cartography/)
  const f=retiredFixture(),tree=retirementTree([f])
  const amend=make('cartography',[[f.id,{...f.action[1].geometry,kind:'BOULDER',sectorRevision},7]])
  assert.throws(()=>revise(tree.g,amend,core,tree.audit),/sealed placeTree/)
})

test('retained rock rejects altered observations, incomplete provenance, unrelated maps and protected history',()=>{
  for(const change of [
    x=>x.value.withdraw.providerRetirement.revision++,x=>x.value.withdraw.providerRetirement.receipt=sha('other'),
    x=>x.audit.get('retainedRock')[0].prior.record.revision++,x=>x.audit.get('retainedRock')[0].after_hash=sha('other'),
    x=>x.audit.get(x.id)[0].revision--,x=>x.audit.get(x.id).push({...x.audit.get(x.id)[0]}),
    x=>x.audit.delete('retainedRock'),x=>x.audit.get('retainedRock')[0].head++,
    x=>x.audit.get(x.id)[0].machine=false,x=>x.audit.get('rockDocuments')[0].active=false,
    x=>x.audit.get('rockDocuments')[0].digest=sha('other'),x=>x.s.reviewHold={},
    x=>x.s.pendingCorrections={},x=>x.s.confirmations=[{field:'spatial'}],x=>x.s.createdByHuman=true,
    ...['MANUAL','GPS','MERGIN'].map(method=>x=>{
      const measurement={method,observedAt:null}
      x.s.record.spatial.measurement=measurement
      x.value.withdraw.previous.measurement=measurement
    }),
    x=>x.s.contributions[0].withdrawn=false,
    x=>x.s.contributions[0].fields.sources[0].sourceId=uid(),x=>x.g.get(x.target).providerMedia=[],
    x=>x.g.get(x.target).pendingUpdate={},x=>x.g.get(x.anchor).record.revision++,
    x=>x.value.withdraw.sectorPage.source.mapId=uid(),x=>x.value.withdraw.previous.precision='SKETCH',
    x=>x.value.sectorRevision++,x=>x.value.point=point,x=>x.value.footprint=footprint,
    x=>x.value.horizontalUncertaintyMetres=1]){
    const fixture=retainedExample('BOULDER')
    change(fixture)
    assert.throws(fixture.apply,undefined,String(change))
  }
})

test('document PAGE and independent active proof allow a separate map without restoring withdrawn citations',()=>{
  const {doc,inspect,before,value,apply}=pageExample()
  assert.deepEqual(inspect(),{basis:'PROVIDER_PAGE',sourceDocumentId:doc.document,documentPages:[value.documentPage]})
  const next=apply()
  assert.deepEqual(next.record.sources,[])
  assert.deepEqual(next.record.media.filter(m=>m.source.mapId!==value.mapId),before.record.media)
  assert.deepEqual(next.providerMedia,before.providerMedia)
  assert.deepEqual(next.contributions,before.contributions)
  assert.equal(next.record.media.length,3)
  assert.equal(next.record.revision,2)
})

test('an unrelated, stale, withdrawn or protected document cannot license a map',()=>{
  for(const change of [
    x=>x.documents.pop(), x=>x.doc.active=false, x=>x.doc.digest=sha('other'), x=>x.doc.document=uid(),
    x=>x.documents.push({...x.doc,document:uid()}), x=>x.documents.push({...x.doc,digest:sha('other')}),
    x=>x.value.documentPage.source.sourceId=uid(), x=>x.value.documentPage.hash=sha('other'),
    x=>x.value.documentPage.revision++, x=>x.value.views[0].source.sourceDocumentId=uid(),
    x=>x.value.mapId=x.value.documentPage.source.mapId, x=>x.value.adjoin=[x.value.documentPage.source.mapId],
    x=>x.value.views[0].source.page=x.value.documentPage.source.page, x=>delete x.value.documentPage,
    x=>x.before.providerMedia[0].placeId=x.namespace+':'+uid(), x=>x.before.providerMedia[0].media=[],
    x=>x.before.reviewHold={}, x=>x.before.corrections.media=[], x=>x.before.createdByHuman=true,
    x=>x.before.suppressedMediaIds=[x.value.documentPage.id], x=>x.before.record.revision++,
    x=>x.before.record.media[0].visibility='PRIVATE',x=>x.before.record.media[0].status='MISSING'
  ]){
    const x=pageExample()
    change(x)
    const snapshot=structuredClone(x.before)
    assert.throws(x.apply,String(change))
    assert.deepEqual(x.before,snapshot)
  }
})

test('tree source identity requires the exact active creation claim and digest',()=>{
  for(const id of [area,sectorId]){
    const g=structuredClone(graph),s=g.get(id),c=s.contributions[0]
    c.key='rockingest:tree:'+id
    c.claimIds=[sha('assessment'),sha('guide')]
    c.fields.sources=[{sourceId,subjectId:id,guide:'Example'}]
    s.record={...core.resolveRecordState(s),revision:1}
    const inspect=()=>mapDocument(s,1,sourceId,'Example',sha('guide'),[])
    assert.deepEqual(inspect(),{basis:'TREE_PDF',sourceDocumentId:exampleDocument()})
    const apply=()=>revise(g,make('sourceMapSpread',[[id,firstMap(area,1,1)]]),core,new Map([[sourceId,[]]])).get(id)
    assert.deepEqual(apply().contributions,s.contributions)
    c.claimIds[1]=sha('other')
    assert.throws(apply,/tree document/)
    c.claimIds[1]=sha('guide')
    c.withdrawn=true
    assert.throws(inspect)
  }
})

async function seedPageProof(db,url,{namespace,doc}){
  assert(url.hostname==='127.0.0.1'&&/^\/cartography_[a-f0-9]{32}$/.test(url.pathname))
  const id=uid(),revisionId=uid(),sourceSystem='CLIMBING_INGEST'
  const payload={contract:'rockingest.approved-facts.v2',sourceSystem,sourceId:namespace,
    sourceDocumentId:doc.document,sourceSha256:doc.digest}
  const proof={sources:[{sourceDocumentId:doc.document,sha256:doc.digest}]}
  const receipt={contract:'catalog.approved-delivery.receipt.v2',id,payloadSha256:digest(payload),revisionIds:[revisionId]}
  await db.query(`INSERT INTO climbing.source_deliveries VALUES
    ($1,$2,$3,$4,$5,$6,$7,'SYSTEM','service:rockingest',$8,$9,now())`,
    [id,sourceSystem,namespace,uid(),uid(),digest(payload),payload,proof,receipt])
  const observationId=uid(),sourceSubjectId=uid(),factSha256=sha(uid())
  const fact={revisionId,observationId,sourceSubjectId,factSha256,operation:'upsert',uncertain:false,
    citation:{sourceDocumentId:doc.document}}
  await db.query(`INSERT INTO climbing.source_revisions
    (source_system,source_id,observation_id,revision_id,revision,source_subject_id,field,
    scanner_derived,fact_sha256,fact,delivery_id,received_at) VALUES($1,$2,$3,$4,1,$5,'name',false,$6,$7,$8,now())`,
    [sourceSystem,namespace,observationId,revisionId,sourceSubjectId,factSha256,fact,id])
  const rows=async()=>(await db.query(mapDocumentSQL,[namespace])).rows
  assert.deepEqual(await rows(),[{...doc,active:false}])
  await db.query('INSERT INTO climbing.source_heads VALUES ($1,$2,$3,$4)',[sourceSystem,namespace,observationId,revisionId])
  assert.deepEqual(await rows(),[doc])
}

test('uncited authorized edition binds a new citation and map, preserves legacy media and fails closed',()=>{
  for(const id of [region,area,sectorId]){
    const g=structuredClone(graph),s=citeMap(g.get(id))
    const old=revise(g,make('sourceMapSpread',[[id,firstMap(area,1,1)]]),core,new Map([[sourceId,[]]])).get(id)
    const namespace=uid(),original=sha('guide'),proof=[{guide:'Example'}],guide='Example'
    const inventory=new Map([[namespace,[]],['mapEdition',proof],['mapRepair',[
      {head:2,revision:2,fields:['media'],imported:true,automated:false}]]])
    const inspect=()=>mapDocument(old,2,namespace,guide,original,[],proof)
    assert.deepEqual(inspect(),{basis:'TREE_NAMESPACE',sourceDocumentId:exampleDocument(),requiresAssessment:true})
    const value=firstMap(area,id===area?2:1,id===sectorId?2:1)
    value.edition={basis:'TREE_NAMESPACE',sourceDocumentId:exampleDocument(),purpose:'HISTORICAL'}
    for(const v of value.views)Object.assign(v.source,{sourceId:namespace,order:2})
    // Simulate a distinct legacy PDF, including the corrected media snapshot.
    const former=uid()
    for(const m of [...old.record.media,...old.corrections.media])m.source.sourceDocumentId=former
    g.set(id,old)
    const apply=()=>revise(g,make('sourceMapSpread',[[id,value,2]],sectorId,namespace),core,inventory).get(id)
    const before=structuredClone(old),next=apply()
    assert.equal(next.record.revision,3)
    assert.equal(next.record.sources.length,s.record.sources.length+1)
    assert.deepEqual(next.record.spatial,old.record.spatial)
    assert.deepEqual(next.contributions.at(-1).claimIds,[sha(id),original,exampleDocument(),'TREE_NAMESPACE'])
    assert.equal(mapDocument(next,3,namespace,guide,original,[]).sourceDocumentId,exampleDocument())
    assert.throws(()=>mapDocument(next,3,namespace,guide,sha('wrong'),[]))
    for(const mutate of [
      ()=>proof[0].guide='Other',()=>inventory.get('mapRepair')[0].imported=false,
      ()=>value.edition.purpose='PERMISSION',()=>value.views[0].source.sourceDocumentId=uid(),
      ()=>value.edition.sourceDocumentId=uid(),()=>value.adjoin=[],()=>value.areaRevision++,
      ()=>old.reviewHold=true,()=>old.createdByHuman=true,()=>old.record.revision++,
      ()=>inventory.set(namespace,[{active:false,digest:original,document:exampleDocument()}]),
      ()=>old.corrections.presentation={mediaOrder:[],numberingRevision:0,numberingPending:false,stableCode:null,photoId:null,documentId:null}]){
      const saved=structuredClone([proof,inventory,value,old])
      mutate()
      assert.throws(apply)
      const [docs,history,v,state]=saved
      proof.splice(0,proof.length,...docs)
      for(const [k,h] of history)inventory.set(k,k==='mapEdition'?proof:h)
      for(const [a,b] of [[value,v],[old,state]]){
        for(const k of Object.keys(a))delete a[k]
        Object.assign(a,b)
      }
    }
    assert.deepEqual(old,before)
  }
})

function retiredFixture(kind='BOULDER'){
  const {id,s,withdraw:{previous}}=rockExample(kind)
  const {id:k,s:child,value:{subjectId}}=originalClimb(kind==='BOULDER'?'PROBLEM':'ROUTE')
  const photo=sha(uid()),evidence=sha(uid()),receipt=sha(uid())
  const media=[{id:'guide-photo:'+photo,sha256:photo,assetId:uid(),kind:'PHOTO',revision:1,
    problemIds:[k],provider:'CATALOG',status:'READY'}]
  child.record={...child.record,revision:4,parentId:id,climb:{...child.record.climb,rockId:id},media,spatial:empty}
  const claim={...child.contributions[0],key:'guide_index:'+k,claimIds:[evidence]}
  claim.fields={...claim.fields,parentId:sectorId,climb:{...claim.fields.climb,ownership:'SECTOR',rockId:null},spatial:empty}
  child.contributions=[claim]
  child.corrections={parentId:id,climb:child.record.climb,media}
  const legacy={...s.contributions[0],key:'climbing_ingest:'+uid()}
  const prior={...s,contributions:[legacy],record:{...s.record,revision:5}}
  const withdrawn={...s,corrections:{spatial:previous,stage:s.record.stage},
    contributions:[{...legacy,revision:2,withdrawn:true}],record:{...s.record,revision:6,sources:[]}}
  const holder={...withdrawn,record:{...withdrawn.record,revision:7,media},corrections:{...withdrawn.corrections,media}}
  const retired={child:{id:k,revision:4,subjectId,evidence},revision:6,receipt,photo}
  const proof={holder:id,head:7,child:k,child_head:4,retired:6,receipt,claim:structuredClone(claim),
    prior,withdrawn,before_hash:digest(prior),after_hash:digest(withdrawn),continuous:true,child_verified:true}
  const {sectorRevision,...geometry}={...unknown,withdraw:{previous,retired}}
  const action=[id,{mode:'locate',kind,geometry},7]
  return {id,k,holder,child,retired,proof,action,event:{field:'spatial',head:7,revision:'6',machine:true}}
}
function retirementTree(fixtures){
  const g=structuredClone(graph),audit=new Map([['retiredPositions',fixtures.map(f=>f.proof)]])
  for(const f of fixtures){
    g.set(f.id,f.holder).set(f.k,f.child)
    audit.set(f.id,[f.event])
  }
  const {sectorRevision,...geometry}=pos
  const p=make('placeTree',[...fixtures.map(f=>f.action),[area,{mode:'locate',kind:'AREA',geometry}],
    [sectorId,{mode:'locate',kind:'SECTOR',geometry:{...geometry,point:{type:'Point',coordinates:[9,19]}}}]])
  return {g,p,audit}
}
test('retired positions bind distinct children, sealed branch and saved extent without a source revival',()=>{
  const fixtures=[retiredFixture(),retiredFixture('CLIFF')],{g,p,audit}=retirementTree(fixtures)
  const before=structuredClone(g)
  const {tree}=projectTree(g,p,core,audit)
  assert.equal(tree.dependencies,3)
  assert.throws(()=>revise(g,p,core,audit),/Preview/)
  p.plan.context.seal=tree.seal
  p.review=digest(p.plan)
  const changes=revise(g,packet(Buffer.from(JSON.stringify(p))),core,audit)
  assert.deepEqual(g,before)
  assert.equal(changes.size,4)
  assert.deepEqual(changes.get(area).record.spatial.point,point)
  assert.deepEqual(changes.get(sectorId).record.spatial.point.coordinates,[9,19])
  const result=new Map([...g,...changes]),index=viewer(result)
  assertClimbingGraph([...result.values()].map(s=>s.record))
  const saved=index.snapshot({within:region}).items
  for(const {id,k,holder,retired} of fixtures){
    const next=changes.get(id)
    const born=core.newSourceRecord(k,g.get(k).contributions[0])
    assert.equal(born.record.revision,1)
    assert.equal(born.record.parentId,sectorId)
    assert.deepEqual(tree.effects.find(x=>x.id===id).retiredPosition,retired)
    assert.deepEqual(next,{...holder,corrections:{...holder.corrections,spatial:next.record.spatial},
      record:{...holder.record,revision:8,spatial:next.record.spatial}})
    assert.deepEqual(next.record.spatial,{...empty,evidenceIds:['rockingest:cartography:v1','basis:unknown',sha(id),p.original]})
    assert(!changes.has(k))
    for(const entry of [index.item(id),saved.find(x=>x.id===id),index.exportPage({within:id}).items.find(x=>x.id===id)]){
      assert.equal(entry.geometry,null)
      assert.equal(entry.extent,null)
      assert.equal(entry.view.record.spatial.point,null)
    }
  }
  g.get(fixtures[0].k).record.description='Changed'
  assert.throws(()=>revise(g,p,core,audit),/Tree changed/)
})
test('retirement proof cannot substitute a holder, claim, observation, photo, receipt, branch or manual decision',()=>{
  for(const mutate of [
    f=>f.proof.continuous=false,f=>f.proof.child_verified=false,f=>f.proof.holder=uid(),f=>f.proof.child=uid(),
    f=>f.proof.before_hash=sha('wrong'),f=>f.proof.withdrawn.record.revision++,
    f=>f.retired.receipt=sha('different'),f=>f.retired.revision++,f=>f.retired.child.revision++,
    f=>f.retired.child.evidence=sha('other'),f=>f.retired.child.subjectId=uid(),f=>f.retired.photo=sha('other'),
    f=>f.holder.confirmations=[{field:'spatial'}],f=>f.holder.createdByHuman=true,f=>f.holder.reviewHold={},
    f=>f.holder.pendingCompletion={},f=>f.child.pendingCorrections={},f=>f.event.machine=false,
    f=>f.event.head++,f=>f.holder.record.revision++,f=>f.holder.record.sources=f.child.record.sources,
    f=>f.child.contributions[0].withdrawn=true,f=>f.child.record.parentId=rock,f=>f.child.record.climb.areaId=uid(),
    f=>f.holder.record.spatial={...f.holder.record.spatial,measurement:{method:'MANUAL'}},
    f=>f.holder.record.spatial={...f.holder.record.spatial,measurement:{method:'GNSS'}},
    f=>f.action[1].geometry.withdraw.previous={...empty},f=>f.action[1].mode='move',
    f=>f.holder.record.sourceResolution={unresolved:['spatial']},f=>f.child.record.media=[]
  ]){
    const f=retiredFixture()
    mutate(f)
    const {g,p,audit}=retirementTree([f])
    assert.throws(()=>projectTree(g,p,core,audit),undefined,String(mutate))
  }
  const f=retiredFixture(),{g,p,audit}=retirementTree([f])
  assert.throws(()=>projectTree(g,p,core),/retirement/)
  g.get(region).reviewHold={}
  assert.throws(()=>projectTree(g,p,core,audit),/hold/)
  assert.throws(()=>revise(g,amend([[f.id,{...f.action[1].geometry,kind:'BOULDER',sectorRevision:1},7]]),core,audit))
})

// Exercise the real journal lookup and signed publish/lookup path only inside
// the disposable cartography database. The retained inventory signer has its
// own isolated synthetic receipt tests in test_formation_index.py.
async function signedRetiredFixture(db,store){
  const {id,k,child,holder,proof,action,retired}=retiredFixture()
  const {prior,withdrawn}=proof
  const change=(state,op,actor,mutation,decision)=>db.query(
    'INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [state.record.id,state.record.revision,state,op,actor,mutation,decision])
  await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3),($4,$5,$6)',
    [id,holder.record.revision,holder,k,child.record.revision,child])
  const snapshot=uid()
  await db.query("INSERT INTO climbing.backfills(snapshot_id,snapshot_sha256,receipt) VALUES($1,$2,'{}')",[snapshot,digest(prior)])
  await change(prior,'CREATE','migration:climbing-core',snapshot,digest(prior))
  const event=async(actor,operation,before,after,plan,decision,op)=>{
    const mutation=uid(),key=after.record.id
    const request={operation,plan,before:{[key]:digest(before)},after:{[key]:digest(after)}}
    const hash=digest(request)
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,mutation,hash,{hash,records:[key],mutationId:mutation},request])
    await change(after,op,actor,mutation,decision)
    return hash
  }
  const plan={contract:'rockexplorer.retire-legacy-inputs.v1',items:{[id]:{rev:5,kind:'BOULDER',parent:sectorId,children:[k]}}}
  retired.receipt=await event('service:rockexplorer:retire-legacy-inputs','RETIRE_LEGACY_INPUTS',prior,
    withdrawn,plan,'owner-cutover:'+digest(plan),'SOURCE_WITHDRAWAL')
  await change(holder,'MEDIA','service:rockexplorer:guide-trace',uid(),uid())
  const born=core.newSourceRecord(k,child.contributions[0])
  await change(born,'CREATE','service:rockingest',uid(),uid())
  const attached={...child,record:{...child.record,media:[],revision:2},corrections:{parentId:id,climb:child.record.climb}}
  await event('service:rockexplorer:guide-problem-rebuild','RESOLVE_GUIDE_PROBLEM_ROCKS',born,attached,[],uid(),'SOURCE_WITHDRAWAL')
  const illustrated={...child,record:{...child.record,revision:3}}
  await event('service:rockexplorer:guide-photos','PUBLISH_VERIFIED_GUIDE_PHOTOS',attached,illustrated,
    {},'guide-photos:'+sha('proof'),'MEDIA')
  await event('service:rockexplorer:guide-photos','PUBLISH_VERIFIED_GUIDE_PHOTOS',illustrated,child,
    {},'guide-photos:'+sha('next'),'MEDIA')
  const inspect=(await db.query(inspectSpatialSQL,[[id]])).rows[0].result
  assert.deepEqual(inspect.providerRetirement,{revision:6,receipt:retired.receipt})
  assert.equal(inspect.historyCheck,'MACHINE_CHAIN')
  const history=async()=>new Map([[id,(await db.query(spatialSQL,[[id]])).rows],
    ['retiredPositions',(await db.query(retiredPositionSQL,[[id],[k]])).rows]])
  const g=await store.loadGraph(db),p=make('placeTree',[action])
  p.plan.context.revision=g.get(sectorId).record.revision
  p.plan.context.seal=projectTree(g,p,core,await history()).tree.seal
  p.review=digest(p.plan)
  return p
}

async function chapterFixture(){
  const {inspectChapter}=await import('./guide-revision.mjs')
  const {generateKeyPairSync,sign}=await import('node:crypto')
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  const verifier=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('hex')
  const guide='Example',original=sha('guide')
  // Independent UUIDv5 vectors for both deployed registries.
  const index='0ad7e2b4-cb93-5cae-b742-6de449ff10f1',atlas='cf9a025f-f237-5f51-8945-b5b277efa84d'
  const document='6bd6018d-8224-5ba1-abb7-68b0d2c4ffb6'
  const registration={file:'Chapter IV',number:4,total:6,editionId:sha('edition')}
  const subject=id=>{
    const h=createHash('sha1').update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8','hex'))
      .update('rockingest:guide-index:v1:'+JSON.stringify(['subject',id,original])).digest('hex')
    return [h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),((parseInt(h[16],16)&3)|8).toString(16)+h.slice(17,20),h.slice(20,32)].join('-')
  }
  const receipt=binding=>{
    const delivery=sha(uid()),inspectionId=uid()
    const signature=sign(null,Buffer.from(core.canonicalValue(['rockingest.map-chapter.v1',delivery,inspectionId,binding])),privateKey).toString('hex')
    return {binding,delivery,inspectionId,verifier,signature}
  }
  const source=id=>({kind:'file',sourceId:index,subjectId:subject(id),guide,title:guide,url:null})
  return {inspectChapter,index,atlas,guide,original,document,registration,receipt,source}
}

test('signed chapters keep independent atlas documents and original index credits on new area and sector groups',async()=>{
  const {inspectChapter,index,atlas,guide,original,document,registration,receipt,source}=await chapterFixture()
  for(const id of [area,sectorId,region]){
    const g=structuredClone(graph),s=citeMap(g.get(id))
    s.contributions[0].fields.sources=[source(id)]
    s.record={...core.resolveRecordState(s),revision:1}
    const before=structuredClone(s),witnessId=uid()
    const page={id:uid(),assetId:uid(),hash:sha(uid()),source:{sourceId:atlas,sourceDocumentId:document,
      page:7,mapId:uid(),role:'PAGE',order:0,crop:null}}
    const witness={id:witnessId,revision:6,pages:[page],sources:[source(witnessId)]}
    const audit={revision:1,head:1,fields:[]}
    const h=new Map([[atlas,[]],['mapChapter',[witness]],['mapRepair',[audit]]])
    const inspect=()=>inspectChapter(s,{id,revision:1,guide,mapSourceId:atlas},original,{...registration,witnessId},h)
    const binding=inspect()
    assert.equal(binding.sourceDocumentId,document)
    assert.equal(binding.addCitation,true)
    const value={...firstMap(area,1,1),chapter:receipt(binding)}
    for(const v of value.views)Object.assign(v.source,{sourceId:atlas,sourceDocumentId:document})
    const apply=()=>revise(g,make('sourceMapSpread',[[id,value]],sectorId,atlas),core,h).get(id)
    const next=apply()
    assert.deepEqual(next.record.sources.filter(x=>x.sourceId!==atlas),s.record.sources)
    assert.equal(next.record.sources.find(x=>x.sourceId===atlas).subjectId,binding.subjectId)
    assert.deepEqual(next.record.media.map(m=>m.source),value.views.map(v=>v.source))
    assert.deepEqual(next.record.spatial,s.record.spatial)
    assert.deepEqual(next.contributions.at(-1).claimIds,[sha(id),original,document,'ATLAS_PAGE'])
    assert.equal(next.record.revision,2)
    for(const mutate of [()=>value.chapter.binding.file='Other',()=>value.chapter.signature='0'.repeat(128),
      ()=>value.views[0].source.sourceDocumentId=uid(),()=>value.views[1].source.sourceId=index,
      ()=>value.adjoin=[],()=>witness.revision++,()=>witness.pages=[],()=>witness.sources[0].subjectId=uid(),
      ()=>audit.fields=['media'],()=>s.reviewHold={},()=>s.corrections.sources=[],
      ()=>h.set(atlas,[{document,digest:sha('other'),active:true}])]){
      const saved=structuredClone([value,witness,audit,s])
      mutate()
      assert.throws(apply)
      for(const [i,obj] of [value,witness,audit,s].entries()){
        for(const k of Object.keys(obj))delete obj[k]
        Object.assign(obj,saved[i])
      }
      h.set(atlas,[])
    }
    assert.deepEqual(s,before)
    const updated=new Map(g).set(id,next)
    const refreshed=new Map(h).set('mapRepair',[{head:2,revision:2,fields:['media'],automated:true}])
    const second=inspectChapter(next,{id,revision:2,guide,mapSourceId:atlas},original,
      {...registration,witnessId},refreshed)
    assert.equal(second.addCitation,false)
    assert.deepEqual(second.existingViews.map(m=>m.role),['PAGE','FIGURE'])
    const extra={...firstMap(area,id===area?2:1,id===sectorId?2:1),chapter:receipt(second)}
    for(const v of extra.views)Object.assign(v.source,{sourceId:atlas,sourceDocumentId:document,order:2})
    const attach=()=>revise(updated,make('sourceMapSpread',[[id,extra,2]],sectorId,atlas),core,refreshed).get(id)
    assert.throws(attach,/distinct full pages/)
    for(const v of extra.views)Object.assign(v.source,{page:5,printedPage:84})
    const more=attach()
    assert.deepEqual(more.contributions,next.contributions)
    assert.deepEqual(more.record.media.slice(0,2),next.record.media)
    // The local index can prove an unlinked arrival without borrowing the atlas source.
    if(id===sectorId){
      h.set('mapChapter',[{id,revision:1,pages:[],sources:[source(id)]}])
      h.set(index,[])
      const proof=receipt(inspectChapter(s,{id,revision:1,guide,mapSourceId:index},original,
        {...registration,witnessId:id,editionId:null},h))
      assert.equal(proof.binding.sourceDocumentId,'d4f466ea-550d-5520-9871-0a42e2c8bff1')
      assert.equal(proof.binding.addCitation,false)
      const group={...firstMap(area,1,1),chapter:proof}
      for(const v of group.views)Object.assign(v.source,{sourceId:index,sourceDocumentId:proof.binding.sourceDocumentId})
      const local=revise(g,make('sourceMapSpread',[[id,group]],sectorId,index),core,h).get(id)
      assert.deepEqual(local.contributions,s.contributions)
      h.set('arrivalDocuments',[]).set('arrivalInUse',false)
      const v=areaEvidence(parking,id)
      v.witness.chapter=proof
      const park=()=>revise(g,make('walkingNetwork',[[lot,v,0]],area,index),core,h).get(lot)
      assert.deepEqual(park().record.sectorIds,[])
      v.witness.chapter=value.chapter
      assert.throws(park)
    }
  }
})

// Synthetic owner receipt from the original atlas import. Retain the distinct
// page and asset identities. No provider snapshot or delivery ledger exists.
async function chapterPackets(db,parent){
  const {inspectChapter,index,atlas,guide,original,document,registration,receipt,source}=await chapterFixture()
  const {mapChapterSQL,mapRepairSQL}=await import('./guide-revision.mjs')
  const [place,child,witnessId]=[uid(),uid(),uid()],g=new Map()
  for(const [id,s] of [state(place,'AREA',parent,'Chapter area'),state(child,'SECTOR',place,'Chapter sector'),
      state(witnessId,'SECTOR',place,'Original witness')]){
    citeMap(s)
    s.contributions[0].fields.sources=[source(id)]
    s.record={...core.resolveRecordState(s),revision:1}
    g.set(id,s)
    await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,s])
    await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CREATE','service:rockingest',$3,$4)",[id,s,uid(),uid()])
  }
  const page={id:uid(),assetId:uid(),kind:'SOURCE_MAP',provider:'CATALOG',status:'READY',revision:1,
    problemIds:[],sha256:sha(uid()),byteSize:90,mimeType:'image/jpeg',attribution:guide,
    source:{sourceId:atlas,sourceDocumentId:document,mapId:uid(),role:'PAGE',order:0,page:7,crop:null}}
  const mutation=uid(),patch={media:[page]},actor='service:rockexplorer:guide-photos'
  const updated=core.editRecord(g.get(witnessId),{expectedRevision:1,mutationId:mutation,patch,reset:[]})
  const request={operation:'REVIEW_GUIDE_PLACEMENT_AND_MEDIA',manifest:sha(uid()),changes:{[witnessId]:patch},
    after:{[witnessId]:digest(updated)}}
  await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,request,response) VALUES($1,$2,$3,$4,$5)',
    [actor,mutation,digest(request),request,{}])
  await db.query('UPDATE climbing.records SET revision=2,state=$2 WHERE id=$1',[witnessId,updated])
  await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,2,$2,'MEDIA',$3,$4,$5)",
    [witnessId,updated,actor,mutation,'guide-photos:'+digest(request)])
  const inspect=async(id,mapSourceId,witness)=>{
    const history=new Map([[mapSourceId,[]],['mapChapter',(await db.query(mapChapterSQL,[witness])).rows],
      ['mapRepair',(await db.query(mapRepairSQL,[id])).rows]])
    return receipt(inspectChapter(g.get(id),{id,revision:1,guide,mapSourceId},original,
      {...registration,witnessId:witness},history))
  }
  const park=areaEvidence(parking,child,(await db.query('SELECT revision FROM climbing.records WHERE id=$1',[parent])).rows[0].revision)
  park.region={id:parent,revision:Number(park.region.revision)}
  park.witness.chapter=await inspect(child,index,child)
  const map=firstMap(place,1,1)
  map.chapter=await inspect(place,atlas,witnessId)
  for(const v of map.views)Object.assign(v.source,{sourceId:atlas,sourceDocumentId:document})
  return [make('walkingNetwork',[[uid(),park,0]],place,index),make('sourceMapSpread',[[place,map]],child,atlas)]
}

function displayValue(areaId,areaRevision,sectorRevision,media){
  const references=media.map(m=>({id:m.id??m.assetId,assetId:m.assetId,revision:m.revision??1,
    hash:m.hash??m.sha256,source:structuredClone(m.source)}))
  const pageId=references.find(m=>m.source.role==='PAGE').id
  const preferredFigure=references.find(m=>m.source.role==='FIGURE')?.id??null
  const rendition=preferredFigure?{pageId,assetId:uid(),hash:sha(uid()),crop:[0,.52,1,.48]}:null
  return {areaId,areaRevision,sectorRevision,mapId:references[0].source.mapId,views:[],
    mapPresentation:{references,previous:null,display:{preferredFigure,rendition,folios:[{pageId,printedPage:83}]}}}
}

test('map presentation binds the signed figure and provider page separately without rewriting either',()=>{
  function fixture(){
    const {before,target,anchor,g,namespace,documents}=pageExample()
    const page=before.record.media[0]
    const id=uid()
    const figure={...structuredClone(page),id,assetId:id,revision:1,sha256:sha(uid()),attribution:'Figure credit',
      source:{...page.source,role:'FIGURE',printedPage:83,crop:[0,.51,1,.49]}}
    before.record.media=[figure,page]
    before.corrections.media=structuredClone(before.record.media)
    before.record.revision=2
    const events=[{head:2,revision:2,fields:['media'],automated:true,retained:[page.id],
      introduced:{ids:[id],original:sha('guide')}}]
    const value=displayValue(anchor,1,2,before.record.media)
    const apply=()=>revise(g,make('sourceMapSpread',[[target,value,value.sectorRevision]],target,namespace),
      core,new Map([[namespace,documents],['mapRepair',events]])).get(target)
    return {g,target,before,value,events,apply,documents,display:value.mapPresentation.display}
  }
  const {before,apply,value,g,target,events}=fixture()
  const next=apply()
  assert.deepEqual(next.record,{...before.record,revision:3})
  assert.deepEqual(next.providerMedia,before.providerMedia)
  assert.deepEqual(next.corrections,before.corrections)
  g.set(target,next)
  const read=()=>viewer(g).item(target).details.mapPresentations
  const [shown]=read()
  assert.deepEqual(shown.display,value.mapPresentation.display)
  assert.equal(shown.original,undefined)
  assert.equal(shown.assessment,undefined)
  const saved=viewer(g).exportPage({within:target}).items.find(i=>i.id===target)
  assert.deepEqual(saved.details.mapPresentations,[shown])
  const stale=structuredClone(next)
  stale.record.media[0].source.crop[1]=.42
  g.set(target,stale)
  assert.equal(read(),undefined)
  g.set(target,next)
  events[0].head=3
  events.push({revision:3,head:3,fields:[]})
  value.sectorRevision=3
  value.mapPresentation.display=null
  assert.throws(apply,/previous finding/)
  value.mapPresentation.previous=shown.finding
  const last=apply()
  assert(!last.mapPresentations)
  assert.deepEqual(last.record,{...before.record,revision:4})
  for(const change of [
    x=>x.before.pendingCorrections={},x=>x.before.reviewHold={requestId:uid()},x=>x.before.createdByHuman=true,
    x=>x.before.corrections.presentation={},x=>x.events[0].automated=false,x=>x.events[0].introduced.original=sha('wrong'),
    x=>x.before.providerMedia[0].media[0].sha256=sha('changed'),x=>x.documents[0].active=false,
    x=>x.value.mapPresentation.references.pop(),x=>x.value.mapPresentation.references[0].hash=sha('changed'),
    x=>x.value.mapPresentation.references[1].source.sourceDocumentId=uid(),x=>x.value.sectorRevision++,
    x=>x.display.preferredFigure=uid(),x=>x.display.rendition.pageId=uid(),x=>x.display.rendition.crop[1]=.9,
    x=>x.display.rendition.hash=x.before.record.media[0].sha256,x=>x.display.folios[0].printedPage++,
    x=>x.display.folios[0].pageId=x.display.preferredFigure,x=>x.display.folios.push(x.display.folios[0]),
    x=>x.value.adjoin=[],x=>x.value.views=[{}],x=>x.display.extra=1,x=>x.value.mapPresentation.display=null]){
    const x=fixture()
    change(x)
    const saved=structuredClone(x.before)
    assert.throws(x.apply,undefined,String(change))
    assert.deepEqual(x.before,saved)
  }
})

test('missing PAGE folio can stand alone on a legacy provider group',()=>{
  const {g,target,anchor,namespace,before,documents}=pageExample()
  const value=displayValue(anchor,1,1,before.record.media)
  const next=revise(g,make('sourceMapSpread',[[target,value]],target,namespace),core,
    new Map([[namespace,documents],['mapRepair',[{head:1,revision:1,fields:[]}]]])).get(target)
  assert.deepEqual(next.record,{...before.record,revision:2})
  assert.deepEqual(next.mapPresentations[0].display,value.mapPresentation.display)
})

function artworkValue({areaId,areaRevision,sectorRevision},references,purpose='ROUTE_DIAGRAM',previous=null){
  return {areaId,areaRevision,sectorRevision,mapId:references[0].source.mapId,views:[],
    artwork:{purpose,previous,references}}
}

test('artwork on a signed PAGE and FIGURE is separate, reversible and valid only for the exact public group',()=>{
  for(const id of [region,area,sectorId]){
    const g=structuredClone(graph)
    citeMap(g.get(id))
    const initial=firstMap(area,1,1)
    const old=revise(g,make('sourceMapSpread',[[id,initial]]),core,new Map([[sourceId,[]]])).get(id)
    g.set(id,old)
    const refs=old.record.media.map(({id,assetId,revision,sha256:hash,source})=>({id,assetId,revision,hash,source}))
    const publication={ids:refs.map(m=>m.id),sourceId,guide:'Example',original:sha('guide')}
    const apply=(purpose,previous=null)=>{
      const head=g.get(id).record.revision
      const value=artworkValue({areaId:area,areaRevision:g.get(area).record.revision,
        sectorRevision:g.get(sectorId).record.revision},refs,purpose,previous)
      const events=[{head,revision:2,fields:['media'],publication},...head>2?[{head,revision:head,fields:[]}]:[]]
      return revise(g,make('sourceMapSpread',[[id,value,head]]),core,new Map([[sourceId,[]],['mapRepair',events]])).get(id)
    }
    const next=apply('ROUTE_DIAGRAM')
    assert.deepEqual(next.record,{...old.record,revision:3})
    assert.deepEqual(next.corrections,old.corrections)
    assert.deepEqual(next.contributions,old.contributions)
    assert(!old.artworkPurposes)
    g.set(id,next)
    const projected=viewer(g).item(id)
    assert.deepEqual(projected.details.artworkPurposes,refs.map(({id,hash})=>({mapId:initial.mapId,id,hash,purpose:'ROUTE_DIAGRAM'})))
    assert.throws(()=>apply('OVERVIEW'),/Refresh/)
    const first=next.artworkPurposes[0].finding
    assert.throws(()=>apply('ROUTE_DIAGRAM',first),/No artwork change/)
    const changed=apply('ACCESS_DRAWING',first)
    g.set(id,changed)
    assert.equal(viewer(g).item(id).details.artworkPurposes[0].purpose,'ACCESS_DRAWING')
    const reset=apply('UNCLASSIFIED',changed.artworkPurposes[0].finding)
    g.set(id,reset)
    assert.deepEqual(reset.record,{...old.record,revision:5})
    assert.equal(viewer(g).item(id).details.artworkPurposes,undefined)
    const stale=structuredClone(next)
    stale.record.media[0].revision++
    g.set(id,stale)
    assert.equal(viewer(g).item(id).details.artworkPurposes,undefined)
    const reordered=structuredClone(next)
    reordered.record.media.reverse()
    g.set(id,reordered)
    assert.equal(viewer(g).item(id).details.artworkPurposes,undefined)
    g.set(id,old)
    publication.original=sha('wrong')
    assert.throws(()=>apply('OVERVIEW'),/active map document/)
  }
})

test('provider artwork requires exact references, active document, unheld subject and verified audit',()=>{
  for(const mutate of [null,x=>x.value.artwork.references[0].hash=sha('changed'),
    x=>x.value.artwork.references[0].source.page++,x=>x.value.artwork.references[0].assetId=uid(),
    x=>x.value.artwork.purpose='TOPO',x=>x.value.artwork.previous=sha('unrelated'),
    x=>x.value.sharePages=[],x=>x.value.views.push({}),x=>x.value.sectorRevision++,
    x=>x.before.createdByHuman=true,x=>x.before.reviewHold={},x=>x.before.corrections.sources=[],
    x=>x.before.providerMedia[0].media[0].revision++,x=>x.doc.active=false,
    x=>x.events[0].fields=['media'],x=>x.events[0].head++,x=>x.events.pop()]){
    const x=pageExample()
    x.value=artworkValue(x.value,[x.value.documentPage])
    x.events=[{revision:1,head:1,fields:[]}]
    mutate?.(x)
    const apply=()=>revise(x.g,make('sourceMapSpread',[[x.target,x.value]],x.target,x.namespace),core,
      new Map([[x.namespace,x.documents],['mapRepair',x.events]])).get(x.target)
    if(mutate)assert.throws(apply)
    else assert.deepEqual(apply().record,{...x.before.record,revision:2})
  }
})

test('first cited artwork qualifies the unchanged figure and full page in the same revision',()=>{
  for(const id of [region,area,sectorId]){
    const g=structuredClone(graph),state=citeMap(g.get(id))
    const value={...firstMap(area,1,1),initialPurpose:'HISTORICAL'}
    const events=[{head:1,revision:1,fields:[]}]
    const apply=()=>revise(g,make('sourceMapSpread',[[id,value]]),core,
      new Map([[sourceId,[]],['mapRepair',events]])).get(id)
    const result=apply()
    assert.deepEqual(result.record.sources,state.record.sources)
    assert.deepEqual(result.record.media.map(m=>m.source),value.views.map(v=>v.source))
    assert.deepEqual(result.contributions,state.contributions)
    assert.equal(result.artworkPurposes[0].revision,2)
    assert.deepEqual(result.artworkPurposes[0].references.map(m=>m.hash),value.views.map(v=>v.hash))
    const index=viewer(new Map(g).set(id,result))
    for(const entry of [index.item(id),index.exportPage({within:id}).items.find(s=>s.id===id)]){
      assert.deepEqual(entry.details.artworkPurposes.map(a=>a.purpose),['HISTORICAL','HISTORICAL'])
      assert(!JSON.stringify(entry.details).includes(result.artworkPurposes[0].finding))
    }
    value.adjoin=[uid()]
    assert.throws(apply,/separate new cited/)
    delete value.adjoin
    value.initialPurpose='UNCLASSIFIED'
    assert.throws(apply,/No artwork change/)
    value.initialPurpose='ROUTE_DIAGRAM'
    events[0].fields=['media']
    assert.throws(apply,/Protected or unresolved/)
    events[0].fields=[]
    state.reviewHold={requestId:uid()}
    assert.throws(apply,/hold/)
  }
})
