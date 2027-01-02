import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync as read,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as core from '../../dist/climbing/record-state.js'
import {assertClimbingGraph} from '../../dist/climbing/model.js'
import {emptyRouteStructure} from '../../dist/climbing/roped-model.js'
import {packet,revise,projectTree,spatialSQL,treePhotoSQL,treeSQL,treeAlias} from './guide-revision.mjs'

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
      await checkTreeAudit(db)
      if(process.env.CHECK_SIGNED_TREE==='1'){await signedTree(db,store,url);return}
      const client=await db.connect()
      try{
        await client.query('BEGIN')
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
        const before=await store.loadGraph(client),p=make(split()),changes=apply(before,p)
        if(process.env.CLIMBING_TEST_RESIDENT_PROJECTION==='1'){
          const {execFileSync}=await import('node:child_process')
          const preview=packet=>JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{
            input:JSON.stringify([[packet],[...before.values()],false,[],{},null]),timeout:15000
          }))
          const unsealed=structuredClone(p)
          unsealed.plan.context.seal=null
          unsealed.review=digest(unsealed.plan)
          assert.deepEqual(preview(unsealed).tree,preview(p).tree)
          assert.deepEqual(preview(p).tree,projectTree(before,p,core).tree)
          const protectedGraph=structuredClone(before)
          protectedGraph.get(route).corrections.climb=climb
          const input=JSON.stringify([[unsealed],[...protectedGraph.values()],false,[],{},null])
          const result=JSON.parse(execFileSync(process.execPath,['/proof/project.mjs','--tree-constraints'],{input,timeout:15000}))
          assert.deepEqual(result,{treeConstraints:blocked(protectedGraph,unsealed)})
        }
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
      const index=await store.explorer(['PUBLIC'])
      assert.deepEqual(index.item(route).rootIds,[region,newArea,sectorId])
      assert.deepEqual(index.item(route).path.map(x=>x.id),[region,newArea,sectorId,rock,route])
      assert.deepEqual(index.page({kind:'PROBLEM',within:newArea}).items.map(x=>x.id),[route])
      assert.equal(index.page({kind:'PROBLEM',within:area}).total,0)
      assert.equal(index.item(newArea).details.information.accessRules[0].sourceDate,'2025')
      assert.equal(index.item(newArea).view.counts.climbs,1)
      assert.equal(index.item(rock).revision,1)
      assert.deepEqual(index.item(newArea).geometry,geometry.point)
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
test('locating an existing area can retain a withheld partial walk over a new leg',()=>{
  const edge=uid(),walk=uid(),proofSha256=sha('partial'),graphSha256=sha('comparison')
  const common={mode:'walk',stage:'SCOUTED',name:'Partial',description:'Partial trace',
    status:'WITHHELD',sectorRevision:1,basis:'documented',precision:'APPROXIMATE',horizontalUncertaintyMetres:40}
  const line={type:'LineString',coordinates:[[10,20],[10,21],[10,22]]}
  const histories=new Map([[proofSha256,{proof_sha256:proofSha256,source_id:sourceId,coverage:'INSIDE',
    graph_sha256:graphSha256,request:{trace:line.coordinates},trace:{status:'MATCHED'}}]])
  const journey={scope:'PARTIAL',start:'GAP',end:'GAP',from:line.coordinates[0],to:line.coordinates.at(-1)}
  const plan=segment=>make([[area,{mode:'locate',kind:'AREA',geometry}],
    [edge,{...common,kind:'PATH_SEGMENT',line,proofSha256,graphSha256,direction:'FORWARD'},0],
    [walk,{...common,kind:'APPROACH',parking:null,segments:[segment],journey,toward:[ref(rock)]},0]])
  const project=p=>projectTree(graph,p,core,histories)
  assert.throws(()=>project(plan(ref(edge,1))),/Stale walking reference/)
  assert.throws(()=>project(plan(ref(lot))),/Wrong walking reference/)
  assert.throws(()=>project(plan({...ref(edge,0),reverse:true})),/bidirectional/)
  const p=plan(ref(edge,0))
  assert.throws(()=>projectTree(graph,p,core),/trace proof/)
  p.plan.context.seal=project(p).tree.seal
  p.review=digest(p.plan)
  const result=revise(graph,packet(Buffer.from(JSON.stringify(p))),core,histories)
  assertClimbingGraph([...new Map([...graph,...result]).values()].map(s=>s.record))
  assert.deepEqual(new Set(result.keys()),new Set([area,edge,walk]))
  assert.deepEqual(result.get(area).record.spatial.point,geometry.point)
  assert.deepEqual(result.get(edge).record.line,line)
  const leg=result.get(edge).record.spatial.evidenceIds
  for(const key of ['direction:FORWARD','access:WITHHELD','valhalla:'+proofSha256])assert(leg.includes(key))
  const approach=result.get(walk).record
  assert.equal(approach.sectorId,sectorId)
  assert.equal(approach.parkingId,null)
  assert.deepEqual(approach.segmentIds,[edge])
  assert(approach.spatial.evidenceIds.includes('toward:'+rock+':1'))
  const next=new Map(graph).set(edge,result.get(edge)).set(walk,result.get(walk))
  assert.throws(()=>projectTree(next,make([move(rock,'BOULDER',ref(other))],dest),core),/partial destination/)
  for(const key of ['access:WITHHELD','scope:PARTIAL','start:GAP','end:GAP'])assert(approach.spatial.evidenceIds.includes(key))
})
test('a moved sector can share an existing compared leg in its destination area',()=>{
  const edge=uid(),walk=uid(),sibling=uid(),proofSha256=sha('shared'),graphSha256=sha('comparison')
  const g=new Map([...graph,state(newArea,'AREA',region),state(sibling,'SECTOR',newArea)])
  const common={mode:'walk',stage:'SCOUTED',name:'Partial',description:'Partial trace',
    status:'WITHHELD',sectorRevision:1,basis:'documented',precision:'APPROXIMATE',horizontalUncertaintyMetres:40}
  const line={type:'LineString',coordinates:[[10,20],[10,21]]}
  const histories=new Map([[proofSha256,{proof_sha256:proofSha256,source_id:sourceId,coverage:'INSIDE',
    graph_sha256:graphSha256,request:{trace:line.coordinates},trace:{status:'MATCHED'}}]])
  const seed=make([[edge,{...common,kind:'PATH_SEGMENT',line,proofSha256,graphSha256,direction:'BOTH',status:'UNKNOWN'},0]])
  seed.plan.sectorId=sibling
  seed.review=digest(seed.plan)
  seed.plan.context.seal=projectTree(g,seed,core,histories).tree.seal
  seed.review=digest(seed.plan)
  g.set(edge,revise(g,packet(Buffer.from(JSON.stringify(seed))),core,histories).get(edge))
  const journey={scope:'PARTIAL',start:'GAP',end:'GAP',from:line.coordinates[1],to:line.coordinates[0]}
  const plan=segment=>make([move(sectorId,'SECTOR',ref(newArea)),
    [walk,{...common,kind:'APPROACH',parking:null,segments:[segment],journey},0]])
  assert.throws(()=>projectTree(g,plan({...ref(edge),reverse:true}),core),/explicit sharing/)
  const p=plan({...ref(edge),shared:true,reverse:true})
  const result=apply(g,p)
  assert.equal(result.get(sectorId).record.parentId,newArea)
  assert(!result.has(edge))
  assert(g.get(edge).record.spatial.evidenceIds.includes('access:UNKNOWN'))
  const approach=result.get(walk).record
  assert.equal(approach.parentId,newArea)
  assert.deepEqual(approach.segmentIds,[edge])
  for(const key of ['shared:'+edge,'reverse:'+edge,'access:WITHHELD'])assert(approach.spatial.evidenceIds.includes(key))
  const held=structuredClone(g)
  held.get(edge).reviewHold={requestId:uid()}
  assert.throws(()=>revise(held,p,core),/hold/)
  g.get(edge).record.revision++
  assert.throws(()=>revise(g,p,core),/Stale walking reference/)
})
test('unreviewed or explicit unknown, multipolygon, protected and tampered geometry',()=>{
  const v={mode:'locate',kind:'AREA',geometry}
  const unknown={...empty,basis:'unknown'}
  delete unknown.evidenceIds
  const clear=apply(graph,make([[area,{...v,geometry:unknown}]]))
  assert.equal(clear.get(area).record.spatial.point,null)
  assert(clear.get(area).corrections.spatial.evidenceIds.includes('rockingest:cartography:v1'))
  const footprint={type:'MultiPolygon',coordinates:[[[[9,19],[11,19],[11,21],[9,19]]],[[[1,1],[2,1],[2,2],[1,1]]]]}
  for(const [id,kind] of [[region,'REGION'],[area,'AREA'],[sectorId,'SECTOR']])
    assert.throws(()=>apply(graph,make([[id,{...v,kind,geometry:{...geometry,footprint}}]])),/footprint null/)
  const mapped=apply(graph,make([[rock,{...v,kind:'BOULDER',geometry:{...geometry,footprint}}]]))
  assert.deepEqual(mapped.get(rock).record.spatial.footprint,footprint)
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

function split(){
  const rows=structuredClone(located)
  rows[0][1].access={
    navigation:{status:'withheld',text:'Fixture navigation'},
    accessRules:[{id:'rule',kind:'PERMISSION',text:'Fixture permission',sourceDate:'2025',
      sourceId,evidenceIds:[sha(newArea),sha('guide')]}]}
  return rows
}

test('seal covers unchanged rocks, source and destination ancestors, access and new descendants',()=>{
  const g=new Map([...graph,state(newRegion,'REGION',null),state(newArea,'AREA',newRegion)])
  const p=sign(g,make([move(sectorId,'SECTOR',ref(newArea))]))
  for(const id of [rock,area,region,newRegion]){
    const drift=structuredClone(g)
    drift.get(id).record.revision++
    assert.throws(()=>revise(drift,p,core),/changed since preview/)
    drift.get(id).reviewHold={}
    assert.throws(()=>projectTree(drift,p,core),/hold|held/)
  }
  const expanded=new Map([...g,state(uid(),'CLIFF',sectorId)])
  assert.throws(()=>revise(expanded,p,core),/changed since preview/)
  const sibling=structuredClone(g)
  sibling.get(other).record.revision++
  assert(!revise(sibling,p,core).has(other))
  const cycle=structuredClone(g)
  cycle.get(newRegion).record.parentId=newArea
  assert.throws(()=>projectTree(cycle,p,core),/Cyclic/)
})

test('region-owned walks follow an area crossing regions while shared links stay independent',()=>{
  const shared=uid(),another=uid(),s=uid()
  const g=new Map([...graph,state(another,'AREA',region),state(s,'SECTOR',another),
    state(shared,'PARKING',region,{sectorIds:[s,sectorId]}),state(lot,'PARKING',region,{sectorIds:[sectorId]})])
  const p=sign(g,make(relocate)),result=revise(g,p,core)
  assert.equal(result.get(lot).record.parentId,newRegion)
  assert(!result.has(shared))
  g.get(shared).record.revision++
  assert.throws(()=>revise(g,p,core),/changed since preview/)
})

test('project both access scopes with the original retained and the new area evidence bound',()=>{
  const old={id:'prior',kind:'SITE_PRACTICE',text:'Existing fixture'}
  const g=new Map([...graph,state(area,'AREA',region,{information:{schemaVersion:1,accessRules:[old]}})])
  const rows=split(),p=make(rows),{tree}=projectTree(g,p,core)
  const [{before,after}]=tree.accessScopes
  assert.deepEqual(before.map(x=>x.id),[sectorId,area,region])
  assert.deepEqual(before[1].accessRules,[old])
  assert.deepEqual(after.map(x=>x.id),[sectorId,newArea,region])
  assert.deepEqual(after[1].accessRules.map(r=>r.id),['rule','rockingest:withheld'])
  const result=apply(g,p)
  assert(!result.has(area))
  const next=result.get(newArea)
  assert.deepEqual(next.record.information.accessRules,after[1].accessRules)
  assert.deepEqual(next.contributions[0].fields.information,next.record.information)
  assert.deepEqual(next.record.information.accessRules[1].evidenceIds,[sha(newArea),sha('guide')])
  for(const patch of [{sourceId:uid()},{evidenceIds:[sha('other')]},{kind:'CAPACITY_LIMIT'}]){
    const bad=split()
    Object.assign(bad[0][1].access.accessRules[0],patch)
    assert.throws(()=>projectTree(g,make(bad),core),/source|assessment|capacity/)
  }
  const invalid=structuredClone(relocate)
  invalid[0][1].access=rows[0][1].access
  assert.throws(()=>projectTree(g,make(invalid),core),/new area access/)
  const changed=split()
  changed[0][1].access.navigation.text='Changed'
  const changedPacket=make(changed)
  changedPacket.plan.context.seal=tree.seal
  assert.throws(()=>revise(g,changedPacket,core),/changed since preview/)
})

test('fresh region, new area and sector move share one projection independent of input order',()=>{
  const rows=split()
  rows[0][1].to=ref(newRegion,0)
  rows.push(create(newRegion,'REGION',null))
  const p=make(rows)
  const {tree}=projectTree(graph,p,core)
  assert.deepEqual(tree,projectTree(graph,make([...rows].reverse()),core).tree)
  const result=apply(graph,p)
  assert.equal(result.get(newArea).record.parentId,newRegion)
  assert.equal(result.get(route).record.climb.regionId,newRegion)
  assert.equal(result.get(route).record.climb.areaId,newArea)
  assert(!result.has(rock))
  assert(!result.has(other))
  const q=make([[area,{mode:'rename',name:'Another area',kind:'AREA'}]])
  const signed=sign(graph,q)
  const drift=structuredClone(graph)
  drift.get(route).record.revision++
  assert.throws(()=>revise(drift,signed,core),/changed since preview/)
})

test('first sector seals only the new chain and its actual ancestry',()=>{
  function first(rows){
    const p=make(rows)
    p.plan.sectorId=newSector
    p.plan.context.revision=0
    p.review=digest(p.plan)
    return packet(Buffer.from(JSON.stringify(p)))
  }
  const chain=[create(newSector,'SECTOR',ref(newArea,0)),create(newRegion,'REGION',null),create(newArea,'AREA',ref(newRegion,0))]
  const p=first(chain)
  const before=structuredClone(graph)
  assert.deepEqual([...apply(graph,p).keys()].sort(),[newSector,newRegion,newArea].sort())
  assert.deepEqual(graph,before)
  const partial=first([chain[0],create(newArea,'AREA',ref(region))])
  const result=projectTree(graph,partial,core)
  assert.equal(result.tree.dependencies,1)
  assert.deepEqual(result.tree.accessScopes[0].after.map(r=>r.id),[newSector,newArea,region])
  sign(graph,partial)
  const changed=structuredClone(graph)
  changed.get(region).record.revision++
  assert.throws(()=>revise(changed,partial,core),/Stale destination/)
  const single=first([create(newSector,'SECTOR',ref(area))])
  sign(graph,single)
  assert.throws(()=>revise(changed,single,core),/Tree changed/)
  for(const key of [area,region]){
    const held=structuredClone(graph)
    held.get(key).reviewHold={requestId:uid()}
    assert.throws(()=>projectTree(held,single,core),/hold/)
  }
  for(const stage of ['SCOUTED','ARCHIVED']){
    const conflict=new Map(graph)
    conflict.set(...state(uid(),'SECTOR',area,{stage,name:'NEW '+newSector}))
    assert.throws(()=>projectTree(conflict,single,core),/already present/)
  }
  for(const rows of [[chain[0]],[chain[1]],[...chain.slice(0,2),move(area,'AREA',ref(newRegion,0))],
    [create(newSector,'SECTOR',ref(area)),chain[1]]])
    assert.throws(()=>projectTree(graph,first(rows),core))
})

function areaPacket(id,mode='create',parent=ref(region),initialGeometry){
  const creation=sha('observation '+id)
  const row=mode==='create'?create(id,'AREA',parent):[id,{mode,kind:'AREA',
    ...(mode==='archive'?{retirement:sha(id)}:{geometry})}]
  const p=make([row])
  p.original=mode==='create'?creation:sha(mode+id)
  p.plan.sectorId=id
  p.plan.context=mode==='create'?{revision:0,seal:null}:{revision:1,seal:null,creation,parent}
  const e=p.edits[0]
  if(initialGeometry)e.value.geometry=initialGeometry
  e.assessment=digest([p.original,id])
  p.plan.actions[0].finding=e.finding=digest([e.assessment,e.value])
  p.review=digest(p.plan)
  return packet(Buffer.from(JSON.stringify(p)))
}

test('standalone area decisions locate points or record uncertainty without changing stored outlines',()=>{
  const id=uid()
  const unknown={basis:'unknown',precision:'UNKNOWN',horizontalUncertaintyMetres:null,point:null,footprint:null}
  const group=(mode,position)=>areaPacket(id,mode,ref(region),position)
  const g=new Map([...graph,...apply(graph,group('create'))])
  const ring=[[9,19],[11,19],[11,21],[9,19]]
  for(const footprint of [{type:'Polygon',coordinates:[ring]},{type:'MultiPolygon',coordinates:[[ring]]}]){
    for(const [source,mode] of [[graph,'create'],[g,'locate']]){
      assert.throws(()=>apply(source,group(mode,{...geometry,footprint})),/footprint null/)
      for(const choice of [geometry,unknown]){
        const {spatial}=apply(source,group(mode,choice)).get(id).record
        assert.deepEqual(spatial.point,choice.point)
        assert.equal(spatial.horizontalUncertaintyMetres,choice.horizontalUncertaintyMetres)
        assert.equal(spatial.footprint,null)
      }
    }
    const prior=structuredClone(g),s=prior.get(id)
    const legacy={...empty,point:geometry.point,precision:'APPROXIMATE',footprint}
    s.record.spatial=legacy
    s.contributions[0].fields.spatial=legacy
    const before=structuredClone(s)
    for(const choice of [geometry,unknown]){
      const next=apply(prior,group('locate',choice)).get(id)
      assert.deepEqual(next.record.spatial.point,choice.point)
      assert.deepEqual(next.record.spatial.footprint,footprint)
      assert.deepEqual(next.corrections.spatial.footprint,footprint)
      assert.deepEqual(next.contributions,before.contributions)
      assert.deepEqual(s,before)
    }
  }
})

test('one area uses only its current region and protects empty origin and publication history',()=>{
  const id=uid(),p=areaPacket(id)
  const before=structuredClone(graph)
  const g=new Map([...graph,...apply(graph,p)])
  assert.deepEqual(graph,before)
  assert.deepEqual([...g.keys()],[...graph.keys(),id])
  const {tree}=projectTree(graph,p,core)
  assert.equal(tree.dependencies,1)
  assert.deepEqual(tree.accessScopes[0].after.map(r=>r.id),[id,region])
  assert.throws(()=>apply(g,p))
  assert.throws(()=>apply(graph,areaPacket(id,'create',ref(area))),/destination/)
  for(const mode of ['create','locate','archive']){
    const source=mode==='create'?graph:g
    const packet=areaPacket(id,mode)
    sign(source,packet)
    for(const key of ['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion']){
      const held=structuredClone(source)
      held.get(region)[key]={}
      assert.throws(()=>revise(held,packet,core),/hold/)
    }
    const changed=structuredClone(source)
    changed.get(region).record.name+=' changed'
    assert.throws(()=>revise(changed,packet,core),/Tree changed/)
    assert.throws(()=>apply(source,areaPacket(id,mode,ref(region,2))),/Stale/)
    if(mode==='create')continue
    for(const damage of [s=>s.createdByHuman=true,s=>s.reviewHold={},s=>s.pendingUpdate={},
      s=>s.contributions[0].claimIds.reverse(),s=>s.contributions[0].withdrawn=true,
      s=>s.confirmations=[{field:'spatial'}],s=>s.corrections.spatial=empty]){
      const copy=structuredClone(g)
      damage(copy.get(id))
      assert.throws(()=>apply(copy,areaPacket(id,mode)),mode+' '+damage)
    }
    const other=areaPacket(id,mode)
    other.plan.context.creation=sha('unrelated')
    assert.throws(()=>projectTree(g,other,core),/creation evidence/)
    assert.deepEqual([...apply(g,packet).keys()],[id])
  }
  const archived=apply(g,areaPacket(id,'archive')).get(id)
  assert.equal(archived.record.stage,'ARCHIVED')
  assert.deepEqual(archived.contributions,g.get(id).contributions)
  const conflict=areaPacket(uid())
  conflict.edits[0].value.name=g.get(id).record.name.toUpperCase()
  conflict.plan.actions[0].finding=conflict.edits[0].finding=digest([conflict.edits[0].assessment,conflict.edits[0].value])
  assert.throws(()=>projectTree(new Map(g).set(id,archived),conflict,core),/already present/)
})

function photoCorrection(){
  const g=structuredClone(graph),s=g.get(route)
  s.record.revision=2
  s.record.climb.processing=[]
  s.corrections.climb=structuredClone(s.record.climb)
  const events=[{head:2,revision:'2',field:'climb',machine:false},
    {head:2,revision:'2',field:'treePhoto',snapshot:structuredClone(s),digest:digest(s),changed:['processing']}]
  return {g,s,events,h:new Map([[route,events]])}
}

function blocked(g,p,h){
  const before=structuredClone(g)
  let report
  assert.throws(()=>projectTree(g,p,core,h),e=>Boolean(report=e.treeConstraints))
  assert.deepEqual(g,before)
  assert.equal(report.review,p.review)
  assert.deepEqual(Object.keys(report).sort(),['review','rows','total'])
  return report
}

test('one unsealed refusal identifies inherited blockers, changed paths and separate protected keys',()=>{
  const {g,s,h,events}=photoCorrection()
  const pitch=uid(),second=uid(),third=uid(),unrelated=uid()
  s.record.kind='ROUTE'
  s.record.route={...emptyRouteStructure(),pitchIds:[pitch]}
  events.pop()
  events.push({field:'treeUserDelta',revision:'2',head:2,changed:['locationHint']})
  g.set(...state(pitch,'PITCH',rock,{climb:{...climb,routeId:route}}))
  g.get(pitch).confirmations=[{field:'climb',key:'rockId',actorId:'private'}]
  g.set(...state(second,'PROBLEM',rock,{climb}))
  g.get(second).corrections.climb=climb
  g.set(...state(third,'PROBLEM',rock,{climb}))
  g.get(third).createdByHuman=true
  g.set(...state(unrelated,'PROBLEM',other,{climb:{...climb,sectorId:other,rockId:null,ownership:'SECTOR'}}))
  g.get(unrelated).createdByHuman=true
  assertClimbingGraph([...g.values()].map(s=>s.record))
  const p=make(split()),report=blocked(g,p,h)
  assert.equal(report.total,4)
  assert.deepEqual(report.rows.map(x=>x.id),[route,pitch,second,third].sort())
  const row=id=>report.rows.find(x=>x.id===id)
  for(const item of report.rows)assert.deepEqual(item.changed,['climb.areaId'])
  assert.deepEqual(row(route),{id:route,revision:2,kind:'ROUTE',changed:['climb.areaId'],
    code:'HUMAN_CORRECTION',field:'climb',eventRevision:2,keys:['locationHint']})
  assert.equal(row(pitch).code,'CONFIRMED')
  assert.deepEqual(row(pitch).keys,['rockId'])
  assert.equal(row(second).code,'HISTORY_UNAVAILABLE')
  assert.equal(row(third).code,'HUMAN_OWNED')
  assert(!JSON.stringify(report).includes('private'))
  const regionMove=blocked(g,make(relocate),h)
  assert.equal(regionMove.total,5)
  assert(regionMove.rows.every(x=>x.changed.join()==='climb.regionId'))
  p.plan.context.seal=sha('untrusted')
  p.review=digest(p.plan)
  assert.throws(()=>revise(g,p,core,h),e=>!e.treeConstraints&&/Human/.test(e.message))
})

test('stale, unmatched and tampered proof cannot become human attribution or a machine exception',()=>{
  const {g,h,events}=photoCorrection(),p=make(split())
  events[1].snapshot.record.name='private'
  events.push({field:'treeUserDelta',head:1,revision:'2',changed:['areaId']})
  const report=blocked(g,p,h)
  assert(!JSON.stringify(report).includes('private'))
  assert.equal(report.rows[0].code,'MACHINE_PROOF_UNAVAILABLE')
  assert(!('keys' in report.rows[0]))
  events[0].head=1
  assert.equal(blocked(g,p,h).rows[0].code,'HISTORY_UNAVAILABLE')
  g.get(route).pendingCorrections={climb}
  assert.throws(()=>projectTree(g,p,core,h),/hold/)
})

test('reports stop at 128 public records and count omitted blockers without leaking identifiers',()=>{
  const g=structuredClone(graph)
  for(let i=0;i<130;i++){
    const id=uid()
    g.set(...state(id,'PROBLEM',rock,{climb}))
    g.get(id).corrections.climb=climb
  }
  const p=make(relocate),report=blocked(g,p)
  assert.equal(report.total,130)
  assert.equal(report.rows.length,128)
  assert.deepEqual(report,blocked(new Map([...g].reverse()),p))
  g.get(route).record.visibility='PRIVATE'
  assert.throws(()=>projectTree(g,p,core),e=>!e.treeConstraints&&!e.message.includes(route))
})

async function checkTreeAudit(db){
  const client=await db.connect()
  try{
    await client.query('BEGIN')
    const {g,s}=photoCorrection(),user=uid()
    const hint={description:'private',evidenceIds:[uid()]}
    s.record.climb.locationHint=s.corrections.climb.locationHint=hint
    await client.query('UPDATE climbing.records SET revision=2,state=$2 WHERE id=$1',[route,s])
    await client.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
      VALUES($1,1,'CREATE','service:rockingest','fixture',$2,$3),($1,2,'EDIT',$4,'fixture',$5,$6)`,
      [route,uid(),graph.get(route),user,uid(),s])
    const audit=[]
    for(const sql of [treeSQL,treePhotoSQL])audit.push(...(await client.query(sql,[[route]])).rows)
    const report=blocked(g,make(split()),new Map([[route,audit]]))
    assert.equal(report.rows[0].code,'HUMAN_CORRECTION')
    assert.deepEqual(report.rows[0].keys,['locationHint','processing'])
    assert(!JSON.stringify(report).includes(user)&&!JSON.stringify(report).includes('private'))
  }finally{
    await client.query('ROLLBACK')
    client.release()
  }
}

test('verified media corrections allow copied ancestry only and disclose just changed keys',()=>{
  const {g,s,h,events}=photoCorrection()
  s.corrections.stage=s.record.stage
  s.record.climb.locationHint=s.corrections.climb.locationHint={description:'Preserve',evidenceIds:[uid()]}
  s.record.media=s.corrections.media=[{id:uid(),kind:'PHOTO',assetId:uid(),revision:1,problemIds:[route],
    provider:'ROCKINGEST',sha256:sha('original')}]
  s.suppressedMediaIds=[sha('media')]
  Object.assign(events[1],{snapshot:structuredClone(s),digest:digest(s)})
  const p=make(relocate),{changes,tree}=projectTree(g,p,core,h)
  assert.deepEqual(tree.effects.find(x=>x.id===route).preservedPhotoCorrections,[{revision:2,fields:['processing']}])
  assert(!JSON.stringify(tree).includes('snapshot'))
  const next=structuredClone(s)
  next.record.revision++
  next.record.climb.regionId=next.corrections.climb.regionId=newRegion
  assert.deepEqual(changes.get(route),next)
  assert.throws(()=>projectTree(g,make([move(rock,'BOULDER',ref(other))],dest),core,h),/physical ownership/)
  for(const damage of [
    ({events})=>events.pop(),({events})=>events[1].snapshot.record.name='changed',
    ({events})=>events[0].head++,({events})=>events.push({...events[0],revision:'1'}),
    ({s})=>s.corrections.climb.rockId=other,({s})=>s.confirmations=[{field:'climb'}],
    ({s})=>s.createdByHuman=true,({s})=>s.reviewHold={}
  ]){
    const fixture=photoCorrection()
    damage(fixture)
    assert.throws(()=>projectTree(fixture.g,p,core,fixture.h),/Human|hold|physical ownership/)
  }
})

const reference=sha('independent source key'),alias=treeAlias(sourceId,reference)
const aliasValue={mode:'alias',kind:'AREA',key:reference,alias}
test('source references cannot claim occupied identities or branch into unrelated records',()=>{
  const g=structuredClone(graph)
  const decide=(v=aliasValue)=>make([[area,v]])
  assert.throws(()=>apply(g,decide()),/source-bound/)
  g.get(area).record.sources=[{sourceId,subjectId:area}]
  assert.equal(apply(g,decide()).size,1)
  assert.throws(()=>apply(g,decide({...aliasValue,alias:uid()})),/source-bound/)
  g.set(...state(alias,'REGION',null,{stage:'ARCHIVED'}))
  assert.throws(()=>apply(g,decide()),/source-bound/)
})

async function signedTree(db,store,url){
  const {signedCartography}=await import('./guide-cartography-signed.mjs')
  const {g,s}=photoCorrection()
  const op='service:rockexplorer:guide-photos',mutation=uid()
  const prior=graph.get(route)
  const request={operation:'REVIEW_GUIDE_PLACEMENT_AND_MEDIA',changes:{},manifest:sha('fixture'),after:{[route]:digest(s)}}
  await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
    [op,mutation,digest(request),{},request])
  await db.query('UPDATE climbing.records SET revision=2,state=$2 WHERE id=$1',[route,s])
  await db.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
    VALUES($1,1,'CREATE','service:rockingest','fixture',$2,$3),($1,2,'MEDIA',$4,$5,$6,$7)`,
    [route,uid(),prior,op,'guide-photos:'+digest(request),mutation,s])
  const h=new Map([[route,(await Promise.all([treeSQL,treePhotoSQL].map(sql=>db.query(sql,[[route]])))).flatMap(r=>r.rows)]])
  const p=make(split()),{tree,changes}=projectTree(g,p,core,h)
  p.plan.context.seal=tree.seal
  p.review=digest(p.plan)
  const a=make([[newArea,aliasValue]])
  a.plan.context.revision=2
  sign(new Map([...g,...changes]),a)
  const retire=make([[other,{mode:'archive',kind:'SECTOR',retirement:sha(other)}]])
  retire.plan.sectorId=other
  sign(new Map([...g,...changes]),retire)
  const independent=uid(),disposable=uid(),child=uid()
  const next=(id,mode)=>async()=>{
    const graph=await store.loadGraph(db)
    if(mode==='locate'){
      const owner=await new store.constructor(db).explorer(['PUBLIC'])
      assert.equal(owner.item(id).geometry,null)
      assert(owner.page({parent:region,mode:'TREE'}).items.some(r=>r.id===id))
      assert.equal(owner.snapshot({within:id}).items.find(r=>r.id===id).geometry,null)
    }
    const initial=id===disposable&&mode==='create'?geometry:undefined
    const packet=areaPacket(id,mode,ref(region),initial)
    const histories=new Map([[id,(await db.query(spatialSQL,[[id]])).rows]])
    packet.plan.context.seal=projectTree(graph,packet,core,histories).tree.seal
    packet.review=digest(packet.plan)
    return packet
  }
  const member=async()=>{
    const p=make([create(child,'SECTOR',ref(independent,2))])
    p.plan.sectorId=child
    p.plan.context.revision=0
    return sign(await store.loadGraph(db),p)
  }
  await signedCartography(db,store,url,[p,a,retire,next(independent,'create'),next(independent,'locate'),
    member,next(disposable,'create'),next(disposable,'archive')])
  assert.equal((await db.query('SELECT state FROM climbing.records WHERE id=$1',[other])).rows[0].state.record.stage,'ARCHIVED')
  assert.deepEqual((await db.query('SELECT record_id FROM climbing.aliases WHERE alias=$1',[alias])).rows,[{record_id:newArea}])
  const index=await store.explorer(['PUBLIC'])
  const editor=await store.explorer(['PUBLIC'],'live')
  assert.deepEqual(index.item(child).rootIds,[region,independent,child])
  for(const row of [index.item(independent),editor.item(independent),
      index.exportPage({within:independent}).items.find(s=>s.id===independent)]){
    assert.deepEqual(row.geometry,geometry.point)
    assert.equal(row.extent,null)
    assert.equal(row.view.record.parentId,region)
  }
  assert.equal((await db.query('SELECT state FROM climbing.records WHERE id=$1',[disposable])).rows[0].state.record.stage,'ARCHIVED')
  assert.deepEqual(index.item(route).rootIds,[region,newArea,sectorId])
  assert.equal(index.page({kind:'PROBLEM',within:area}).total,0)
  assert.deepEqual(index.snapshot({kind:'PROBLEM'}).items.find(x=>x.id===route).rootIds,[region,newArea,sectorId])
  assert.deepEqual((await store.record(route,['PUBLIC'])).climb,{...s.record.climb,areaId:newArea})
  assert.deepEqual((await store.record(newArea,['PUBLIC'])).spatial.point,geometry.point)
  console.log('PASS signed tree, protected media, alias, public and offline ancestry')
}

test('explicit retirement needs an empty final branch and never removes its records or links',()=>{
  const retire=(id,kind)=>[id,{mode:'archive',kind,retirement:sha(id)}]
  const p=make([retire(sectorId,'SECTOR')])
  const g=structuredClone(graph)
  assert.throws(()=>projectTree(g,p,core),/Active dependency/)
  g.delete(rock);g.delete(route)
  assert.throws(()=>projectTree(g,p,core),/Active dependency/)
  g.delete(lot)
  const {changes,tree}=projectTree(g,p,core)
  assert.equal(changes.size,1)
  assert.deepEqual(tree.accessScopes[0].after,[])
  assert.equal(changes.get(sectorId).beforeArchiveStage,'SCOUTED')
  assert.deepEqual(changes.get(sectorId).record,{...graph.get(sectorId).record,revision:2,stage:'ARCHIVED'})
  g.get(sectorId).confirmations=[{field:'name'}]
  assert.throws(()=>projectTree(g,p,core),/Confirmed/)
})
