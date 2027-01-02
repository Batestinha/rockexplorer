import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as core from '../../dist/climbing/record-state.js'
import {accessText,projectPassages} from '../../dist/climbing/access-text.js'
import {sha256Hex} from '../../dist/climbing/unverified.js'
import {ClimbingExplorerIndex} from '../../dist/climbing/explorer.js'
import {packet,revise,accessScopeSQL,webPassageSQL,bindWebPassage,passageSourceSQL,verifiedPassageSource} from './guide-revision.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')
const hash=x=>sha(core.canonicalValue(x))
const importer=sha(read(new URL('./guide-revision.mjs',import.meta.url)))
const [region,area,parking,sourceId,assembly,anchor,...others]=Array.from({length:10},()=>uid())
const sectors=[anchor,...others],original=sha('fixture'),assessment=sha('inspection')
const notice={kind:'SITE_PRACTICE',id:'fixture',text:'Fixture',sourceId,evidenceIds:[assessment,original]}
const description='Other facts\r\n\r\nAccess: Earlier route\n\nContinuation\n \nAccess: Alternative'
const areaText='Area facts\r\n\r\nAccess: Remaining text\n \nAccess: Earlier restrictions'
const areaSelection={areaId:area,revision:1,descriptionSha256:sha(areaText),paragraphs:[2],text:'Area notice',replaces:null}
const areaLegacy={descriptionSha256:sha(areaText),paragraphs:3,cited:true,directions:false}
const selection={sectorId:others[0],revision:1,descriptionSha256:sha(description),paragraphs:[1,2],text:'Fixture notice',replaces:null}
const dependency=(id,kind,parent)=>({id,revision:1,kind,parent,status:'UNCHANGED',stage:'SCOUTED'})
const scope=id=>({id,revision:1,kind:id===area?'AREA':'PARKING',pending:id===area,
  parent:id===area?region:area,anchor,links:id===area?[]:sectors,
  origin:{assembly,source:sourceId,original,digest:sha('fixture')},
  dependencies:[id===area?dependency(region,'REGION',null):dependency(area,'AREA',region),
    ...sectors.map(i=>({...dependency(i,'SECTOR',area),status:i===others[0]?'PROTECTED_DRAFT':'UNCHANGED'}))]})

function sample(id,kind,parentId){
  const fields={kind,name:'Fixture',parentId,stage:'SCOUTED',visibility:'PUBLIC',generated:kind==='AREA',
    spatial:{precision:'UNKNOWN',point:null,footprint:null,horizontalUncertaintyMetres:null,evidenceIds:[]},
    description:'',sources:[],characteristics:[],media:[],establishment:[],grade:null,
    sectorIds:kind==='PARKING'?sectors:[],sectorId:null,parkingId:null,segmentIds:[],line:null}
  if(kind==='PARKING')fields.spatial={...fields.spatial,precision:'PRECISE',horizontalUncertaintyMetres:5,point:{type:'Point',coordinates:[10,20]}}
  if(id===selection.sectorId)Object.assign(fields,{description,sources:[{sourceId,subjectId:id}]})
  if(id===area)Object.assign(fields,{description:areaText,sources:[{sourceId,subjectId:id}]})
  const contribution={key:'rocksuite:'+sourceId+':'+id,revision:1,fields,withdrawn:false,claimIds:[assessment]}
  const s=core.RecordStateSchema.parse({record:{id,revision:1,...fields},createdByHuman:false,
    contributions:[contribution],corrections:{}})
  if(id===area||id===others[0])s.pendingUpdate={requestId:assembly,contribution:{...s.contributions[0],revision:2}}
  if(id===area){
    s.pendingUpdate.contribution.fields={...s.pendingUpdate.contribution.fields,description:'Private overlay'}
    s.pendingUpdate.contribution.unverified=[{field:'description',reason:'DOUBTFUL',since:'2026-01-01T00:00:00Z'}]
  }
  if(id===others[0])s.pendingCorrections={description:'Private fixture'}
  return [id,s]
}
const graph=new Map([sample(region,'REGION',null),sample(area,'AREA',region),
  ...sectors.map(id=>sample(id,'SECTOR',area)),sample(parking,'PARKING',area)])

function request(id,proof,override={},parkingScopes){
  const value={seal:hash(proof),sectorRevision:1,...(override.repairSource||override.withholdPassages?{}:
    id===area?{notice}:{name:'Fixture B',description:'Fixture C'}),...override}
  const finding=hash([assessment,value])
  const plan={subject:'placeAccess',job:assessment,comparison:assessment,sectorId:proof.anchor,
    ...(parkingScopes?{context:{parkingScopes}}:{}),
    actions:[{recordId:id,revision:override.repairSource?value.sectorRevision:proof.revision,decision:'correct',finding}]}
  return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',operation:'AMEND',
    request:uid(),scope:uid(),original,guide:'Fixture',sourceId,importer,plan,review:hash(plan),
    edits:[{field:'independentAccess',assessment,finding,value}]})))
}

for(const id of [area,parking])test('independent access on '+scope(id).kind+' preserves all other fields and rejects drift',()=>{
  const proof=scope(id),before=structuredClone(graph)
  const apply=(s=graph.get(id),v={},current=proof,bound=proof)=>revise(new Map(graph).set(id,s),
    request(id,bound,v),core,new Map([['accessScope',current]]))
  const changes=apply(),next=changes.get(id),s=graph.get(id)
  const patch=id===area?{information:{schemaVersion:1,accessRules:[notice]}}:{name:'Fixture B',description:'Fixture C'}
  assert.deepEqual([...changes.keys()],[id])
  assert.deepEqual(next,{...s,record:{...s.record,...patch,revision:2},corrections:patch})
  assert.deepEqual(graph,before)
  const drift=structuredClone(proof)
  drift.dependencies.at(-1).revision++
  assert.throws(()=>apply(s,{},drift),/seal/)
  drift.dependencies.at(-1).status='HOLD'
  if(id===parking)assert.throws(()=>apply(s,{},drift,drift),/held/)
  for(const change of [{reviewHold:{}},{pendingCorrections:{}},{pendingCompletion:{}},{createdByHuman:true},
    {confirmations:[{}]},{corrections:patch}])assert.throws(()=>apply({...s,...change}))
  for(const change of [{spatial:{}},{sectorIds:[anchor]},{sectorRevision:9},{navigation:{}},{seal:null}])
    assert.throws(()=>apply(s,change))
  if(id===area){
    assert.throws(()=>apply(s,{notice:{...notice,sourceId:uid()}}))
    assert.throws(()=>apply(s,{notice:{...notice,evidenceIds:[]}}))
    assert.throws(()=>apply({...s,record:{...s.record,...patch}}),/new notice/)
    const conflict=structuredClone(s)
    conflict.pendingUpdate.contribution.fields.information=patch.information
    assert.throws(()=>apply(conflict),/disjoint/)
  }
})

