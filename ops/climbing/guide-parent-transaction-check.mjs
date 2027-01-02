// Disposable, networkless owner + PostGIS fixture only. All three writable
// mounts are empty tmpfs. The test verifier signs one synthetic manifest.
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import pg from 'pg'
import * as core from '../dist/climbing/record-state.js'
const access=process.argv[2]==='access'
const plate=process.argv[2]==='plate'
const doc=process.argv[2]==='documentary'
const panel=process.argv[2]==='panel'
const ancestry=process.argv[2]==='ancestry'
const variant=process.argv[2]==='variant'
const {graph,id,p,grant,created,seed,changes}=plate?await import('./guide-climb-plate-check.mjs'):variant?await import('./guide-variant-check.mjs'):panel?await import('./guide-panel-check.mjs'):doc?await import('./guide-documentary-check.mjs'):access
  ? await import('./guide-access-check.mjs')
  : await import('./guide-parent-check.mjs')
const connectionString='postgresql://postgres@127.0.0.1/review_fixture'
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
  await query('CREATE EXTENSION IF NOT EXISTS postgis')
  for(const name of readdirSync('/schema').filter(n=>/^\d+_.*\.sql$/.test(n)).sort())
    await query(readFileSync('/schema/'+name,'utf8'))
  await query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
  // A holder references the sibling whose parent is that holder. Commit the fixture as one graph.
  if(panel)await query('BEGIN')
  if(ancestry){
    const child=[...graph.values()].find(s=>s.record.kind==='PROBLEM')
    graph.set(child.record.id,core.newSourceRecord(child.record.id,child.contributions[0]))
    const area=graph.get(p.plan.context.area.id),target=randomUUID()
    graph.set(target,core.newSourceRecord(target,{...area.contributions[0],key:'guide_index:'+target,
      fields:{...area.contributions[0].fields,name:'Other area'}}))
  }
  for(const [key,state] of graph){
    await query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[key,state.record.revision,state])
    if(doc&&key===id){await seed(query,actor);continue}
    await query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,$2,$3,'CREATE',$4,$5,$6)",
      [key,state.record.revision,state,actor,randomUUID(),randomUUID()])
  }
  if(panel)await query('COMMIT')
  const before=await snapshot()
  const packet=p
  write('/review/revision.json',core.canonicalValue(packet))
  write('/run/secrets/api-database-url',connectionString)
  write('/run/secrets/guide-authority.pub',Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'))
  const exact={...grant,manifest:hash(packet),expires:Math.floor(Date.now()/1000)+180}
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
  const preview=await run('rehearse-machine')
  assert.deepEqual(await snapshot(),before)
  await assert.rejects(run('publish-machine','0'.repeat(64)))
  assert.deepEqual(await snapshot(),before)
  assert.equal((await query('SELECT 1 FROM climbing.review_receipts')).length,0)
  if(panel){
    assert.equal((await query('SELECT 1 FROM climbing.changes WHERE mutation_id=$1',[p.request])).length,0)
    assert.equal((await query('SELECT 1 FROM climbing.mutations WHERE mutation_id=$1',[p.request])).length,0)
  }
  assert.equal((await run('publish-machine',preview.after)).after,preview.after)
  const result=await run('lookup')
  assert.deepEqual(result.actions,p.plan.actions)
  const after=await snapshot()
  if(panel){
    assert.deepEqual(after,before.map(row=>changes.has(row.id)?
      {id:row.id,state:changes.get(row.id),revision:String(BigInt(row.revision)+1n)}:row))
    const events=await query('SELECT record_id,state FROM climbing.changes WHERE mutation_id=$1 ORDER BY record_id',[p.request])
    assert.deepEqual(events,after.filter(row=>changes.has(row.id)).map(row=>({record_id:row.id,state:row.state})))
    assert.equal((await query('SELECT 1 FROM climbing.mutations WHERE mutation_id=$1',[p.request])).length,1)
    console.log('PASS exact holder and child history, unchanged sibling and presentation')
  }else assert.deepEqual(after.filter(x=>x.id!==id),before.filter(x=>x.id!==id))
  const actual=after.find(x=>x.id===id).state
  assert.deepEqual(actual,created)
  if(plate){
    const {ClimbingStore}=await import('../services/climbing-api/dist/store.js')
    const pool=new pg.Pool({connectionString,max:2})
    try{
      const index=await new ClimbingStore(pool).explorer(['PUBLIC'])
      const item=index.item(id)
      assert.deepEqual(item.view.media,created.record.media)
      assert.deepEqual(item.media.map(m=>m.sha256),created.record.media.map(m=>m.sha256))
      assert.deepEqual(item.view.record.climb,graph.get(id).record.climb)
      assert.deepEqual(index.item(item.parentId).media,[])
      console.log('PASS exact direct owner projection and unchanged sector')
    }finally{await pool.end()}
  }
  if(doc){
    const {ClimbingStore}=await import('../services/climbing-api/dist/store.js')
    const pool=new pg.Pool({connectionString,max:2})
    try{
      const owner=new ClimbingStore(pool)
      const index=await owner.explorer(['PUBLIC'])
      const item=index.item(id)
      assert.deepEqual(item.view.media.find(m=>m.id===created.documentaryPhotos[0].id),created.documentaryPhotos[0])
      assert.deepEqual(item.details.documentaryPhotos[0].documentaryPhoto,created.documentaryPhotos[0].documentaryPhoto)
      assert.deepEqual(item.view.record.media,actual.record.media)
      assert.deepEqual(index.item(item.parentId).media,[])
      if(process.argv[3]==='compat'){
        const legacy=await import('./compat/dist/climbing/explorer.js')
        legacy.ClimbingExplorerItemSchema.parse(item)
        legacy.ClimbingExplorerSnapshotSchema.parse(index.snapshot({}))
        legacy.ClimbingExplorerExportPageSchema.parse(index.exportPage({}))
        console.log('PASS pinned API detail, snapshot and export')
      }
    }finally{await pool.end()}
  }
  assert.equal((await query('SELECT 1 FROM climbing.changes WHERE record_id=$1',[id])).length,doc?3:access||panel||plate||variant?2:1)
  assert.equal((await query('SELECT 1 FROM climbing.aliases')).length,0)
  console.log('PASS locked',p.plan.subject,'rehearsal, late rollback, isolated signed commit, untouched dependencies, no aliases and receipt')
  if(ancestry){
    const {checkAncestry}=await import('./guide-parent-ancestry-check.mjs')
    await checkAncestry(query,p,async packet=>{
      const before=await snapshot()
      writeFileSync('/review/revision.json',core.canonicalValue(packet))
      Object.assign(exact,{request:packet.request,scope:packet.scope,manifest:hash(packet),id:randomUUID()})
      const preview=await run('rehearse-machine')
      assert.deepEqual(await snapshot(),before)
      await assert.rejects(run('publish-machine','0'.repeat(64)))
      assert.deepEqual(await snapshot(),before)
      await run('publish-machine',preview.after)
      assert.deepEqual((await run('lookup')).actions,packet.plan.actions)
    })
  }
}finally{server?.close();await db.end()}
