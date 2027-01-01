// Run in the credential-free, networkless climbing owner image.
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {authenticate,packet,revise,accessSQL,gradeDeliverySQL,noticeDeliverySQL} from './guide-revision.mjs'

const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v
const encode=v=>JSON.stringify(sorted(v))
const hash=s=>createHash('sha256').update(s).digest('hex')
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,sourceId,id,decision,mutation]=Array.from({length:7},()=>randomUUID())
const guide='Fixture',original=hash(guide),assessment=hash('test')
const fields={kind:'BOULDER',name:'Fixture',parentId:sectorId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
  generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
  sources:[{kind:'file',guide,title:guide,sourceId,subjectId:id,url:null}],grade:null}
const claim={key:'rocksuite:'+sourceId+':'+id,revision:1,withdrawn:false,claimIds:[assessment],fields}
const graph=new Map()
for(const [uid,kind,parentId] of [[regionId,'REGION',null],[areaId,'AREA',regionId],[sectorId,'SECTOR',areaId]]){
  graph.set(uid,core.newSourceRecord(uid,{...claim,key:'guide_index:'+uid,fields:{...fields,kind,name:kind,parentId}}))
}
for(const state of graph.values())state.record.revision=1
const rule={id:'a',sourceId,evidenceIds:[assessment,original],text:'Fixture',kind:'CAPACITY_LIMIT',
  capacity:{maximum:3,unit:'CLIMBERS_PER_PLACE'}}
const area={sectorRevision:1,description:'Fixture',navigation:{status:'directions',text:'Fixture'},accessRules:[rule]}
const sector={sectorRevision:1,navigation:{status:'withheld',text:'Fixture'},accessRules:[
  {...rule,id:'b',capacity:{maximum:2,unit:'CLIMBERS_PER_SECTOR'}},
  {id:'c',kind:'CLOSURE',sourceId,evidenceIds:rule.evidenceIds,text:'Fixture',recurrence:{start:'12-01',end:'02-29'}},
  {id:'d',kind:'PERMISSION',mandatory:true,sourceId,evidenceIds:rule.evidenceIds,text:'Fixture'}]}
function request(values=[area,sector],ids=[areaId,sectorId],revision=1,title=guide){
  const edits=values.map(value=>({field:value.role?'locationHint':'placeAccess',value,assessment,finding:hash(encode([assessment,value]))}))
  const actions=edits.map(({finding},i)=>({recordId:ids[i],decision:'correct',finding,revision}))
  const plan={job:assessment,comparison:assessment,subject:'placeAccess',sectorId,actions}
  return packet(Buffer.from(encode({contract:'rockingest.guide-revision.v1',request:mutation,scope:decision,original,plan,
    operation:'AMEND',guide:title,sourceId,importer,edits,review:hash(encode(plan))})))
}
const before=encode([...graph])
const next=revise(graph,request(),core)
assert.equal(next.size,2)
assert.equal(next.get(areaId).record.information.accessRules[1].id,'rockingest:directions')
assert.equal(next.get(sectorId).record.information.accessRules.length,4)
for(const [id,state] of next){
  assert.deepEqual(state.contributions,graph.get(id).contributions)
  assert.deepEqual(state.record.media,graph.get(id).record.media)
  assert.equal(state.record.revision,2)
}
for(const delta of [{sectorRevision:2},{navigation:{status:'unknown'}},{accessRules:[{...rule,sourceId:id}]},
  {accessRules:[{...rule,evidenceIds:[]}]},{accessRules:[{...rule,capacity:null}]},
  {accessRules:[{...rule,recurrence:{start:'02-30',end:'10-11'}}]},
  {accessRules:[{...rule,validFrom:'2023-02-01',validUntil:'2022-01-01'}]},
  {accessRules:[rule,rule]},{accessRules:[{...rule,capacity:{maximum:-1,unit:'PEOPLE_PER_GROUP'}}]},
  {media:[]}]){
  assert.throws(()=>revise(graph,request([area,{...sector,...delta}]),core))
}
assert.throws(()=>revise(graph,request([area],[regionId]),core))
assert.throws(()=>revise(graph,request([area],[areaId],2),core))
for(const delta of [{reviewHold:{}},{pendingCorrections:{}},{pendingUpdate:{}},{confirmations:[{field:'description'}]}]){
  assert.throws(()=>revise(new Map(graph).set(areaId,{...graph.get(areaId),...delta}),request(),core))
}
const update=request([{sectorRevision:2,navigation:{status:'clear'}}],[areaId],2)
const history=machine=>new Map([['noticeDocument',original],[areaId,[{field:'information',machine,head:2}]]])
assert.throws(()=>revise(next,update,core),/unresolved/)
assert.throws(()=>revise(next,update,core,history(false)),/Human correction/)
assert.deepEqual(revise(next,update,core,history(true)).get(areaId).record.information.accessRules,[rule])
assert.equal(encode([...graph]),before)
const noticeCitation={recordId:areaId,ruleId:rule.id,ruleSha256:hash(encode(rule)),evidenceSha256:hash('pin'),
  authority:'Fixture authority',reference:'Notice 4',observed:'2026-02-01',url:'https://public.example/item?entry_id=2'}
