import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync as read,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as core from '../../dist/climbing/record-state.js'
import {assertClimbingGraph} from '../../dist/climbing/model.js'
import {packet,revise,projectTree,spatialSQL} from './guide-revision.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')
const digest=x=>sha(core.canonicalValue(x))
const importer=sha(read(new URL('./guide-revision.mjs',import.meta.url)))
const [sourceId,region,area,sectorId,rock,other,lot,route,newRegion,newArea,newSector]=Array.from({length:11},()=>uid())
const empty={precision:'UNKNOWN',point:null,footprint:null,horizontalUncertaintyMetres:null,evidenceIds:[]}
function state(id,kind,parentId,more={}){
  const fields={kind,parentId,name:'Site '+id,stage:'SCOUTED',visibility:'PUBLIC',generated:false,
    description:'',spatial:empty,sources:[],characteristics:[],media:[],establishment:[],grade:null,
    sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...more}
  const record={id,revision:1,...fields}
  const s=core.RecordStateSchema.parse({record,createdByHuman:false,contributions:[{key:id,revision:1,fields,withdrawn:false,claimIds:[]}],corrections:{}})
  return [id,{...s,record:{...core.resolveRecordState(s),revision:1}}]
}
const climb={schemaVersion:1,sectorId,areaId:area,regionId:region,ownership:'ROCK',rockId:rock,routeId:null,omissions:[],drawings:[]}
const graph=new Map([state(region,'REGION',null),state(area,'AREA',region),state(sectorId,'SECTOR',area),
  state(other,'SECTOR',area),state(rock,'BOULDER',sectorId),state(route,'PROBLEM',rock,{climb}),
  state(lot,'PARKING',area,{sectorIds:[sectorId]})])