test('one area passage directive preserves published prose, private drafts and independent arrivals',()=>{
  const proof=scope(area),before=structuredClone(graph)
  const target=proof.dependencies.find(d=>d.id===selection.sectorId)
  target.legacy={descriptionSha256:sha(description),paragraphs:4,directions:false,cited:true}
  const apply=(fields={},state=graph.get(area),history=[],override={})=>revise(new Map(graph).set(area,state),
    request(area,proof,{withholdPassages:{...selection,...fields},...override}),core,
    new Map([['accessScope',proof],[area,history]]))
  const changes=apply(),next=changes.get(area)
  assert.deepEqual([...changes.keys()],[area])
  const rule=next.record.information.accessRules[0]
  assert.deepEqual(rule,{...notice,id:'rockingest:passages:v1:'+area+':'+selection.sectorId+':1:'+sha(description)+':1,2',text:selection.text})
  const project=(text,rules=[rule],target=selection.sectorId)=>projectPassages(area,target,text,rules,sha256Hex)
  assert.deepEqual(project(description,[rule,rule]),{sector:selection.sectorId,conflict:false,current:'Other facts\n\nAccess: Alternative'})
  assert.equal(project(description,[notice]),undefined)
  assert.equal(project(description,[rule],anchor),undefined)
  assert.equal(project(description+'!').conflict,true)
  assert.equal(project(description,[rule,{...rule,sourceId:uid()}]).conflict,true)
  const alternate=rule.id.replace(/1,2$/,'1')
  assert.equal(project(description,[rule,{...rule,id:alternate}]).conflict,true)
  const repeated='Access: Identical\n\nAccess: Identical\n\nAccess: Restrictions elsewhere'
  const result=project(repeated,[{...rule,id:alternate.replace(sha(description),sha(repeated))}])
  assert.deepEqual(accessText(result.current),{description:'',notes:['Identical'],notices:['Restrictions elsewhere']})
  const arrival=structuredClone(graph.get(parking).record)
  arrival.id=uid()
  arrival.sectorIds=[]
  arrival.spatial.evidenceIds=['rockingest:walk:v1','arrival:'+area,'origin:UNLINKED','access:UNKNOWN']
  const entries=[...new Map(graph).set(area,next).values(),{record:arrival}]
  const reader=new ClimbingExplorerIndex(entries.map(({record})=>
    ({record,updatedAt:'2026-01-01T00:00:00Z'})),new Map(),'fixture')
  for(const item of [reader.item(selection.sectorId),reader.snapshot({within:selection.sectorId}).items.find(x=>x.id===selection.sectorId),
      reader.exportPage({within:selection.sectorId}).items.find(x=>x.id===selection.sectorId)]){
    assert.equal(item.description,description)
    assert.deepEqual(item.details.accessNotices.map(n=>n.rule??n.text),[rule,'Earlier restrictions'])
  }
  assert.deepEqual(reader.item(anchor).details.accessNotices.map(n=>n.text),['Earlier restrictions'])
  assert(reader.item(parking).details.accessNotices.some(n=>n.rule?.id===rule.id))
  for(const item of [reader.item(arrival.id),reader.snapshot({within:area}).items.find(x=>x.id===arrival.id),
      reader.exportPage({within:area}).items.find(x=>x.id===arrival.id)]){
    assert.equal(item.details.arrivalEvidence,true)
    assert.deepEqual(item.view.record.sectorIds,[])
    assert.deepEqual(item.details.accessNotices.map(n=>n.text),['Earlier restrictions','Access · UNKNOWN'])
  }
  assert.deepEqual(next.pendingUpdate,graph.get(area).pendingUpdate)
  for(const bad of [{revision:2},{sectorId:parking},{paragraphs:[]},{paragraphs:[2,1]},{paragraphs:[1,1]},
    {paragraphs:[4]},{paragraphs:[-1]},{paragraphs:['1']},{descriptionSha256:sha('stale')},{replaces:'x'},{status:'clear'}])
    assert.throws(()=>apply(bad))
  assert.throws(()=>apply({},undefined,[],{notice}))
  assert.throws(()=>revise(graph,request(area,proof,{notice:rule}),core,new Map([['accessScope',proof]])),/passage/)
  for(const bad of [{status:'HOLD'},{parent:uid()},{legacy:{...target.legacy,cited:false}},
    {legacy:{...target.legacy,directions:true}}]){
    const saved={...target}
    Object.assign(target,bad)
    assert.throws(()=>apply())
    Object.assign(target,saved)
  }
  proof.revision=2
  const fresh={replaces:rule.id,paragraphs:[1,2,3]}
  assert.throws(()=>apply(fresh,next),/Protected/)
  assert.throws(()=>apply(fresh,{...next,corrections:{}}),/Protected/)
  assert.throws(()=>apply(fresh,next,[{field:'information',machine:false,head:2}]),/Protected/)
  assert.throws(()=>apply({},next),/Conflict/)
  const updated=apply(fresh,next,[{field:'information',machine:true,head:2}]).get(area)
  assert.equal(updated.record.information.accessRules.length,1)
  assert.match(updated.record.information.accessRules[0].id,/:1,2,3$/)
  assert.deepEqual(graph,before)
})

test('an AREA targets only its own pinned paragraphs alongside child and ordinary rules',()=>{
  const proof={...scope(area),legacy:areaLegacy}
  const before=structuredClone(graph),state=structuredClone(graph.get(area))
  const child={...notice,id:'rockingest:passages:v1:'+area+':'+selection.sectorId+':1:'+sha(description)+':1,2'}
  const information={schemaVersion:1,accessRules:[notice,child]}
  state.record.information=state.corrections.information=information
  const machine=[{field:'information',machine:true,head:1}]
  const apply=(fields={},s=state,context=proof,history=machine)=>revise(new Map(graph).set(area,s),
    request(area,context,{withholdPassages:{...areaSelection,...fields}}),core,
    new Map([['accessScope',context],[area,history]]))
  const changes=apply(),next=changes.get(area)
  const rule={...notice,id:'rockingest:passages:v1:'+area+':'+area+':1:'+sha(areaText)+':2',text:areaSelection.text}
  const updated={schemaVersion:1,accessRules:[notice,child,rule]}
  assert.deepEqual([...changes.keys()],[area])
  assert.deepEqual(next,{...state,record:{...state.record,revision:2,information:updated},corrections:{information:updated}})
  const project=(id,text)=>projectPassages(area,id,text,updated.accessRules,sha256Hex)
  assert.deepEqual(project(area,areaText),{area,current:'Area facts\n\nAccess: Remaining text',conflict:false})
  assert(project(area,areaText+'!').conflict)
  assert.equal(project(selection.sectorId,description).current,'Other facts\n\nAccess: Alternative')
  assert.equal(project(anchor,areaText),undefined)
  const index=new ClimbingExplorerIndex([...new Map(graph).set(area,next).values()].map(({record})=>
    ({record,updatedAt:'2026-01-01T00:00:00Z'})),new Map(),'fixture')
  for(const read of [id=>index.item(id),...[index.snapshot({within:area}),index.exportPage({within:area})]
    .map(page=>id=>page.items.find(x=>x.id===id))]){
    assert.equal(read(area).description,areaText)
    assert.deepEqual(read(area).details.accessNotices.map(n=>n.rule),updated.accessRules)
    assert.deepEqual(read(anchor).details.accessNotices.map(n=>n.rule),[notice])
    for(const id of [selection.sectorId,parking])
      assert.deepEqual(read(id).details.accessNotices.map(n=>n.rule),[notice,child])
  }
  for(const bad of [{areaId:uid()},{sectorId:anchor},{areaId:null},{revision:2},{paragraphs:[3]},
      {descriptionSha256:sha('Private overlay')},{replaces:child.id}])assert.throws(()=>apply(bad))
  for(const bad of [{legacy:null},{legacy:{...areaLegacy,cited:false}},{legacy:{...areaLegacy,directions:true}},
    {origin:{...proof.origin,original:sha('another')}}])assert.throws(()=>apply({},state,{...proof,...bad}))
  for(const bad of [{sources:[]},{description:'Different'},{sourceResolution:{unresolved:['description']}}])
    assert.throws(()=>apply({},{...state,record:{...state.record,...bad}}))
  for(const bad of [{reviewHold:{}},{pendingCorrections:{}},{corrections:{description:areaText}},{confirmations:[{}]}])
    assert.throws(()=>apply({},{...state,...bad}))
  const replacement={revision:2,replaces:rule.id,paragraphs:[1]},current={...proof,revision:2}
  assert.throws(()=>apply(replacement,next,current,[{field:'information',head:2,machine:false}]),/Protected/)
  const revised=apply(replacement,next,current,[{field:'information',head:2,machine:true}]).get(area)
  assert.deepEqual(revised.record.information.accessRules.slice(0,2),[notice,child])
  assert.equal(revised.record.information.accessRules.length,3)
  assert.deepEqual(graph,before)
})