const cite=(delta={})=>request([{sectorRevision:2,noticeCitation:{...noticeCitation,...delta}}],[areaId],2)
const cited=revise(next,cite(),core,history(true)).get(areaId)
assert.deepEqual(cited,{...next.get(areaId),noticeCitations:[noticeCitation],record:{...next.get(areaId).record,revision:3}})
assert.deepEqual(revise(graph,request([{...area,noticeCitation}],[areaId]),core,history(true)).get(areaId).noticeCitations,[noticeCitation])
// A chapter can have several file subjects. Only the exact sealed origin
// and an existing authenticated rule permit a credit-only change.
{
  const input=structuredClone(next),owner=input.get(sectorId),r=owner.record
  const refs=[...r.sources,{...r.sources[0],subjectId:randomUUID()}]
  r.sources=refs
  const contribution=owner.contributions[0]
  contribution.key='rocksuite:'+sourceId+':'+sectorId
  contribution.fields.sources=structuredClone(refs)
  const withheld=r.information.accessRules.find(x=>x.id==='rockingest:withheld')
  const page={reference:'Arrival',authority:'Fixture office',url:'https://public.example/page',observed:'2026-03-02'}
  const credit={...noticeCitation,recordId:sectorId,ruleId:withheld.id,ruleSha256:hash(encode(withheld)),supporting:[page]}
  const value={noticeBasis:'delivery',sectorRevision:2,noticeCitation:credit}
  const origin={id:sectorId,head:2,source:sourceId,original,sector:sectorId,guide,assessment,
    delivery:hash('first'),current_delivery:hash('current')}
  const audit=rows=>history(true).set(sectorId,[{field:'information',machine:true,head:2}]).set('noticeDelivery',rows)
  const check=(v=value,rows=[origin])=>revise(input,request([v],[sectorId],2),core,audit(rows)).get(sectorId)
  assert.deepEqual(check(),{...owner,record:{...r,revision:3},noticeCitations:[credit]})
  if(process.env.CHECK_NOTICE_PROJECTOR==='1'){
    const {execFileSync}=await import('node:child_process')
    const p=request([value],[sectorId],2)
    const body=JSON.stringify([[p],[...input.values()],false,null,Object.fromEntries(audit([origin]))])
    const {rows}=JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{input:body}))
    assert.equal(rows.length,1)
    assert.equal(rows[0].manifest,hash(encode(p)))
    assert.equal(rows[0].after,hash(encode(check())))
    assert.deepEqual(rows[0].access.noticeCitations,[credit])
    assert.deepEqual(rows[0].access.accessRules,r.information.accessRules)
  }
  for(const rows of [[],[origin,origin],...[{source:id},{head:1},{original:assessment},{guide:'Another'},
      {assessment:original},{sector:id},{current_delivery:null}].map(delta=>[{...origin,...delta}])])
    assert.throws(()=>check(value,rows),/sealed delivery/)
  assert.throws(()=>check({...value,navigation:{status:'clear'}}),/citation-only/)
  for(const supporting of [[],[page,page],[{...page,url:'javascript:alert(1)'}],[{...page,observed:'2026-02-29'}]])
    assert.throws(()=>check({...value,noticeCitation:{...credit,supporting}}))
  // The actual owner can be the AREA. An anchor revision advances
  // independently and must never be substituted for the owner's revision.
  {
    const branch=structuredClone(input),parent=branch.get(areaId)
    branch.get(sectorId).record.revision=7
    parent.record.sources=structuredClone(refs)
    parent.contributions[0].fields.sources=structuredClone(refs)
    parent.contributions[0].key='rocksuite:'+sourceId+':'+areaId
    const citation={...noticeCitation,supporting:[page]}
    const attach=(sectorRevision,revision,anchor)=>revise(branch,
      request([{sectorRevision,noticeBasis:'delivery',noticeCitation:citation}],[areaId],revision),
      core,history(true).set('noticeDelivery',[{...origin,id:areaId,sector:anchor}]))
    const updated=attach(7,2,sectorId)
    assert.deepEqual([...updated.keys()],[areaId])
    assert.deepEqual(updated.get(areaId),{...parent,record:{...parent.record,revision:3},noticeCitations:[citation]})
    assert.throws(()=>attach(2,2,sectorId),/Stale access/)
    assert.throws(()=>attach(7,7,sectorId),/Stale access/)
    assert.throws(()=>attach(7,2,id),/sealed delivery/)
    const filename='Old export.pdf'
    parent.record.sources=refs.map(s=>({...s,guide:null,title:filename}))
    parent.contributions[0].fields.sources=structuredClone(parent.record.sources)
    const value={sectorRevision:7,noticeBasis:'delivery',noticeEdition:guide,noticeCitation:citation}
    const draft=(delta={},title=filename)=>request([{...value,...delta}],[areaId],2,title)
    const p=draft(),manifest=hash(encode(p)),nonce=hash(randomUUID())
    const {publicKey,privateKey}=generateKeyPairSync('ed25519')
    const pin=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url')
    const bytes=Buffer.from(encode({nonce,grant:{contract:'platform.guide-revision.v1',destination:'rockdb',
      kind:'SERVICE',actor:randomUUID(),id:decision,expires:Math.floor(Date.now()/1000)+120,
      operation:p.operation,request:p.request,sector:sectorId,original,scope:p.scope,manifest,importer,actions:1}}))
    const signature=sign(null,bytes,privateKey)
    const grant=authenticate(p,manifest,nonce,bytes,signature,pin)
    const other=draft({noticeEdition:'Different'})
    assert.throws(()=>authenticate(other,hash(encode(other)),nonce,bytes,signature,pin))
    const witness={...origin,id:areaId,guide:filename}
    const amend=(packet=p,rows=[witness])=>revise(branch,packet,core,
      history(true).set('noticeDocument',grant.original).set('noticeDelivery',rows))
    const result=amend()
    assert.deepEqual([...result.keys()],[areaId])
    assert.deepEqual(result.get(areaId),{...parent,record:{...parent.record,revision:3},noticeCitations:[citation]})
    if(process.env.CHECK_NOTICE_PROJECTOR==='1'){
      const {execFileSync}=await import('node:child_process')
      const audit=history(true).set('noticeDelivery',[witness])
      const input=JSON.stringify([[p],[...branch.values()],false,null,Object.fromEntries(audit)])
      const {rows}=JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{input}))
      assert.equal(rows.length,1)
      assert.equal(rows[0].manifest,manifest)
      assert.equal(rows[0].after,hash(encode(result.get(areaId))))
      assert.deepEqual(rows[0].access.noticeCitations,[citation])
      assert.deepEqual(rows[0].access.accessRules,parent.record.information.accessRules)
    }
    for(const delta of [{guide},{sector:areaId},{original:hash('changed')},{source:id},{id:sectorId},{head:1}])
      assert.throws(()=>amend(p,[{...witness,...delta}]),/sealed delivery/)
    assert.throws(()=>amend(p,[witness,witness]),/ambiguous/)
    assert.throws(()=>amend(draft({},'Old Export.pdf')),/legacy filename/)
    assert.throws(()=>amend(draft({sectorRevision:2})),/Stale access/)
    assert.throws(()=>amend(draft({accessRules:[rule]})),/citation-only/)
    assert.throws(()=>amend(draft({noticeCitation:{...citation,ruleSha256:assessment}})),/exact rule/)
    parent.reviewHold={}
    assert.throws(()=>amend(),/hold/i)
    delete parent.reviewHold
    parent.record.sources[1].guide=filename
    assert.throws(()=>amend(),/legacy filename/)
    console.log('PASS signed legacy filename, exact delivered AREA, anchor, protected state and rule digest')
  }
  const testDatabase=process.env.CLIMBING_TEST_DATABASE_URL??process.env.NOTICE_TEST_DATABASE_URL
  if(testDatabase){
    const url=new URL(testDatabase)
    assert(url.hostname==='127.0.0.1'&&url.pathname==='/climbing_test')
    const {default:pg}=await import('pg')
    const client=new pg.Client({connectionString:url.href})
    await client.connect()
    try{
      // This fixture uses only transaction-local tables, before migrations.
      await client.query(`BEGIN;
        CREATE TEMP TABLE records(id text,revision bigint,state jsonb);
        CREATE TEMP TABLE changes(record_id text,revision bigint,operation text,actor text,mutation_id uuid,decision_id text,state jsonb);
        CREATE TEMP TABLE climb_heads(source_id uuid,climb_id text,revision_id uuid,revision bigint,operation text,context_ids text[]);
        CREATE TEMP TABLE climb_deliveries(source_id uuid,climb_id text,idempotency_key uuid,revision_id uuid,payload_sha256 text,payload jsonb,proof jsonb);
        CREATE TEMP TABLE mutations(actor text,mutation_id uuid,request_sha256 text,request jsonb)`)
      const sourceDocumentId=randomUUID(),assembly={id:randomUUID(),dependencySha256:hash('inputs')}
      const actor='service:rockingest',p=request([sector],[sectorId]),manifest=hash(encode(p))
      const signed={contract:'platform.guide-revision.v1',operation:'AMEND',kind:'SERVICE',id:decision,manifest,
        scope:p.scope,request:p.request,sector:sectorId,original,importer}
      const prior=structuredClone(owner)
      prior.record.revision=1
      delete prior.record.information
      delete prior.corrections.information
      await client.query('INSERT INTO records VALUES($1,2,$2)',[sectorId,owner])
      await client.query('INSERT INTO mutations VALUES($1,$2,$3,$4)',[actor,p.request,manifest,{p,grant:signed}])
      await client.query("INSERT INTO changes VALUES($1,2,'EDIT',$2,$3,$4,$5)",[sectorId,actor,p.request,decision,owner])
      for(const revision of [1,2]){
        const idempotencyKey=randomUUID(),revisionId=randomUUID()
        const payload={contract:'rocksuite.source-contribution.v2',operation:'UPSERT',revision,revisionId,idempotencyKey,
          sourceId,climbId:id,assembly,sourceDocumentId,sourceSha256:original,sources:[{sourceDocumentId,sha256:original}],
          records:[{id:sectorId,revision:contribution.revision,fields:contribution.fields,evidenceIds:contribution.claimIds}]}
        const payloadSha256=hash(encode(payload)),proof={contract:'rocksuite.climb-seal.v1',payloadSha256,
          idempotencyKey,assemblyId:assembly.id,dependencySha256:assembly.dependencySha256,evidenceSha256:assessment}
        await client.query('INSERT INTO climb_deliveries VALUES($1,$2,$3,$4,$5,$6,$7)',
          [sourceId,id,idempotencyKey,revisionId,payloadSha256,payload,proof])
        if(revision===1)await client.query("INSERT INTO changes VALUES($1,1,'CLIMB_DELIVERY',$2,$3,$4,$5)",
          [sectorId,actor,idempotencyKey,assembly.id,prior])
        else await client.query("INSERT INTO climb_heads VALUES($1,$2,$3,2,'UPSERT',$4)",[sourceId,id,revisionId,[sectorId]])
      }
      const lookup=async()=> (await client.query(noticeDeliverySQL.replaceAll('climbing.','pg_temp.'),[sectorId])).rows
      assert.deepEqual(check(value,await lookup()),check())
      for(const change of [
        "UPDATE pg_temp.climb_heads SET operation='WITHDRAW'",
        "UPDATE pg_temp.mutations SET request_sha256='wrong'",
        "UPDATE pg_temp.climb_deliveries SET proof=proof-'assemblyId'",
        "UPDATE pg_temp.climb_deliveries SET payload=payload#-'{records,0,evidenceIds}' WHERE payload->>'revision'='2'",
        "UPDATE pg_temp.changes SET state=state-'contributions' WHERE revision=1"]){
        await client.query('SAVEPOINT fault')
        await client.query(change)
        assert.deepEqual(await lookup(),[])
        await client.query('ROLLBACK TO fault')
      }
      console.log('PASS prior signed notice SQL, refreshed head, withdrawal, grant, seal, claim and history drift')
    }finally{await client.query('ROLLBACK');await client.end()}
  }
  owner.pendingCorrections={description:'Protected'}
  assert.throws(()=>check(),/hold/)
  delete owner.pendingCorrections
  contribution.fields.sources.pop()
  assert.throws(()=>check(),/distinct subjects/)
  console.log('PASS delivery-bound multi-subject withheld references, drift, holds and unsafe pages')
}
if(process.env.CHECK_NOTICE_PROJECTOR==='1'){
  const {execFileSync}=await import('node:child_process')
  for(const [states,p] of [[graph,request([{...area,noticeCitation}],[areaId])],[next,cite()]]){
    const audit=history(true)
    const expected=revise(states,p,core,audit).get(areaId)
    const input=JSON.stringify([[p],[...states.values()],false,null,Object.fromEntries(audit)])
    const {rows}=JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{input}))
    assert.equal(rows.length,1)
    assert.equal(rows[0].manifest,hash(encode(p)))
    assert.equal(rows[0].after,hash(encode(expected)))
    assert.deepEqual(rows[0].access.noticeCitations,[noticeCitation])
    assert.deepEqual(rows[0].access.accessRules,expected.record.information.accessRules)
  }
  console.log('PASS staged notice projection for a new rule and an existing statement')
}
for(const delta of [{recordId:sectorId},{ruleId:'b'},{ruleSha256:assessment},{observed:'2025-02-29'},
  {authority:''},{url:'http://public.example/item'},{url:'https://private.local/item'},{url:'https://x@y.example/'},
  {url:'https://public.example/item?token=abc'},{url:'https://public.example/item?session_id=2'},
  {url:'https://public.example/item?entry_id=2&extra=3'},{private:'no'}])
  assert.throws(()=>revise(next,cite(delta),core,history(true)))
