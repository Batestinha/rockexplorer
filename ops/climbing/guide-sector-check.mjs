// Private owner image + isolated PostGIS loopback. Synthetic records only.
import {createHash,randomUUID as uid} from 'node:crypto'
import {readFileSync as read,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {ClimbingStore} from '/workspace/services/climbing-api/dist/store.js'
import pg from '/workspace/node_modules/pg/lib/index.js'
import {packet,revise,omitRefresh,protectionSQL,sectorProofSQL,withdrawalSQL} from './guide-revision.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')
const hash=o=>sha(core.canonicalValue(o))
const importer=sha(read(new URL('./guide-revision.mjs',import.meta.url)))
const [region,area,sector,rock,child,neighbor,sourceId,archive]=Array.from({length:8},()=>uid())
const withdrawal='2e0c20a4-2dc0-4075-a4fd-e1c18a21ca86'
const remnant='service:rockexplorer:retire-guide-remnants'
const bulk='service:rockexplorer:retire-unverified-imports'
const stage='DEVELOPMENT_ADVANCED'
const processing=['location','photograph','line','access','container_maps'].map(element=>({element,status:'PENDING',key:element,reason:'fixture'}))
const locationHint='Fixture'
const plain=o=>JSON.parse(JSON.stringify(o))
function legacy(id,kind,parentId){
  const fields={kind,name:id,parentId,description:'',stage,visibility:'PUBLIC',generated:false,
    grade:null,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
    sources:[{kind:'file',guide:'Legacy',title:'Legacy',sourceId,subjectId:id,url:null}]}
  if(kind==='PROBLEM')Object.assign(fields,{printedLabel:'1',climb:{schemaVersion:1,sectorId:sector,
    areaId:area,regionId:region,ownership:'ROCK',rockId:rock,routeId:null,omissions:[],drawings:[],processing,
    locationHint:{description:locationHint,evidenceIds:[sha(id)]}}})
  return plain(core.newSourceRecord(id,{key:'climbing_ingest:'+id,revision:1,withdrawn:false,claimIds:[sha(id)],fields}))
}
const prior=legacy(sector,'SECTOR',area)
prior.corrections={media:[],generated:true,spatial:prior.record.spatial}
prior.record.generated=true
prior.record.obsolete={since:'2026-01-01T00:00:00Z',reason:'LEGACY_PIPELINE',sourceIds:[sourceId]}
prior.derivations={obsolete:prior.record.obsolete}
const archived=plain({...prior,corrections:{...prior.corrections,stage:'ARCHIVED'},record:{...prior.record,revision:2,stage:'ARCHIVED'}})
delete archived.record.obsolete
const cleared=plain({...archived,derivations:{},record:{...archived.record,revision:3}})
const graph=new Map([[region,legacy(region,'REGION',null)],[area,legacy(area,'AREA',region)],[sector,cleared]])
const before=new Map()
for(const id of [rock,child,neighbor]){
  const s=legacy(id,id===rock?'BOULDER':'PROBLEM',id===rock?sector:rock)
  if(id!==rock){
    s.record.presentation={mediaOrder:[],numberingRevision:0,numberingPending:false,stableCode:null,photoId:null,documentId:null}
    s.corrections.presentation=s.record.presentation
  }
  before.set(id,s)
  const after=core.applyDeliveredClaim(s,id,{...s.contributions[0],withdrawn:true,revision:2},undefined,
    id===rock?undefined:{requestId:withdrawal},id!==rock)
  after.record.revision=2
  graph.set(id,plain(after))
}
const plan={contract:'rockexplorer.retire-guide-remnants.v1',items:{[sector]:{kind:'SECTOR',parent:area,rev:1,name:sector,reason:'retired-source'}}}
const request={operation:'RETIRE_GUIDE_REMNANTS',plan,before:{[sector]:hash(prior)},after:{[sector]:hash(archived)}}
const ref=id=>({id,revision:graph.get(id).record.revision})
const restore=(id,parent)=>({mode:'restore',from:ref(parent),to:ref(parent),name:id,stage})
const items=[[sector,{...restore(sector,area),retirement:hash(request)}],[rock,restore(rock,sector)],
  [child,{...restore(child,rock),listing:{printedLabel:'1',grade:null,processing,locationHint}}],
  [neighbor,{mode:'refresh',target:ref(sector)}]]
