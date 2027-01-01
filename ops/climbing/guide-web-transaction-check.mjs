// Disposable, networkless owner + PostGIS fixture only. All three writable
// mounts are empty tmpfs. The test verifier signs only the current synthetic manifest.
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {execFile,execFileSync} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import pg from 'pg'
import * as core from '../dist/climbing/record-state.js'
import {ClimbingExplorerIndex} from '../dist/climbing/explorer.js'
import {webPhotoSQL} from './guide-revision.mjs'
import {webStandalone,webBinding,webHistory} from './guide-roped-check.mjs'
import {sourcePanelFixture,checkSourcePanel} from './guide-web-source.test.mjs'
const {graph}=webStandalone
const mixed=sourcePanelFixture(core)
for(const [id,state] of mixed.graph)graph.set(id,state)
for(const id of webHistory.projected.keys())graph.set(id,webHistory.graph.get(id))
const connectionString='postgresql://postgres@127.0.0.1/gallery_fixture'
const hash=v=>createHash('sha256').update(core.canonicalValue(v)).digest('hex')
const db=new pg.Client({connectionString})
await db.connect()
const {publicKey,privateKey}=generateKeyPairSync('ed25519')
const write=(file,bytes)=>writeFileSync(file,bytes,{flag:'wx'})
const actor='service:rockingest'
const query=async(sql,args)=>(await db.query(sql,args)).rows
const snapshot=async()=>query('SELECT id,revision,state FROM climbing.records ORDER BY id')
let server
try{
  await query('CREATE EXTENSION postgis')
  for(const name of readdirSync('/schema').filter(n=>/^\d+_.*\.sql$/.test(n)).sort())
    await query(readFileSync('/schema/'+name,'utf8'))
  await query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
  await query('BEGIN')
  for(const [key,input] of graph){
    let state=input
    if(!input.contributions){
      const {id,revision,...fields}=input.record
      state=core.newSourceRecord(id,{key:'guide_index:'+id,revision,withdrawn:false,claimIds:[webStandalone.p.plan.job],fields})
    }
    await query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[key,state.record.revision,state])
    await query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,$2,$3,'CREATE',$4,$5,$6)",
      [key,state.record.revision,state,actor,randomUUID(),randomUUID()])
  }
  await query('COMMIT')
  write('/run/secrets/api-database-url',connectionString)
  write('/run/secrets/guide-authority.pub',Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'))
  let exact
  server=createServer((req,res)=>{
    const match=/^\/verify\/([0-9a-f]{64})$/.exec(req.url)
    if(!match){res.writeHead(403);res.end();return}
    const body=Buffer.from(core.canonicalValue({nonce:match[1],grant:exact}))
    res.setHeader('x-topomare-grant-signature',sign(null,body,privateKey).toString('base64'))
    res.end(body)
  })
  await new Promise(resolve=>server.listen('/authority/verify.sock',resolve))
  const run=async(mode,seal='')=>JSON.parse((await promisify(execFile)(process.execPath,['ops/guide-revision.mjs'],
    {timeout:30000,env:{GUIDE_ACTION:mode,GUIDE_REHEARSAL_SHA256:seal}})).stdout)
  for(const {p:packet,projected} of [webStandalone,webBinding,webHistory,mixed]){
    const {plan}=packet
    const grant={contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
      operation:packet.operation,request:packet.request,sector:plan.sectorId,original:packet.original,
      scope:packet.scope,importer:packet.importer,actions:plan.actions.length}
    const before=await snapshot()
    if((packet===webHistory.p||packet===mixed.p)&&process.env.CHECK_RESIDENT_PROJECTOR){
      const {rows}=JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{
        input:core.canonicalValue([[packet],before.map(r=>r.state),false,[],{}])}))
      assert.equal(rows.length,projected.size)
      for(const row of rows){
        assert.equal(row.after,hash(projected.get(row.id)))
        assert.deepEqual(row.webGallery.photo,projected.get(row.id).record.media.find(m=>m.assetId===packet.edits[0].value.asset.assetId))
        assert.deepEqual(row.webGallery.members,packet.edits[0].value.members)
      }
    }
    if(packet===webBinding.p){
      const {recordId}=webStandalone.p.plan.actions[0]
      const proof=await query(webPhotoSQL,[[recordId],[webStandalone.p.request]])
      assert.equal(proof.length,1)
      assert.deepEqual(await query(webPhotoSQL,[[recordId],[randomUUID()]]),[])
      if(process.env.CHECK_RESIDENT_PROJECTOR){
        const project=history=>JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{
          input:core.canonicalValue([[packet],before.map(r=>r.state),false,[],history]),stdio:['pipe','pipe','pipe']}))
        assert.throws(()=>project({}))
        const {rows}=project({[recordId]:proof[0]})
        assert.equal(rows.length,plan.actions.length)
        for(const row of rows){
          assert.equal(row.after,hash(projected.get(row.id)))
          assert.equal(row.webGallery.photo.id,'guide-plate:'+row.webGallery.asset.sha256)
          assert.deepEqual(row.webGallery.photo.problemIds,row.webGallery.members.map(m=>m.id))
        }
        console.log('PASS isolated resident projector and signed history parity')
      }
    }
    writeFileSync('/review/revision.json',core.canonicalValue(packet))
    exact={...grant,manifest:hash(packet),expires:Math.floor(Date.now()/1000)+180}
    const preview=await run('rehearse-machine')
    assert.deepEqual(await snapshot(),before)
    await assert.rejects(run('publish-machine','0'.repeat(64)))
    assert.deepEqual(await snapshot(),before)
    assert.equal((await query('SELECT 1 FROM climbing.review_receipts')).length,0)
    assert.equal((await run('publish-machine',preview.after)).after,preview.after)
    const result=await run('lookup')
    assert.deepEqual(result.actions,plan.actions)
    const after=await snapshot()
    for(const record of after){
      const old=before.find(x=>x.id===record.id)
      if(!projected.has(record.id))assert.deepEqual(record,old)
      else{
        assert.equal(Number(record.revision),Number(old.revision)+1)
        assert.equal(hash(record.state),hash(projected.get(record.id)))
        const history=await query('SELECT state FROM climbing.changes WHERE record_id=$1 ORDER BY revision',[record.id])
        assert.deepEqual(history.slice(-2).map(x=>x.state),[old.state,record.state])
      }
    }
    assert.equal((await query('SELECT 1 FROM climbing.changes WHERE mutation_id=$1',[packet.request])).length,plan.actions.length)
  }
  assert.equal((await query('SELECT 1 FROM climbing.changes WHERE record_id=$1',[webStandalone.p.plan.actions[0].recordId])).length,3)
  const entries=(await snapshot()).map(({state})=>({...state,updatedAt:'2026-01-01T00:00:00Z'}))
  const index=new ClimbingExplorerIndex(entries,new Map(),'1')
  const sector=webHistory.p.plan.sectorId
  const active=index.page({kind:'ROUTE',mode:'FLAT',sort:'QUALITY'}).items
  assert.equal(active.length,4)
  checkSourcePanel(index,mixed.p)
  console.log('PASS mixed-source signed panel, preserved drawings, source witnesses and saved membership')
  assert.equal(index.item(sector).view.counts.routes,2)
  const historical=[...webHistory.projected.keys()]
  for(const uid of historical){
    const item=index.item(uid)
    assert.equal(item.details.routeHistory.status,webHistory.graph.get(uid).routeHistory.status)
    assert.deepEqual(item.view.access,[])
    assert.deepEqual(item.view.media[0].problemIds,historical)
    assert.equal(item.media[0].attribution,webHistory.projected.get(uid).record.media[0].attribution)
    assert(!active.some(r=>r.id===uid))
    assert.equal(index.page({mode:'FLAT',q:item.name}).items.some(r=>r.id===uid),false)
    assert(index.item(sector).details.historicalRoutes.some(r=>r.id===uid))
    assert(index.snapshot({within:sector}).items.some(r=>r.id===uid))
  }
  console.log('PASS historical plate projector, sealed two-member commit, history and independent lookup')
  console.log('PASS post-commit detail, scoped media, offline retention, search and active counts')
  console.log('PASS signed standalone and linked gallery rehearsals, bad seal rollback, three atomic revisions, immutable history and lookup')
}finally{server?.close();await db.end()}
