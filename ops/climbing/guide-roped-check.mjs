// Run only in a credential-free owner image with /packet on disposable tmpfs.
// Synthetic requests exercise the mounted index entry point in validate mode.
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {assertClimbingGraph} from '/workspace/dist/climbing/model.js'
import {emptyRopedClimb,emptyRouteStructure} from '/workspace/dist/climbing/roped-model.js'
import {packet,revise} from './guide-revision.mjs'

const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v
const encode=v=>JSON.stringify(sorted(v))
const hash=s=>createHash('sha256').update(s).digest('hex')
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,sourceId,id,first,last]=Array.from({length:7},()=>randomUUID())
const book='Fixture',original=hash(book),assessment=hash('test')
const places=[['REGION',regionId,null],['AREA',areaId,regionId],['SECTOR',sectorId,areaId]].map(
  ([kind,id,parent])=>({id,kind,rev:1,parent,name:kind}))
const reading={id:'table',kind:'TABLE',sourceId,evidenceIds:[assessment],text:'6a? / A0'}
const information={schemaVersion:1,gradeReadings:[reading],classifications:[
  {id:'type',kind:'TYPE',sourceId,evidenceIds:[assessment],text:'Multipitch'}]}
const roped={...emptyRopedClimb(),protectionStyle:'MIXED',lengthMetres:21,boltCount:0}
const route={...emptyRouteStructure(),pitchIds:[last,first],statedPitchCount:2,pitchSequenceComplete:true}
const climbs=[],records=[]
function add(uid,kind,label,grade,extra){
  const sourceKey=hash(uid)
  climbs.push({key:'source/fixture/'+sourceKey,edition:'fixture',sourceKey,sheet:1,id:uid,kind,name:label,
    sector:sectorId,rock:null,book,url:null,grade,label,sha256:original,page:original.slice(0,16)+'-1',
    evidence:assessment,...(kind==='PITCH'?{routeId:id,routeRevision:0}:{})})
  const fields={kind,name:label,parentId:sectorId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
    generated:false,printedLabel:label,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
    sources:[{kind:'file',guide:book,title:book,sourceId,subjectId:uid,url:null}],
    grade:grade?{system:grade[0],value:grade[1]}:null,...extra,
    climb:{schemaVersion:1,sectorId,areaId,regionId,ownership:'SECTOR',rockId:null,routeId:kind==='PITCH'?id:null,
      omissions:[],drawings:[],locationHint:{description:'Fixture',evidenceIds:[assessment]},
      processing:['location','photograph','line','access','container_maps'].map(element=>({element,status:'PENDING',key:element,reason:'fixture'}))}}
  records.push({id:uid,aliases:[],contribution:{key:'guide_index:'+uid,revision:1,withdrawn:false,claimIds:[assessment],fields}})
}
add(id,'ROUTE','1',null,{information,route,roped})
add(first,'PITCH','P1',['French','6a?'],{roped})
add(last,'PITCH','P2',['French','6b'],{roped})
function validate(change,success){
  const data=structuredClone({climbs,records,places})
  change(data)
  const raw=encode(data.records),draft=encode({reader:'atlas-listings-v2',contract:'rocksuite.reviewed-guide-index.v1',
    climbs:data.climbs,places:data.places,inventory:data.climbs.length,held:0,idempotencyKey:randomUUID(),recordsSha256:hash(raw)})
  writeFileSync('/packet/records.json',raw)
  writeFileSync('/packet/draft.json',draft)
  const result=spawnSync(process.execPath,['/workspace/guide-index.mjs'],{timeout:10000,encoding:'utf8',
    env:{GUIDE_ACTION:'validate',EXPECTED_MANIFEST:hash(draft)}})
  assert.equal(result.signal,null)
  assert.equal(result.status===0,success,result.stderr)
}
validate(()=>{},true)
validate(d=>{d.climbs.shift();d.records.shift();d.places.push({id,kind:'ROUTE',rev:2,name:'1',parent:sectorId})
  for(const x of d.climbs)x.routeRevision=2},true)