const ref=(id,revision=1)=>({id,revision})
const move=(id,kind,to)=>[id,{mode:'move',kind,to}]
const create=(id,kind,to)=>[id,{mode:'create',kind,name:'New '+id,description:'',stage:'SCOUTED',to},0]
const merge=(id,kind,to)=>[id,{mode:'merge',kind,to,retirement:sha(id)}]
const relocate=[create(newRegion,'REGION',null),move(area,'AREA',ref(newRegion,0))]
const dest={sectorId:other,request:uid(),scope:uid(),revision:1,area:ref(area),region:ref(region)}
function make(rows,destination){
  const edits=rows.map(([id,value])=>{
    const assessment=sha(id)
    return {field:'placeTree',assessment,value,finding:digest([assessment,value])}
  })
  const actions=rows.map(([recordId,,revision=1],i)=>({recordId,revision,decision:revision?'correct':'enrich',finding:edits[i].finding}))
  const context={revision:1,seal:null,...(destination?{destination}:{})}
  const plan={subject:'placeTree',sectorId,actions,comparison:sha('comparison'),job:sha('job'),context}
  return packet(Buffer.from(JSON.stringify({contract:'rockingest.guide-revision.v1',request:uid(),scope:uid(),operation:'AMEND',
    original:sha('guide'),guide:'Example',sourceId,importer,plan,edits,review:digest(plan)})))
}
function sign(g,p){
  p.plan.context.seal=projectTree(g,p,core).tree.seal
  p.review=digest(p.plan)
  return packet(Buffer.from(JSON.stringify(p)))
}
function apply(g,p){
  const changes=revise(g,sign(g,p),core)
  assertClimbingGraph([...new Map([...g,...changes]).values()].map(s=>s.record))
  return changes
}
test('a whole area can change regions with more than 128 climbs, without changing rocks or judging geometry',()=>{
  const large=new Map(graph)
  for(let i=0;i<130;i++)large.set(...state(uid(),'PROBLEM',rock,{climb}))
  const result=apply(large,make(relocate))
  assert.equal(result.size,133)
  assert.equal(result.get(area).record.parentId,newRegion)
  assert.deepEqual(result.get(route).record.climb,{...climb,regionId:newRegion})
  assert.deepEqual(result.get(route).contributions,large.get(route).contributions)
  assert.equal(result.get(newRegion).record.spatial.point,null)
  assert.equal(result.has(rock),false)
})
test('new area, existing sector and local parking move together',()=>{
  const result=apply(graph,make([move(sectorId,'SECTOR',ref(newArea,0)),create(newArea,'AREA',ref(region))]))
  assert.equal(result.get(lot).record.parentId,newArea)
  assert.equal(result.get(route).record.climb.areaId,newArea)
})
test('splitting a sector includes both forms of physical ownership and requires the destination grant',()=>{
  const g=new Map(graph),id=uid()
  g.set(...state(id,'PROBLEM',sectorId,{climb:{...climb,ownership:'SECTOR'}}))
  const split=[move(rock,'BOULDER',ref(newSector,0)),create(newSector,'SECTOR',ref(area))]
  assert.throws(()=>apply(g,make(split)),/second signed/)
  const result=apply(g,make(split,{...dest,sectorId:newSector,area:null,region:null,revision:0}))
  assert.equal(result.get(route).record.parentId,rock)
  assert.equal(result.get(id).record.parentId,newSector)
  assert.equal(result.get(id).record.climb.sectorId,newSector)
})
test('merging retains the old identity and moves all its live dependants',()=>{
  const result=apply(graph,make([merge(sectorId,'SECTOR',ref(other))],dest))
  assert.equal(result.get(sectorId).record.stage,'ARCHIVED')
  assert.equal(result.get(rock).record.parentId,other)
  assert.deepEqual(result.get(lot).record.sectorIds,[other])
  assert.equal(result.get(route).record.climb.sectorId,other)
})
test('preview is read only, and stale, held, human, unrelated and colliding changes fail',()=>{
  const p=make(relocate)
  assert.throws(()=>revise(graph,p,core),/Preview/)
  const signed=sign(graph,p)
  const g=structuredClone(graph)
  g.set(...state(uid(),'PROBLEM',rock,{climb}))
  assert.throws(()=>revise(g,signed,core),/changed since preview/)
  for(const field of [{reviewHold:{}},{createdByHuman:true},{corrections:{climb}}]){
    const h=new Map(graph)
    h.set(route,{...h.get(route),...field})
    assert.throws(()=>apply(h,make(relocate)),/Human|hold/)
  }
  assert.throws(()=>apply(graph,make([move(other,'SECTOR',ref(area))])),/source branch/)
  assert.throws(()=>apply(graph,make([create(region,'REGION',null)])),/Invalid new/)
  assert.throws(()=>apply(graph,make([move(area,'AREA',ref(other))])),/Wrong/)
  assert.throws(()=>apply(graph,make([move(area,'AREA',ref(newRegion,2))])),/Stale/)
})
test('the anchor and its ancestors can be renamed, with revision-bound machine history only',()=>{
  const rename=()=>make([[region,{mode:'rename',kind:'REGION',name:'New name'}]])
  const g=structuredClone(graph)
  g.get(region).corrections.name=g.get(region).record.name
  assert.throws(()=>sign(g,rename()),/unresolved name/)
  const history=new Map([[region,[{field:'name',head:1,machine:true}]]])
  const p=rename()
  p.plan.context.seal=projectTree(g,p,core,history).tree.seal
  p.review=digest(p.plan)
  assert.equal(revise(g,p,core,history).get(region).record.name,'New name')
  history.get(region)[0].head=2
  assert.throws(()=>revise(g,p,core,history),/unresolved name/)
})
test('consolidation at each level preserves live children and unrelated records',()=>{
  const g=new Map([...graph,state(newRegion,'REGION',null),state(newArea,'AREA',newRegion)])
  const top=apply(g,make([merge(region,'REGION',ref(newRegion))]))
  assert.equal(top.get(area).record.parentId,newRegion)
  assert.equal(top.get(route).record.climb.regionId,newRegion)
  const middle=apply(g,make([merge(area,'AREA',ref(newArea))]))
  assert.equal(middle.get(other).record.parentId,newArea)
  assert.equal(middle.get(lot).record.parentId,newArea)
  assert.equal(middle.get(route).record.climb.regionId,newRegion)
  assert(!middle.has(rock))
})
test('the owner persists exactly the sealed tree and exposes the new public ancestry',
  {skip:!process.env.CLIMBING_TEST_DATABASE_URL},async()=>{
    const url=new URL(process.env.CLIMBING_TEST_DATABASE_URL)
    assert(url.hostname==='127.0.0.1'&&url.pathname==='/climbing_test')
    const {default:pg}=await import('pg')
    const {ClimbingStore}=await import('../../services/climbing-api/dist/store.js')
    const admin=new pg.Pool({connectionString:url.href})
    const name='tree_'+uid().replaceAll('-','')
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
        await client.query('BEGIN')
        const before=await store.loadGraph(client),p=make(located),changes=apply(before,p)
        const expected=structuredClone(changes),grant=uid()
        for(const next of changes.values())assert.deepEqual(await store.normalizeAliases(client,next),next)
        await store.persistGraph(client,{id:'service:rockingest',decisionId:grant},p.request,before,changes,new Map(),'EDIT',p.request,true)
        assert.deepEqual(changes,expected)
        const manifest=digest(p)
        await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
          ['service:rockingest',p.request,manifest,{},{p,grant:{kind:'SERVICE',id:grant,manifest}}])
        const location=(await client.query(spatialSQL,[[newArea]])).rows.find(x=>x.field==='spatial')
        assert.equal(location.machine,true)
        const actual=(await client.query('SELECT record_id,state FROM climbing.changes WHERE mutation_id=$1',[p.request])).rows
        assert.deepEqual(new Map(actual.map(r=>[r.record_id,r.state])),expected)
        await client.query('COMMIT')
      }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
      assert.equal((await store.record(sectorId,['PUBLIC'])).parentId,newArea)
      assert.equal((await store.record(route,['PUBLIC'])).climb.areaId,newArea)
      assert.deepEqual((await store.record(newArea,['PUBLIC'])).spatial.point,geometry.point)
      assert(await store.explorer(['PUBLIC']))
    }finally{
      await db.end()
      await admin.query('DROP DATABASE '+name)
      await admin.end()
    }
  })