assert.throws(()=>revise(next,{...cite(),original:assessment},core,history(true)))
assert.throws(()=>revise(next,cite(),core,history(false)),/Human correction/)
assert.throws(()=>revise(next,cite(),core),/authorized notice original/)
assert.throws(()=>revise(next,cite(),core,new Map([['noticeDocument',original]])),/unresolved/)
// Recompute every caller-controlled field, including the new statement's
// evidence and finding. The registered original must be independent.
for(const [input,revision] of [[graph,1],[next,2]]){
  const different=hash('another approved file')
  const after={...rule,text:'Changed',evidenceIds:[assessment,different]}
  const value={sectorRevision:revision,accessRules:[after],noticeCitation:{...noticeCitation,ruleSha256:hash(encode(after))}}
  const substituted={...request([value],[areaId],revision),original:different}
  assert.throws(()=>revise(input,substituted,core,history(true)),/authorized notice original/)
  const conflict=structuredClone(input)
  conflict.get(areaId).contributions[0].claimIds=[assessment,original]
  assert.throws(()=>revise(conflict,substituted,core,history(true).set('noticeDocument',different)),/file contribution/)
  if(revision===2)assert.throws(()=>revise(input,substituted,core,history(true).set('noticeDocument',different)),/Existing notice/)
  for(const delta of [{withdrawn:true},{markedReview:true},{unverified:[{}]}]){
    const stale=structuredClone(input)
    Object.assign(stale.get(areaId).contributions[0],delta)
    assert.throws(()=>revise(stale,revision===1?request([{...area,noticeCitation}],[areaId]):cite(),
      core,history(true)),/file contribution/)
  }
}
const protectedOwner=new Map(next).set(areaId,{...next.get(areaId),confirmations:[{field:'information'}]})
assert.throws(()=>revise(protectedOwner,cite(),core,history(true)),/Human confirmation/)
const amendedRule={...rule,text:'Changed',validUntil:'2030-10-10'}
const amendedCredit={...noticeCitation,ruleSha256:hash(encode(amendedRule)),evidenceSha256:hash('new pin')}
const amended=request([{sectorRevision:2,accessRules:[amendedRule],noticeCitation:amendedCredit}],[areaId],3)
const changed=revise(new Map(next).set(areaId,cited),amended,core,new Map([
  ['noticeDocument',original],[areaId,[{head:3,field:'information',machine:true}]]])).get(areaId)