validate(d=>{d.climbs[1].routeId=first},false)
validate(d=>{d.records[0].contribution.fields.information.gradeReadings[0].sourceId=last},false)
validate(d=>{d.records[0].contribution.fields.roped.boltCount=-1},false)
validate(d=>{d.records[0].contribution.fields.grade={system:'French',value:'6a'}},false)
const states=records.map(x=>core.newSourceRecord(x.id,x.contribution))
const graph=new Map(states.map(s=>[s.record.id,s]))
for(const x of places){
  const {climb,information,route,roped,printedLabel,...base}=records[0].contribution.fields
  graph.set(x.id,{record:{...base,id:x.id,name:x.name,kind:x.kind,revision:1,parentId:x.parent}})
}
const [before,pitch,confirmed]=states
assert.equal(before.record.grade,null)
assert.equal(pitch.record.grade,null)
assert.equal(pitch.record.gradeConversion.source.value,'6a?')
assert.equal(confirmed.record.grade.value,'6b')
const sequence={pitches:[first,last].map(id=>({id,revision:1})),pitchSequenceComplete:true,statedPitchCount:2}
function amend(value,recordId=id,rev=1,field='ropedFacts',assessment=hash('test')){
  const finding=hash(encode([assessment,value]))
  const plan={subject:'climbing',sectorId,comparison:assessment,job:assessment,actions:[{recordId,revision:rev,decision:'correct',finding}]}
  const p={contract:'rockingest.guide-revision.v1',importer,original,plan,review:hash(encode(plan)),request:randomUUID(),scope:randomUUID(),
    operation:'AMEND',guide:book,sourceId,edits:[{field,value,assessment,finding}]}
  return revise(graph,packet(Buffer.from(encode(p))),core).get(recordId)
}
{
  const fresh=hash('assessment with conditions')
  const decision={id:'difficulty',text:'conditions',sourceId,evidenceIds:[fresh]}
  const baseline={system:'French',value:'6b'}
  const options=[{condition:'Variant A',grade:'BASELINE'},{condition:'Variant B',grade:{system:'French',value:'7a'}}]
  const application={...decision,baseline,unconditional:null,options}
  const gradeApplications=[application],disciplines=[{...decision,id:'method',kind:'DWS'}]
  const apply=(value={},rev=1)=>amend({gradeApplications,disciplines,...value},last,rev,'ropedFacts',fresh)
  const create=(mutate,ok)=>validate(d=>{
    const f=d.records[2].contribution.fields
    f.information={schemaVersion:1,gradeApplications:[{...application,evidenceIds:[assessment]}],
      disciplines:[{...disciplines[0],evidenceIds:[assessment]}]}
    f.information=structuredClone(f.information)
    mutate(f.information)
  },ok)
  create(()=>{},true)
  create(i=>i.gradeApplications[0].baseline=null,false)
  create(i=>i.disciplines[0].sourceId=id,false)
  create(i=>i.gradeApplications[0].options[1].grade.value='6c?',false)
  const conditional=apply()
  assert.equal(conditional.record.grade,null)
  assert.equal(conditional.record.ratings.grade.baseline,null)
  assert.deepEqual(conditional.record.gradeConversion.source,baseline)
  assert.deepEqual(conditional.contributions[0].fields.grade,baseline)
  assert.deepEqual(conditional.record.information.gradeApplications,gradeApplications)
  assert.deepEqual(conditional.record.information.disciplines,disciplines)
  assert.equal(confirmed.record.grade.value,'6b')
  const rated={...confirmed,ratingAuthority:{gradeEverEstablished:true,qualityEverEstablished:false,
    grade:{lower:'6c',upper:'6c',voters:8},quality:null}}
  rated.record={...core.resolveRecordState(rated),revision:1}
  graph.set(last,rated)
  const next=apply()
  assert.equal(next.record.grade,null)
  assert.deepEqual(next.ratingAuthority,rated.ratingAuthority)
  assert.equal(next.record.ratings.grade.value.value,'6c')
  graph.set(last,confirmed)
  assert.equal(apply({gradeApplications:[{...application,unconditional:'BASELINE',options:options.slice(1)}]}).record.grade.value,'6b')
  for(const delta of [{sourceId:id},{evidenceIds:[assessment]},{baseline:{...baseline,value:'7a'}},
    {options:[{condition:' ',grade:'BASELINE'}]},{unconditional:'BASELINE'},{options:[{condition:'A',grade:{...baseline,value:'6a/6c'}}]}])
    assert.throws(()=>apply({gradeApplications:[{...application,...delta}]}))
  assert.throws(()=>apply({disciplines:[]}))
  assert.throws(()=>apply({},5))
  for(const state of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}},{createdByHuman:true},
    {confirmations:[{}]},{corrections:{grade:null}},{corrections:{information:{}}},{corrections:{sources:[]}},
    {corrections:{roped:{}}},{record:{...confirmed.record,sourceResolution:{unresolved:['information']}}}]){
    graph.set(last,{...confirmed,...state})
    assert.throws(()=>apply())
  }
  graph.set(last,conditional)
  assert.throws(()=>amend({grade:null},last,2),/Reassess/)
  graph.set(last,confirmed)
  const raw=amend({gradeApplications:[{...application,baseline:null,options:options.slice(1)}]},id,1,'ropedFacts',fresh)
  assert.deepEqual(raw.record.information.gradeReadings,information.gradeReadings)
  assert.deepEqual(raw.record.information.classifications,information.classifications)
  console.log('PASS explicit route conditions, DWS, baseline snapshots, evidence, holds and independent consensus')
}
// A raw source expression is never handed to the boulder grade converter.
{
  const problem=randomUUID(),rock=randomUUID()
  const raw={...reading,kind:'SCHEMATIC',text:'IV'}
  const variants=[{...raw,text:'6A seated',sourceDate:'2001'},
    {...raw,id:'caption',kind:'PHOTO_CAPTION',text:'5 standing',sourceDate:'2002'}]
  add(problem,'PROBLEM','h',null,{information:{schemaVersion:1,gradeReadings:[raw]}})
  const listing=climbs.pop(),input=records.pop()
  const create=(change,pass)=>validate(data=>{
    const row=structuredClone(input),entry=structuredClone(listing)
    change(row.contribution.fields,entry)
    data.records.push(row)
    data.climbs.push(entry)
  },pass)
  create(()=>{},true)
  create(f=>{
    delete f.climb.locationHint
    f.description='The account describes a top-rope ascent.'
    f.information.classifications=[{...raw,kind:'STYLE',id:'style',text:'Top-rope ascent'}]
  },true)
  create((f,x)=>{x.grade=['Hueco','V3'];f.grade={system:'Hueco',value:'V3'};f.information.gradeReadings=variants},true)
  for(const bad of [f=>delete f.information,f=>f.information.gradeReadings=[],
    f=>f.information.gradeReadings[0].sourceId=id,f=>f.information.gradeReadings[0].evidenceIds=[original],
    f=>f.roped=roped,f=>f.information.classifications=[{...information.classifications[0],sourceId:id}],
    f=>f.information.equipment=[{...information.classifications[0],component:'BOLTS',kind:undefined}],
    f=>f.grade={system:'Font',value:'4'}])
    create(bad,false)
  const base=core.newSourceRecord(problem,input.contribution)
  assert.equal(base.record.grade,null)
  assert.deepEqual(base.record.information.gradeReadings,[raw])
  const f=input.contribution.fields
  delete f.information
  f.grade={system:'UNSPECIFIED',value:'Proj'}
  const state=core.newSourceRecord(problem,input.contribution)
  graph.set(rock,{record:{...graph.get(sectorId).record,id:rock,kind:'BOULDER',parentId:sectorId}})
  state.corrections={parentId:rock,climb:{...f.climb,ownership:'ROCK',rockId:rock},description:'Retained',media:[]}
  state.record={...core.resolveRecordState(state),revision:5}
  const value={grade:null,gradeReadings:variants}
  const change=(v=value,rev=5)=>amend(v,problem,rev,'boulderGrades')
  graph.set(problem,state)
  const cleared=change()
  assert.equal(state.record.grade.value,'Proj')
  assert.deepEqual(cleared.record.information.gradeReadings,variants)
  assert.equal(cleared.record.grade,null)
  assert.equal(cleared.record.parentId,rock)
  assert.deepEqual(cleared.corrections,state.corrections)
  assert.equal(cleared.record.revision,6)
  assert.throws(()=>change(value,4),/Stale/)
  assert.throws(()=>amend(value,problem,5))
  assert.throws(()=>amend(value,id,1,'boulderGrades'))
  for(const v of [{grade:null},{...value,gradeReadings:[]},{...value,roped},{...value,gradeReadings:[raw,raw]},
    {gradeReadings:[{...raw,evidenceIds:[original]}]},{gradeReadings:[{...raw,sourceId:last}]}])assert.throws(()=>change(v))
  graph.set(problem,cleared)
  const replacement={...raw,text:'Changed start'}
  const updated=change({grade:{system:'Hueco',value:'V3'},gradeReadings:[replacement]},6)
  assert.deepEqual(updated.record.grade,{system:'Font',value:'6A'})
  assert.deepEqual(updated.record.information.gradeReadings,[variants[1],replacement])
  const authority={gradeEverEstablished:true,qualityEverEstablished:false,grade:{lower:'7A',upper:'7A',voters:9},quality:null}
  const rated={...state,ratingAuthority:authority}
  rated.record={...core.resolveRecordState(rated),revision:5}
  graph.set(problem,rated)
  const result=change()
  assert.equal(result.record.ratings.grade.baseline,null)
  assert.equal(result.record.grade.value,'7A')
  assert.deepEqual(result.ratingAuthority,authority)
  for(const delta of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}},{createdByHuman:true},
    {confirmations:[{}]},{corrections:{grade:null}},{corrections:{information:{}}},{corrections:{sources:[]}}]){
    graph.set(problem,{...state,...delta})
    assert.throws(()=>change())
  }
  graph.delete(problem)
  graph.delete(rock)
  console.log('PASS raw problem grades, variants, normalization, retained corrections and community authority')
}
{
  const diagram={...reading,kind:'SCHEMATIC',id:'diagram',text:'V / A1',sourceDate:'1999'}
  const update={grade:{system:'French',value:'5b'},gradeReadings:[diagram]}
  const revised=amend(update)
  assert.deepEqual(revised.record.information,{...information,gradeReadings:[reading,diagram]})
  assert.equal(revised.record.grade.value,'5b')
  assert.deepEqual(before.record.information,information)
  graph.set(id,revised)
  const corrected={...reading,text:'V+'}
  const cleared=amend({grade:null,gradeReadings:[corrected]},id,2)
  assert.deepEqual(cleared.record.information.gradeReadings,[diagram,corrected])
  assert.equal(cleared.record.grade,null)
  for(const rows of [[],[diagram,diagram],[{...diagram,kind:'SKETCH'}],[{...diagram,evidenceIds:[original]}]])
    assert.throws(()=>amend({gradeReadings:rows},id,2))
  for(const delta of [{reviewHold:{}},{pendingCorrections:{}},{corrections:{grade:null}},{corrections:{sources:[]}},
    {corrections:{information:{}}},{confirmations:[{}]}]){
    graph.set(id,{...before,...delta})
    assert.throws(()=>amend(update))
  }
  graph.set(id,before)
  assert.equal(amend({gradeReadings:[diagram]},last).record.grade.value,'6b')
  console.log('PASS sourced schematic readings, stable replacements, independent baseline and holds')
}
const next=amend({grade:{system:'French',value:'5c'},sequence,roped:{...roped,boltCount:2}})
assert.equal(next.record.grade.value,'5c')
assert.equal(next.record.revision,2)
assert.equal(next.contributions[0].revision,2)
assert.equal(before.contributions[0].fields.roped.boltCount,0)
assert.deepEqual(next.record.route.pitchIds,[first,last])
assertClimbingGraph([...graph.values()].map(s=>s===before?next.record:s.record))
assert.equal(amend({grade:null,gradeReadings:[reading]},last).record.grade,null)
assert.throws(()=>amend({grade:null},last,2))
for(const v of [{grade:null},{media:[]},{roped:{...roped,boltCount:-1}},{sequence:{...sequence,pitches:[{id:first,revision:3}]}},
  {sequence:{...sequence,pitches:[sequence.pitches[0],sequence.pitches[0]]}},{gradeReadings:[{...reading,sourceId:id}]}])
  assert.throws(()=>amend(v))
