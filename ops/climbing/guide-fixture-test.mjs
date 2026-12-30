import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '../../dist/climbing/record-state.js'
import {fixtureSQL,packet,revise} from './guide-revision.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')
const digest=x=>sha(core.canonicalValue(x))

// Only called from the disposable owner database. Seed an archived sector
// with a migrated fixture and a genuine sibling outside the signed selection.
export async function fixtureTest(db,store,url,region,area){
  assert(url.hostname==='127.0.0.1'&&/^\/cartography_[a-f0-9]{32}$/.test(url.pathname))
  const [sectorId,rock,child,sibling,snapshot,creator]=Array.from({length:6},()=>uid())
  const name='Synthetic '+rock,seal=sha(snapshot),ids=[rock,child]
  function state(id,kind,parentId,more={}){
    const value=core.newHumanRecord({id,kind,parentId,revision:1,stage:'DEVELOPMENT_STARTED',visibility:'PUBLIC',name,
      description:'',generated:false,spatial:{precision:'UNKNOWN',point:null,footprint:null,horizontalUncertaintyMetres:null,evidenceIds:[]},
      sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...more})
    return core.RecordStateSchema.parse(value)
  }
  const climb={schemaVersion:1,sectorId,areaId:area,regionId:region,ownership:'ROCK',rockId:rock,routeId:null,omissions:[],drawings:[]}
  const states=[state(sectorId,'SECTOR',area,{stage:'ARCHIVED'}),state(rock,'BOULDER',sectorId),
    state(child,'PROBLEM',rock,{climb}),state(sibling,'BOULDER',sectorId)]
  await db.query("INSERT INTO climbing.backfills(snapshot_id,snapshot_sha256,receipt) VALUES($1,$2,'{}')",[snapshot,seal])
  const client=await db.connect()
  try{
  await client.query('BEGIN')
  for(const s of states){
    const id=s.record.id
    s.record.revision=2
    await client.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,2,$2)',[id,s])
    const original=structuredClone(s)
    original.record.visibility='PRIVATE'
    original.record.revision=1
    await client.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CREATE','migration:climbing-core',$3,$4)",[id,original,snapshot,seal])
    await client.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,2,$2,'EDIT','service:rockexplorer:public-records',$3,$4)",[id,s,uid(),seal])
    const raw={id,created_at:'2025-01-02T03:04:05Z',created_by:creator}
    const payload=id===child?{type:'topoLines',data:{...raw,state:'ACTIVE',metadata_revision:1,lifecycle_revision:1,archived_by_topo:false}}:
       {type:'boulders',data:{...raw,parent_place_id:sectorId,source_kind:'DIRECT',creation_origin:'DIRECT',last_human_editor_id:creator,last_human_edit_at:raw.created_at}}
    if(ids.includes(id))await client.query("INSERT INTO climbing.imported_records VALUES($1,'rockdev',$1,'1',$2,$3,$4)",[id,digest(payload),payload,snapshot])
  }
  await client.query('COMMIT')
  }finally{await client.query('ROLLBACK');client.release()}
  const history=async keys=>(await db.query(fixtureSQL,[keys])).rows
  assert.equal((await history([rock]))[0].closed,false)
  const rows=await history(ids)
  assert(rows.length===2&&rows.every(r=>r.ok&&r.pristine&&r.closed&&r.unvoted))
  const targets=rows.map(({creator,born,ok,pristine,closed,unvoted,snapshot,...t})=>({...t,sectorRevision:2}))
  const guide='rockingest.fixture-retirement.v1'
  const original=digest({contract:guide,snapshot,sectorId,targets})
  const edits=targets.map(value=>({field:'archiveFixture',assessment:sha(value.id),value,finding:digest([sha(value.id),value])}))
  const actions=edits.map(e=>({recordId:e.value.id,revision:2,decision:'correct',finding:e.finding}))
  const plan={subject:'fixtureRetirement',sectorId,job:sha('job'),comparison:sha('comparison'),actions}
  const p=packet(Buffer.from(JSON.stringify({contract:'rockingest.guide-revision.v1',request:uid(),scope:uid(),operation:'AMEND',
    plan,guide,original,sourceId:snapshot,importer:sha(read(new URL('./guide-revision.mjs',import.meta.url))),edits,review:digest(plan)})))
  const graph=new Map(states.map(s=>[s.record.id,s])),proof=new Map(targets.map(t=>[t.id,t]))
  for(const field of ['confirmations','pendingCorrections','reviewHold','pendingCompletion','pendingUpdate']){
    const bad=structuredClone(graph)
    bad.get(rock)[field]={}
    assert.throws(()=>revise(bad,p,core,proof),/Protected/)
  }
  assert.throws(()=>revise(graph,p,core,new Map()),/Missing fixture/)
  const drift=structuredClone(graph)
  drift.get(rock).record.revision++
  assert.throws(()=>revise(drift,p,core,proof),/stale/)
  const index=await store.explorer(['PUBLIC'],'live')
  for(const id of ids)assert(!index.item(id))
  assert(!index.page({q:name}).items.some(r=>ids.includes(r.id)))
  assert(!index.snapshot({kind:'BOULDER'}).items.some(r=>ids.includes(r.id)))
  return p
}