const archiveUrl='https://www.example.org/page'
const webId=uid(),webChild=uid(),webSource=uid()
function webState(){
  const [,s]=sample(webId,'AREA',region)
  const fields={generated:false,description:areaText,information:{schemaVersion:1,accessRules:[notice]},
    sources:[uid(),uid()].map(subjectId=>({subjectId,sourceId:webSource,kind:'web',url:'https://example.org/'}))}
  Object.assign(s.record,fields)
  Object.assign(s.contributions[0].fields,fields)
  s.contributions[0].key='rocksuite:'+webSource+':'+webId
  return s
}
const webSelection={...areaSelection,areaId:webId}
const webEvidence={url:archiveUrl,document:original,paragraph:2,prose:1,
  paragraphSha256:sha('Access: Earlier restrictions'),archiveSha256:sha('Earlier  restrictions')}
function webRequest(context,fields={}){
  const v={webPassage:context.webPassage,withholdPassages:webSelection,...fields}
  return {...request(webId,context,v),guide:v.webPassage.url,sourceId:webSource}
}

test('web AREA selector is exclusive to its witnessed paragraph and current publication',()=>{
  const state=webState()
  const origin={source:webSource,digest:sha('delivery'),revision:1,subjects:state.record.sources,
    descriptionSha256:sha(areaText),publications:[{assembly:uid(),revisionId:uid(),revision:1,
      digest:sha('delivery'),evidence:sha('proof'),documents:[{sourceDocumentId:uid(),sha256:sha('source')}]}]}
  const context={...scope(area),id:webId,origin:null,pending:false,legacy:{...areaLegacy,cited:false},
    anchor:webChild,dependencies:[dependency(region,'REGION',null),dependency(webChild,'SECTOR',webId)]}
  const [,child]=sample(webChild,'SECTOR',webId)
  const apply=(fields={},s=state,proof=context)=>revise(new Map([[webId,s],[webChild,child]]),
    webRequest(proof,fields),core,new Map([['accessScope',proof]]))
  assert.throws(()=>bindWebPassage({...context,pending:true},{origin},webEvidence,original))
  assert.throws(()=>bindWebPassage(context,{origin:{...origin,revision:2}},webEvidence,original))
  bindWebPassage(context,{origin},webEvidence,original)
  const next=apply()
  assert.deepEqual([...next.keys()],[webId])
  const mixed=webRequest(context)
  mixed.plan.context={parkingScopes:[{sectorId:uid(),request:uid(),scope:uid()}]}
  mixed.review=hash(mixed.plan)
  assert.throws(()=>revise(new Map([[webId,state],[webChild,child]]),mixed,core,
    new Map([['accessScope',context]])),/Unexpected parking scopes/)
  const result=next.get(webId)
  assert.deepEqual(result.contributions,state.contributions)
  assert.equal(result.record.description,areaText)
  const rules=result.record.information.accessRules
  assert.deepEqual(rules.slice(0,-1),[notice])
  assert.deepEqual(rules.at(-1).evidenceIds,[assessment,original])
  const reading=projectPassages(webId,webId,areaText,rules,sha)
  assert.equal(reading.current,'Area facts\n\nAccess: Remaining text')
  for(const delta of [{notice},{passageSource:{}},{repairSource:true},{navigation:{}},
    {withholdPassages:{...webSelection,paragraphs:[1,2]}},{withholdPassages:selection},
    {webPassage:{...context.webPassage,prose:0}}])assert.throws(()=>apply(delta))
  for(const delta of [{url:'https://elsewhere.example/page'},{paragraphSha256:sha('other')},
    {document:sha('wrong')},{delivery:{...origin,subjects:[]}}])
    assert.throws(()=>apply({},state,{...context,webPassage:{...context.webPassage,...delta}}))
  for(const delta of [{pendingUpdate:{}},{reviewHold:{}},{pendingCorrections:{}},{confirmations:[{}]},
    {corrections:{description:areaText}},{createdByHuman:true}])assert.throws(()=>apply({},{...state,...delta}))
})

