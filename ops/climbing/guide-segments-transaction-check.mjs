// Run in the isolated owner fixture, with an empty disposable PostGIS
// database and private writable review, verifier and fixture mounts.
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {execFile,execFileSync} from 'node:child_process'
import {promisify} from 'node:util'
import pg from 'pg'
import * as core from '../dist/climbing/record-state.js'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import * as segments from '../dist/climbing/segment-topo.js'
import {emptyRopedClimb,emptyRouteStructure} from '../dist/climbing/roped-model.js'
import {revise,segmentHeadsSQL} from './guide-revision.mjs'

const connectionString='postgresql://postgres@127.0.0.1/review_fixture'
const db=new pg.Pool({connectionString,max:1})
const query=async(sql,args)=>(await db.query(sql,args)).rows
const hash=x=>createHash('sha256').update(core.canonicalValue(x)).digest('hex')
const importer=createHash('sha256').update(readFileSync('ops/guide-revision.mjs')).digest('hex')
const [region,area,sectorId,parent,id,pitch,other,sourceId,subjectId]=Array.from({length:9},()=>randomUUID())
const original=hash('Page'),guide='Fixture',capture='https://example.invalid/page'
const source={kind:'web',guide,title:guide,sourceId,subjectId,url:capture}
const sources=['first','second','table'].map((k,i)=>({gallery:1,entry:i+1,variant:'image',sha256:hash(k)}))
const photos=sources.slice(0,2).map(({sha256})=>({id:'guide-photo:'+sha256,sha256,assetId:randomUUID(),
  revision:1,problemIds:[id,other],provider:'CATALOG',kind:'PHOTO',status:'READY',mimeType:'image/jpeg',byteSize:120}))
const ref=id=>({id,revision:1,subjectId})
const mark=(side,mark,x,bindings,optional=false)=>{
  const hub={x:.5,y:.5},end={x,y:side==='ENTRY'?.85:.15}
  return {id:randomUUID(),side,mark,bindings,optional,uncertainty:bindings.length?null:'Unresolved finish',
    readings:[],points:side==='ENTRY'?[end,hub]:[hub,end],placement:end}
}
const frames=photos.map(m=>{
  const lines=[mark('ENTRY','A',.25,[{routeId:id,pitch:ref(pitch)}]),
    mark('ENTRY','A.1',.75,[{routeId:other,pitch:null}],true),
    mark('EXIT','A',.2,[{routeId:id,pitch:null}]),mark('EXIT','Q',.5,[{routeId:other,pitch:null}],true),
    mark('EXIT','A.2',.8,[],true)]
  lines[2].readings=[{source:m.sha256,mark:'A',grade:'IV',uncertainty:'Reading'},
    {source:sources[2].sha256,mark:'A',grade:'V',uncertainty:null}]
  return {previous:null,source:m.sha256,assetId:m.assetId,mediaRevision:1,size:[800,600],
    routes:[ref(id),ref(other)],stance:{id:randomUUID(),x:.5,y:.5},segments:lines,
    connections:[{entry:lines[1].id,exit:lines[3].id,uncertainty:'Possible'}]}
})
const snapshot=async()=>new Map((await query('SELECT id,state FROM climbing.records ORDER BY id')).map(r=>[r.id,r.state]))
const {publicKey,privateKey}=generateKeyPairSync('ed25519')
let grant
const server=createServer((req,res)=>{
  const nonce=/^\/verify\/([0-9a-f]{64})$/.exec(req.url)?.[1]
  if(!nonce||!grant){res.writeHead(403);res.end();return}
  const body=Buffer.from(core.canonicalValue({nonce,grant}))
  res.setHeader('x-topomare-grant-signature',sign(null,body,privateKey).toString('base64'))
  res.end(body)
})
const run=async(mode,after='')=>JSON.parse((await promisify(execFile)(process.execPath,['ops/guide-revision.mjs'],
  {timeout:30000,env:{GUIDE_ACTION:mode,GUIDE_REHEARSAL_SHA256:after}})).stdout)