assert.deepEqual(changed.noticeCitations,[amendedCredit])
assert.deepEqual(changed.record.information.accessRules[0],amendedRule)
assert.deepEqual(cited.noticeCitations,[noticeCitation])
const replaced=request([{sectorRevision:2,accessRules:[{...rule,text:'Changed'}]}],[areaId],3)
assert.equal(revise(new Map(next).set(areaId,cited),replaced,core,
  new Map([[areaId,[{head:3,field:'information',machine:true}]]])).get(areaId).noticeCitations,undefined)
console.log('Scoped access, immutable originals, revision, review, provenance and typed validation passed')

// A narrow rule on a physical record leaves its sector and siblings untouched.
const cliffId=randomUUID(),subjectId=fields.sources[0].subjectId
for(const [uid,kind] of [[id,'BOULDER'],[cliffId,'CLIFF']]){
  const state=core.newSourceRecord(uid,{...claim,key:'guide_index:'+uid,fields:{...fields,kind,name:kind}})
  state.record.revision=1
  graph.set(uid,state)
}
const child=randomUUID()
const climb={schemaVersion:1,sectorId,areaId,regionId,ownership:'ROCK',rockId:id,routeId:null,omissions:[],drawings:[],
  locationHint:{description:'Fixture',evidenceIds:[hash(child)]},processing:[]}