for(const delta of [{reviewHold:{}},{pendingCorrections:{}},{corrections:{route}},{confirmations:[{}]},{createdByHuman:true}]){
  graph.set(id,{...before,...delta})
  assert.throws(()=>amend({sequence}))
}
console.log('PASS synthetic index, graph, source resolution, revisions, sequence, holds, corrections')

// A typed cliff and a route can be created in the same constrained CREATE.
// Supplying a revised child as evidence never puts that child in the write set.
export let webFixture,webStandalone,webBinding,webHistory
const cliff=randomUUID()
const {climb,information:info,route:structure,roped:equipment,printedLabel,...place}=records[0].contribution.fields
const rockFields={...place,kind:'CLIFF',name:'Fixture cliff',sources:[{...place.sources[0],subjectId:cliff}]}
function typed(data){
  const members=data.climbs.map(x=>x.evidence),evidence=hash(JSON.stringify(members))
  data.places.push({id:cliff,kind:'CLIFF',name:rockFields.name,book,sha256:original,parent:sectorId,members,evidence})
  for(const x of data.climbs)x.rock=cliff
  for(const x of data.records){
    const f=x.contribution.fields
    f.parentId=cliff
    Object.assign(f.climb,{ownership:'ROCK',rockId:cliff})
  }
  data.records.unshift({id:cliff,aliases:[],contribution:{key:'guide_index:'+cliff,revision:1,withdrawn:false,
    fields:structuredClone(rockFields),claimIds:[evidence]}})
}
validate(typed,true)
validate(data=>{typed(data);data.places.at(-1).kind=data.records[0].contribution.fields.kind='BOULDER'},false)
validate(data=>{typed(data);data.places.at(-1).members.pop()},false)

