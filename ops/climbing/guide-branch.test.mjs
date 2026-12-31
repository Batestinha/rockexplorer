// Run in the isolated owner fixture only. All identities and claims are synthetic.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,randomUUID as uid,sign} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync as read,writeFileSync as write,readdirSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {canonicalValue as encode,newSourceRecord} from '../../dist/climbing/record-state.js'
import {emptyRopedClimb} from '../../dist/climbing/roped-model.js'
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

// The first sector has no sibling to act as a witness. Each listing has its
// own source evidence, including the pitches on the same physical parent.
function firstWall(parents){
  const x=branch(parents),rock=x.draft.places.at(-1),formation=x.records.at(-2).contribution
  const route=x.draft.climbs[0],entry=x.records.at(-1),pitchIds=[]
  for(const label of ['L1','L2']){
    const id=uid(),evidence=sha(id)
    x.draft.climbs.push({...route,id,kind:'PITCH',label,evidence,routeId:route.id,routeRevision:0,
      sourceKey:evidence,key:'source/fixture/'+evidence})
    const fields=structuredClone(entry.contribution.fields)
    fields.kind='PITCH'
    fields.printedLabel=label
    fields.sources[0].subjectId=id
    fields.climb.routeId=route.id
    x.records.push({id,aliases:[],contribution:{key:'guide_index:'+id,revision:1,withdrawn:false,
      claimIds:[evidence],fields}})
    rock.members.push(evidence)
    pitchIds.push(id)
  }
  entry.contribution.fields.route={schemaVersion:1,pitchIds,pitchSequenceComplete:true,statedPitchCount:2,
    variantOfId:null,belays:[],startDirections:'',startSegmentIds:[],descents:[]}
  rock.evidence=digest(rock.members)
  formation.claimIds=[rock.evidence]
  x.draft.inventory=x.draft.climbs.length
  return x
}

function mixedFormation(parents=[]){
  const x=branch(parents)
  const rock=x.draft.places.at(-1),formation=x.records.at(-2).contribution
  if(parents.length===3){
    delete x.draft.branch
    delete formation.fields.grouping
  }
  const extra=branch(x.draft.places.slice(0,3),'BOULDER')
  const problem=extra.draft.climbs[0],input=extra.records.at(-1)
  Object.assign(problem,{rock:rock.id,label:'B'})
  const p=input.contribution.fields
  p.climb.rockId=p.parentId=rock.id
  p.printedLabel=problem.label
  rock.members.push(problem.evidence)
  rock.evidence=digest(rock.members)
  formation.claimIds=[rock.evidence]
  x.draft.climbs.push(problem)
  x.records.push(input)
  x.draft.inventory++

  const route=x.records.at(-2).contribution.fields
  const observation=(leaf,id,text)=>({id,text,sourceId,evidenceIds:[leaf.evidence],sourceDate:'2003'})
  const row=(id,text)=>observation(x.draft.climbs[0],id,text)
  route.roped=emptyRopedClimb()
  route.description='An ascent on top rope was reported.'
  route.information={schemaVersion:1,
    classifications:[{...row('type','Top rope only'),kind:'TYPE'}],
    equipment:[{...row('anchor','Condition unspecified'),component:'ANCHOR',condition:'UNKNOWN'}],
    gradeReadings:[{...row('grade','V?'),kind:'TABLE'}]}
  p.description='An ascent on top rope was reported.'
  p.information={schemaVersion:1,
    history:[{...observation(problem,'event','Development account'),kind:'DEVELOPMENT'}],
    classifications:[{...observation(problem,'style','Top-rope ascent'),kind:'STYLE'}],
    gradeReadings:[{...observation(problem,'grade','IV / V'),kind:'PHOTO_CAPTION'}]}
  return x
}

