import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as core from '../../dist/climbing/record-state.js'
import {assertClimbingGraph} from '../../dist/climbing/model.js'
import {assertImportedBoundaries} from '../../dist/climbing/imported-boundaries.js'
import {packet,revise,checkTrace} from './guide-revision.mjs'
import {sectorOutlines} from '../../services/climbing-api/dist/sector-outlines.js'
import {planApproachTerminals} from '../../services/climbing-api/dist/approach-terminals.js'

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
function make(subject,rows){
  const edits=rows.map(([id,value])=>{
    const assessment=sha(id)
    return {field:subject,assessment,value,finding:digest([assessment,value])}
  })
  const actions=rows.map(([recordId,,revision=1],i)=>({recordId,revision,decision:revision?'correct':'enrich',finding:edits[i].finding}))
  const plan={subject,sectorId,actions,comparison:sha('comparison'),job:sha('job')}
  return packet(Buffer.from(JSON.stringify({contract:'rockingest.guide-revision.v1',request:uid(),scope:uid(),operation:'AMEND',
    original:sha('guide'),guide:'Example',sourceId,importer,plan,edits,review:digest(plan)})))
}
const base={sectorRevision:1,basis:'inferred',precision:'APPROXIMATE',horizontalUncertaintyMetres:22}
const pos={...base,point,footprint:null}
const unknown={...base,basis:'unknown',precision:'UNKNOWN',horizontalUncertaintyMetres:null,point:null,footprint:null}
const footprint={type:'MultiPolygon',coordinates:[[[[9,19],[11,19],[11,21],[9,19]]],[[[1,1],[2,1],[2,2],[1,1]]]]}
const amend=rows=>make('cartography',rows)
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

test('the owner persists, reconciles and reads back the precise decision and walk without extra edits',
  {skip:!process.env.CLIMBING_TEST_DATABASE_URL},async()=>{
    const url=new URL(process.env.CLIMBING_TEST_DATABASE_URL)
    assert(url.hostname==='127.0.0.1'&&url.pathname==='/climbing_test')
    const {default:pg}=await import('pg')
    const {ClimbingStore}=await import('../../services/climbing-api/dist/store.js')
    const {reconcileOutlines}=await import('../../services/climbing-api/dist/outline-reconciler.js')
    const {readdirSync}=await import('node:fs')
    const admin=new pg.Pool({connectionString:url.href})
    const name='cartography_'+uid().replaceAll('-','')
    await admin.query('CREATE DATABASE '+name)
    url.pathname='/'+name
    const db=new pg.Pool({connectionString:url.href}),store=new ClimbingStore(db)
    try{
      await db.query('CREATE EXTENSION postgis')
      const dir=new URL('../../db/climbing/',import.meta.url)
      for(const file of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)).sort())
        await db.query(read(new URL(file,dir),'utf8'))
      await db.query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
      for(const [id,s] of graph)await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,s])
      const client=await db.connect()
      try{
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
      }finally{client.release()}
      assert.equal((await reconcileOutlines(db)).bumped,0)
      const visible=async id=>store.record(id,['PUBLIC'])
      assert.deepEqual((await visible(region)).spatial.point,point)
      assert.deepEqual((await visible(sectorId)).spatial.footprint,footprint)
      assert.deepEqual((await visible(edge)).line,line)
      assert.deepEqual((await visible(walk)).segmentIds,[edge])
      assert.equal((await visible(walk)).parkingId,lot)
      const index=await store.explorer(['PUBLIC'])
      assert(index)
    }finally{
      await db.end()
      await admin.query('DROP DATABASE '+name)
      await admin.end()
    }
  })
