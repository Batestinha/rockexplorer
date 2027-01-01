import {createHash,randomUUID as uid} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '../../dist/climbing/record-state.js'
import {packet,revise,regionalParkingSQL} from './guide-revision.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')
const hash=x=>sha(core.canonicalValue(x))
const importer=sha(read(new URL('./guide-revision.mjs',import.meta.url)))
export async function regionalPackets(db,kind){
  const [regionId,area,neighbor,a,b,other,lot,sourceId,snapshot]=Array.from({length:9},()=>uid())
  const targetId=kind==='AREA'?neighbor:uid(),original=sha('edition'),guide='Fixture'
  const chart=new Map()
  function add(id,kind,parentId){
    const fields={kind,name:'Fixture',stage:'SCOUTED',parentId,visibility:'PUBLIC',generated:false,
      description:'',grade:null,characteristics:[],establishment:[],sources:[],media:[],
      sectorId:null,parkingId:null,sectorIds:[],segmentIds:[],line:null,
      spatial:{precision:'UNKNOWN',point:null,footprint:null,horizontalUncertaintyMetres:null,evidenceIds:[]}}
    if(id===neighbor)fields.sources=[{sourceId,subjectId:id,guide}]
    const s={record:{...fields,id,revision:1},createdByHuman:false,corrections:{},
      contributions:[{key:'rockingest:tree:'+id,revision:1,fields,withdrawn:false,claimIds:[sha('source'),original]}]}
    if(id===lot){
      s.record.sectorIds=[a,b]
      s.record.spatial={...fields.spatial,precision:'APPROXIMATE',point:{type:'Point',coordinates:[10,20]}}
      s.createdByHuman=true
      s.contributions=[]
      const {id:key,visibility,revision,...corrections}=s.record
      s.corrections=corrections
      s.derivations={access:{basisRevision:1,parking:{geometryRevision:1,provenance:{source:'MANUAL'}}}}
    }
    s.record=core.resolveRecordState(s)
    chart.set(id,core.RecordStateSchema.parse(s))
  }
  add(regionId,'REGION',null)
  add(area,'AREA',regionId)
  add(neighbor,'AREA',regionId)
  add(a,'SECTOR',area)
  add(b,'SECTOR',area)
  add(other,'SECTOR',neighbor)
  if(kind==='SECTOR')add(targetId,kind,neighbor)
  add(lot,'PARKING',null)
  for(const [id,s] of chart)await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[id,s.record.revision,s])
  const born=chart.get(lot)
  await db.query("INSERT INTO climbing.backfills(snapshot_id,snapshot_sha256,receipt) VALUES($1,$2,'{}')",[snapshot,original])
  for(const [key,data] of [['parkings:'+lot,{id:lot,location:born.record.spatial.point,provenance:{source:'MANUAL'}}],
    ...[a,b].map(place_id=>['parkingLinks:'+lot+':'+place_id,{place_id,parking_id:lot}])])
    await db.query(`INSERT INTO climbing.imported_records(record_id,origin,legacy_id,legacy_revision,payload_sha256,payload,snapshot_id)
      VALUES($1,'rockdev',$2,'1',$3,$4,$5)`,[lot,key,hash(data),{data},snapshot])
  await db.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
    VALUES($1,$2,$3,'CREATE','migration:climbing-core',$4,$5)`,[lot,born.record.revision,born,snapshot,original])
  // The starting revision can predate the owner, but a later edit with
  // unknown authority must never become part of the migration baseline.
  const client=await db.connect()
  try{
    await client.query('BEGIN')
    const revision=born.record.revision+1
    const edited={...born,record:{...born.record,revision}}
    await client.query('UPDATE climbing.records SET revision=$2,state=$3 WHERE id=$1',[lot,revision,edited])
    await client.query(`INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id)
      VALUES($1,$2,$3,'EDIT',$4,$5,$6)`,[lot,revision,edited,uid(),uid(),uid()])
    assert.equal((await client.query(regionalParkingSQL,[lot,a,targetId])).rows[0].scope.origin,null)
  }finally{await client.query('ROLLBACK');client.release()}
  const build=async()=>{
    const scope=(await db.query(regionalParkingSQL,[lot,a,targetId])).rows[0].scope
    assert(scope.origin&&!scope.aliased&&!scope.inUse)
    const members=[...new Set([a,b,area,neighbor,regionId,targetId])].map(id=>({id,revision:chart.get(id).record.revision}))
    const value={members,seal:hash(scope),sectorRevision:members[0].revision,
      regionalParking:{regionId,targetId,witnessId:neighbor,identity:sha('same'),
        history:{assessment:sha('history'),text:'Earlier observation',original:sha('old'),guide:'Earlier fixture'},
        visiting:{assessment:sha('present'),status:'UNKNOWN',text:'Current assessment '+scope.revision}}}
    const make=v=>{
      const assessment=sha('review'),finding=hash([assessment,v])
      const context={parkingScopes:v.members.slice(1).map(m=>({sectorId:m.id,request:uid(),scope:uid()}))}
      const plan={subject:'placeAccess',job:assessment,comparison:assessment,sectorId:a,context,
        actions:[{recordId:lot,revision:scope.revision,decision:'correct',finding}]}
      return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',operation:'AMEND',
        request:uid(),scope:uid(),original,guide,sourceId,importer,plan,review:hash(plan),
        edits:[{field:'independentAccess',assessment,finding,value:v}]})))
    }
    const p=make(value)
    if(!scope.previous){
      const run=(g=chart,body=p,proof=scope)=>revise(g,body,core,new Map([['accessScope',proof],['arrivalDocuments',[]]]))
      assert.deepEqual(run().get(lot).record,{...born.record,parentId:regionId,revision:scope.revision+1})
      for(const id of [lot,...members.map(x=>x.id)])for(const hold of [{pendingCorrections:{}},{reviewHold:{requestId:uid()}}])
        assert.throws(()=>run(new Map(chart).set(id,{...chart.get(id),...hold})))
      for(const m of members.slice(1))assert.throws(()=>run(chart,make({...value,members:members.filter(i=>i!==m)})))
      for(const invalid of [{inUse:true},{origin:null},{aliased:true}]){
        const bad={...scope,...invalid}
        assert.throws(()=>run(chart,make({...value,seal:hash(bad)}),bad))
      }
      assert.throws(()=>run(chart,{...p,original:sha('unrelated')}))
      assert.throws(()=>run(chart,make({...value,parkingId:lot})))
      assert.throws(()=>run(chart,make({...value,regionalParking:{...value.regionalParking,targetId:other}})))
      assert.throws(()=>run(chart,make({...value,regionalParking:{...value.regionalParking,
        visiting:{...value.regionalParking.visiting,status:'OPEN'}}})))
    }
    return p
  }
  return [build,build]
}

export async function checkRegional(db,store,p,before,after,row){
  const v=p.edits[0].value,{targetId,regionId}=v.regionalParking,id=row.id
  const get=states=>states.find(s=>s.record.id===id)
  const old=get(before),next=get(after)
  assert.deepEqual(next.record,{...old.record,parentId:regionId,revision:old.record.revision+1})
  assert.deepEqual(next.corrections,{...old.corrections,parentId:regionId})
  assert.deepEqual(next.derivations,old.derivations)
  assert.deepEqual(next.regionalParking,row.access.regionalParking)
  assert.equal(hash(next),row.after)
  const prior=(await db.query('SELECT state FROM climbing.changes WHERE record_id=$1 AND revision=$2',[id,old.record.revision])).rows
  assert.deepEqual(prior.map(x=>x.state),[old])
  const audit=(await db.query('SELECT request FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',
    ['service:rockingest',p.request])).rows[0].request
  assert.deepEqual(audit.grant.parkingGrants.map(g=>g.sector),v.members.slice(1).map(m=>m.id))
  const {planComputedApproaches}=await import('../../services/climbing-api/dist/computed-approaches.js')
  const anchor=old.record.sectorIds[0],entry=before.find(s=>s.record.id===anchor)
  const graph=new Map([[id,next],[anchor,{...entry,record:{...entry.record,approachNotStated:true}}]])
  const plan=await planComputedApproaches(graph,new Map([[anchor,{}]]))
  assert.equal(plan.entries[0].outcome,'NO_PARKING')
  for(const audience of [undefined,'live']){
    const index=await new store.constructor(db).explorer(['PUBLIC'],audience)
    assert.deepEqual(index.item(id).details.facilityReferences.map(x=>x.id),[targetId])
    assert(!index.item(targetId).view.access.some(x=>x.id===id))
    assert.equal(index.page({related:targetId}).items.filter(x=>x.id===id).length,1)
    assert.equal(index.page({within:targetId,kind:'PARKING'}).items.filter(x=>x.id===id).length,1)
    const sibling=before.find(s=>s.record.kind==='SECTOR'&&s.record.parentId===v.regionalParking.witnessId&&s.record.id!==targetId)
    assert(sibling&&!index.item(sibling.record.id).details.facilityReferences)
    assert(!index.exportPage({within:sibling.record.id}).items.some(x=>x.id===id))
    for(const sector of old.record.sectorIds)
      assert.equal(index.item(sector).view.access.filter(x=>x.id===id).length,1)
    for(const items of [index.snapshot({within:targetId}).items,index.exportPage({within:targetId}).items]){
      const matches=items.filter(x=>x.id===id)
      assert.equal(matches.length,1)
      assert.deepEqual(matches[0].view.record.spatial,old.record.spatial)
      const ref=items.find(x=>x.id===targetId).details.facilityReferences[0]
      assert.deepEqual(ref.visiting,{status:'UNKNOWN',text:v.regionalParking.visiting.text})
      assert.deepEqual(ref.history,{guide:v.regionalParking.history.guide,text:v.regionalParking.history.text})
    }
  }
  console.log('PASS regional facility',next.regionalParking.kind,'all grants, manual point, links, rollback, persistence, views and export')
}