function checkMixed(index,x){
  const within=x.draft.places.at(-1).id
  const ids=query=>index.page({within,...query}).items.map(i=>i.id)
  const [route,problem]=x.draft.climbs
  assert.deepEqual(index.disciplineMix(within),{BOULDERING:1,UNKNOWN:1,SPORT:0,TRAD:0})
  assert.deepEqual(ids({discipline:'ROPED',protectionStyle:'UNKNOWN'}),[route.id])
  assert.deepEqual(ids({discipline:'BOULDERING'}),[problem.id])
  for(const protectionStyle of ['TRAD','MIXED','SPORT'])assert.deepEqual(ids({discipline:'ROPED',protectionStyle}),[])
  const snapshot=index.snapshot({within}),page=index.exportPage({within})
  for(const {id,contribution:{fields}} of x.records.slice(-2)){
    const item=index.item(id)
    assert.equal(item.parentId,within)
    assert.equal(item.kind,fields.kind)
    assert.equal(item.description,fields.description)
    assert.deepEqual(item.details.information,fields.information)
    assert.deepEqual(item.details.roped,fields.roped)
    assert.equal(item.view.record.grade,null)
    assert.equal(item.view.record.climb.rockId,within)
    assert.equal(item.view.record.climb.locationHint,undefined)
    assert(item.view.record.climb.processing.every(e=>e.status==='PENDING'))
    for(const result of [snapshot,page])assert.deepEqual(result.items.find(i=>i.id===id),item)
  }
}