try{
  await query('CREATE EXTENSION IF NOT EXISTS postgis')
  for(const name of readdirSync('/schema').filter(n=>/^\d+_.*\.sql$/.test(n)).sort())
    await query(readFileSync('/schema/'+name,'utf8'))
  await query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
  const climb={schemaVersion:1,ownership:'ROCK',sectorId,rockId:parent,areaId:area,regionId:region,routeId:null,
    omissions:[],drawings:[],processing:[],locationHint:{description:'Fixture',evidenceIds:[subjectId]}}
  await query('BEGIN')
  await query('SET CONSTRAINTS ALL DEFERRED')
  for(const [key,kind,parentId] of [[region,'REGION',null],[area,'AREA',region],[sectorId,'SECTOR',area],
      [parent,'CLIFF',sectorId],[id,'ROUTE',parent],[other,'ROUTE',parent],[pitch,'PITCH',parent]]){
    const fields={kind,name:kind,parentId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
      generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
      sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
      sources:[source],grade:null}
    if(kind==='ROUTE'||kind==='PITCH')Object.assign(fields,{climb:{...climb,routeId:key===pitch?id:null},
      printedLabel:key===id?'A':key===other?'alias':'L1',roped:emptyRopedClimb(),
      ...(key===pitch?{pitch:{schemaVersion:1,startBelayId:null,endBelayId:null}}:{
        route:{...emptyRouteStructure(),pitchIds:key===id?[pitch]:[]},media:photos})})
    const state=core.newSourceRecord(key,{key:'guide_index:'+key,revision:1,withdrawn:false,claimIds:[subjectId],fields})
    await query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[key,state.record.revision,state])
  }
  await query('COMMIT')
  writeFileSync('/run/secrets/api-database-url',connectionString,{flag:'wx'})
  writeFileSync('/run/secrets/guide-authority.pub',Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'),{flag:'wx'})
  await new Promise(resolve=>server.listen('/authority/verify.sock',resolve))
  const store=new ClimbingStore(db)
  for(const round of [1,2]){
    const before=await snapshot(),revision=before.get(parent).record.revision
    const history=new Map([['segments',await query(segmentHeadsSQL,[parent])]])
    const value={capture,sources,sectorRevision:1,frames}
    function packet(input){
      const assessment=hash('review'),finding=hash([assessment,input])
      const plan={sectorId,subject:'segmentTopo',job:hash('job'),comparison:hash('comparison'),
        actions:[{recordId:parent,revision,decision:'correct',finding}]}
      return {contract:'rockingest.guide-revision.v1',operation:'AMEND',scope:randomUUID(),request:randomUUID(),
        importer,guide,sourceId,original,plan,review:hash(plan),edits:[{field:'segmentTopo',value:input,finding,assessment}]}
    }
    const p=packet(value)
    const reject=(change,reason)=>{
      const state=structuredClone(before),bad=structuredClone(value)
      change(bad.frames[0],state,bad)
      assert.throws(()=>revise(state,packet(bad),segments,history),reason)
    }
    reject(f=>f.previous=randomUUID(),/Stale/)
    reject(f=>f.segments[0].bindings[0].routeId=other,/Pitch/)
    reject(f=>f.segments[0].id=f.segments[1].id,/repeated/)
    reject(f=>f.stance.x=.2,/stance/)
    reject(f=>f.segments[4].uncertainty=null,/unresolved/)
    reject(f=>f.connections[0].exit=f.segments[0].id,/connection/)
    reject(f=>f.segments[2].readings[0].source=hash('other'),/Uncited/)
    reject(f=>f.assetId=randomUUID(),/photograph/)
    reject((f,s)=>s.get(id).reviewHold={},/hold/)
    reject((f,s)=>s.get(other).pendingUpdate={},/hold/)
    reject((f,s)=>s.get(other).corrections.printedLabel='literal',/Protected/)
    reject((f,s)=>s.get(pitch).record.revision++,/Stale/)
    reject((f,s)=>s.get(id).contributions[0].withdrawn=true,/contribution/)
    reject((f,s)=>s.get(parent).suppressedMediaIds=[photos[0].id],/Suppressed/)
    if(round===2){
      reject((f,state,v)=>{
        for(const view of v.frames)view.segments[0].bindings[0].pitch=null
        state.get(pitch).reviewHold={}
      },/hold/)
      const prior=structuredClone(history)
      prior.get('segments')[0].capture='https://example.invalid/another'
      assert.throws(()=>revise(before,p,segments,prior),/conflicting exposure/)
    }
    if(process.env.CHECK_RESIDENT_PROJECTOR){
      const [row]=JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{
        input:core.canonicalValue([[p],[...before.values()],false,[],Object.fromEntries(history)])})).rows
      assert.equal(row.manifest,hash(p))
      assert.deepEqual(row.segmentTopo,value)
      assert.equal(row.segmentFrames[0].segments[0].bindings[0].id,pitch)
    }
    writeFileSync('/review/revision.json',core.canonicalValue(p))
    grant={contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
      expires:Math.floor(Date.now()/1000)+240,request:p.request,operation:p.operation,scope:p.scope,original,sector:sectorId,
      importer,actions:1,manifest:hash(p)}
    const preview=await run('rehearse-machine')
    assert.deepEqual(await snapshot(),before)
    await assert.rejects(run('publish-machine','0'.repeat(64)))
    assert.deepEqual(await snapshot(),before)
    assert.equal((await run('publish-machine',preview.after)).after,preview.after)
    assert.deepEqual((await run('lookup')).actions,p.plan.actions)
    before.get(parent).record.revision++
    assert.deepEqual(await snapshot(),before)
    const index=await store.explorer(['PUBLIC'])
    for(const key of [id,parent,other,pitch]){
      const item=index.item(key)
      assert.equal(item.details.segmentFrames.length,2)
      const layer=item.details.segmentFrames.find(l=>l.source===photos[0].sha256)
      assert.equal(layer.version,p.request)
      assert.deepEqual(layer.segments.map(s=>s.mark),['A','A.1','A','Q','A.2'])
      assert.deepEqual(layer.segments[2].readings,frames[0].segments[2].readings)
      assert.deepEqual(layer.segments[4].bindings,[])
      assert.equal(layer.segments[0].bindings[0].id,pitch)
      assert(item.media.some(m=>m.id===photos[0].id))
    }
    const saved=index.snapshot({within:sectorId}).items
    for(const key of [id,parent,other,pitch]){
      const packed=saved.find(item=>item.id===key)
      assert.deepEqual(packed.details.segmentFrames,index.item(key).details.segmentFrames)
      assert(packed.media.some(m=>m.assetId===photos[0].assetId&&m.sha256===photos[0].sha256))
    }
    for(const f of frames)f.previous=p.request
    frames[0].segments[4].uncertainty='Still unresolved'
  }
  assert.equal((await query("SELECT count(*)::int n FROM climbing.mutations WHERE actor='service:rockingest'"))[0].n,2)
  console.log('PASS signed segments, rollback, protected states, revision, receipt, two views and explicit pitch')
}finally{server.close();await db.end()}
