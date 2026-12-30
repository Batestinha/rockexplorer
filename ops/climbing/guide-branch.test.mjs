// Run in the isolated owner fixture only. All identities and claims are synthetic.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,randomUUID as uid,sign} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync as read,writeFileSync as write,readdirSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {canonicalValue as encode} from '../../dist/climbing/record-state.js'
import {spatialSQL} from './guide-revision.mjs'
import {ClimbingStore} from '../../services/climbing-api/dist/store.js'
import pg from 'pg'

const sha=x=>createHash('sha256').update(x).digest('hex')
const digest=x=>sha(encode(x))
const book='Branch fixture',original=sha(book),sourceId=uid()
const empty={precision:'UNKNOWN',point:null,footprint:null,horizontalUncertaintyMetres:null,evidenceIds:[]}
const grouping={membership:'EXPLICIT',nameComponents:[]}
function branch(parents=[],rockKind='CLIFF'){
  const places=structuredClone(parents),climbs=[],records=[]
  let parent=places.at(-1)?.id??null
  const listing=uid(),claim=sha(listing)
  for(const kind of ['REGION','AREA','SECTOR',rockKind,'CLIMB'].slice(parents.length)){
    const leaf=kind==='CLIMB',rock=kind===rockKind,id=leaf?listing:uid()
    const type=leaf?(rockKind==='CLIFF'?'ROUTE':'PROBLEM'):kind
    const name=leaf?'':kind+' '+id
    const evidence=rock?digest([claim]):sha(id)
    const row={kind:type,id,name,book,evidence,sha256:original}
    const fields={kind:type,parentId:parent,name,grade:null,generated:false,stage:'DEVELOPMENT_ADVANCED',
      description:'',visibility:'PUBLIC',media:[],line:null,spatial:structuredClone(empty),segmentIds:[],
      sectorId:null,sectorIds:[],parkingId:null,establishment:[],characteristics:[],
      sources:[{kind:'file',sourceId,subjectId:id,title:book,guide:book,url:null}]}
    if(leaf){
      const [regionId,areaId,sectorId]=places.map(x=>x.id)
      climbs.push({...row,key:'source/fixture/'+claim,edition:'fixture',sourceKey:claim,sheet:1,
        sector:sectorId,rock:parent,label:'A.1',grade:null,url:null,page:original.slice(0,16)+'-1'})
      fields.printedLabel='A.1'
      fields.climb={schemaVersion:1,sectorId,areaId,regionId,rockId:parent,ownership:'ROCK',routeId:null,
        omissions:[],drawings:[],processing:['location','photograph','line','access','container_maps']
          .map(element=>({element,status:'PENDING',key:element,reason:'fixture'}))}
    }else{
      fields.grouping=grouping
      row.parent=parent
      if(rock)row.members=[claim]
      if(kind==='AREA'||kind==='SECTOR'){
        row.basis=kind==='AREA'?'inferred':'unknown'
        if(kind==='AREA')Object.assign(fields.spatial,{point:{type:'Point',coordinates:[10,20]},
          precision:'APPROXIMATE',horizontalUncertaintyMetres:125})
        fields.spatial.evidenceIds=['rockingest:cartography:v1','basis:'+row.basis,evidence,original]
      }
      places.push(row)
    }
    records.push({id,aliases:[],contribution:{key:'guide_index:'+id,revision:1,withdrawn:false,
      claimIds:leaf||rock?[evidence]:[evidence,original],fields}})
    parent=id
  }
  return {draft:{reader:'atlas-listings-v2',contract:'rocksuite.reviewed-guide-index.v1',idempotencyKey:uid(),
    inventory:1,held:0,branch:{guide:book,sourceId,original},places,climbs},records}
}