function build(rows,context={revision:ref(sector).revision,area:ref(area),region:ref(region)}){
  const edits=rows.map(([id,value])=>({field:'hierarchy',assessment:sha(id),value,finding:hash([sha(id),value])}))
  const actions=rows.map(([recordId],i)=>({recordId,revision:ref(recordId).revision,decision:'correct',finding:edits[i].finding}))
  const plan={subject:'hierarchy',actions,job:sha('job'),comparison:sha('compare'),sectorId:sector,
    context}
  return packet(Buffer.from(JSON.stringify({contract:'rockingest.guide-revision.v1',request:uid(),scope:uid(),operation:'AMEND',
    guide:context.withdrawal?'Legacy':'Fixture',sourceId,original:sha('fixture'),plan,edits,importer,review:hash(plan)})))
}
const db=new pg.Pool({host:'127.0.0.1',user:'postgres',database:'sector_fixture',max:1})
const client=await db.connect(),store=new ClimbingStore(db)
const q=(sql,args)=>client.query(sql,args)
try{
  assert.equal((await q('SELECT current_database() db')).rows[0].db,'sector_fixture')
  await q('CREATE EXTENSION IF NOT EXISTS postgis')
  const dir=new URL('./migrations/',import.meta.url)
  if(!(await q("SELECT to_regclass('climbing.records') t")).rows[0].t){
    for(const name of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)).sort())await q(read(new URL(name,dir),'utf8'))
  }
  assert.equal((await q('SELECT count(*)::int n FROM climbing.records')).rows[0].n,0)
  await q('UPDATE climbing.contract_activation SET active=true WHERE version=2')
  await q('BEGIN')
  await q("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
  async function change(s,actor,mutation,decision,op='SOURCE_WITHDRAWAL'){
    await q('INSERT INTO climbing.changes(record_id,revision,state,actor,operation,mutation_id,decision_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [s.record.id,s.record.revision,s,actor,op,mutation,decision])
  }
  async function receipt(actor,id,body,response){
    await q('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,request,response) VALUES($1,$2,$3,$4,$5)',
      [actor,id,hash(body),body,{...response,mutationId:id}])
  }
  for(const [id,s] of graph)await q('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[id,s.record.revision,s])
  // An archived topology container is a dependency, never an action.
  await q('SAVEPOINT branch')
  {
    const destination=uid(),holder=uid()
    const origin=legacy(sector,'SECTOR',area)
    origin.contributions[0].key='source_topology:'+sector
    const released=core.applyDeliveredClaim(origin,sector,{...origin.contributions[0],withdrawn:true,revision:2})
    released.record.revision=2
    const members=[]
    for(const [id,s] of [[sector,origin],...before]){
      await change(s,'migration:climbing-core',uid(),'migration','CREATE')
      const after=id===sector?released:graph.get(id)
      await change(after,bulk,withdrawal,'user:complete-climbs-only-20261118')
      members.push({id,name:s.record.name,kind:s.record.kind,category:id===rock||id===sector?'containersReleased':'climbsHeld'})
      if(id===sector)await q('UPDATE climbing.records SET revision=2,state=$2 WHERE id=$1',[id,after])
    }
    for(const s of [legacy(destination,'SECTOR',area),legacy(holder,'BOULDER',destination)])
      await q('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[s.record.id,s])
    const body={operation:'RETIRE_UNVERIFIED_IMPORTS',planSha256:sha('branch')}
    const readBranch=async()=>{
      const map=new Map()
      for(const row of (await q(withdrawalSQL,[[child,sector,rock]])).rows){
        if(!map.has(row.record_id))map.set(row.record_id,[])
        map.get(row.record_id).push(row)
      }
      return map
    }
    const snapshot=await store.loadGraph(client)
    const issue=protectedHumanEdited=>receipt(bulk,withdrawal,body,
      {applied:true,planSha256:body.planSha256,entries:members,protectedHumanEdited})
    await q('SAVEPOINT protected')
    await issue([child])
    const denied=await readBranch()
    await q('ROLLBACK TO protected')
    await issue([])
    const history=await readBranch()
    const context={withdrawal:hash(body),revision:2,area:ref(area),region:ref(region),
      destination:{sectorId:destination,revision:1,area:ref(area),region:ref(region),request:uid(),scope:uid()}}
    const entry=[child,{...items[2][1],to:{id:holder,revision:1}}]
    const p=build([entry],context)
    const trial=(g=snapshot,packet=p,h=history)=>revise(g,packet,core,h)
    const result=trial(),next=result.get(child)
    assert.throws(()=>trial(snapshot,{...p,guide:'Other'}),/Destination must cite/)
    assert.deepEqual([...result.keys()],[child])
    assert.equal(next.record.parentId,holder)
    assert.equal(next.record.climb.sectorId,destination)
    assert.equal(next.pendingCompletion,undefined)
    assert.deepEqual(next.corrections,snapshot.get(child).corrections)
    assert.deepEqual(next.contributions[0],snapshot.get(child).contributions[0])
    for(const id of [child,sector,rock]){
      for(const delta of [{collective:false},{current_head:false},{clear_path:false},{exact_withdrawal:false},
         {retirement_proof:null},{hold:true},{actor:uid()},{mutation:uid()}]){
        const h=structuredClone(history)
        Object.assign(h.get(id).at(-1),delta)
        assert.throws(()=>trial(snapshot,p,h))
      }
    }
    for(const id of [holder,destination,area,region,child,sector,rock]){
      const g=structuredClone(snapshot)
      g.get(id).record.revision++
      assert.throws(()=>trial(g))
    }
    for(const id of [holder,destination,child]){
      for(const delta of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}}]){
        const g=new Map(snapshot).set(id,{...snapshot.get(id),...delta})
        assert.throws(()=>trial(g))
      }
    }
    for(const c of [{...context,withdrawal:sha('wrong')},{...context,withdrawal:undefined},
      {...context,destination:undefined}])assert.throws(()=>trial(snapshot,build([entry],c)))
    assert.throws(()=>trial(snapshot,build([entry,items[1]],context)))
    const linked=structuredClone(snapshot)
    linked.get(rock).record.media.push({problemIds:[child]})
    assert.throws(()=>trial(linked))
    const collision=structuredClone(snapshot)
    collision.get(neighbor).record={...next.record,id:neighbor,name:'other'}
    assert.throws(()=>trial(collision),/Duplicate printed label/)
    assert.throws(()=>trial(snapshot,p,denied))
    await q('SAVEPOINT guard')
    const records=async()=>hash((await q("SELECT id,state FROM climbing.records WHERE id<>$1 ORDER BY id",[child])).rows)
    const untouched=await records()
    for(let i=0;i<2;i++){
      const changes=trial()
      await store.persistGraph(client,{id:'service:rockingest',decisionId:uid()},p.request,snapshot,changes,new Map(),'EDIT',p.request)
      await q('SET CONSTRAINTS ALL IMMEDIATE')
      assert.deepEqual((await q('SELECT record_id,state FROM climbing.changes WHERE mutation_id=$1',[p.request])).rows,
        [{record_id:child,state:plain(next)}])
      assert.equal(await records(),untouched)
      await q('ROLLBACK TO guard')
    }
    console.log('PASS locked archived-origin transfer, protected state, exact single event and unchanged containers')
  }
  await q('ROLLBACK TO branch')
  await change(prior,'migration:climbing-core',uid(),'migration','CREATE')
  const decision='guide-remnants:'+hash(plan)
  await change(archived,remnant,archive,decision)
  await receipt(remnant,archive,request,{records:[sector],hash:hash(request)})
  const cleanup=uid(),obsolete='service:rockexplorer:obsolete-records'
  await change(cleared,obsolete,cleanup,'rockexplorer.obsolete-records.v1')
  await receipt(obsolete,cleanup,{operation:'OBSOLETE_RECORDS',records:[sector]},
    {entries:[{id:sector,kind:'SECTOR',change:'CLEARED'}]})
  const entries=[]
  for(const [id,s] of before){
    await change(s,'migration:climbing-core',uid(),'migration','CREATE')
    const after=graph.get(id)
    await change(after,bulk,withdrawal,'user:complete-climbs-only-20261118')
    entries.push({id,kind:s.record.kind,category:id===rock?'containersReleased':'climbsHeld'})
    if(id!==rock){
      after.record.revision++
      await change(after,remnant,archive,decision)
      await q('UPDATE climbing.records SET revision=3,state=$2 WHERE id=$1',[id,after])
    }
  }
  await receipt(bulk,withdrawal,{operation:'RETIRE_UNVERIFIED_IMPORTS',planSha256:sha('plan')},
    {applied:true,planSha256:sha('plan'),entries,protectedHumanEdited:[]})
  await q('SET CONSTRAINTS ALL IMMEDIATE')
  await q('SET CONSTRAINTS ALL DEFERRED')
  const status=(await q(protectionSQL,[[sector,child,neighbor]])).rows
  assert.equal(status.filter(s=>s.origin===bulk&&s.field==='completion').length,2)
  assert.equal(status.filter(s=>s.origin==='UNKNOWN'&&s.field==='presentation').length,2)
  assert.equal(status.find(s=>s.origin===remnant).receipt,hash(request))
  const history=new Map([[sector,(await q(sectorProofSQL,[[sector]])).rows]])
  for(const row of (await q(withdrawalSQL,[[rock,child,neighbor]])).rows){
    if(!history.has(row.record_id))history.set(row.record_id,[])
    history.get(row.record_id).push(row)
  }
  const snapshot=await store.loadGraph(client)
  const p=build(items)
  const projected=revise(snapshot,p,core,history)
  assert.deepEqual(plain([...projected]),plain([...revise(snapshot,p,core,history)]))
  for(const delta of [{createdByHuman:true},{reviewHold:{}},{pendingUpdate:{}},{beforeArchiveStage:stage},
     {pendingCompletion:{}},{pendingCorrections:{}},{confirmations:[{}]}]){
    const g=new Map(snapshot).set(sector,{...snapshot.get(sector),...delta})
    assert.throws(()=>revise(g,p,core,history))
  }
  for(const mutate of [m=>m.get(sector)[0].proof=null,m=>m.get(sector)[0].proof.before=sha('bad'),
    m=>m.get(sector)[1].current_head=false,m=>m.get(sector)[1].cleared=false,m=>m.get(child)[2].branch_refresh=false,
    m=>m.get(child)[1].collective=false,m=>m.get(child)[1].actor=uid()]){
    const wrong=structuredClone(history);mutate(wrong)
    assert.throws(()=>revise(snapshot,p,core,wrong))
  }
  assert.throws(()=>revise(snapshot,build(items.slice(1)),core,history))
  const stale=structuredClone(p);stale.plan.context.area.revision++
  assert.throws(()=>revise(snapshot,stale,core,history))
  async function persist(packet){
    const changed=revise(snapshot,packet,core,history)
    const expected=[...changed].map(([record_id,state])=>({record_id,state:plain(state)})).sort((a,b)=>a.record_id.localeCompare(b.record_id))
    omitRefresh(changed,packet)
    await store.persistGraph(client,{id:'service:rockingest',decisionId:uid()},packet.request,snapshot,changed,new Map(),'EDIT',packet.request)
    await q('SET CONSTRAINTS ALL IMMEDIATE')
    const actual=(await q('SELECT record_id,state FROM climbing.changes WHERE mutation_id=$1 ORDER BY record_id',[packet.request])).rows
    assert.deepEqual(actual.map(x=>x.record_id),expected.map(x=>x.record_id),'event set')
    assert.deepEqual(actual,expected)
    return hash(actual)
  }
  await q('SAVEPOINT trial')
  await assert.rejects(persist(build(items.slice(0,-1))),/Missing sector projection event/)
  await q('ROLLBACK TO trial')
  const result=await persist(p)
  assert.equal(projected.get(neighbor).record.stage,'ARCHIVED')
  assert.deepEqual(projected.get(neighbor).pendingCompletion,snapshot.get(neighbor).pendingCompletion)
  assert.equal(projected.get(child).pendingCompletion,undefined)
  await q('ROLLBACK TO trial')
  assert.equal(await persist(p),result)
  await q('ROLLBACK')
  assert.equal((await q('SELECT count(*)::int n FROM climbing.records')).rows[0].n,0)
  console.log('PASS locked sector restoration, marker provenance, protected state, exact refresh closure, deterministic replay and rollback')
}finally{client.release();await db.end()}