const geometry={basis:'inferred',precision:'APPROXIMATE',horizontalUncertaintyMetres:125,
  point:{type:'Point',coordinates:[10,20]},footprint:null}
const located=[create(newArea,'AREA',ref(region)),move(sectorId,'SECTOR',ref(newArea,0))]
located[0][1].geometry=geometry
test('a new area can be located with the sector, rock and walk in one signed decision',()=>{
  const edge=uid(),walk=uid(),parking=uid(),proofSha256=sha('trail'),graphSha256=sha('comparison')
  const common={mode:'walk',stage:'SCOUTED',name:'Walk',description:'Partial historical track.',
    sectorRevision:1,basis:'inferred',precision:'APPROXIMATE',horizontalUncertaintyMetres:40}
  const line={type:'LineString',coordinates:[[10,20],[10,21],[10,22]]}
  const histories=new Map([[proofSha256,{proof_sha256:proofSha256,source_id:sourceId,coverage:'INSIDE',
    graph_sha256:graphSha256,request:{trace:line.coordinates},trace:{status:'MATCHED'}}]])
  const p=make([...located,[rock,{mode:'locate',kind:'BOULDER',geometry}],
    [edge,{...common,kind:'PATH_SEGMENT',line,proofSha256,graphSha256},0],
    [walk,{...common,kind:'APPROACH',parking:ref(parking,0),segments:[ref(edge,0)]},0],
    [parking,{...common,kind:'PARKING',point:geometry.point},0]])
  assert.throws(()=>projectTree(graph,p,core),/trace proof/)
  const {tree}=projectTree(graph,p,core,histories)
  p.plan.context.seal=tree.seal
  p.review=digest(p.plan)
  const result=revise(graph,packet(Buffer.from(JSON.stringify(p))),core,histories)
  assertClimbingGraph([...new Map([...graph,...result]).values()].map(s=>s.record))
  for(const id of [newArea,rock]){
    const s=result.get(id)
    assert.deepEqual(s.record.spatial.point,geometry.point)
    assert.deepEqual(s.corrections.spatial,s.record.spatial)
    assert(s.record.spatial.evidenceIds.includes('rockingest:cartography:v1'))
  }
  for(const id of [edge,parking,walk,sectorId])assert.equal(result.get(id).record.parentId,newArea)
  assert.equal(result.get(route).record.climb.areaId,newArea)
  assert.deepEqual(result.get(edge).record.line,line)
  assert.equal(result.get(walk).record.parkingId,parking)
})
test('unreviewed or explicit unknown, multipolygon, protected and tampered geometry',()=>{
  const v={mode:'locate',kind:'AREA',geometry}
  const unknown={...empty,basis:'unknown'}
  delete unknown.evidenceIds
  const clear=apply(graph,make([[area,{...v,geometry:unknown}]]))
  assert.equal(clear.get(area).record.spatial.point,null)
  assert(clear.get(area).corrections.spatial.evidenceIds.includes('rockingest:cartography:v1'))
  const footprint={type:'MultiPolygon',coordinates:[[[[9,19],[11,19],[11,21],[9,19]]],[[[1,1],[2,1],[2,2],[1,1]]]]}
  const mapped=apply(graph,make([[area,{...v,geometry:{...geometry,footprint}}]]))
  assert.deepEqual(mapped.get(area).record.spatial.footprint,footprint)
  for(const fields of [{reviewHold:{}},{corrections:{spatial:empty}},{confirmations:[{field:'spatial'}]}]){
    const g=new Map(graph).set(area,{...graph.get(area),...fields})
    assert.throws(()=>apply(g,make([[area,v]])))
  }
  const p=sign(graph,make(located))
  p.edits[0].value.geometry.point=null
  assert.throws(()=>revise(graph,p,core),/Unbound/)
})
test('only the secondary comparison ignores administrative revisions',()=>{
  const p=make(located)
  const g=structuredClone(graph)
  const a=projectTree(graph,p,core).tree
  g.get(lot).record.revision++
  const b=projectTree(g,p,core).tree
  assert.notEqual(a.seal,b.seal)
  assert.equal(a.content,b.content)
  g.get(lot).record.description='Changed'
  assert.notEqual(a.content,projectTree(g,p,core).tree.content)
})