// Exercise the same SQL in isolated signed rehearsal and publication.
export async function webPacket(db,climbId,parent=region){
  const s=webState(),[,child]=sample(webChild,'SECTOR',webId)
  s.contributions[0].fields.parentId=s.record.parentId=parent
  for(const state of [s,child])
    await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[state.record.id,state])
  const claim=s.contributions[0],sourceDocumentId=uid(),sourceSha256=sha('delivery document')
  const sources=[{sourceDocumentId,sha256:sourceSha256},{sourceDocumentId:uid(),sha256:sha('another')}]
  const inspect=async()=> (await db.query(webPassageSQL,[webId])).rows
  for(const revision of [1,2]){
    const idempotencyKey=uid(),revisionId=uid(),assemblyId=uid(),dependencySha256=sha('deps')
    claim.revision=s.record.revision=revision
    const payload={contract:'rocksuite.source-contribution.v2',schemaVersion:2,operation:'UPSERT',
      sourceId:webSource,climbId,revision,revisionId,idempotencyKey,sourceDocumentId,sourceSha256,sources,
      assembly:{id:assemblyId,dependencySha256},approvals:[{kind:'SYSTEM'}],
      records:[{id:webId,revision,fields:claim.fields,evidenceIds:claim.claimIds}]}
    const payloadSha256=hash(payload)
    const seal={contract:'rocksuite.climb-seal.v1',assemblyId,dependencySha256,idempotencyKey,payloadSha256,
      evidenceSha256:sha('proof')}
    const receipt={contract:'rocksuite.climb-receipt.v1',climbId,revisionId,operation:'UPSERT',idempotencyKey,payloadSha256}
    if(revision>1)await db.query('UPDATE climbing.records SET revision=$2,state=$3 WHERE id=$1',[webId,revision,s])
    await db.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
      VALUES($1,$2,$3,'CLIMB_DELIVERY','service:rockingest',$4,$5)`,[webId,revision,s,idempotencyKey,assemblyId])
    await db.query(`INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,
      payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [uid(),idempotencyKey,webSource,climbId,revision,revisionId,payloadSha256,payload,seal,receipt])
    assert.deepEqual(await inspect(),[],'Missing or stale active head')
    await db.query(`INSERT INTO climbing.climb_heads VALUES($1,$2,$3,$4,'UPSERT',ARRAY[$5::text])
      ON CONFLICT(source_id,climb_id) DO UPDATE SET revision=$3,revision_id=$4`,[webSource,climbId,revision,revisionId,webId])
  }
  const context=(await db.query(accessScopeSQL,[webId,webChild])).rows[0].scope
  const [delivery]=await inspect()
  assert.deepEqual(delivery.origin.publications.map(p=>p.revision),[1,2])
  bindWebPassage(context,delivery,webEvidence,original)
  return webRequest(context,{withholdPassages:{...webSelection,revision:2}})
}

// Add only invented records to the isolated transaction suite.
export async function independentPackets(db,climbId){
  const mutation=uid(),revisionId=uid(),document=uid()
  const lot=uid(),parent=uid(),members=[uid(),uid(),uid(),uid()],subjectId=uid()
  const fixtures=new Map([...graph,sample(parent,'AREA',region),...members.map(id=>sample(id,'SECTOR',parent)),sample(lot,'PARKING',parent)])
  const shared=fixtures.get(lot)
  for(const f of [shared.record,shared.contributions[0].fields]){
    f.sectorIds=members
    f.sources=[{sourceId,subjectId}]
    f.spatial.evidenceIds=[assessment]
  }
  shared.corrections.sectorIds=members
  shared.derivations={}
  for(const [id,s] of fixtures){
    await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,s])
    await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CLIMB_DELIVERY','service:rockingest',$3,$4)",[id,s,mutation,assembly])
  }
  const dependencySha256=sha('dependencies')
  const payload={contract:'rocksuite.source-contribution.v2',schemaVersion:2,operation:'UPSERT',sourceId,
    climbId,revision:1,revisionId,idempotencyKey:mutation,sourceDocumentId:document,sourceSha256:original,
    assembly:{id:assembly,dependencySha256,humanReview:'REQUIRED',rulesVersion:6,recipe:'rocksuite-climb-assembly-v5-complete-only'},
    approvals:[{kind:'SYSTEM'}],sources:[{sourceDocumentId:document,sha256:original}],records:[area,parking,lot].map(id=>{
      const s=fixtures.get(id),c=s.pendingUpdate?.contribution??s.contributions[0]
      return {id,revision:c.revision,fields:c.fields,evidenceIds:c.claimIds,
        ...(c.unverified?{unverified:c.unverified.map(({since,...reading})=>reading)}:{})}
    })}
  const payloadSha256=hash(payload)
  const seal={contract:'rocksuite.climb-seal.v1',idempotencyKey:mutation,payloadSha256,assemblyId:assembly,
    evidenceSha256:sha('evidence'),dependencySha256}
  const receipt={contract:'rocksuite.climb-receipt.v1',idempotencyKey:mutation,revisionId,payloadSha256}
  await db.query(`INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,
    payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,$9)`,
    [uid(),mutation,sourceId,climbId,revisionId,payloadSha256,payload,seal,receipt])
  await db.query("INSERT INTO climbing.climb_heads VALUES($1,$2,1,$3,'UPSERT','{}')",[sourceId,climbId,revisionId])
  // A second chapter can have a direct authenticated sector claim. Its
  // assembly must attest the published text independently of the AREA.
  const secondId=uid(),secondSource=uid(),secondRevision=uid(),secondRequest=uid(),secondDocument=uid()
  const [,other]=sample(secondId,'SECTOR',area)
  const [claim]=other.contributions
  claim.key='rocksuite:'+secondSource+':'+secondId
  claim.fields.description=other.record.description=description
  claim.fields.sources=other.record.sources=[{sourceId:secondSource,subjectId:'chapter:subject',kind:'file',guide:'Second chapter'}]
  const secondPayload={...payload,sourceId:secondSource,revisionId:secondRevision,idempotencyKey:secondRequest,
    sourceDocumentId:secondDocument,sourceSha256:sha('second'),sources:[{sourceDocumentId:secondDocument,sha256:sha('second')}],
    assembly:{...payload.assembly,id:uid(),humanReview:'NONE'},
    records:[{id:secondId,revision:1,fields:claim.fields,evidenceIds:claim.claimIds}]}
  const secondHash=hash(secondPayload)
  await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[secondId,other])
  await db.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
    VALUES($1,1,$2,'CLIMB_DELIVERY','service:rockingest',$3,$4)`,[secondId,other,secondRequest,secondPayload.assembly.id])
  await db.query(`INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,
    payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,$9)`,
    [uid(),secondRequest,secondSource,climbId,secondRevision,secondHash,secondPayload,
      {...seal,idempotencyKey:secondRequest,payloadSha256:secondHash,assemblyId:secondPayload.assembly.id},
      {...receipt,idempotencyKey:secondRequest,payloadSha256:secondHash,revisionId:secondRevision,operation:'UPSERT',climbId}])
  const delivered=async()=> (await db.query(passageSourceSQL,[secondId,area])).rows[0]
  assert.match((await delivered()).refusal,/sealed delivery/)
  await db.query("INSERT INTO climbing.climb_heads VALUES($1,$2,1,$3,'UPSERT',ARRAY[$4::text])",
    [secondSource,climbId,secondRevision,secondId])
  const active=verifiedPassageSource(await delivered())
  assert.equal(active.original,secondPayload.sourceSha256)
  assert.equal(active.sourceId,secondSource)
  assert.equal(active.missing,false)
  // The provider materialized the same links in another order. Neither
  // the source order nor the reviewed grant order can replace that order.
  const stored=members.toReversed()
  const refreshed={...shared,record:{...shared.record,sectorIds:stored,revision:2},
    corrections:{},derivations:{sectorIds:stored}}
  await db.query('UPDATE climbing.records SET state=$2,revision=2 WHERE id=$1',[lot,refreshed])
  await db.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
    VALUES($1,2,$2,'MEDIA','service:media:ROCKDEV',$3,$4)`,[lot,refreshed,uid(),'provider:'+sha('fixture')])
  const sharedPacket=status=>async()=>{
    const result=(await db.query(accessScopeSQL,[lot,members[0]])).rows[0].scope
    assert.equal(result.origin?.sharedOnly,true)
    assert.deepEqual(result.links,stored)
    return request(lot,result,{subjectId,status,members:members.map(id=>({id,revision:1}))},
      members.slice(1).map(sectorId=>({sectorId,request:uid(),scope:uid()})))
  }
  const packets=[parking,area,area,area].map((id,i)=>async()=>{
    const result=(await db.query(accessScopeSQL,[id,anchor])).rows[0].scope
    assert.equal(result.origin.original,original)
    assert.equal(result.dependencies.find(d=>d.id===others[0]).status,'PROTECTED_DRAFT')
    if(i===3){
      assert.deepEqual(result.legacy,areaLegacy)
      assert(!result.dependencies.some(d=>d.id===area))
      return request(id,result,{withholdPassages:{...areaSelection,revision:result.revision}})
    }
    if(i===2){
      assert.deepEqual(result.dependencies.find(d=>d.id===selection.sectorId).legacy,
        {cited:true,directions:false,descriptionSha256:sha(description),paragraphs:4})
      return request(id,result,{withholdPassages:selection})
    }
    return request(id,result)
  })
  // Each stage inspects the new head. The walking decision must still be
  // possible after an independent spatial correction alongside access edits.
  for(const walk of [false,true])packets.push(async()=>{
    const current=(await db.query(accessScopeSQL,[area,anchor])).rows[0].scope
    assert.equal(current.origin.original,original)
    if(walk)for(const row of comparisons.values()){
      await db.query(`INSERT INTO climbing.approach_evidence_receipts(proof_sha256,source_id,request,
          coverage,graph_sha256,trace,authored_sections,issued_at,expires_at)
          VALUES($1,$2,$3,'INSIDE',$4,$5,'[]',now(),now()+interval '1 day')`,
          [row.proof_sha256,row.source_id,row.request,row.graph_sha256,row.trace])
    }
    return geography(current,walk)
  })
  // Both independent chapters work without a repair. Test a separate
  // citation-only operation and require a new inspection on its successor.
  const legacy=await historicalFixture(db),uncited=await historicalFixture(db)
  for(const [child,missing,repair] of [[secondId,false,false],[uncited,true,false],
      [legacy,true,true],[legacy,false,false]])packets.push(async()=>{
    const proof=(await db.query(accessScopeSQL,[area,child])).rows[0].scope
    const binding=verifiedPassageSource((await db.query(passageSourceSQL,[child,area])).rows[0])
    assert.equal(binding.missing,missing)
    assert.equal(binding.basis,child===secondId?'CLIMB_DELIVERY':'GUIDE_DESCRIPTION')
    assert.notEqual(binding.original,proof.origin.original)
    proof.passageSource=binding
    return request(repair?child:area,proof,{passageSource:binding,sectorRevision:binding.revision,
      ...(repair?{repairSource:true,areaRevision:proof.revision}:
        {withholdPassages:{...selection,sectorId:child,revision:binding.revision}})})
  })
  packets.push(()=>webPacket(db,climbId))
  return {packets:[sharedPacket('UNKNOWN'),sharedPacket('WITHHELD'),...packets],region}
}