// Independent spatial assessments, including a reviewed absence, in one
// sector. Each rock retains its own listing-derived identity.
function assessedBranch(){
  const x=branch()
  const parents=x.draft.places.slice(0,3)
  for(const kind of ['BOULDER','CLIFF','BOULDER']){
    const extra=branch(parents,kind)
    x.draft.places.push(extra.draft.places.at(-1))
    x.draft.climbs.push(...extra.draft.climbs)
    x.draft.inventory++
    x.records.push(...extra.records)
  }
  for(const [i,basis,precision,coordinates,uncertainty] of [
    [3,'documented','PRECISE',[10.001,20.003],7],
    [4,'inferred','APPROXIMATE',[10.002,20.004],42],
    [5,'unknown','UNKNOWN',null,null],
    [6,'inferred','SKETCH',[10.005,20.004],null]
  ]){
    const row=x.draft.places[i]
    const assessment=digest([row.id,basis,coordinates,uncertainty])
    Object.assign(row,{basis,positionEvidence:assessment})
    const spatial=x.records.find(r=>r.id===row.id).contribution.fields.spatial
    Object.assign(spatial,{point:coordinates?{type:'Point',coordinates}:null,precision,
      horizontalUncertaintyMetres:uncertainty,evidenceIds:['rockingest:cartography:v1','basis:'+basis,assessment,original]})
  }
  return x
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
    root.draft.climbs[0].bindOriginal=true
    root.records.at(-1).contribution.claimIds.push(original)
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
      for(const leaf of x.draft.climbs){
        const path=[leaf.id]
        for(let id=leaf.rock;id;id=x.draft.places.find(p=>p.id===id).parent)path.unshift(id)
        assert.deepEqual(index.item(leaf.id).path.map(p=>p.id),path)
      }
      const journal=(await db.query('SELECT request FROM climbing.mutations WHERE mutation_id=$1',[x.draft.idempotencyKey])).rows[0].request
      for(const {id,contribution} of x.records){
        const {state}=after.find(r=>r.state.record.id===id)
        assert.deepEqual(state.contributions,[contribution])
        assert.deepEqual(state.record.spatial,contribution.fields.spatial)
        assert.equal(state.record.revision,1)
        if(['BOULDER','CLIFF'].includes(state.record.kind)){
          assert.deepEqual(index.item(id).geometry,contribution.fields.spatial.point)
          assert.deepEqual(index.item(id).view.record.spatial,contribution.fields.spatial)
          assert.deepEqual(journal.positions[id],state.corrections.spatial)
          assert.equal(!!state.corrections.spatial,!!x.draft.places.find(p=>p.id===id).basis)
          assert.equal(state.record.line,null)
        }
        if(state.corrections.spatial){
          assert.equal((await db.query(spatialSQL,[[id]])).rows[0].machine,true)
          assert.deepEqual(index.item(id).geometry,state.record.spatial.point)
        }
      }
    }
    const assessed=assessedBranch()
    for(const change of [
      (row,s)=>delete row.positionEvidence,
      (row,s)=>row.positionEvidence=s.evidenceIds[2]=row.evidence,
      (row,s)=>row.positionEvidence=s.evidenceIds[2]=original,
      (row,s)=>s.evidenceIds[2]=sha('unbound'),
      (row,s)=>s.evidenceIds[3]=sha('another guide'),
      (row,s)=>s.point=null,
      (row,s)=>s.precision='UNKNOWN',
      (row,s)=>s.horizontalUncertaintyMetres=null,
      (row,s)=>s.footprint={type:'Polygon',coordinates:[[[10,20],[11,20],[10,21],[10,20]]]},
      (row,s)=>row.gps=s.point.coordinates,
      (row,s)=>s.measurement={method:'GPS',observedAt:null}
    ]){
      const x=structuredClone(assessed)
      change(x.draft.places[3],x.records[3].contribution.fields.spatial)
      bind(x)
      await assert.rejects(run('validate'))
    }
    await publish(assessed)
    const unchanged=await snapshot()
    const changed=structuredClone(assessed)
    changed.records[3].contribution.fields.spatial.point.coordinates[0]+=0.01
    const signed=grant
    bind(changed)
    grant.id=signed.id
    await assert.rejects(run('publish-machine'),/Conflicting branch replay/)
    assert.deepEqual(await snapshot(),unchanged)
    console.log('PASS signed independent formation positions, unknown, readback and replay')
    const mixed=mixedFormation()
    for(const change of [
      (x,r)=>r.sources[0].subjectId=uid(),
      (x,r,p)=>r.information.equipment[0].sourceId=uid(),
      (x,r,p)=>p.information.history[0].evidenceIds=r.information.gradeReadings[0].evidenceIds,
      (x,r,p)=>p.information.classifications[0].evidenceIds=[original],
      (x,r)=>r.information.accessRules=[],
      (x,r)=>r.roped.protectionStyle='TOP_ROPE',
      x=>x.draft.places[3].kind=x.records[3].contribution.fields.kind='BOULDER'
    ]){
      const x=structuredClone(mixed)
      change(x,...x.records.slice(-2).map(i=>i.contribution.fields))
      bind(x)
      await assert.rejects(run('validate'))
    }
    bind(mixed)
    const approved=grant
    const altered=structuredClone(mixed)
    altered.records.at(-2).contribution.fields.description='Changed after review'
    bind(altered)
    const alteredManifest=grant.manifest
    grant=approved
    await assert.rejects(run('rehearse-machine',{EXPECTED_MANIFEST:alteredManifest}),/AssertionError/)
    await publish(mixed)
    checkMixed(await store.explorer(['PUBLIC']),mixed)
    await publish(root)
    {
      const places=root.draft.places.map(({id,name,parent,kind})=>({id,name,parent,kind,rev:1}))
      const base=root.draft.climbs[0]
      const alternate=branch(places)
      delete alternate.draft.branch
      alternate.draft.places.push({kind:'ROUTE',name:base.name,id:base.id,parent:base.rock,rev:1})
      const [x]=alternate.draft.climbs,[input]=alternate.records
      x.label='A.2'
      x.variant={base:{id:base.id,revision:1,subjectId:base.id},parent:{id:base.rock,revision:1},
        subjectId:x.id,sourceId,original,capture:null,faceEvidence:sha('same face'),status:'PROJECT'}
      input.contribution.claimIds.push(original)
      Object.assign(input.contribution.fields,{printedLabel:x.label,
        route:{schemaVersion:1,pitchIds:[],pitchSequenceComplete:false,statedPitchCount:null,
          variantOfId:base.id,variantStatus:'PROJECT',belays:[],startDirections:'',startSegmentIds:[],descents:[]},
        information:{schemaVersion:1,gradeReadings:[{kind:'TABLE',id:'table',text:'7?',sourceId,evidenceIds:[x.evidence]}]}})
      const prior=await snapshot()
      for(const mutate of [v=>v.base.revision++,v=>v.base.subjectId=uid(),v=>v.status='UNKNOWN',v=>v.original=sha('other')]){
        const bad=structuredClone(alternate)
        mutate(bad.draft.climbs[0].variant)
        bind(bad)
        await assert.rejects(run('rehearse-machine'))
        assert.deepEqual(await snapshot(),prior)
      }
      bind(alternate)
      assert.equal((await run('rehearse-machine')).committed,false)
      assert.deepEqual(await snapshot(),prior)
      assert.equal((await run('publish-machine')).count,1)
      const now=await snapshot()
      assert.deepEqual(now.filter(row=>row.state.record.id!==x.id),prior)
      const item=(await new ClimbingStore(db).explorer(['PUBLIC'])).item(x.id)
      assert.equal(item.details.variantBase.id,base.id)
      assert.equal(item.details.gradeValue,null)
      assert.equal(item.details.printedLabel,x.label)
      assert.equal((await run('publish-machine')).replayed,true)
      const signedId=grant.id
      const conflict=structuredClone(alternate)
      conflict.draft.climbs[0].variant.faceEvidence=sha('changed')
      bind(conflict)
      grant.id=signedId
      await assert.rejects(run('publish-machine'),/Conflicting variant replay/)
      assert.deepEqual(await snapshot(),now)
      console.log('PASS signed project variant on existing base and unchanged face')

      // Older named web routes can predate printed marks and have a source
      // subject distinct from the owner UUID. Leave that claim untouched.
      const capture='https://example.test/fixture',subjectId=uid(),sector=places[2]
      const old=branch(places).records[0],fields=old.contribution.fields
      delete fields.printedLabel
      Object.assign(fields,{name:'Main web',parentId:sector.id})
      Object.assign(fields.climb,{ownership:'SECTOR',rockId:null})
      Object.assign(fields.sources[0],{kind:'web',url:capture,subjectId})
      const client=await db.connect()
      try{
        await client.query('BEGIN')
        await store.projectSources(client,{id:'service:rockingest',decisionId:uid()},uid(),[old])
        await client.query('COMMIT')
      }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
      const web=structuredClone(alternate)
      const w=web.draft.climbs[0],row=web.records[0],f=row.contribution.fields
      const id=uid(),evidence=sha(id)
      web.draft.places=places.slice(0,3).concat({id:old.id,parent:sector.id,name:fields.name,rev:1,kind:'ROUTE'})
      web.draft.idempotencyKey=uid()
      Object.assign(w,{id,evidence,sourceKey:evidence,key:'source/fixture/'+evidence,name:'Alternate web',
        rock:null,url:capture,page:'web-1'})
      Object.assign(w.variant,{base:{id:old.id,revision:1,subjectId},subjectId:id,capture,parent:{id:sector.id,revision:1}})
      row.id=id
      row.contribution.key='guide_index:'+id
      row.contribution.claimIds=[evidence,original]
      Object.assign(f,{name:w.name,parentId:sector.id})
      Object.assign(f.climb,{ownership:'SECTOR',rockId:null})
      Object.assign(f.sources[0],{kind:'web',url:capture,subjectId:id})
      f.information.gradeReadings[0].evidenceIds=[evidence]
      f.route.variantOfId=old.id
      const unlinked=await snapshot()
      bind(web)
      assert.equal((await run('rehearse-machine')).committed,false)
      assert.deepEqual(await snapshot(),unlinked)
      assert.equal((await run('publish-machine')).count,1)
      assert.deepEqual((await snapshot()).filter(r=>r.state.record.id!==id),unlinked)
      const journal=(await db.query('SELECT request FROM climbing.mutations WHERE mutation_id=$1',[web.draft.idempotencyKey])).rows[0]
      assert.deepEqual(journal.request.variants[id],w.variant)
      console.log('PASS signed alternate on unmarked web route, distinct subject and retained evidence')
    }
    const ordinary=mixedFormation(root.draft.places.slice(0,3).map(({id,kind,name,parent})=>({id,kind,name,parent,rev:1})))
    delete ordinary.records.at(-2).contribution.fields.information.classifications
    bind(ordinary)
    const prior=await snapshot()
    assert.equal((await run('rehearse-machine')).committed,false)
    assert.deepEqual(await snapshot(),prior)
    assert.equal((await run('publish-machine')).count,3)
    const published=await snapshot()
    assert.deepEqual(published.filter(r=>prior.some(b=>r.state.record.id===b.state.record.id)),prior)
    assert.equal((await run('publish-machine')).replayed,true)
    assert.deepEqual(await snapshot(),published)
    // Independent post-commit read, then the in-use audience after its normal
    // quiet period. Ordinary service writes can retain a warm snapshot.
    checkMixed(await new ClimbingStore(db).explorer(['PUBLIC']),ordinary)
    await new Promise(resolve=>setTimeout(resolve,ClimbingStore.WARM.quietMs+100))
    await store.refreshExplorer()
    checkMixed(await store.explorer(['PUBLIC']),ordinary)
    console.log('PASS signed mixed formation, ascent alone, explicit type, unknown protection, public filters and offline export')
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
    const emptyArea=async()=>{
      const [region]=parents
      const {id,contribution}=branch([region]).records[0]
      const state=newSourceRecord(id,contribution)
      await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,state])
      await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CREATE','service:rockingest',$3,$4)",[id,state,uid(),uid()])
      assert(!(await snapshot()).some(r=>r.state.record.parentId===id))
      return [region,{id,kind:'AREA',name:state.record.name,parent:region.id,rev:1}]
    }
    const wall=firstWall(await emptyArea())
    const orphan=structuredClone(wall)
    orphan.draft.climbs.at(-1).routeId=uid()
    bind(orphan)
    const untouched=await snapshot()
    await assert.rejects(run('rehearse-machine'))
    assert.deepEqual(await snapshot(),untouched)
    await publish(wall)
    const [route,...pitches]=wall.draft.climbs
    const reader=await new ClimbingStore(db).explorer(['PUBLIC'])
    const exported=reader.exportPage({within:route.sector}).items
    for(const row of [route,...pitches]){
      const item=reader.item(row.id)
      assert.equal(item.view.record.name,'')
      assert.equal(item.view.record.printedLabel,row.label)
      assert.equal(item.view.record.parentId,route.rock)
      assert.equal(item.view.record.climb.routeId,row.routeId??null)
      assert.deepEqual(exported.find(x=>x.id===row.id),item)
    }
    assert.deepEqual(reader.item(route.id).view.record.route.pitchIds,pitches.map(p=>p.id))
    console.log('PASS empty area to signed first sector with unnamed route, ordered pitches and saved export')

    const parentRefs=await emptyArea()
    const sectorId=uid(),assessment=sha(sectorId)
    const value={mode:'create',kind:'SECTOR',name:'New '+sectorId,stage:'SCOUTED',description:'',
      to:{id:parentRefs[1].id,revision:1},geometry:{basis:'unknown',precision:'UNKNOWN',point:null,footprint:null,
        horizontalUncertaintyMetres:null}}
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
    const sector=await store.record(sectorId,['PUBLIC'])
    assert.equal(sector.parentId,parentRefs[1].id)
    assert.deepEqual(sector.spatial,{...empty,evidenceIds:['rockingest:cartography:v1','basis:unknown',assessment,original]})
    assert.deepEqual((await snapshot()).map(x=>x.state).filter(s=>s.record.id!==sectorId),states)
    const listed=branch([...parentRefs,{id:sectorId,kind:'SECTOR',name:sector.name,parent:sector.parentId,rev:sector.revision}])
    delete listed.draft.branch
    delete listed.records[0].contribution.fields.grouping
    bind(listed)
    const standalone=await snapshot()
    await run('rehearse-machine')
    assert.deepEqual(await snapshot(),standalone)
    assert.equal((await run('publish-machine')).count,2)
    assert.deepEqual((await snapshot()).filter(r=>standalone.some(x=>x.state.record.id===r.state.record.id)),standalone)
    assert.equal((await store.record(listed.draft.climbs[0].id,['PUBLIC'])).climb.sectorId,sectorId)
    console.log('PASS standalone unknown first sector with sealed ancestry followed by ordinary guide index')
  }finally{
    server.close()
    await db.end()
    await admin.query('DROP DATABASE '+name)
    await admin.end()
  }
})