graph.set(child,core.newSourceRecord(child,{...claim,key:'guide_index:'+child,
  fields:{...fields,kind:'PROBLEM',name:'Child',parentId:id,climb}}))
const environment={condition:'LOW_TIDE_ONLY',text:'Recorded condition',sourceDate:'Fixture edition'}
const rock={sectorRevision:1,subjectId,environment}
const accessPacket=request([rock],[id])
const baseline=encode([...graph])
const result=revise(graph,accessPacket,core)
assert.deepEqual([...result.keys()],[id])
const revised=result.get(id),entry=revised.record.information.accessRules[0]
assert.deepEqual(entry,{id:'rockingest:environment:'+sourceId+':LOW_TIDE_ONLY',text:environment.text,
  kind:'SITE_PRACTICE',sourceDate:environment.sourceDate,sourceId,evidenceIds:[assessment,original]})
assert.deepEqual(revised.record.media,graph.get(id).record.media)
assert.deepEqual(revised.contributions,graph.get(id).contributions)
assert.equal(revised.record.revision,2)
assert.equal(revise(graph,request([rock],[cliffId]),core).size,1)
// One file can identify two formations by independent source subjects.
// Neither subject needs to equal its public record ID.
{
  const pair=structuredClone(graph)
  const targets=[id,cliffId]
  const values=targets.map(uid=>{
    const state=pair.get(uid),subjectId=randomUUID()
    state.record.sources[0].subjectId=subjectId
    state.contributions[0].fields.sources[0].subjectId=subjectId
    return {...rock,subjectId}
  })
  const initial=encode([...pair])
  const amendment=request(values,targets)
  const both=revise(pair,amendment,core)
  assert.deepEqual([...both.keys()],targets)
  for(const uid of targets){
    assert.equal(both.get(uid).record.revision,2)
    assert.deepEqual(both.get(uid).contributions,pair.get(uid).contributions)
    assert.deepEqual(both.get(uid).record.sources,pair.get(uid).record.sources)
  }
  assert.throws(()=>revise(pair,request([...values].reverse(),targets),core),/active formation source/)
  for(const change of [
    state=>{state.contributions[0].withdrawn=true},
    state=>{state.reviewHold={}},
    state=>{state.record.revision++},
  ]){
    const invalid=structuredClone(pair)
    change(invalid.get(cliffId))
    const before=encode([...invalid])
    assert.throws(()=>revise(invalid,amendment,core))
    assert.equal(encode([...invalid]),before)
  }
  assert.equal(encode([...pair]),initial)
}
for(const delta of [{sectorRevision:2},{subjectId:randomUUID()},{environment:{...environment,condition:'OPEN'}},
  {environment:{...environment,open:true}},{environment:{...environment,text:' '}},{navigation:{status:'clear'}},
  {accessRules:[entry]},{accessRules:[{...entry,id:'new',sourceId:randomUUID()}]}]){
  assert.throws(()=>revise(graph,request([{...rock,...delta}],[id]),core))
}
assert.throws(()=>revise(graph,request([rock],[id],2),core))
assert.throws(()=>revise(graph,request([rock],[areaId]),core))
for(const delta of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}},{pendingCompletion:{}},
  {confirmations:[{field:'information'}]},{contributions:[]}]){
  assert.throws(()=>revise(new Map(graph).set(id,{...graph.get(id),...delta}),accessPacket,core))
}
for(const delta of [{generated:true},{parentId:areaId},{visibility:'PRIVATE'},{stage:'ARCHIVED'}]){
  const state=structuredClone(graph.get(id))
  Object.assign(state.record,delta)
  assert.throws(()=>revise(new Map(graph).set(id,state),accessPacket,core))
}
const foreign={...rule,sourceId:randomUUID()}
const guarded=structuredClone(graph)
guarded.get(id).record.information={schemaVersion:1,accessRules:[foreign]}
assert.throws(()=>revise(guarded,request([{...rock,accessRules:[]}],[id]),core),/Preserve other/)
const withdrawn=structuredClone(graph)
withdrawn.get(id).contributions[0].withdrawn=true
assert.throws(()=>revise(withdrawn,accessPacket,core),/Missing active/)
const later=new Map(graph).set(id,revised)
const remove=request([{...rock,environment:{condition:'LOW_TIDE_ONLY',remove:true}}],[id],2)
const provenance=machine=>new Map([[id,[{field:'information',machine,head:2}]]])
assert.throws(()=>revise(later,remove,core),/unresolved/)
assert.throws(()=>revise(later,remove,core,provenance(false)),/Human correction/)
assert.deepEqual(revise(later,remove,core,provenance(true)).get(id).record.information.accessRules,[])
assert.equal(encode([...graph]),baseline)
console.log('PASS physical access scope, file subject, typed conditions, preservation, corrections and holds')
const grant={contract:'platform.guide-revision.v1',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
  destination:'rockdb',request:accessPacket.request,scope:accessPacket.scope,original,importer,operation:'AMEND',sector:sectorId,actions:1}