async function historicalFixture(db){
  const sector=uid(),sourceSystem='CLIMBING_INGEST',sourceId=uid(),sourceDocumentId=uid(),sourceSubjectId=uid()
  const observationId=uid(),revisionId=uid(),id=uid(),idempotencyKey=uid(),sourceSha256=sha('chapter')
  const fact={observationId,revisionId,sourceSubjectId,subjectKind:'sector',operation:'upsert',uncertain:false,
    factSha256:sha('fixture fact'),citation:{sourceDocumentId}}
  const payload={contract:'rockingest.approved-facts.v2',sourceSystem,sourceId,sourceDocumentId,sourceSha256,
    idempotencyKey,facts:[fact]}
  const proof={sources:[{sourceDocumentId,sha256:sourceSha256}],evidenceSha256:sha('proof')}
  const receipt={contract:'catalog.approved-delivery.receipt.v2',id,idempotencyKey,payloadSha256:hash(payload),revisionIds:[revisionId]}
  await db.query(`INSERT INTO climbing.source_deliveries VALUES
    ($1,$2,$3,$4,$5,$6,$7,'SYSTEM','service:rockingest',$8,$9,now())`,
    [id,sourceSystem,sourceId,uid(),idempotencyKey,hash(payload),payload,proof,receipt])
  await db.query(`INSERT INTO climbing.source_revisions
    (source_system,source_id,observation_id,revision_id,revision,source_subject_id,field,
     scanner_derived,fact_sha256,fact,delivery_id,received_at) VALUES($1,$2,$3,$4,1,$5,'name',false,$6,$7,$8,now())`,
    [sourceSystem,sourceId,observationId,revisionId,sourceSubjectId,fact.factSha256,fact,id])
  const [,before]=sample(sector,'SECTOR',area)
  before.corrections.stage=before.record.stage
  const [claim]=before.contributions
  Object.assign(claim,{withdrawn:true,key:'climbing_ingest:'+sourceId+':'+sourceSubjectId,claimIds:[revisionId]})
  claim.fields.sources=[{sourceId,subjectId:sourceSubjectId}]
  const after={...before,record:{...before.record,revision:2,description},corrections:{...before.corrections,description}}
  const actor='service:rockexplorer:guide-description',mutation=uid(),planDigest=sha('fixture plan')
  const req={operation:'GUIDE_DESCRIPTION',planDigest,before:{[sector]:hash(before)},after:{[sector]:hash(after)},
    sources:[{id:sector,kind:'SECTOR',revision:1,source:sha('source'),description,
      paired:{job:sha('job'),source:sourceSha256,chapter:'Chapter',readings:[sha('1'),sha('2')]}}]}
  await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,2,$2)',[sector,after])
  await db.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
    VALUES ($1,1,$2,'CREATE','service:rockingest',$3,'fixture'),($1,2,$4,'EDIT',$5,$6,$7)`,
    [sector,before,uid(),after,actor,mutation,'guide-description:'+planDigest])
  await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,request,response) VALUES($1,$2,$3,$4,$5)',
    [actor,mutation,hash(req),req,{hash:hash(req),mutationId:mutation,records:[sector]}])
  assert.match((await db.query(passageSourceSQL,[sector,area])).rows[0].refusal,/subject delivery/)
  await db.query('INSERT INTO climbing.source_heads VALUES ($1,$2,$3,$4)',[sourceSystem,sourceId,observationId,revisionId])
  return sector
}

const walkingSource=uid(),walkingOriginal=sha('separate chapter'),graphSha=sha('graph')
const first=uid(),second=uid(),approach=uid()
const points=[[10,20],[10.001,20.001],[10.002,20.001]]
const comparisons=new Map([first,second].map((id,i)=>[sha(id),{
  proof_sha256:sha(id),source_id:walkingSource,request:{trace:points.slice(i,i+2)},
  graph_sha256:graphSha,coverage:'INSIDE',trace:{status:'MATCHED'}}]))
function geography(proof,walk,edit=()=>{}){
  const independentArea={id:area,revision:proof.revision,seal:hash(proof),original}
  const common={independentArea,sectorRevision:1,basis:'inferred',precision:'APPROXIMATE',horizontalUncertaintyMetres:27}
  const leg={...common,name:'Fixture',description:'Partial',stage:'SCOUTED',status:'UNKNOWN'}
  const values=walk?[
    {...leg,kind:'APPROACH',parking:null,segments:[first,second].map(id=>({id,revision:0})),
      journey:{scope:'PARTIAL',start:'GAP',end:'GAP',from:points[0],to:points[2]}},
    ...[first,second].map(id=>({...leg,kind:'PATH_SEGMENT',line:{type:'LineString',coordinates:comparisons.get(sha(id)).request.trace},
      proofSha256:sha(id),graphSha256:graphSha,comparisonDelivery:sha('delivery'+id),direction:'FORWARD'}))
  ]:[{...common,kind:'AREA',previous:graph.get(area).record.spatial,point:{type:'Point',coordinates:points[0]},footprint:null}]
  const subject=walk?'walkingNetwork':'cartography',ids=walk?[approach,first,second]:[area]
  edit(values)
  const edits=values.map((value,i)=>{
    const assessment=sha('assessment'+ids[i])
    return {field:subject,assessment,value,finding:hash([assessment,value])}
  })
  const actions=ids.map((recordId,i)=>({recordId,revision:walk?0:proof.revision,
    decision:walk?'enrich':'correct',finding:edits[i].finding}))
  const plan={subject,job:assessment,comparison:assessment,sectorId:anchor,actions}
  return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',operation:'AMEND',
    request:uid(),scope:uid(),original:walk?walkingOriginal:original,guide:'Fixture',
    sourceId:walk?walkingSource:sourceId,importer,plan,review:hash(plan),edits})))
}

test('independent AREA requires exact old position, continuous authority and sealed dependencies',()=>{
  const proof=scope(area),state=graph.get(area),before=structuredClone(graph)
  const apply=(s=state,edit,scope=proof,events=[])=>revise(new Map(graph).set(area,s),geography(proof,false,edit),
    core,new Map([['accessScope',scope],[area,events]]))
  assert.throws(()=>apply(state,([v])=>{delete v.independentArea;delete v.previous}),/Pending review/)
  const next=apply().get(area)
  const spatial=next.record.spatial
  assert.deepEqual(next,{...state,corrections:{spatial},record:{...state.record,revision:2,spatial}})
  assert.deepEqual(spatial.point.coordinates,points[0])
  assert.equal(spatial.footprint,null)
  for(const delta of [{pendingCorrections:{}},{pendingCompletion:{}},{reviewHold:{}},{confirmations:[{}]},
    {createdByHuman:true},{pendingUpdate:null},{pendingUpdate:{...state.pendingUpdate,requestId:uid()}}])
    assert.throws(()=>apply({...state,...delta}))
  const corrected={...state,corrections:{spatial:state.record.spatial}}
  assert.throws(()=>apply(corrected,undefined,proof,[{field:'spatial',head:1,machine:false}]),/unresolved/)
  apply(corrected,undefined,proof,[{field:'spatial',head:1,machine:true}])
  for(const delta of [{previous:spatial},{kind:'SECTOR'},{sectorRevision:2},{anchor:'SELF'}])
    assert.throws(()=>apply(state,([v])=>Object.assign(v,delta)))
  assert.throws(()=>apply(state,undefined,{...proof,origin:null}),/authenticated/)
  const changed=structuredClone(proof)
  changed.dependencies.at(-1).revision++
  assert.throws(()=>apply(state,undefined,changed),/Refresh/)
  proof.dependencies.at(-1).status='HOLD'
  assert.throws(()=>apply(),/Held/)
  // An archived dependent remains sealed and untouched. Reactivation
  // invalidates that inspection even when no geometry changed.
  proof.dependencies.at(-1).stage='ARCHIVED'
  assert.deepEqual([...apply().keys()],[area])
  const active=structuredClone(proof)
  active.dependencies.at(-1).stage='SCOUTED'
  assert.throws(()=>apply(state,undefined,active),/Refresh/)
  assert.deepEqual(graph,before)
})

test('new partial network binds separate proofs and gaps without changing parking, AREA or drafts',()=>{
  const proof=scope(area),before=structuredClone(graph)
  const apply=(edit,ledger=comparisons)=>revise(graph,geography(proof,true,edit),core,
    new Map([...ledger,['accessScope',proof]]))
  assert.throws(()=>apply(vs=>vs.forEach(v=>{delete v.independentArea;delete v.comparisonDelivery})),/Pending review/)
  const changes=apply()
  assert.deepEqual([...changes.keys()],[approach,first,second])
  const single=geography(proof,true)
  single.plan.actions=single.plan.actions.slice(1,2)
  single.edits=single.edits.slice(1,2)
  single.review=hash(single.plan)
  const selected=revise(graph,packet(Buffer.from(core.canonicalValue(single))),core,
    new Map([['accessScope',proof],[sha(first),comparisons.get(sha(first))]]))
  assert.deepEqual([...selected.keys()],[first])
  assert.deepEqual(selected.get(first).record.line,single.edits[0].value.line)
  assert.equal(selected.get(first).record.parkingId,null)
  assert.deepEqual(changes.get(approach).record.segmentIds,[first,second])
  assert.equal(changes.get(approach).record.parkingId,null)
  for(const tag of ['scope:PARTIAL','start:GAP','end:GAP','access:UNKNOWN',walkingOriginal])
    assert(changes.get(approach).record.spatial.evidenceIds.includes(tag))
  for(const change of [([v])=>v.parking={id:parking,revision:1},([v])=>v.journey.end='DESTINATION',
      ([v])=>v.status='OPEN',([v])=>v.segments.reverse(),([v])=>v.segments[0].revision=1,
      ([v])=>v.journey.start='TRAILHEAD',([v])=>v.toward=[],([,v])=>delete v.comparisonDelivery,
      ([,v])=>v.kind='PARKING',([,v])=>delete v.independentArea,([,v])=>v.proofSha256=sha(second)])
    assert.throws(()=>apply(change))
  assert.throws(()=>apply(undefined,new Map()),/source-bound/)
  assert.throws(()=>apply(undefined,new Map(comparisons).set(sha(first),{...comparisons.get(sha(first)),source_id:sourceId})),/source-bound/)
  assert.deepEqual(graph,before)
})

test('historical chapter requires exact audited inputs and rejects incomplete or ambiguous evidence',()=>{
  const before={revision:1},after={revision:2},request={before:{[anchor]:hash(before)},after:{[anchor]:hash(after)}}
  const binding={sectorId:anchor,basis:'GUIDE_DESCRIPTION',evidence:hash(request)}
  const inputs={before,after,request}
  assert.deepEqual(verifiedPassageSource({inputs,binding}),binding)
  for(const key of ['request','before','after'])
    assert.throws(()=>verifiedPassageSource({inputs:{...inputs,[key]:{}},binding}),/digest/)
  assert.throws(()=>verifiedPassageSource({inputs,binding,refusal:'Ambiguous'}),/Ambiguous/)
})

test('child chapter, separate citation repair and AREA disposition keep exact public and offline scope',()=>{
  const proof=scope(area),state=structuredClone(graph),child=state.get(anchor)
  const subjectId=uid(),source=uid(),chapter=sha('different file')
  const binding={areaId:area,sectorId:anchor,revision:1,descriptionSha256:sha(description),sourceId:source,
    original:chapter,subjectId,sourceDocumentId:uid(),chapter:'Chapter',descriptionRevision:1,
    evidence:sha('edit'),deliveries:[sha('delivery')],basis:'GUIDE_DESCRIPTION',missing:true}
  child.record.description=description
  child.corrections={description,stage:child.record.stage}
  child.contributions[0].withdrawn=true
  child.contributions[0].key='climbing_ingest:'+source+':'+subjectId
  child.contributions[0].fields.sources=[{sourceId:source,subjectId}]
  const target=proof.dependencies.find(d=>d.id===anchor)
  target.legacy={cited:false,directions:false,descriptionSha256:sha(description),paragraphs:4}
  const initial=structuredClone(state)
  const network=revise(state,geography(proof,true),core,new Map([...comparisons,['accessScope',proof]]))
  for(const [id,s] of network)state.set(id,s)
  proof.passageSource=binding
  const directive={...selection,sectorId:anchor}
  function apply(v={},current=state,inspected=proof){
    const value={seal:hash(inspected),sectorRevision:1,passageSource:binding,
      ...(v.repairSource?{areaRevision:1}:{withholdPassages:directive}),...v}
    const p=request(area,inspected,{withholdPassages:directive})
    const finding=hash([assessment,value])
    p.edits[0]={field:'independentAccess',assessment,finding,value}
    p.plan.actions[0]={recordId:v.repairSource?anchor:area,revision:1,decision:'correct',finding}
    p.review=hash(p.plan)
    return revise(current,packet(Buffer.from(core.canonicalValue(p))),core,new Map([['accessScope',inspected]]))
  }
  const changes=apply(),next=changes.get(area)
  assert.deepEqual([...changes.keys()],[area])
  const [rule]=next.record.information.accessRules
  assert.equal(rule.sourceId,source)
  assert.deepEqual(rule.evidenceIds,[assessment,chapter])
  assert.deepEqual(next.pendingUpdate,initial.get(area).pendingUpdate)
  assert.deepEqual(child,initial.get(anchor))
  const reader=new ClimbingExplorerIndex([...new Map(state).set(area,next).values()].map(({record})=>
    ({record,updatedAt:'2026-01-01T00:00:00Z'})),new Map(),'fixture')
  for(const get of [id=>reader.item(id),id=>reader.snapshot({within:id}).items.find(x=>x.id===id),
      id=>reader.exportPage({within:id}).items.find(x=>x.id===id)]){
    const entry=get(anchor),rules=entry.details.accessNotices.flatMap(n=>n.rule?[n.rule]:[])
    assert.equal(entry.description,description)
    assert.equal(projectPassages(area,anchor,entry.description,rules,sha256Hex).current,'Other facts\n\nAccess: Alternative')
    assert(!get(others[1]).details.accessNotices.some(n=>n.rule?.id===rule.id))
    assert.deepEqual(get(parking).view.record.sectorIds,sectors)
    const walk=get(approach).view.record
    assert.deepEqual(walk.segmentIds,[first,second])
    assert.equal(walk.parkingId,null)
    for(const tag of ['scope:PARTIAL','start:GAP','end:GAP','access:UNKNOWN'])
      assert(walk.spatial.evidenceIds.includes(tag))
  }
  const repaired=apply({repairSource:true})
  assert.deepEqual([...repaired.keys()],[anchor])
  const result=repaired.get(anchor)
  assert.deepEqual(result.record,{...child.record,revision:2,sources:[
    {sourceId:source,subjectId,kind:'file',title:'Chapter',guide:'Chapter',url:null}]})
  assert.deepEqual(result.corrections,child.corrections)
  assert.deepEqual(result.contributions.slice(0,-1),child.contributions)
  assert.deepEqual(result.contributions.at(-1).assertedFields,[])
  assert.deepEqual(result.contributions.at(-1).claimIds,[assessment,chapter,binding.sourceDocumentId,binding.evidence,sha(description)])
  for(const bad of [{original},{sourceId},{sectorId:others[1]},{subjectId:uid()},{descriptionRevision:2},
      {evidence:sha('compareWalk')},{deliveries:[]},{missing:false}])
    assert.throws(()=>apply({passageSource:{...binding,...bad}}))
  for(const bad of [{withholdPassages:{...directive,sectorId:others[1]}},{repairSource:true,areaRevision:2},
    {repairSource:true,withholdPassages:directive},{repairSource:true,sectorRevision:2}])assert.throws(()=>apply(bad))
  for(const delta of [{createdByHuman:true},{confirmations:[]},{pendingCorrections:{}},{reviewHold:{}},
    {record:{...child.record,description:'Drift'}},{corrections:{sources:[]}}])
    assert.throws(()=>apply({},new Map(state).set(anchor,{...child,...delta})))
  const cited=structuredClone(child)
  cited.record.sources=result.record.sources
  cited.corrections={}
  const delivered={...proof,passageSource:{...binding,missing:false,basis:'CLIMB_DELIVERY'}}
  apply({passageSource:delivered.passageSource},new Map(state).set(anchor,cited),delivered)
  assert.throws(()=>apply({passageSource:delivered.passageSource,repairSource:true},new Map(state).set(anchor,cited),delivered))
})

test('shared inherited point requires the exact source, every reviewed link and every active grant',async()=>{
  const {authenticate}=await import('./guide-revision.mjs')
  const {walkingState}=await import('../../dist/climbing/walk-state.js')
  const {generateKeyPairSync,sign}=await import('node:crypto')
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const pin=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url')
  const subjectId=uid(),refs=others.map(sectorId=>({sectorId,request:uid(),scope:uid()}))
  const state=structuredClone(graph.get(parking)),r=state.record
  r.sources=[{sourceId,subjectId}]
  r.spatial.evidenceIds=[uid()]
  const claim=state.contributions[0]
  claim.fields.sources=r.sources
  claim.fields.spatial=r.spatial
  claim.fields.sectorIds=others.slice(1)
  const proof=scope(parking)
  proof.origin.sharedOnly=true
  proof.dependencies.unshift(dependency(region,'REGION',null))
  for(const d of proof.dependencies)d.status='UNCHANGED'
  const members=sectors.map(id=>({id,revision:1}))
  function prepare(v={},evidence=proof,parkingScopes=refs){
    const value={seal:hash(evidence),sectorRevision:1,name:'Fixture B',description:'Fixture C',
      status:'UNKNOWN',subjectId,members,...v}
    const finding=hash([assessment,value])
    const plan={subject:'placeAccess',job:assessment,comparison:assessment,sectorId:anchor,context:{parkingScopes},
      actions:[{recordId:parking,revision:evidence.revision,decision:'correct',finding}]}
    return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',operation:'AMEND',
      request:uid(),scope:uid(),original,guide:'Fixture',sourceId,importer,plan,review:hash(plan),
      edits:[{field:'independentAccess',assessment,finding,value}]})))
  }
  const clean=structuredClone(graph)
  delete clean.get(area).pendingUpdate
  delete clean.get(others[0]).pendingUpdate
  delete clean.get(others[0]).pendingCorrections
  const p=prepare(),before=structuredClone(state)
  const apply=(q=p,s=state,current=proof,history=[])=>revise(new Map(clean).set(parking,s),q,core,
    new Map([['accessScope',current],[parking,history]]))
  const changes=apply(),next=changes.get(parking)
  assert.deepEqual([...changes.keys()],[parking])
  assert.deepEqual(state,before)
  // Even identical active and displayed citations must belong to this file.
  for(const delta of [{kind:'web'},{guide:'Another edition'},{subjectId:uid()}]){
    const changed=structuredClone(state)
    const sources=[{sourceId,subjectId,...delta}]
    changed.record.sources=changed.contributions[0].fields.sources=sources
    assert.throws(()=>apply(p,changed),/exact current parking source/)
  }
  const statusOnly=apply(prepare({name:r.name,description:r.description})).get(parking)
  assert.deepEqual(Object.keys(statusOnly.corrections),['spatial'])
  assert.deepEqual(statusOnly.record.sectorIds,r.sectorIds)
  assert.deepEqual(statusOnly.record.spatial.point,r.spatial.point)
  const patch={name:'Fixture B',description:'Fixture C',spatial:{...r.spatial,
    evidenceIds:[...r.spatial.evidenceIds,'rockingest:parking:v1',original,assessment,'access:UNKNOWN']}}
  assert.deepEqual(next,{...state,corrections:patch,record:{...r,...patch,revision:2}})
  const approach={...graph.get(anchor).record,id:uid(),kind:'APPROACH',sectorId:anchor,parkingId:parking}
  for(const lot of [r,next.record]){
    const records=new Map([[approach.id,approach],[parking,lot]])
    assert.equal(walkingState(approach,records).navigation,lot===r)
  }
  const nextScope={...proof,revision:2}
  const again=prepare({status:'WITHHELD'},nextScope)
  assert.throws(()=>apply(again,next,nextScope),/Protected spatial/)
  const repeated=apply(again,next,nextScope,[{field:'spatial',head:2,machine:true}]).get(parking)
  assert.deepEqual(repeated.record.spatial.evidenceIds,[...patch.spatial.evidenceIds.slice(0,-1),'access:WITHHELD'])
  assert.deepEqual(repeated.record.sectorIds,sectors)
  const entries=[...new Map(clean).set(parking,repeated).values()].map(({record})=>({record,updatedAt:'2026-01-01T00:00:00Z'}))
  entries.push({record:{...approach,name:'Approach'},updatedAt:entries[0].updatedAt})
  const index=new ClimbingExplorerIndex(entries,new Map(),'fixture')
  for(const item of [index.item(approach.id),index.snapshot({within:area}).items.find(e=>e.id===approach.id),
    index.exportPage({within:area}).items.find(e=>e.id===approach.id)]){
    assert.equal(item.details.parkingId,parking)
    assert.equal(item.details.parkingStartBlocked,true)
    assert.equal(item.details.parkingName,undefined)
    assert.equal(item.details.preferred,false)
  }
  for(const item of [index.item(parking),index.snapshot({within:area}).items.find(e=>e.id===parking),
    index.exportPage({within:area}).items.find(e=>e.id===parking)]){
    assert.deepEqual(item.view.record.spatial,repeated.record.spatial)
    assert.deepEqual(item.view.record.sectorIds,sectors)
    assert(item.details.accessNotices.some(n=>n.text==='Access · WITHHELD'))
  }
  for(const v of [{point:r.spatial.point},{sectorIds:[]},{subjectId:uid()},{status:'maybe'},{status:null},{webPassage:webEvidence},
    {members:members.with(2,{...members[2],revision:2})},{members:members.slice(0,-1)}])
    assert.throws(()=>apply(prepare(v)))
  assert.throws(()=>apply(prepare({members:members.slice(0,-1)},proof,refs.slice(0,-1))))
  const missingStatus=structuredClone(p)
  const edit=missingStatus.edits[0]
  delete edit.value.status
  missingStatus.plan.actions[0].finding=edit.finding=hash([assessment,edit.value])
  missingStatus.review=hash(missingStatus.plan)
  assert.throws(()=>apply(missingStatus))
  assert.throws(()=>apply(prepare({},proof,refs.with(1,refs[0]))))
  assert.throws(()=>apply(request(parking,proof)),/Explicit parking scopes/)
  for(const delta of [{createdByHuman:true},{pendingUpdate:{}},{reviewHold:{}},{pendingCorrections:{}},
    {corrections:{spatial:r.spatial}},{confirmations:[{}]},{contributions:[{...claim,withdrawn:true}]},
    {record:{...r,spatial:{...r.spatial,point:{type:'Point',coordinates:[3,4]}}}},
    {record:{...r,sources:[{sourceId,subjectId,guide:'Other'}]}}])
    assert.throws(()=>apply(p,{...state,...delta}))
  for(const id of [area,region,others.at(-1)]){
    clean.get(id).reviewHold={}
    assert.throws(()=>apply(),/hold/)
    delete clean.get(id).reviewHold
  }
  for(const status of ['HOLD','PROTECTED_DRAFT','PENDING_OVERLAY']){
    const drift=structuredClone(proof)
    drift.dependencies.at(-1).status=status
    assert.throws(()=>apply(p,state,drift),/seal/)
    assert.throws(()=>apply(prepare({},drift),state,drift))
  }
  const manifest=hash(p),nonce=sha('challenge')
  const grant={contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',actor:uid(),id:uid(),
    expires:Math.floor(Date.now()/1000)+90,operation:'AMEND',request:p.request,sector:anchor,
    original,scope:p.scope,manifest,importer,actions:1}
  const grants=refs.map(({sectorId,scope,request})=>({...grant,sector:sectorId,id:uid(),scope,request}))
  function verify(parkingGrants){
    const bytes=Buffer.from(JSON.stringify({nonce,grant,parkingGrants}))
    return authenticate(p,manifest,nonce,bytes,sign(null,bytes,privateKey),pin)
  }
  assert.deepEqual(verify(grants),{...grant,parkingGrants:grants})
  for(const bad of [undefined,grants.slice(1),grants.toReversed(),...['actor','request','sector','scope','manifest','expires','id']
    .map(k=>grants.with(0,{...grants[0],[k]:k==='id'?grant.id:uid()}))])assert.throws(()=>verify(bad))
})