test('signed branch publication and separate first sector', {skip:!process.env.CHECK_SIGNED_BRANCH},async()=>{
  const url=new URL(process.env.CLIMBING_TEST_DATABASE_URL)
  assert(url.hostname==='127.0.0.1'&&url.pathname==='/climbing_test')
  const admin=new pg.Pool({connectionString:url.href})
  const name='branch_'+uid().replaceAll('-','')
  await admin.query('CREATE DATABASE '+name)
  url.pathname='/'+name
  const db=new pg.Pool({connectionString:url.href}),store=new ClimbingStore(db)
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  let grant
  const server=createServer((req,res)=>{
    const nonce=/^\/verify\/([a-f0-9]{64})$/.exec(req.url)?.[1]
    if(!nonce||!grant){res.writeHead(403);res.end();return}
    const body=Buffer.from(encode({nonce,grant}))
    res.setHeader('x-topomare-grant-signature',sign(null,body,privateKey).toString('base64'))
    res.end(body)
  })
  try{
    await db.query('CREATE EXTENSION postgis')
    const dir=new URL('../../db/climbing/',import.meta.url)
    for(const file of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)).sort())
      await db.query(read(new URL(file,dir),'utf8'))
    await db.query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
    write('/run/secrets/api-database-url',url.href,{flag:'wx'})
    write('/run/secrets/guide-authority.pub',Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'),{flag:'wx'})
    await new Promise(resolve=>server.listen('/authority/verify.sock',resolve))
    const snapshot=async()=>(await db.query('SELECT state FROM climbing.records ORDER BY id')).rows
    const base=()=>({actor:uid(),id:uid(),destination:'rockdb',kind:'SERVICE',expires:Math.floor(Date.now()/1000)+180})
    const run=async(mode,extra={},path='guide-index.mjs')=>{
      const {stdout}=await promisify(execFile)(process.execPath,[path],{timeout:30000,
        env:{GUIDE_ACTION:mode,GUIDE_INDEX_ID:grant.id,EXPECTED_MANIFEST:grant.manifest,
          CLIMBING_DATABASE_URL_FILE:'/run/secrets/api-database-url',...extra}})
      return JSON.parse(stdout.trim().split('\n').at(-1))
    }
    function bind({draft,records}){
      draft.recordsSha256=digest(records)
      write('/packet/draft.json',encode(draft))
      write('/packet/records.json',encode(records))
      grant={...base(),contract:'platform.guide-index.v1',request:draft.idempotencyKey,operation:'CREATE',
        manifest:digest(draft),recordsHash:digest(records),importer:sha(read('guide-index.mjs')),
        climbs:draft.climbs.length,records:records.length}
    }
    const root=branch()
    for(const change of [
      x=>x.records[0].contribution.fields.sources[0].sourceId=uid(),
      x=>x.draft.places[1].sha256=sha('other'),
      x=>x.records.at(-1).contribution.fields.climb.areaId=uid(),
      x=>x.draft.places[1].parent=x.draft.places[2].id,
      x=>x.records[2].contribution.fields.spatial.evidenceIds=[],
      x=>x.records.at(-1).contribution.fields.printedLabel='other'
    ]){
      const x=structuredClone(root);change(x);bind(x)
      await assert.rejects(run('validate'))
    }
    bind(root)
    await run('validate')
    grant.recordsHash=sha('different')
    await assert.rejects(run('rehearse-machine'))
    const publish=async x=>{
      bind(x)
      const before=await snapshot()
      assert.equal((await run('rehearse-machine')).committed,false)
      assert.deepEqual(await snapshot(),before)
      assert.equal((await run('publish-machine')).count,x.records.length)
      const after=await snapshot()
      assert.equal(after.length,before.length+x.records.length)
      assert.deepEqual(after.filter(r=>before.some(b=>r.state.record.id===b.state.record.id)),before)
      assert.equal((await run('publish-machine')).replayed,true)
      assert.deepEqual(await snapshot(),after)
      const index=await store.explorer(['PUBLIC'])
      const leaf=x.draft.climbs[0].id
      assert.deepEqual(index.item(leaf).path.map(x=>x.id),[...x.draft.places.map(p=>p.id),leaf])
      for(const {id,contribution} of x.records){
        const {state}=after.find(r=>r.state.record.id===id)
        assert.deepEqual(state.contributions,[contribution])
        assert.deepEqual(state.record.spatial,contribution.fields.spatial)
        assert.equal(state.record.revision,1)
        if(state.corrections.spatial){
          assert.equal((await db.query(spatialSQL,[[id]])).rows[0].machine,true)
          assert.deepEqual(index.item(id).geometry,state.record.spatial.point)
        }
      }
    }
    await publish(root)
    const parents=root.draft.places.slice(0,2).map(({id,kind,name,parent})=>({id,kind,name,parent,rev:1}))
    await publish(branch(parents.slice(0,1),'BOULDER'))
    const next=branch(parents)
    const before=await snapshot()
    const stale=structuredClone(next)
    stale.draft.places[0].rev++
    bind(stale)
    await assert.rejects(run('publish-machine'))
    assert.deepEqual(await snapshot(),before)
    const area=parents[1].id
    const saved=before.find(r=>r.state.record.id===area).state
    const set=s=>db.query('UPDATE climbing.records SET state=$1 WHERE id=$2',[s,area])
    await set({...saved,reviewHold:{requestId:uid()}})
    bind(next)
    await assert.rejects(run('publish-machine'),/Protected branch ancestor/)
    await set(saved)
    await publish(next)
    const sectorId=uid(),assessment=sha(sectorId)
    const value={mode:'create',kind:'SECTOR',name:'New '+sectorId,stage:'SCOUTED',description:'',to:{id:area,revision:1}}
    const finding=digest([assessment,value])
    const plan={subject:'placeTree',sectorId,context:{revision:0,seal:null},job:sha('job'),comparison:sha('comparison'),
      actions:[{recordId:sectorId,revision:0,decision:'enrich',finding}]}
    const p={contract:'rockingest.guide-revision.v1',scope:uid(),request:uid(),original,guide:book,sourceId,plan,
      importer:sha(read('ops/guide-revision.mjs')),edits:[{field:'placeTree',assessment,value,finding}],
      operation:'AMEND',review:digest(plan)}
    const {execFileSync}=await import('node:child_process')
    const preview=()=>JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{
      input:encode([[p],states,false,[],{},null]),timeout:15000}))
    const states=(await snapshot()).map(x=>x.state)
    plan.context.seal=preview().tree.seal
    p.review=digest(plan)
    const tree=preview().tree
    assert.deepEqual(tree.effects.map(e=>e.id),[sectorId])
    assert.equal(tree.dependencies,2)
    write('/review/revision.json',encode(p))
    grant={...base(),contract:'platform.guide-revision.v1',operation:'AMEND',sector:sectorId,original,scope:p.scope,
      manifest:digest(p),request:p.request,importer:p.importer,actions:1}
    const treeRun=(mode,seal='')=>run(mode,{GUIDE_REHEARSAL_SHA256:seal},'ops/guide-revision.mjs')
    const rehearsal=await treeRun('rehearse-machine')
    await assert.rejects(treeRun('publish-machine',sha('bad')))
    assert.deepEqual((await snapshot()).map(x=>x.state),states)
    await treeRun('publish-machine',rehearsal.after)
    assert.deepEqual((await treeRun('lookup')).actions,plan.actions)
    assert.equal((await store.record(sectorId,['PUBLIC'])).parentId,area)
  }finally{
    server.close()
    await db.end()
    await admin.query('DROP DATABASE '+name)
    await admin.end()
  }
})
