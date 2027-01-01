import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as core from '../../dist/climbing/record-state.js'
import {accessText,projectPassages} from '../../dist/climbing/access-text.js'
import {sha256Hex} from '../../dist/climbing/unverified.js'
import {ClimbingExplorerIndex} from '../../dist/climbing/explorer.js'
import {packet,revise,accessScopeSQL} from './guide-revision.mjs'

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

function request(id,proof,override={}){
  const value={seal:hash(proof),sectorRevision:1,...(id===area?(override.withholdPassages?{}:{notice}):{name:'Fixture B',description:'Fixture C'}),...override}
  const finding=hash([assessment,value])
  const plan={subject:'placeAccess',job:assessment,comparison:assessment,sectorId:anchor,
    actions:[{recordId:id,revision:proof.revision,decision:'correct',finding}]}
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

// Add only invented records to the isolated transaction suite.
export async function independentPackets(db,climbId){
  const mutation=uid(),revisionId=uid(),document=uid()
  for(const [id,s] of graph){
    await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,s])
    await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CLIMB_DELIVERY','service:rockingest',$3,$4)",[id,s,mutation,assembly])
  }
  const dependencySha256=sha('dependencies')
  const payload={contract:'rocksuite.source-contribution.v2',schemaVersion:2,operation:'UPSERT',sourceId,
    climbId,revision:1,revisionId,idempotencyKey:mutation,sourceDocumentId:document,sourceSha256:original,
    assembly:{id:assembly,dependencySha256,humanReview:'REQUIRED',rulesVersion:6,recipe:'rocksuite-climb-assembly-v5-complete-only'},
    approvals:[{kind:'SYSTEM'}],sources:[{sourceDocumentId:document,sha256:original}],records:[area,parking].map(id=>{
      const s=graph.get(id),c=s.pendingUpdate?.contribution??s.contributions[0]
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
  return {packets,region}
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