export {graph,child,sectorId,id,grant,accessPacket as p,revised as created}

// Same prose, three explicitly reviewed roles. Only the sealed current
// delivery may establish the source, never the caller's supplied label.
{
const notes=structuredClone(graph),leaf=notes.get(child)
leaf.record.revision=1
const delivery=leaf.contributions[0]
delivery.key='rocksuite:'+sourceId+':'+child
const entry={id:child,revision:delivery.revision,fields:delivery.fields,evidenceIds:delivery.claimIds}
const witness={id:child,source:sourceId,head:1,field:'hintSource',document:randomUUID(),digest:original,delivery:hash(encode(entry)),entry}
const note={role:'HISTORICAL_APPROACH',parentRevision:1,sectorRevision:1,subjectId,text:'Fixture'}
const clear={role:'CLEAR',parentRevision:1,sectorRevision:1,subjectId}
const historyOf=(w=witness)=>new Map([[child,[w]]])
const run=(value=note,g=notes,w=witness)=>revise(g,request([value],[child]),core,historyOf(w)).get(child)
for(const role of ['HISTORICAL_APPROACH','APPROXIMATE_LOCATION','VERIFIED_NAVIGATION']){
  const edited=run({...note,role})
  assert.deepEqual(edited.record.climb.locationHint,{description:note.text,evidenceIds:[assessment,original,
    ['rockingest','hint','v1',role,sourceId,subjectId,mutation].join(':')]})
  assert.deepEqual(edited.contributions,leaf.contributions)
}
assert(!Object.hasOwn(run(clear).record.climb,'locationHint'))
for(const delta of [{parentRevision:2},{sectorRevision:2},{subjectId:randomUUID()},{role:'CLEAR'},{role:'OTHER'},
  {media:[]},{text:''},{text:' '+note.text}])assert.throws(()=>run({...note,...delta}))
for(const delta of [{source:id},{digest:assessment},{head:3},{entry:{...entry,revision:5}},{entry:{...entry,evidenceIds:[]}}])
  assert.throws(()=>run(note,notes,{...witness,...delta}),/sealed/)
for(const target of [child,id,sectorId])for(const field of ['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion']){
  const held=structuredClone(notes)
  held.get(target)[field]={}
  assert.throws(()=>run(note,held),/hold/)
}
for(const patch of [{corrections:{climb}},{confirmations:[{field:'climb'}]},{contributions:[]},{routeHistory:{}}]){
  const held=structuredClone(notes)
  Object.assign(held.get(child),patch)
  assert.throws(()=>run(note,held))
}
console.log('PASS sealed location roles, clear, stale parent, scope, human corrections and holds')

if(process.env.CLIMBING_TEST_DATABASE_URL){
  const url=new URL(process.env.CLIMBING_TEST_DATABASE_URL)
  assert(url.hostname==='127.0.0.1'&&url.pathname==='/climbing_test')
  const {default:pg}=await import('pg')
  const {ClimbingStore}=await import('../../services/climbing-api/dist/store.js')
  const {readdirSync}=await import('node:fs')
  const db=new pg.Pool({connectionString:url.href}),store=new ClimbingStore(db)
  const client=await db.connect()
  try{
    await client.query('CREATE EXTENSION postgis')
    const dir=new URL('../../db/climbing/',import.meta.url)
    for(const file of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)).sort())
      await client.query(readFileSync(new URL(file,dir),'utf8'))
    await client.query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
    const actor='service:rockingest'
    const filename='Old export.pdf',owner=notes.get(areaId),claim=owner.contributions[0]
    owner.record.sources=[areaId,randomUUID()].map(subjectId=>({
      kind:'file',guide:null,title:filename,url:null,sourceId,subjectId}))
    claim.key='rocksuite:'+sourceId+':'+areaId
    claim.fields={...claim.fields,sources:structuredClone(owner.record.sources)}
    const context={id:areaId,revision:claim.revision,fields:claim.fields,evidenceIds:claim.claimIds}
    for(const [key,state] of notes)
      await client.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[key,state])
    await client.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
      VALUES($1,1,$2,'CLIMB_DELIVERY',$3,$4,$5)`,[child,leaf,actor,randomUUID(),decision])
    const revisionId=randomUUID(),idempotencyKey=randomUUID(),assembly={id:randomUUID(),dependencySha256:assessment}
    const payload={contract:'rocksuite.source-contribution.v2',schemaVersion:2,operation:'UPSERT',sourceId,
      climbId:child,revision:1,revisionId,idempotencyKey,assembly,sourceDocumentId:witness.document,sourceSha256:original,
      sources:[{sourceDocumentId:witness.document,sha256:original}],records:[entry,context]}
    const payloadSha256=hash(encode(payload))
    const receipt={contract:'rocksuite.climb-receipt.v1',idempotencyKey,revisionId,payloadSha256}
    const proof={contract:'rocksuite.climb-seal.v1',idempotencyKey,payloadSha256,assemblyId:assembly.id,
      evidenceSha256:assessment,dependencySha256:assessment}
    await client.query(`INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,
      payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,$9)`,
      [randomUUID(),idempotencyKey,sourceId,child,revisionId,payloadSha256,payload,proof,receipt])
    await client.query("INSERT INTO climbing.climb_heads VALUES($1,$2,1,$3,'UPSERT',$4)",[sourceId,child,revisionId,[areaId]])
    await client.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
      VALUES($1,1,$2,'CLIMB_DELIVERY',$3,$4,$5)`,[areaId,owner,actor,idempotencyKey,assembly.id])
    let revision=1
    for(const value of [note,clear,{...note,role:'VERIFIED_NAVIGATION'}]){
      await client.query('BEGIN')
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
      const before=await store.loadGraph(client),p=request([value],[child],revision)
      p.request=randomUUID()
      const rows=(await client.query(gradeDeliverySQL,[sourceId,[child]])).rows
      assert.equal(rows.length,1)
      const changes=(await client.query(accessSQL,[[child]])).rows
      const audit=new Map([[child,[{...rows[0],field:'hintSource'},...changes]]])
      assert.throws(()=>revise(before,request([value],[child],revision+1),core,audit),/Stale/)
      const after=revise(before,p,core,audit)
      if(process.env.CHECK_RESIDENT_PROJECTOR==='1'){
        const {execFileSync}=await import('node:child_process')
        const input=JSON.stringify([[p],[...before.values()],false,null,Object.fromEntries(audit)])
        const {rows:[row]}=JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{input}))
        assert.equal(row.after,hash(encode(after.get(child))))
        assert.equal(row.access.role,value.role)
        assert.deepEqual(row.access.previousHint,before.get(child).record.climb.locationHint??null)
        assert.deepEqual(row.access.locationHint,after.get(child).record.climb.locationHint??null)
      }
      const g={...grant,id:randomUUID(),request:p.request,manifest:hash(encode(p))}
      await store.persistGraph(client,{id:actor,decisionId:g.id},p.request,before,after,new Map(),'EDIT',p.request,false)
      assert.deepEqual([...after.keys()],[child])
      await client.query("INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,'{}',$4)",
        [actor,p.request,g.manifest,{grant:g,p}])
      await client.query('COMMIT')
      revision++
      const actual=await store.record(child,['PUBLIC'])
      assert.deepEqual(actual.climb,after.get(child).record.climb)
      assert.equal(actual.revision,revision)
      assert.equal((await store.record(id,['PUBLIC'])).revision,1)
      assert.deepEqual((await client.query('SELECT state FROM climbing.changes WHERE revision=1 AND record_id=$1',[child])).rows[0].state,leaf)
    }
    console.log('PASS locked hint edit, clear, repeat, immutable contribution and public readback')
    const cite={sectorRevision:1,noticeBasis:'delivery',noticeEdition:guide,noticeCitation}
    for(const [rev,value,rehearse] of [[1,{sectorRevision:1,accessRules:[rule]},false],[2,cite,true],[2,cite,false]]){
      await client.query('BEGIN')
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
      const before=await store.loadGraph(client),p=request([value],[areaId],rev,filename)
      p.request=randomUUID()
      const g={...grant,id:randomUUID(),request:p.request,manifest:hash(encode(p))}
      const audit=new Map([[areaId,(await client.query(accessSQL,[[areaId]])).rows]])
      if(rev===2){
        const rows=(await client.query(noticeDeliverySQL,[areaId])).rows
        assert.equal(rows.length,1)
        audit.set('noticeDocument',g.original).set('noticeDelivery',rows)
      }
      const after=revise(before,p,core,audit)
      const expected=structuredClone(after.get(areaId))
      await store.persistGraph(client,{id:actor,decisionId:g.id},p.request,before,after,new Map(),'EDIT',p.request,false)
      assert.deepEqual([...after.keys()],[areaId])
      assert.deepEqual((await store.loadGraph(client)).get(areaId),expected)
      await client.query("INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,'{}',$4)",
        [actor,p.request,g.manifest,{grant:g,p}])
      await client.query(rehearse?'ROLLBACK':'COMMIT')
      const actual=(await store.loadGraph(client)).get(areaId)
      assert.deepEqual(actual,rehearse?before.get(areaId):expected)
      assert.deepEqual(actual.record.sources,owner.record.sources)
      assert.deepEqual(actual.record.information.accessRules,[rule])
    }
    const explorer=await store.explorer(['PUBLIC'])
    assert.deepEqual(explorer.item(areaId).details.noticeCitations,[noticeCitation])
    for(const row of [explorer.item(child),explorer.snapshot({within:sectorId}).items.find(x=>x.id===child)]){
      const inherited=row.details.accessNotices.find(n=>n.placeId===areaId)
      assert.deepEqual(inherited.citation,noticeCitation)
      assert.equal(inherited.guide,filename)
      assert.deepEqual(inherited.rule,rule)
    }
    console.log('PASS locked legacy notice rollback, commit, public detail and inherited download')
  }finally{await client.query('ROLLBACK');client.release();await db.end()}
}
}
