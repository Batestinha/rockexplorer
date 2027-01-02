// Run after building the core and climbing API. Requires PostgreSQL and PostGIS.
// Never use the host's configured database, secrets or listening ports.
import assert from 'node:assert/strict'
import {photos,pairedOriginal} from '../../../packages/rock-explorer/src/album.ts'
import {randomUUID} from 'node:crypto'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import pg from 'pg'
import {authorizeFrames,persistFrames} from './trace-store.mjs'
import {ClimbingStore} from '../../../services/climbing-api/dist/store.js'
import {newSourceRecord,resolveRecordState} from '../../../dist/climbing/record-state.js'
import {emptySourceFields} from '../../../services/climbing-api/dist/source-record.js'
import {canonicalHash as hash} from '../../../services/climbing-api/dist/canonical-hash.js'

const repo=fileURLToPath(new URL('../../../',import.meta.url))
const host=mkdtempSync('/tmp/trace-owner-')
console.log('Private test cluster',host)
const config={host,port:5432,database:'postgres'}
const pool=new pg.Pool(config)
const data=host+'/db'
const program=readFileSync(new URL('./owner.mjs',import.meta.url),'utf8')
  .replace("connectionString:read('/run/secrets/api-database-url','utf8').trim()", '...'+JSON.stringify(config))
  .replace("'./trace-store.mjs'","'./climbing/tracing/trace-store.mjs'")
function run(action,input,fail){
  const child=spawnSync(process.execPath,['--input-type=module','-e',program],
    {cwd:repo+'ops',input:JSON.stringify({action,...input}),encoding:'utf8',timeout:15000})
  if(child.error)throw child.error
  if(fail){
    assert.equal(child.status,1,action)
    assert.match(child.stderr,fail)
  }else{
    assert.equal(child.status,0,action+' '+child.stderr.slice(0,1200))
    return JSON.parse(child.stdout)
  }
}
async function record(id,kind,parentId,patch={}){
  const fields={...emptySourceFields(kind,id),parentId,...patch}
  const state=newSourceRecord(id,{key:'fixture:'+id,revision:1,withdrawn:false,fields,claimIds:[]})
  await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[id,state.record.revision,state])
}
const photo=id=>({id,assetId:id,revision:1,kind:'PHOTO',status:'READY',provider:'ROCKDEV',
  sha256:hash(id),byteSize:123,mimeType:'image/jpeg',problemIds:['p']})
