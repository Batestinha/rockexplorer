// Run after building the core and climbing API. Requires PostgreSQL and PostGIS.
// Never use the host's configured database, secrets or listening ports.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import pg from 'pg'
import {persistFrames} from './trace-store.mjs'
import {newSourceRecord} from '../../../dist/climbing/record-state.js'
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
async function fixture(id){
  const parent='rock'+id,original=hash(id),clean=hash(parent),asset='asset'+id,origin='guide-photo:'+original
  const label='12',revision=1
  await record(parent,'BOULDER','sector')
  await record(id,'PROBLEM',parent,{grade:{system:'Font',value:'6A'},printedLabel:label,
    climb:{schemaVersion:1,ownership:'ROCK',rockId:parent,sectorId:'sector',areaId:'area',regionId:'region',routeId:null,omissions:[],drawings:[]},
    media:[{kind:'PHOTO',status:'READY',provider:'CATALOG',id:origin,sha256:original,assetId:asset,revision,byteSize:123,mimeType:'image/jpeg',problemIds:[id]}]})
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
  const writer={id:'fixture',decisionId:'fixture'}
  await assert.rejects(persistFrames(pool,writer,randomUUID(),[{raw,state}]),/stale holder/)
  await pool.query(`UPDATE climbing.records SET state=jsonb_set(state,'{record,stage}','"ARCHIVED"') WHERE id='area'`)
  run('verify',a,/AssertionError/)
  run('view',a,/AssertionError/)
  console.log('Passed rollback, stale binding and holder, sealed batch, recovery, full Explorer parity, isolation and archived ancestor')
}finally{
  await pool.end()
  if(started)execFileSync('pg_ctl',['-D',data,'-m','fast','-w','stop'])
  rmSync(host,{recursive:true})
}