const source={key:'climbing_ingest:'+sourceId,revision:1,withdrawn:false,fields:rockFields,claimIds:[assessment]}
{
  const face=structuredClone({climbs,records,places})
  function unnamed(data){
    typed(data)
    Object.assign(data.climbs[0],{name:'',label:'X10'})
    Object.assign(data.records[1].contribution.fields,{name:'',printedLabel:'X10'})
  }
  validate(unnamed,true)
  validate(data=>{data.climbs[0].name=data.records[0].contribution.fields.name=''},false)
  validate(data=>{unnamed(data);data.climbs[0].label=data.records[1].contribution.fields.printedLabel=''},false)
  unnamed(face)
  const routes=new Map(graph)
  for(const entry of face.records)routes.set(entry.id,core.newSourceRecord(entry.id,entry.contribution))
  const second=randomUUID()
  const f=structuredClone(face.records[1].contribution.fields)
  delete f.route
  f.name='Second'
  f.printedLabel='Y8'
  f.sources[0].subjectId=second
  routes.set(second,core.newSourceRecord(second,{key:'guide_index:'+second,revision:1,withdrawn:false,fields:f,claimIds:[assessment]}))
  const panels=[[second,id],[id]].map((ids,index)=>{
    const h=hash('image'+index)
    return {hash:h,members:ids.map(id=>({id,revision:1,number:routes.get(id).record.printedLabel})),
      original:{crop:hash('crop'+index),page:1+index,byteSize:1223,receipt:hash('receipt'+index),
        assetId:[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')}}
  })
  function project(change=()=>{}){
    const inputs=structuredClone([{sectorRevision:1,panels,estimate:null,remove:[]},
      {parent:cliff,hashes:panels.map(p=>p.hash)},{parent:cliff,hashes:[panels[0].hash]}])
    change(...inputs)
    const edits=inputs.map((value,i)=>({field:i?'markedPanel':'formation',assessment,value,finding:hash(encode([assessment,value]))}))
    const actions=edits.map(({finding},i)=>({recordId:[cliff,id,second][i],revision:1,decision:'enrich',finding}))
    const plan={subject:'geography',sectorId,comparison:assessment,job:assessment,actions}
    const p={contract:'rockingest.guide-revision.v1',importer,original,plan,review:hash(encode(plan)),request:randomUUID(),
      scope:randomUUID(),operation:'AMEND',guide:book,sourceId,edits}
    return revise(routes,packet(Buffer.from(encode(p))),core)
  }
  const changed=project()
  assert.equal(changed.size,3)
  assertClimbingGraph([...routes].map(([uid,s])=>(changed.get(uid)??s).record))
  assert.deepEqual(changed.get(cliff).record.media.map(m=>m.problemIds),[[second,id],[id]])
  assert.deepEqual(changed.get(id).record.media,changed.get(cliff).record.media)
  assert.deepEqual(changed.get(second).record.media,[changed.get(cliff).record.media[0]])
  assert.equal(changed.get(id).record.name,'')
  assert.deepEqual(changed.get(id).record.climb.drawings,[])
  assert.equal(routes.get(id).record.media.length,0)
  for(const edit of [v=>v.sectorRevision++,v=>v.panels[0].members[0].revision++,v=>v.panels[1].members[0].number='X11',
    v=>v.panels[0].members.push(v.panels[0].members[0]),v=>v.panels[0].original.assetId=randomUUID(),
    v=>v.remove.push(hash('old')),(_,child)=>child.hashes.reverse(),(_,child)=>child.hashes.pop()])assert.throws(()=>project(edit))
  {
    const webRoutes=structuredClone(routes),url='https://example.test/guide'
    for(const uid of [id,second]){
      const current=webRoutes.get(uid)
      current.record.sources[0].url=url
      current.contributions[0].fields.sources[0].url=url
    }
    const h=panels[0].hash,item={assetId:panels[0].original.assetId,sha256:h,mimeType:'image/jpeg',width:80,height:50,byteSize:521}
    const web={url,source:original,index:hash('index'),gallery:1,entry:2,variant:'original',original:h,image:hash('jpeg')}
    const asset={...item,web,receipt:hash(encode({schemaVersion:1,contract:'rocksuite.photo-asset.receipt.v1',...item}))}
    const old={...changed.get(cliff).record.media[0],id:'older',assetId:randomUUID(),sha256:hash('old'),problemIds:[]}
    webRoutes.get(cliff).record.media=[old]
    webRoutes.get(cliff).corrections.media=[old]
    function attach(change=()=>{},panel=true,graph=webRoutes,history=new Map()){
      const ids=panel?[second,id]:[id]
      const members=ids.map(uid=>({id:uid,subjectId:webRoutes.get(uid).record.sources[0].subjectId,
        revision:graph.get(uid).record.revision,number:webRoutes.get(uid).record.printedLabel}))
      const inputs=structuredClone([{sectorRevision:1,parent:{id:cliff,revision:1},asset,caption:'Fixture',members},
        ...(panel?ids.map(uid=>({parent:cliff,hash:h,id:uid})):[])])
      change(...inputs)
      const edits=inputs.map((value,i)=>({field:i?(value.request?'webBind':'webLink'):panel?'webPanel':'webPhoto',assessment,value,
        finding:hash(encode([assessment,value]))}))
      const actions=edits.map(({finding},i)=>{
        const recordId=panel?[cliff,...ids][i]:id
        return {recordId,revision:graph.get(recordId).record.revision,decision:'enrich',finding}
      })
      const plan={subject:'webGallery',sectorId,comparison:assessment,job:assessment,actions}
      const p={contract:'rockingest.guide-revision.v1',importer,original,plan,review:hash(encode(plan)),request:randomUUID(),
        scope:randomUUID(),operation:'AMEND',guide:book,sourceId,edits}
      const projected=revise(graph,packet(Buffer.from(encode(p))),core,history)
      if(!webFixture)webFixture=structuredClone({graph,p,projected})
      if(!panel)webStandalone=structuredClone({graph,p,projected})
      if(history.size&&!webBinding)webBinding=structuredClone({graph,p,projected})
      return projected
    }
    const result=attach()
    assert.equal(result.size,3)
    const photo=result.get(id).record.media[0]
    assert.deepEqual(result.get(cliff).record.media,[old,photo])
    assert.deepEqual(result.get(second).record.media,[photo])
    assert.deepEqual(photo.problemIds,[second,id])
    assert.match(photo.attribution,/example.test\/guide · Gallery 1 · Entry 2 · Original$/)
    assert(!photo.attribution.includes('PDF'))
    assertClimbingGraph([...webRoutes].map(([uid,s])=>(result.get(uid)??s).record))
    const managed=structuredClone(webRoutes)
    const provider={...old,id:randomUUID(),provider:'ROCKDEV',problemIds:[second]}
    const holder=managed.get(cliff)
    holder.providerMedia=[{provider:'ROCKDEV',placeId:cliff,revision:'1',assetIds:[provider.id],media:[provider]}]
    holder.record.media=[provider]
    holder.record.presentation={mediaOrder:[provider.id],numberingRevision:0,numberingPending:false,
      stableCode:null,photoId:null,documentId:null}
    delete holder.corrections.media
    const single=attach(undefined,false,managed)
    assert.equal(single.size,1)
    const standalone=single.get(id).record.media[0]
    assert.deepEqual(standalone.problemIds,[])
    const linked=new Map([...managed,...single]),prior=webStandalone.p
    const proof=new Map([[id,{head:2,introduced:2,prior,manifest:hash(encode(prior))}]])
    const bind=(_,other,link)=>Object.assign(link,{request:prior.request,mediaRevision:1})
    const bound=attach(bind,true,linked,proof)
    assert.deepEqual(bound.get(id).record.media,[photo])
    assert.equal(standalone.assetId,photo.assetId)
    assert.equal(standalone.attribution,photo.attribution)
    assert.deepEqual(bound.get(cliff).record.media,[photo,provider])
    assert.deepEqual(bound.get(cliff).record.presentation.mediaOrder,[provider.id,photo.id])
    assert.deepEqual(bound.get(cliff).providerMedia,holder.providerMedia)
    assert.throws(()=>attach(undefined,true,linked,proof),/Existing or suppressed/)
    assert.throws(()=>attach(bind,true,linked),/signed standalone/)
    for(const tamper of [v=>v.caption+='x',v=>v.asset.web.entry++,v=>v.asset.web.index=hash('other'),
      (_,o,l)=>l.request=randomUUID(),(_,o,l)=>l.mediaRevision++])
      assert.throws(()=>attach((...args)=>{bind(...args);tamper(...args)},true,linked,proof))
    for(const tamper of [s=>s.reviewHold=true,s=>s.pendingCorrections={},s=>s.record.media[0].attribution+='!',
      s=>s.suppressedMediaIds=[standalone.id],s=>s.corrections.media=[]]){
      const copy=structuredClone(linked)
      tamper(copy.get(id))
      assert.throws(()=>attach(bind,true,copy,proof))
    }
    console.log('PASS explicit signed standalone binding, mark order, provider preservation and hold guards')
    for(const edit of [v=>v.sectorRevision++,v=>v.parent.revision++,v=>v.members.reverse(),v=>v.members[0].number='?',
      v=>v.asset.web.source=hash('different'),v=>v.asset.web.url+='x',v=>v.asset.web.variant='image',v=>v.asset.width++,
      v=>v.asset.receipt=hash('different'),v=>v.members[0].subjectId=randomUUID(),(_,link)=>link.hash=hash('other')])
      assert.throws(()=>attach(edit))
    for(const delta of [{pendingCorrections:{}},{reviewHold:true},{routeHistory:{}},{contributions:[]},
      {record:{...webRoutes.get(id).record,media:[photo]}}]){
      const copy=structuredClone(webRoutes)
      Object.assign(copy.get(id),delta)
      assert.throws(()=>attach(undefined,true,copy))
    }
    assert.equal(webRoutes.get(id).record.media.length,0)
    // Two direct sector routes, no printedLabel and no inferred rock. Their
    // historical source subjects differ from the current route identities.
    const retired=new Map(webRoutes),members=[]
    for(const status of ['DESTROYED','HISTORICAL']){
      const uid=randomUUID(),subjectId=randomUUID(),number='F'+members.length
      const fields=structuredClone(records[0].contribution.fields)
      delete fields.printedLabel
      fields.route=emptyRouteStructure()
      fields.name='Fixture '+status
      Object.assign(fields.sources[0],{url,subjectId,kind:'web'})
      const state=core.newSourceRecord(uid,{key:'climbing_ingest:'+uid,revision:1,withdrawn:false,fields,claimIds:[assessment]})
      state.routeHistory={status,reason:'Fixture history',guide:book,original,sourceId,subjectId,assessment,request:randomUUID()}
      retired.set(uid,state)
      members.push({id:uid,subjectId,number,revision:1})
    }
    const historical=(mutate=()=>{})=>{
      const graph=structuredClone(retired)
      const values=structuredClone([{asset,caption:'Historical fixture',sectorRevision:1,parent:{id:sectorId,revision:1},members},
        {parent:sectorId,hash:h,id:members[1].id}])
      mutate(graph.get(members[1].id),values[0],graph)
      const edits=values.map((value,i)=>({field:i?'webLink':'webHistoryPanel',value,assessment,finding:hash(encode([assessment,value]))}))
      const actions=edits.map(({finding},i)=>({recordId:members[i].id,revision:1,decision:'enrich',finding}))
      const plan={subject:'webGallery',sectorId,comparison:assessment,job:assessment,actions}
      const p={...webStandalone.p,request:randomUUID(),scope:randomUUID(),plan,review:hash(encode(plan)),edits}
      return {graph,p,projected:revise(graph,packet(Buffer.from(encode(p))),core)}
    }
    webHistory=historical()
    assert.equal(webHistory.projected.size,2)
    for(const {id,number} of members){
      const old=retired.get(id),next=webHistory.projected.get(id),[image]=next.record.media
      assert.deepEqual(next.routeHistory,old.routeHistory)
      assert.deepEqual(next.contributions,old.contributions)
      assert.deepEqual(next.record,{...old.record,revision:2,media:[image]})
      assert.equal(image.id,'guide-plate:'+h)
      assert.deepEqual(image.problemIds,members.map(m=>m.id))
      assert.ok(image.attribution.includes('Mark '+number+' · ')&&!image.attribution.includes('PDF'))
    }
    for(const reject of [s=>delete s.routeHistory,s=>s.routeHistory.original=assessment,s=>s.routeHistory.subjectId=id,
      s=>s.reviewHold=true,s=>s.pendingCorrections={},s=>s.pendingUpdate={},s=>s.createdByHuman=true,
      s=>s.corrections.sources=[],s=>s.corrections.printedLabel='X',s=>s.record.printedLabel='X',
      s=>s.suppressedMediaIds=['guide-plate:'+h],s=>s.contributions[0].withdrawn=true,s=>s.record.revision++,
      (_,v)=>v.members.reverse(),(_,v)=>v.members[1].number=v.members[0].number,(_,v)=>v.asset.web.url+='x',
      (_,v)=>v.asset.receipt=assessment,(_,v)=>v.parent.revision++,(_,v,g)=>g.get(sectorId).reviewHold=true])
      assert.throws(()=>historical(reject))
    console.log('PASS historical panel, exact prior source, protected targets and read-only sector')
    console.log('PASS indexed web panels, standalone photos, attribution, retained media, provenance, guards')
  }
  const current=routes.get(id)
  for(const delta of [{reviewHold:{}},{pendingCorrections:{}},{record:{...current.record,stage:'ARCHIVED'}},
    {record:{...current.record,sources:[]}},{record:{...current.record,parentId:second}}]){
    routes.set(id,{...current,...delta})
    assert.throws(()=>project())
  }
  console.log('PASS unnamed cliff route and ordered adjacent marked plates, stale bindings and hold protection')
}
const originalRock=core.newSourceRecord(cliff,source)
const archived=core.contribute(originalRock,{...source,revision:2,withdrawn:true})
assert.equal(archived.record.stage,'ARCHIVED')
const retirement='2e0c20a4-2dc0-4075-a4fd-e1c18a21ca86'
function history(old,fresh){
  return [old,fresh].map(({record:r,contributions:[c]})=>({key:c.key,revision:r.revision,kind:r.kind,
    parent:r.parentId,stage:r.stage,name:r.name,count:1,withdrawn:c.withdrawn,mutation:retirement,collective:true,
    actor:'service:rockexplorer:retire-unverified-imports',operation:'SOURCE_WITHDRAWAL',human:false,hold:false,completion:c.withdrawn?fresh.pendingCompletion?.requestId:null}))
}
const histories=new Map([[cliff,history(originalRock,archived)]])
const ref=(id,revision=1)=>({id,revision})
const context={revision:1,area:ref(areaId),region:ref(regionId)}
const moves=[id,first,last].map(uid=>[uid,{mode:'move',from:ref(sectorId),to:ref(cliff,2)}])
const restore={mode:'restore',from:ref(sectorId),to:ref(sectorId),stage:rockFields.stage,name:rockFields.name}
const work=[[cliff,restore],...moves]
graph.set(cliff,archived)
graph.set(id,core.editRecord(before,{expectedRevision:1,mutationId:randomUUID(),patch:{description:'Kept'},reset:[]}))
function request(jobs,ctx=context){
  const edits=jobs.map(([uid,value])=>{
    const assessment=hash(uid)
    return {assessment,value,field:'hierarchy',finding:hash(encode([assessment,value]))}
  })
  const actions=jobs.map(([recordId],i)=>({recordId,decision:'correct',revision:graph.get(recordId).record.revision,finding:edits[i].finding}))
  const plan={subject:'hierarchy',sectorId,context:ctx,comparison:assessment,job:assessment,actions}
  const p={contract:'rockingest.guide-revision.v1',importer,original,plan,review:hash(encode(plan)),request:randomUUID(),scope:randomUUID(),
    operation:'AMEND',guide:book,sourceId,edits}
  return packet(Buffer.from(encode(p)))
}
const run=(jobs=work,ctx=context,audit=histories)=>revise(graph,request(jobs,ctx),core,audit)
{
  const capture='https://example.test/formation'
  const prior=structuredClone(source)
  Object.assign(prior.fields.sources[0],{kind:'web',url:capture,subjectId:cliff,sourceId,guide:book})
  const wall=core.newSourceRecord(cliff,prior)
  const withdrawn=core.contribute(wall,{...prior,revision:2,withdrawn:true})
  graph.set(cliff,withdrawn)
  const proof=new Map([[cliff,history(wall,withdrawn)]])
  const choice={...restore,webOrigin:{capture,subjectId:cliff}}
  const project=v=>run([[cliff,v]],context,proof).get(cliff)
  const original=project(choice)
  assert.deepEqual(original.record.sources,prior.fields.sources)
  assert.equal(original.record.id,cliff)
  assert.deepEqual(original.contributions[0],withdrawn.contributions[0])
  assert.throws(()=>project({...choice,webOrigin:{capture,subjectId:randomUUID()}}))
  assert.throws(()=>project({...choice,webOrigin:{capture:capture+'/other',subjectId:cliff}}))
  proof.get(cliff)[0].stage='SCOUTED'
  assert.throws(()=>project(choice))
  graph.set(cliff,archived)
  console.log('PASS exact original web parent, withdrawn history, wrong capture and stage')
}
const fixed=run([...moves,[cliff,restore]])
assert.equal(fixed.get(id).record.revision,3)
assert.equal(fixed.get(id).record.description,'Kept')
assert.equal(fixed.get(cliff).record.id,cliff)
assert.equal(fixed.get(cliff).contributions[0].withdrawn,true)
assert.equal(fixed.get(cliff).record.stage,rockFields.stage)
assert.equal(fixed.get(first).record.parentId,cliff)
assert.equal(fixed.get(last).record.climb.routeId,id)
assert.equal(graph.get(id).record.parentId,sectorId)
assertClimbingGraph([...new Map([...graph,...fixed]).values()].map(s=>s.record))
assert.throws(()=>run(work.slice(0,-1)),/pitches/)
assert.throws(()=>run(moves),/inactive/)
assert.throws(()=>run(work,{...context,revision:20}),/stale/)
assert.throws(()=>run(work,context,new Map()),/transition/)
const fake=structuredClone(histories)
fake.get(cliff)[1].actor=randomUUID()
assert.throws(()=>run(work,context,fake),/machine/)
for(const delta of [{pendingCompletion:{requestId:randomUUID()}},{reviewHold:{}},{pendingCorrections:{}},
  {corrections:{stage:'ARCHIVED'}},{createdByHuman:true},{confirmations:[{}]}]){
  graph.set(cliff,{...archived,...delta})
  assert.throws(()=>run())
}
graph.set(cliff,archived)
const other=randomUUID(),foreign=randomUUID()
graph.set(other,{record:{...graph.get(sectorId).record,id:other}})
graph.set(foreign,{record:{...originalRock.record,id:foreign,parentId:other}})
const destination={...context,sectorId:other,request:randomUUID(),scope:randomUUID()}
const cross=moves.map(([uid,v])=>[uid,{...v,to:ref(foreign)}])
assert.throws(()=>run(cross),/destination/)
const across=run(cross,{...context,destination})
assert.equal(across.get(first).record.climb.sectorId,other)
assertClimbingGraph([...new Map([...graph,...across]).values()].map(s=>s.record))

const child=randomUUID()
const oldChild=core.newSourceRecord(child,{...source,key:'climbing_ingest:'+child,
  fields:{...records[0].contribution.fields,name:'Test route',printedLabel:'6',route:emptyRouteStructure()}})
const retiredChild=core.withCompletionHold(core.contribute(oldChild,{...oldChild.contributions[0],withdrawn:true,revision:2}),
  {requestId:retirement})
retiredChild.record.revision=2
graph.set(child,retiredChild)
histories.set(child,history(oldChild,retiredChild))
const listing={printedLabel:'6',grade:null,processing:climb.processing,locationHint:'Fixture'}
const replacement={...restore,to:ref(cliff,2),name:'Test route',listing}
const all=run([...work,[child,replacement]])
assert.equal(all.get(child).record.stage,restore.stage)
assert.equal(all.get(child).record.id,child)
assert.equal(all.get(child).record.parentId,cliff)
assert.equal(all.get(child).pendingCompletion,undefined)
assertClimbingGraph([...new Map([...graph,...all]).values()].map(s=>s.record))
assert.throws(()=>run([...work,[child,{...replacement,listing:{...listing,printedLabel:'1'}}]]),/Duplicate/)
graph.set(child,{...retiredChild,pendingCompletion:{requestId:randomUUID()}})
assert.throws(()=>run([...work,[child,replacement]]),/hold/)
console.log('PASS typed CREATE, retirement history, hierarchy, protected revisions, cross-sector route closure, restoration and collision checks')

// Earlier automatic withdrawal followed by a public visibility migration.
const early=history(originalRock,archived)
Object.assign(early[1],{actor:'service:rockingest',operation:'CONTRIBUTE'})
early.push({...early[1],actor:'service:rockexplorer:public-records',operation:'EDIT',revision:3})
const {checkWithdrawal,omitRefresh}=await import('./guide-revision.mjs')
const migrated={...archived,record:{...archived.record,revision:3}}
checkWithdrawal(migrated,early)
assert.throws(()=>checkWithdrawal(migrated,[...early.slice(0,2),{...early[2],actor:randomUUID()}]),/Intervening/)

// An archived neighbor keeps all of its facts and its automatic marker.
const neighbor=randomUUID()
const linked=core.newSourceRecord(neighbor,{...source,key:'climbing_ingest:'+neighbor,fields:{...oldChild.contributions[0].fields,
  name:'Neighbor',parentId:cliff,climb:{...climb,rockId:cliff,ownership:'ROCK'}}})
const inactive=core.applyDeliveredClaim(linked,neighbor,{...linked.contributions[0],revision:2,withdrawn:true},undefined,{requestId:retirement},true)
inactive.record.revision=2
graph.set(neighbor,inactive)
const dependency=[neighbor,{mode:'refresh',target:ref(cliff,2)}]
const full=request([...work,dependency])
const projection=revise(graph,full,core,histories)
assert.deepEqual(projection.get(neighbor),{...inactive,record:{...inactive.record,revision:3}})
omitRefresh(projection,full)
assert(!projection.has(neighbor))
assert.throws(()=>run([...work,[neighbor,{mode:'refresh',target:ref(areaId)}]]),/Unrelated/)
console.log('PASS producer withdrawal, visibility migration and automatic dependency projection')

// A withdrawn predecessor remains an exact refresh, never a competing slot.
const prior=structuredClone(inactive)
prior.record.printedLabel=prior.contributions[0].fields.printedLabel='1'
graph.set(neighbor,prior)
const paired=run([...work,dependency])
assert.equal(paired.get(id).record.printedLabel,'1')
assert.deepEqual(paired.get(neighbor),{...prior,record:{...prior.record,revision:3}})
graph.set(neighbor,{...prior,reviewHold:{}})
assert.throws(()=>run([...work,dependency]),/Protected/)
graph.set(neighbor,prior)
const outline={...early[2],actor:'service:rockexplorer:outline-reconciler',unchanged:true}
checkWithdrawal(migrated,[...early.slice(0,2),outline])
for(const delta of [{unchanged:false},{actor:randomUUID()},{operation:'CONTRIBUTE'}])
  assert.throws(()=>checkWithdrawal(migrated,[...early.slice(0,2),{...outline,...delta}]),/Intervening/)

const label={printedLabel:'X7',page:original.slice(0,16)+'-2',beforeEvidence:assessment}
const moveWith=label=>work.map(([uid,v])=>[uid,uid===id?{...v,label}:v])
assert.throws(()=>run(moveWith(label)),/protected/)
const blank=structuredClone(graph.get(id))
delete blank.record.printedLabel
delete blank.contributions[0].fields.printedLabel
graph.set(id,blank)
for(const delta of [{beforeEvidence:hash('wrong')},{page:'unbound'},{printedLabel:' '},{printedLabel:'A'.repeat(25)}])
  assert.throws(()=>run(moveWith({...label,...delta})),/evidence|Invalid printed label/)
graph.set(id,{...blank,corrections:{...blank.corrections,printedLabel:null}})
assert.throws(()=>run(moveWith(label)),/protected/)
graph.set(id,blank)
const moved=run(moveWith(label)).get(id)
assert.equal(moved.record.printedLabel,'X7')
assert.equal(moved.contributions.at(-1).fields.printedLabel,'X7')
assert.deepEqual(moved.corrections,blank.corrections)
assert.equal(moved.record.id,id)
assert.equal(moved.record.parentId,cliff)
assert.equal(blank.record.printedLabel,undefined)

const movedBlank=run()
for(const [uid,state] of movedBlank)graph.set(uid,state)
const parent=ref(cliff,graph.get(cliff).record.revision)
const later={mode:'label',from:parent,to:parent,label}
const labeled=run([[id,later]]).get(id)
assert.deepEqual(labeled.record,{...graph.get(id).record,revision:4,printedLabel:'X7'})
assert.deepEqual(labeled.contributions.at(-1).claimIds,moved.contributions.at(-1).claimIds)
assert.throws(()=>run([[id,{...later,to:ref(foreign)}]]),/physical parent/)
const otherId=randomUUID()
graph.set(otherId,{record:{...moved.record,id:otherId,printedLabel:'x７'}})
assert.throws(()=>run([[id,later]]),/Duplicate printed label/)
console.log('PASS archived refresh parity, active conflicts, audited outline revisions and protected source labels')

// A historical identity remains an ordinary readable route. No replacement is adopted.
{
  const single=structuredClone(before)
  single.record.route=emptyRouteStructure()
  single.contributions[0].fields.route=emptyRouteStructure()
  const scope=new Map([[id,single],[sectorId,graph.get(sectorId)]])
  const value={status:'DESTROYED',reason:'Fixture report',subjectId:id,sectorRevision:1,parent:{id:sectorId,revision:1}}
  function decide(change={},state=single,history=new Map()){
    const data={...value,...change},finding=hash(encode([assessment,data]))
    const plan={subject:'routeHistory',sectorId,comparison:assessment,job:assessment,actions:[{recordId:id,revision:1,decision:'correct',finding}]}
    const p={contract:'rockingest.guide-revision.v1',importer,original,plan,review:hash(encode(plan)),request:randomUUID(),scope:randomUUID(),
      operation:'AMEND',guide:book,sourceId,edits:[{field:'routeHistory',value:data,assessment,finding}]}
    return revise(new Map([...scope,[id,state]]),packet(Buffer.from(encode(p))),core,history).get(id)
  }
  const done=decide()
  assert.deepEqual(done.record,{...single.record,revision:2})
  assert.deepEqual(done.contributions,single.contributions)
  assert.equal(done.routeHistory.original,original)
  for(const delta of [{status:'CURRENT'},{sectorRevision:2},{reason:''},{subjectId:first},{merge:first}])assert.throws(()=>decide(delta))
  for(const extra of [{createdByHuman:true},{pendingUpdate:{}},{pendingCorrections:{}},{reviewHold:{}},{routeHistory:done.routeHistory}])
    assert.throws(()=>decide({},{...single,...extra}))
  const stage={...single,corrections:{stage:single.record.stage}}
  assert.throws(()=>decide({},stage))
  assert.throws(()=>decide({},stage,new Map([[id,[{head:1,machine:false}]]])))
  assert.deepEqual(decide({},stage,new Map([[id,[{head:1,machine:true}]]])).corrections,stage.corrections)
  console.log('PASS historical route, source, holds, stage origin and revision checks')
}
