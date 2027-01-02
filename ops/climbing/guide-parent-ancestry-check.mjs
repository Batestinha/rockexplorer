// Exercise with guide-parent-transaction-check.mjs ancestry in its disposable
// signed PostGIS fixture. No live identities or receipt pins.
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import * as core from '../dist/climbing/record-state.js'
import {formationHistorySQL,formationPacketsSQL,projectTree,revise} from './guide-revision.mjs'

const digest=x=>createHash('sha256').update(core.canonicalValue(x)).digest('hex')
export async function checkAncestry(query,base,commit){
  const graph=async()=>new Map((await query('SELECT id,state FROM climbing.records')).map(x=>[x.id,x.state]))
  const original=await graph(),{sectorId,context}=base.plan
  const area=[...original.values()].find(s=>s.record.kind==='AREA'&&s.record.id!==context.area.id).record.id
  const initial=[...original.values()].find(s=>s.record.kind==='PROBLEM')
  const {id,kind,name}=initial.record
  // Match a staged direct listing. Its stage correction must survive both
  // the copied ancestry and the later, explicitly requested physical move.
  const stage='DEVELOPMENT_STARTED',mutation=randomUUID(),actor='service:rockexplorer:guide-stage'
  const staged={...initial,record:{...initial.record,revision:2,stage},corrections:{stage}}
  const requestStage={operation:'GUIDE_STAGE',mutation,planHash:digest(staged)}
  await query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
    [actor,mutation,digest(requestStage),{},requestStage])
  await query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,2,$2,'EDIT',$3,$4,$5)",
    [id,staged,actor,'guide-stage:'+requestStage.planHash,mutation])
  await query('UPDATE climbing.records SET revision=2,state=$2 WHERE id=$1',[id,staged])
  const before=await graph()
  const scope={...context,revision:2,area:{id:area,revision:1}}
  function request(subject,recordId,revision,value,context=scope){
    const assessment=digest(randomUUID()),finding=digest([assessment,value])
    const plan={...base.plan,subject,context,actions:[{recordId,revision,decision:revision?'correct':'enrich',finding}]}
    return {...base,request:randomUUID(),scope:randomUUID(),plan,review:digest(plan),
      edits:[{field:subject,assessment,value,finding}]}
  }
  const tree=request('placeTree',sectorId,1,{mode:'move',kind:'SECTOR',to:scope.area},{revision:1,seal:null})
  tree.plan.context.seal=projectTree(before,tree,core).tree.seal
  tree.review=digest(tree.plan)
  await commit(tree)
  const moved=await graph(),direct=moved.get(id)
  assert.deepEqual(direct.contributions,initial.contributions)
  assert.deepEqual(direct.record,{...staged.record,revision:3,climb:{...initial.record.climb,areaId:area}})
  const rows=await query(formationHistorySQL,[[id]])
  assert.equal(rows[0].changes[1].machineStage,true)
  assert.equal(rows[0].changes[2].reparent,true)
  for(const key of [id,sectorId,area,context.region.id]){
    await query('BEGIN')
    try{
      await query("UPDATE climbing.records SET state=state || jsonb_build_object('reviewHold',true) WHERE id=$1",[key])
      assert.deepEqual(await query(formationHistorySQL,[[id]]),[])
    }finally{await query('ROLLBACK')}
  }
  const packets={[tree.request]:(await query(formationPacketsSQL,[[tree.request]]))[0]}
  const audit=new Map([['formation',{rows,packets}]])
  const member={id,revision:3,kind,name,label:'A',page:base.original.slice(0,16)+'-2',
    beforeEvidence:initial.contributions[0].claimIds[0],evidence:digest('reading')}
  // The listing page and the separately assessed image need not coincide.
  const hash=digest('plate')
  const plate=request('climbPlate',id,3,{context:scope,subjectId:direct.record.sources[0].subjectId,
    listing:{manifest:digest('manifest'),beforeEvidence:member.beforeEvidence,page:member.page},
    panels:[{page:4,hash,crop:digest('png'),byteSize:90,receipt:digest('stage'),caption:'Fixture',
      assetId:[hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-')}]})
  delete plate.plan.context
  plate.plan.actions[0].decision='enrich'
  plate.review=digest(plate.plan)
  const illustrated=revise(moved,plate,core,audit).get(id)
  assert.deepEqual(illustrated.record.climb,direct.record.climb)
  const parent=randomUUID()
  const create=request('physicalParent',parent,0,{name:'Fixture block',kind:'BOULDER',
    stage:'DEVELOPMENT_ADVANCED',members:[member]})
  const expected=revise(moved,create,core,audit).get(parent)
  assert.throws(()=>revise(moved,create,core),/Incomplete formation/)
  for(const change of [
    x=>x.rows[0].changes[1].machineStage=false,
    x=>x.rows[0].changes[2].reparent=false,
    x=>x.rows[0].ancestry.area.revision++,
    x=>x.rows[0].changes[1].state.record.name='changed',
    x=>x.rows[0].changes[1].actor='user',
    x=>x.rows[0].changes[1].state.pendingCorrections={},
    x=>x.packets[tree.request].grant.kind='USER',
    x=>x.packets[tree.request].packet.plan.context.seal=null
  ]){
    const damaged=structuredClone(audit)
    change(damaged.get('formation'))
    assert.throws(()=>revise(moved,create,core,damaged))
    assert.throws(()=>revise(moved,plate,core,damaged))
  }
  if(process.argv[3]==='plate'){
    await commit(plate)
    const current=await graph()
    assert.deepEqual(current.get(id),illustrated)
    create.edits[0].value.members[0].revision=4
    create.plan.actions[0].finding=create.edits[0].finding=digest([create.edits[0].assessment,create.edits[0].value])
    create.review=digest(create.plan)
    await commit(create)
    await commit(request('hierarchy',id,4,{mode:'move',from:{id:sectorId,revision:2},to:{id:parent,revision:1}}))
    const result=(await graph()).get(id).record
    assert.deepEqual(result.media,illustrated.record.media)
    assert.equal(result.climb.rockId,parent)
    console.log('PASS signed reparent, exact plate, later formation and independent move')
    return
  }
  await commit(create)
  const withParent=await graph()
  assert.deepEqual(withParent.get(parent),expected)
  assert.deepEqual(withParent.get(id),direct)
  const move=request('hierarchy',id,3,{mode:'move',from:{id:sectorId,revision:2},to:{id:parent,revision:1}})
  assert.throws(()=>revise(withParent,move,core),/Incomplete formation/)
  const placed=revise(withParent,move,core,audit).get(id)
  await commit(move)
  const after=await graph()
  assert.deepEqual(after.get(id),placed)
  assert.deepEqual(placed.record.climb,{...direct.record.climb,ownership:'ROCK',rockId:parent})
  assert.equal(placed.record.parentId,parent)
  assert.deepEqual(placed.corrections,staged.corrections)
  assert.deepEqual((await query('SELECT state FROM climbing.changes WHERE record_id=$1 ORDER BY revision',[id]))
    .map(x=>x.state),[initial,staged,direct,placed])
  assert.deepEqual(await query(formationHistorySQL,[[id]]),[])
  console.log('PASS signed reparent, direct witness, independent move, rollbacks and immutable history')
}