async function gallery(){
  const member=photo('member'),hidden=photo('suppressed'),personal=photo('personal')
  const state=(await pool.query("SELECT state FROM climbing.records WHERE id='rockp'")).rows[0].state
  state.providerMedia=[{provider:'ROCKDEV',placeId:'rockp',revision:'2',
    assetIds:[member.id,hidden.id,personal.id],media:[member,hidden,personal]}]
  state.suppressedMediaIds=[hidden.id]
  // A stale saved correction can differ from the current provider bytes.
  state.corrections.media=[{...member,sha256:hash('old'),visibility:'MEMBERS'},{...personal,visibility:'PRIVATE'}]
  state.record=resolveRecordState(state)
  await pool.query("UPDATE climbing.records SET revision=$1,state=$2 WHERE id='rockp'",[state.record.revision,state])
}
async function fixture(id){
  const parent='rock'+id,original=hash(id),clean=hash(parent),asset='asset'+id,origin='guide-photo:'+original
  const label='12',revision=1
  await record(parent,'BOULDER','sector')
  await record(id,'PROBLEM',parent,{grade:{system:'Font',value:'6A'},printedLabel:label,
    climb:{schemaVersion:1,ownership:'ROCK',rockId:parent,sectorId:'sector',areaId:'area',regionId:'region',routeId:null,omissions:[],drawings:[]},
    media:[{kind:'PHOTO',status:'READY',provider:'CATALOG',id:origin,sha256:original,assetId:asset,revision,byteSize:123,mimeType:'image/jpeg',problemIds:[id]}]})
  if(id==='p')await gallery()
  const source={photo:original,parent,origin,asset,climbs:[{id,name:id,label,revision,kind:'PROBLEM'}]}
  const trace={contract:'rockexplorer.trace.v2',original,clean,version:randomUUID(),origin,asset,parent,
    lines:[{climbId:id,label,revision,points:[{x:.1,y:.3},{x:.2,y:.1}],placement:{x:.5,y:.6,point:1}}],
    size:[1024,768],render:hash(asset)}
  const receipt={contract:'rocksuite.photo-asset.receipt.v1',mimeType:'image/jpeg',sha256:clean,
    assetId:'background'+id,width:1024,height:768,byteSize:123}
  const edition={trace,receipt:{...receipt,receiptSha256:hash(receipt)},inspection:{decision:'approve',original,clean,render:trace.render}}
  const packet={source,edition}
  return {...packet,expected:run('preview',packet).seal}
}
const rows=async sql=>(await pool.query(sql)).rows
const snapshot=()=>rows('SELECT id,revision,state,updated_at FROM climbing.records ORDER BY id')
let started=false
try{
  assert.ok(!program.includes('/run/secrets')&&program.includes(JSON.stringify(config)))
  execFileSync('initdb',['-D',data,'--auth-local=peer','--auth-host=reject','--locale=C','-E','UTF8'],{stdio:['ignore','ignore','inherit']})
  execFileSync('pg_ctl',['-D',data,'-o',"-h '' -p 5432 -k "+host+" -c shared_buffers=24MB -c max_connections=12",'-l',host+'/server.log','-w','start'])
  started=true
  await pool.query('CREATE EXTENSION postgis')
  const migrations=repo+'db/climbing/'
  for(const name of readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort())
    await pool.query(readFileSync(migrations+name,'utf8'))
  await pool.query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
  await record('region','REGION',null)
  await record('area','AREA','region')
  await record('sector','SECTOR','area')
  const a=await fixture('p'),b=await fixture('q'),batch=[a,b]
  const before=await snapshot()
  for(const name of ['member','personal','suppressed','old']){
    const collision=structuredClone(a)
    collision.edition.trace.clean=hash(name)
    run('preview',collision,/protected frame/)
    collision.source.photo=hash(name)
    run('current',{source:collision.source},/protected source/)
  }
  run('current',{source:{...a.source,asset:'suppressed'}},/protected source/)
  assert.deepEqual(run('current',a).comparisons,[])
  // One public snapshot can coexist with a private pending contribution.
  // Readiness and actual preflight must agree, even on overlapping batches.
  const rock=before.find(r=>r.id==='rockp').state
  const inspect=(...sources)=>run('readiness',{batch:sources.map(source=>({source}))})
  const change=async state=>pool.query("UPDATE climbing.records SET state=$1 WHERE id='rockp'",[state])
  const pending={...rock,pendingUpdate:{requestId:randomUUID(),contribution:rock.contributions[0]}}
  await change(pending)
  const held=await snapshot()
  const refusal={key:hash(a.source),blocker:{subject:'holder',id:'rockp',revision:rock.record.revision,code:'pendingUpdate'}}
  assert.deepEqual(inspect(a.source,b.source,a.source),[refusal,{key:hash(b.source),blocker:null},refusal])
  run('current',a,/inactive formation/)
  assert.deepEqual(await snapshot(),held)
  for(const [patch,code] of [[{reviewHold:{requestId:randomUUID()}},'reviewHold'],
                            [{createdByHuman:true},'humanCreated'],
                            [{pendingCompletion:{requestId:randomUUID()}},'pendingCompletion'],
                            [{record:{...rock.record,stage:'ARCHIVED'}},'archived']]){
    await change({...rock,...patch})
    assert.equal(inspect(a.source)[0].blocker.code,code)
    run('current',a,/inactive formation|protected holder/)
  }
  await change(rock)
  const old=structuredClone(a.source)
  old.climbs[0].revision++
  const swapped={...a.source,asset:'unbound'}
  const other={...a.source,climbs:[{...a.source.climbs[0],parent:'missing'}]}
  assert.deepEqual(inspect(a.source,old,swapped,other).map(r=>r.blocker?.code??null),
    [null,'climbBinding','photoBinding','missing'])
  run('readiness',{batch:Array(9).fill(a)},/AssertionError/)
  run('apply',{batch:[a,a]},/overlapping/)
  console.log('Passed overlapping read-only holds, stale bindings and changed prerequisites')
  run('rehearse',{batch})
  run('apply',{batch:[a,{...b,expected:a.expected}]},/AssertionError/)
  assert.deepEqual(await snapshot(),before)
  assert.deepEqual(await rows('SELECT * FROM climbing.changes'),[])
  assert.deepEqual(await rows('SELECT * FROM climbing.mutations'),[])
  const stale=structuredClone(a)
  stale.source.climbs[0].revision++
  run('apply',stale,/stale climb binding/)
  run('apply',{batch})
  const verified=run('verify',{batch})
  for(const [i,packet] of batch.entries()){
    const receipt=run('lookup',packet)
    assert.equal(receipt.committed,true)
    assert.equal(receipt.seal,packet.expected)
    const full=run('view',packet)
    assert.deepEqual(verified[i].pages,full.pages.map(({id,revision})=>({id,revision})))
  }
  run('apply',a,/unexpected replay/)
  const forged=structuredClone(a)
  forged.edition.inspection.decision='reject'
  run('verify',forged,/AssertionError/)
  assert.deepEqual(await rows('SELECT record_id,operation FROM climbing.changes ORDER BY record_id'),
    ['rockp','rockq'].map(record_id=>({record_id,operation:'MEDIA'})))
  const others=all=>all.filter(r=>!['rockp','rockq'].includes(r.id))
  assert.deepEqual(others(await snapshot()),others(before))
  const raw=before.find(r=>r.id==='rockp').state
  const state=(await snapshot()).find(r=>r.id==='rockp').state
  const strip=structuredClone(state)
  strip.record.revision=raw.record.revision
  const frame='guide-frame:'+a.edition.trace.clean
  strip.record.media=strip.record.media.filter(m=>m.id!==frame)
  strip.corrections.media=strip.corrections.media.filter(m=>m.id!==frame)
  strip.record.presentation.mediaOrder=strip.record.presentation.mediaOrder.filter(id=>id!==frame)
  assert.deepEqual(strip,raw)
  const store=new ClimbingStore(pool)
  for(const audience of [['PUBLIC'],['PUBLIC','MEMBERS'],['PUBLIC','MEMBERS','PRIVATE']]){
    const index=await store.explorer(audience)
    const page=index.item('rockp')
    assert.ok(page.details.ownerTraces.some(t=>t.version===a.edition.trace.version))
    const ids=page.media.map(m=>m.id)
    assert.ok(ids.includes(frame))
    assert.equal(ids.includes('member'),audience.includes('MEMBERS'))
    assert.equal(ids.includes('personal'),audience.includes('PRIVATE'))
    assert.ok(!ids.includes('suppressed'))
    assert.equal(!!index.media(hash('member')),audience.includes('MEMBERS'))
    assert.equal(!!index.media(hash('personal')),audience.includes('PRIVATE'))
    assert.ok(!index.media(hash('suppressed')))
  }
  console.log('Passed protected identity and hash checks, raw preservation and public/member/private projection')
  const author={id:'service:rockexplorer:guide-trace',scope:['PUBLIC']}
  for(const tamper of [s=>s.record.media.find(m=>m.id==='member').visibility='PUBLIC',
                       s=>s.corrections.media.splice(0,1),s=>s.suppressedMediaIds=[],
                       s=>s.record.name='different',s=>s.providerMedia=[]]){
    const modified=structuredClone(state)
    tamper(modified)
    await assert.rejects(authorizeFrames(pool,store,author,[{raw,state:modified}],a.edition.trace),
      {code:'ERR_ASSERTION'})
  }
  await assert.rejects(store.authorizeWrite(pool,author,[state.record]),/Record unavailable/)
  const writer={id:'fixture',decisionId:'fixture'}
  await assert.rejects(persistFrames(pool,writer,randomUUID(),[{raw,state}]),/stale holder/)
  // The incomplete original stays visible on the second climb. A later
  // revision can add that line without re-publishing the source.
  const shared=await fixture('one')
  const ids=['one','two'],{source,edition}=shared
  const {trace}=edition
  const row=(await rows("SELECT state FROM climbing.records WHERE id='one'"))[0].state.record
  row.media[0].problemIds=ids
  await record('two','PROBLEM',source.parent,{grade:row.grade,printedLabel:'13',climb:row.climb,media:row.media})
  await pool.query("UPDATE climbing.records SET state=jsonb_set(state,'{record,media}',$1) WHERE id='one'",[JSON.stringify(row.media)])
  source.climbs.push({...source.climbs[0],id:'two',name:'two',label:'13'})
  const claims=source.climbs.map(({id,revision,label})=>({id,revision,label,parent:source.parent,members:ids}))
  trace.coverage={contract:'rockexplorer.coverage.v1',claims,missing:['two']}
  Object.assign(trace.lines[0],{parent:source.parent,members:ids})
  Object.assign(edition.inspection,{coverage:trace.coverage,cleanSubset:true,next:'side view'})
  const issue=()=>{
    shared.expected=run('preview',shared).seal
    run('rehearse',shared)
    run('apply',shared)
    run('verify',shared)
    return run('view',shared).pages
  }
  const first=issue()
  assert.ok(first.find(i=>i.id==='one').details.ownerTraces[0].incremental)
  assert.ok(!first.find(i=>i.id==='two').details.ownerTraces)
  assert.deepEqual(first.find(i=>i.id==='one').view.record.media[0].problemIds,ids)
  for(const item of first){
    const slides=photos(item)
    assert.equal(slides.length,1)
    if(item.id==='two'){
      assert.equal(slides[0].kind,'PHOTO')
      assert.equal(slides[0].sha256,source.photo)
    }else{
      assert.equal(slides[0].kind,'TOPO')
      assert.equal(pairedOriginal(slides[0]).sha256,source.photo)
      assert.deepEqual(slides[0].layer.map(l=>l.climbId),['one'])
      assert.deepEqual(photos(item,new Set([trace.clean])).map(m=>m.sha256),[source.photo])
    }
  }
  // A committed incremental edition with two source claims but only one
  // approved line. Model the immutable owner journal left by the signer.
  await pool.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
    SELECT id,revision,'CREATE','fixture','fixture',$1,state FROM climbing.records WHERE id=ANY($2)`,[randomUUID(),ids])
  const amend=async(db,targets,{actor='service:rockingest',modify,invalid}={})=>{
    const request=randomUUID(),actions=[],edits=[],decision=randomUUID()
    for(const id of targets){
      const {state}= (await db.query('SELECT state FROM climbing.records WHERE id=$1',[id])).rows[0]
      const revision=state.record.revision,value=id+' text '+revision,finding=hash(value)
      actions.push({recordId:id,revision,finding,decision:'correct'})
      edits.push({field:'description',value,finding})
      state.record.description=state.corrections.description=value
      state.record.revision++
      modify?.(state)
      await db.query('UPDATE climbing.records SET revision=revision+1,state=$2 WHERE id=$1',[id,state])
      await db.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,$2,'EDIT',$3,$4,$5,$6)`,[id,revision+1,actor,decision,request,state])
    }
    const p={contract:'rockingest.guide-revision.v1',operation:'AMEND',request,scope:randomUUID(),
      original:hash('guide'),plan:{subject:'climbing',sectorId:'sector',actions},edits,importer:hash('importer')}
    const manifest=hash(p)
    const grant={contract:'platform.guide-revision.v1',id:decision,request,scope:p.scope,original:p.original,kind:'SERVICE',
      sector:p.plan.sectorId,importer:p.importer,actions:actions.length,destination:'rockdb',operation:'AMEND',manifest}
    const response={id:request,actions,payloadSha256:manifest,complete:true}
    invalid?.(p,grant)
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,request,manifest,response,{grant,p}])
  }
  const client=await pool.connect()
  const visible=async()=>{
    const index=await store.explorerSnapshot(client,['PUBLIC'],false,'fixture')
    return index.item('one').details.ownerTraces?.[0]?.version
  }
  try{
    await client.query('BEGIN')
    // A legacy complete publication has lines but no coverage section.
    await client.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
      SELECT id,revision,'CREATE','fixture','fixture',$1,state FROM climbing.records WHERE id='q'`,[randomUUID()])
    await amend(client,['q'])
    const complete=await store.explorerSnapshot(client,['PUBLIC'],false,'complete')
    assert.equal(complete.item('q').details.ownerTraces[0].version,b.edition.trace.version)
    await amend(client,ids)
    assert.equal(await visible(),trace.version)
    await client.query('ROLLBACK')
    assert.equal((await rows("SELECT revision FROM climbing.records WHERE id='one'"))[0].revision,'1')
    await client.query('BEGIN')
    await amend(client,ids)
    await client.query('COMMIT')
    await client.query('BEGIN')
    await amend(client,['one'])
    assert.equal(await visible(),trace.version)
    await client.query('ROLLBACK')
    for(const fault of [{actor:randomUUID()},{invalid:p=>p.scope=randomUUID()},{invalid:p=>p.guide='tampered'},
      {invalid:(_,g)=>g.id=randomUUID()},{modify:s=>s.reviewHold={requestId:randomUUID()}},
      {modify:s=>s.record.media[0].problemIds.reverse()},{modify:s=>s.record.name='changed'}]){
      await client.query('BEGIN')
      await amend(client,['two'],fault)
      assert.equal(await visible(),undefined)
      if(fault.modify){
        await amend(client,['two'],{modify:s=>{
          delete s.reviewHold
          s.record.media[0].problemIds=ids
          s.record.name='two'
        }})
        assert.equal(await visible(),undefined,'intermediate drift must not disappear')
      }
      await client.query('ROLLBACK')
    }
    await client.query('BEGIN')
    await client.query("UPDATE climbing.records SET revision=3,state=jsonb_set(state,'{record,revision}','3') WHERE id='one'")
    await amend(client,['one'])
    assert.equal(await visible(),undefined,'missing journal step')
    await client.query('ROLLBACK')
    await client.query('BEGIN')
    await client.query("UPDATE climbing.records SET state=jsonb_set(state,'{reviewHold}',$1) WHERE id=$2",
      [{requestId:randomUUID()},source.parent])
    assert.equal(await visible(),undefined)
    await client.query('ROLLBACK')
  }finally{client.release()}
  const immutable=await snapshot()
  const verifiedAgain=run('verify',shared)
  assert.deepEqual(verifiedAgain.pages.filter(p=>ids.includes(p.id)),[
    {id:'one',revision:2,approvedRevision:1,reviewedLine:true},
    {id:'two',revision:2,approvedRevision:1,reviewedLine:false}])
  const rebound=run('view',shared).pages
  for(const item of rebound){
    const old=first.find(i=>i.id===item.id)
    assert.deepEqual(item.details.ownerTraces,old.details.ownerTraces)
    assert.deepEqual(photos(JSON.parse(JSON.stringify(item))).map(m=>[m.kind,m.background?.sha256,m.revisionId]),
      photos(old).map(m=>[m.kind,m.background?.sha256,m.revisionId]))
  }
  assert.deepEqual(await snapshot(),immutable)
  run('preview',shared,/stale climb binding/)
  for(const claim of [...claims,...source.climbs,...trace.lines])claim.revision=2
  const drop=structuredClone(shared)
  drop.edition.trace.version=randomUUID()
  Object.assign(drop.edition.trace.lines[0],{climbId:'two',label:'13'})
  drop.edition.trace.coverage.missing=['one']
  run('preview',drop,/would discard a verified line/)
  console.log('Passed signed text continuity, rollback, protected drift, stale writes and retained partial membership')
  const bad=structuredClone(shared)
  bad.edition.trace.version=randomUUID()
  bad.edition.trace.lines[0].climbId='two'
  run('preview',bad,/AssertionError/)
  trace.version=randomUUID()
  trace.coverage.missing=[]
  trace.lines.push({...trace.lines[0],climbId:'two',label:'13'})
  const next=issue()
  assert.equal(next.find(i=>i.id==='two').details.ownerTraces[0].lines.length,2)
  for(const page of next)assert.deepEqual(photos(page).map(m=>m.layer?.length),[2])
  console.log('Passed incremental rehearsal, fallback, readback and extension')
  // Replacing the background adds a second valid frame for the same routes.
  // The actual album must choose the correction even with both frames present.
  const prior=trace.clean
  trace.version=randomUUID()
  trace.clean=hash('repaired background')
  trace.render=hash('repaired overlay')
  const {receiptSha256,...fields}=edition.receipt
  Object.assign(fields,{assetId:'corrected',sha256:trace.clean})
  edition.receipt={...fields,receiptSha256:hash(fields)}
  Object.assign(edition.inspection,{clean:trace.clean,render:trace.render})
  for(const page of issue()){
    assert.ok(page.details.ownerTraces.some(t=>t.clean===prior))
    const slides=photos(page)
    assert.deepEqual(slides.map(m=>m.background?.sha256),[trace.clean])
    assert.equal(slides[0].revisionId,trace.version)
    assert.equal(pairedOriginal(slides[0]).sha256,source.photo)
  }
  console.log('Passed current background selection on holder and both member pages')
  await pool.query(`UPDATE climbing.records SET state=jsonb_set(state,'{record,stage}','"ARCHIVED"') WHERE id='area'`)
  run('verify',a,/AssertionError/)
  run('view',a,/AssertionError/)
  console.log('Passed rollback, stale binding and holder, sealed batch, recovery, full Explorer parity, isolation and archived ancestor')
}finally{
  await pool.end()
  if(started)execFileSync('pg_ctl',['-D',data,'-m','fast','-w','stop'])
  rmSync(host,{recursive:true})
}
