import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import {authenticate,packet,receipt,revise} from './guide-revision.mjs'
const {test}=process.env.VITEST?await import('vitest'):await import('node:test')
const sha=b=>createHash('sha256').update(b).digest('hex')
const importer=sha(read(new URL('./guide-revision.mjs',import.meta.url)))
const [scope,sectorId,rock,id,request,sourceId]=Array.from({length:6},()=>randomUUID())
const finding='a'.repeat(64),assessment='b'.repeat(64)
const action={decision:'correct',finding,recordId:id,revision:1}
const plan={actions:[action],comparison:'c'.repeat(64),job:'d'.repeat(64),sectorId,subject:'climbing'}
const p={contract:'rockingest.guide-revision.v1',operation:'AMEND',importer,scope,request,sourceId,guide:'Fixture',
  original:'e'.repeat(64),plan,review:sha(JSON.stringify(plan)),edits:[{finding,assessment,field:'name',value:'New'}]}
const bytes=Buffer.from(JSON.stringify(p)),hash=sha(bytes)
const machine=id=>({createdByHuman:false,contributions:[{key:'guide_index:'+id}],record:{
  kind:'PROBLEM',name:'Old',id,revision:1,parentId:rock,climb:{rockId:rock,sectorId},sources:[{sourceId,guide:p.guide}],
  media:[],printedLabel:'1',grade:{value:'6A'},visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED'}})
function sample(){
  return new Map([[sectorId,{record:{id:sectorId,kind:'SECTOR',visibility:'PUBLIC'}}],
    [rock,{record:{id:rock,parentId:sectorId,media:[]}}],[id,machine(id)]])
}
const core={editRecord:(s,{patch})=>({...s,record:{...s.record,...patch,revision:2}}),
  problemLifecycle:s=>({...s,record:{...s.record,stage:'ARCHIVED',revision:2}})}

test('packet and durable lookup reject broader requests and conflicting retries',()=>{
  assert.deepEqual(packet(bytes),p)
  for(const delta of [{operation:'CREATE'},{importer:hash},{guide:' '},{review:hash},{extra:'write'}])
    assert.throws(()=>packet(Buffer.from(JSON.stringify({...p,...delta}))))
  const response={id:request,idempotencyKey:request,complete:true,payloadSha256:hash,
    actions:[action],review:p.review,sectorId}
  assert.deepEqual(receipt(p,hash,{request_sha256:hash,response}),response)
  assert.throws(()=>receipt(p,hash,{request_sha256:finding,response}))
  assert.throws(()=>receipt(p,hash,{request_sha256:hash,response:{...response,complete:false}}))
})

test('authority must sign a fresh challenge for the exact operation, sector and payload',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const pin=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url')
  const grant={contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',actor:randomUUID(),
    id:randomUUID(),expires:Math.floor(Date.now()/1000)+60,operation:p.operation,request,sector:sectorId,
    original:p.original,scope,manifest:hash,importer,actions:1}
  function check(delta,nonce=finding){
    const body=Buffer.from(JSON.stringify({nonce,grant:{...grant,...delta}}))
    return authenticate(p,hash,finding,body,sign(null,body,privateKey),pin)
  }
  assert.deepEqual(check({}),grant)
  for(const delta of [{operation:'CREATE'},{expires:1},{sector:id},{manifest:finding},{actions:2}])
    assert.throws(()=>check(delta))
  assert.throws(()=>check({},hash))
})

test('amend the canonical revision regardless of its edit, migration or rating history',()=>{
  const graph=sample(),s=graph.get(id)
  Object.assign(s,{createdByHuman:true,pendingUpdate:{requestId:request},pendingCorrections:{name:'Draft'},
    reviewHold:{},confirmations:[{}],contributions:[{key:'climbing_ingest:old',withdrawn:true}]})
  Object.assign(s.record,{stage:'DEVELOPMENT_STARTED',ratings:{grade:{voters:1}},sources:[]})
  const result=revise(graph,p,core).get(id)
  assert.deepEqual(result,{...s,record:{...s.record,revision:2,name:'New'}})
  for(const change of [{revision:3},{stage:'ARCHIVED'},{name:'New'},{id:rock}]){
    const graph=sample()
    Object.assign(graph.get(id).record,change)
    assert.throws(()=>revise(graph,p,core))
  }
  for(const field of ['grade','stage','media','line','parentId','visibility'])
    assert.throws(()=>revise(sample(),{...p,edits:[{...p.edits[0],field}]},core))
})

test('supersession requires a same-rock duplicate without dependants',()=>{
  const other=randomUUID(),graph=sample()
  graph.set(other,machine(other))
  const changes={...p,operation:'SUPERSEDE',plan:{...plan,actions:[{...action,decision:'merge'}]},
    edits:[{finding,assessment,replacement:other,revision:1}]}
  assert.equal(revise(graph,changes,core).get(id).record.stage,'ARCHIVED')
  graph.get(rock).record.media=[{problemIds:[id]}]
  assert.throws(()=>revise(graph,changes,core))
  graph.get(rock).record.media=[]
  graph.get(other).record.printedLabel='3'
  assert.throws(()=>revise(graph,changes,core))
})

test('written and withheld access are separate and cannot replace existing guidance',()=>{
  const graph=sample()
  const sector=machine(sectorId)
  Object.assign(sector.record,{kind:'SECTOR',description:'',climb:null})
  graph.set(sectorId,sector)
  const apply=value=>revise(graph,{...p,plan:{...plan,subject:'access',actions:[{...action,recordId:sectorId}]},
    edits:[{finding,assessment,field:'access',value}]},core).get(sectorId).record
  const stop={status:'withheld',reason:'Local closure'}
  assert.equal(apply(stop).description,'Access: Restriction — Local closure')
  assert.throws(()=>apply({...stop,directions:'walk'}))
  assert.throws(()=>apply({status:'mapped',coordinates:[]}))
  assert.equal(apply({status:'directions',start:'P',destination:'Base',directions:'Path'}).description,'Access: Path')
  graph.set('approach',{record:{kind:'APPROACH',sectorId}})
  assert.throws(()=>apply(stop))
  graph.delete('approach')
  sector.record.description='Existing text'
  assert.throws(()=>apply(stop))
})

test('estimate checks the sector revision and preserves the sketch label',()=>{
  const graph=sample(),target=graph.get(id)
  Object.assign(target.record,{kind:'BOULDER',parentId:sectorId,climb:null,spatial:{point:null,evidenceIds:[]}})
  const value={point:[1,2],uncertaintyMetres:12,sectorRevision:3}
  const work={...p,plan:{...plan,subject:'geography'},edits:[{finding,assessment,field:'spatial',value}]}
  const parent=graph.get(sectorId).record
  assert.throws(()=>revise(graph,work,core))
  parent.revision=3
  const corrected=revise(graph,work,core).get(id).record
  assert.equal(corrected.spatial.precision,'SKETCH')
  assert.equal(corrected.spatial.horizontalUncertaintyMetres,12)
  parent.revision=4
  assert.throws(()=>revise(graph,work,core))
})

test('bind each added panel to its exact problems and keep unrelated views',()=>{
  const graph=sample(),target=machine(rock),hash='1'.repeat(64)
  graph.set(rock,target)
  Object.assign(target.record,{kind:'BOULDER',parentId:sectorId,climb:null,spatial:{point:null,evidenceIds:[]}})
  graph.get(sectorId).record.revision=3
  const photo={kind:'PHOTO',provider:'CATALOG',status:'READY',id:'guide-photo:'+hash,sha256:hash,problemIds:[id]}
  graph.get(id).record.media=[photo]
  const value={panels:[{hash,members:[{id,revision:1,number:'1'}]}],sectorRevision:3,estimate:{point:[1,2],uncertaintyMetres:40}}
  const work={...p,plan:{...plan,subject:'geography',actions:[{...action,decision:'enrich',recordId:rock}]},
    edits:[{finding,assessment,field:'formation',value}]}
  const out=revise(graph,work,core).get(rock).record
  assert.deepEqual(out.media,[photo])
  assert.equal(out.spatial.precision,'SKETCH')
  photo.problemIds.push(randomUUID())
  assert.throws(()=>revise(graph,work,core))
  photo.problemIds.pop()
  graph.get(id).record.revision++
  assert.throws(()=>revise(graph,work,core))
  graph.get(id).record.revision--
  const old={kind:'PHOTO',id:'legacy',sha256:'2'.repeat(64)}
  target.record.media=[old]
  target.record.sources=[]
  target.providerMedia=[]
  target.createdByHuman=true
  graph.get(id).record.climb.drawings=[{photoId:old.id}]
  graph.get(id).record.media=[old,photo]
  assert.deepEqual(revise(graph,work,core).get(rock).record.media,[photo,old])
  value.remove=[old.sha256]
  work.plan.actions[0].decision='correct'
  assert.throws(()=>revise(graph,work,core))
  graph.get(id).record.climb.drawings=[]
  assert.deepEqual(revise(graph,work,core).get(rock).record.media,[photo])
  delete value.remove
  target.record.media=[photo]
  assert.throws(()=>revise(graph,work,core))
})

test('automatic provider order may prepend a new view without changing existing choices',()=>{
  const graph=sample(),target=machine(rock),hash='2'.repeat(64)
  graph.set(rock,target)
  const media=[{id:'one',kind:'PHOTO'},{id:'two',kind:'PHOTO'}]
  target.providerMedia=[{media}]
  Object.assign(target.record,{kind:'BOULDER',parentId:sectorId,climb:null,media,
    presentation:{mediaOrder:['one','two'],photoId:'one'}})
  graph.get(sectorId).record.revision=3
  const photo={kind:'PHOTO',provider:'CATALOG',status:'READY',id:'guide-photo:'+hash,sha256:hash,problemIds:[id]}
  graph.get(id).record.media=[photo]
  const value={panels:[{hash,members:[{id,revision:1,number:'1'}]}],sectorRevision:3,estimate:null,remove:[]}
  const work={...p,plan:{...plan,subject:'geography',actions:[{...action,decision:'enrich',recordId:rock}]},
    edits:[{finding,assessment,field:'formation',value}]}
  function project(mediaOrder,photoId='one'){
    return revise(graph,work,{editRecord:(s,{patch})=>({...s,record:{...s.record,...patch,revision:2,
      presentation:{mediaOrder,photoId}}})})
  }
  const prepended=[photo.id,'one','two']
  assert.doesNotThrow(()=>project(prepended))
  assert.doesNotThrow(()=>project(['one','two',photo.id]))
  assert.throws(()=>project([photo.id,'two','one']))
  assert.throws(()=>project(['one',photo.id,'two']))
  assert.throws(()=>project(prepended,'two'))
  target.corrections={presentation:{mediaOrder:['one','two']}}
  assert.throws(()=>project(prepended))
  delete target.corrections
  target.contributions[0].fields={presentation:{mediaOrder:['one','two']}}
  assert.throws(()=>project(prepended))
})

test('original marked panels bind a formation and every child without altering drawings',()=>{
  const graph=sample(),target=machine(rock),hash='1'.repeat(64)
  graph.set(rock,target)
  const old={kind:'PHOTO',id:'legacy',sha256:'2'.repeat(64)}
  Object.assign(target.record,{kind:'BOULDER',parentId:sectorId,climb:null,media:[old]})
  graph.get(sectorId).record.revision=3
  const child=graph.get(id)
  child.record.climb.drawings=[{photoId:old.id}]
  const original={assetId:'11111111-1111-5111-a111-111111111111',byteSize:4000,page:4,crop:'3'.repeat(64),receipt:'4'.repeat(64)}
  const panel={hash,members:[{id,revision:1,number:'1'}],original}
  const value={panels:[panel],sectorRevision:3,estimate:null,remove:[]}
  const work={...p,plan:{...plan,subject:'geography',actions:[{...action,decision:'enrich',recordId:rock}]},
    edits:[{finding,assessment,field:'formation',value}]}
  assert.throws(()=>revise(graph,work,core))
  work.plan.actions.push({...action,decision:'enrich',finding:hash})
  work.edits.push({finding:hash,assessment,field:'markedPanel',value:{hashes:[hash],parent:rock}})
  const before=structuredClone(graph)
  const changes=revise(graph,work,core)
  assert.deepEqual(graph,before)
  assert.deepEqual([...changes.keys()],[rock,id])
  const [photo,retained]=changes.get(rock).record.media
  assert.deepEqual(retained,old)
  assert.deepEqual(changes.get(id).record.media,[photo])
  assert.deepEqual(changes.get(id).record.climb,child.record.climb)
  work.edits[1].value.hashes=[]
  assert.throws(()=>revise(graph,work,core))
  work.edits[1].value.hashes=[hash]
  assert.deepEqual(photo.problemIds,[id])
  assert.equal(photo.attribution,'Fixture · PDF p. 4')
  for(const delta of [{page:0},{assetId:randomUUID()},{receipt:null},{crop:'wrong'},{byteSize:0},{extra:true}]){
    panel.original={...original,...delta}
    assert.throws(()=>revise(graph,work,core))
  }
  panel.original=original
  value.remove=[old.sha256]
  assert.throws(()=>revise(graph,work,core))
  value.remove=[]
  child.record.sources=[]
  assert.throws(()=>revise(graph,work,core))
})

test('two sectors require two fresh grants over one exact manifest and principal',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const pin=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url')
  const destination={sectorId:randomUUID(),request:randomUUID(),scope:randomUUID(),
    revision:2,area:{id:randomUUID(),revision:3},region:{id:randomUUID(),revision:1}}
  const cross={...plan,subject:'hierarchy',context:{destination}}
  const work={...p,plan:cross,review:sha(JSON.stringify(cross,(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
    Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v))}
  const encoded=Buffer.from(JSON.stringify(work))
  const parsed=packet(encoded)
  const grant={contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',actor:randomUUID(),
    id:randomUUID(),expires:Math.floor(Date.now()/1000)+60,operation:p.operation,request,sector:sectorId,
    original:p.original,scope,manifest:sha(encoded),importer,actions:1}
  const other={...grant,id:randomUUID(),request:destination.request,sector:destination.sectorId,scope:destination.scope}
  function check(second){
    const body=Buffer.from(JSON.stringify({nonce:finding,grant,destination:second}))
    return authenticate(parsed,sha(encoded),finding,body,sign(null,body,privateKey),pin)
  }
  assert.deepEqual(check(other).destinationGrant,other)
  for(const second of [undefined,grant,...[{id:grant.id},{manifest:finding},{actor:randomUUID()},{sector:sectorId},
    {expires:grant.expires+1},{scope},{request}].map(delta=>({...other,...delta}))])assert.throws(()=>check(second))
})
