// Run only in the isolated owner fixture on tmpfs with its disposable database.
// Bind the synthetic authority to one exact reviewed request at a time.
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {createServer} from 'node:http'
import {writeFileSync} from 'node:fs'
import {execFile,execFileSync} from 'node:child_process'
import {promisify} from 'node:util'
import {canonicalValue} from '../../dist/climbing/record-state.js'
import {arrivalUseSQL,accessScopeSQL,accessSQL,gradeDeliverySQL,mapChapterSQL,mapEditionSQL,mapDocumentSQL,mapRepairSQL,inspectSpatialSQL,spatialSQL,retiredPositionSQL,retainedRockSQL,treeSQL,treePhotoSQL} from './guide-revision.mjs'
import {webPassageSQL,bindWebPassage,passageSourceSQL,verifiedPassageSource} from './guide-revision.mjs'

const digest=x=>createHash('sha256').update(canonicalValue(x)).digest('hex')
export async function signedCartography(db,store,url,packets){
  assert(url.hostname==='127.0.0.1'&&/^\/(cartography|tree)_[a-f0-9]{32}$/.test(url.pathname))
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  writeFileSync('/run/secrets/api-database-url',url.href,{flag:'wx'})
  writeFileSync('/run/secrets/guide-authority.pub',
    Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'),{flag:'wx'})
  let grant,fixtureManifest,parkingGrants
  const server=createServer((req,res)=>{
    const nonce=/^\/verify\/([a-f0-9]{64})$/.exec(req.url)?.[1]
    if(!nonce||!grant){res.writeHead(403);res.end();return}
    const body=Buffer.from(canonicalValue({nonce,grant,...(parkingGrants?{parkingGrants}:{}),...(grant.manifest===fixtureManifest?{permission:'rockingest.fixture-retirement.v1'}:{})}))
    res.setHeader('x-topomare-grant-signature',sign(null,body,privateKey).toString('base64'))
    res.end(body)
  })
  const testGate={CLIMBING_APPROACH_ROCKS:'on:readers-checked:isolated-synthetic'}
  const run=async(mode,seal='',env={})=>JSON.parse((await promisify(execFile)(process.execPath,['ops/guide-revision.mjs'],
    {timeout:30000,env:{...env,GUIDE_ACTION:mode,GUIDE_REHEARSAL_SHA256:seal}})).stdout)
  const snapshot=async()=>(await db.query('SELECT state FROM climbing.records ORDER BY id')).rows.map(x=>x.state)
  await new Promise(resolve=>server.listen('/authority/verify.sock',resolve))
  try{
    if(url.pathname.startsWith('/cartography_')){
      const {regionalPackets}=await import('./guide-regional-parking.mjs')
      for(const kind of ['AREA','SECTOR'])packets.push(...await regionalPackets(db,kind))
    }
    for(const nextPacket of packets){
      const p=typeof nextPacket==='function'?await nextPacket():nextPacket
      const {scope,request,operation,importer,original,plan}=p
      const {recordId:id,revision}=plan.actions[0]
      const before=await snapshot(),history=(await db.query(spatialSQL,[[id]])).rows
      const fixture=plan.subject==='fixtureRetirement'
      const proof=fixture?Object.fromEntries(p.edits.map(e=>[e.value.id,e.value])):plan.subject==='sourceMapSpread'
        ? {[p.sourceId]:(await db.query(mapDocumentSQL,[p.sourceId])).rows} : {[id]:history}
      if(plan.subject==='placeAccess'&&!p.edits[0].value.regionalParking){
        const b=p.edits[0].value.passageSource
        proof.accessScope=(await db.query(accessScopeSQL,[b?.areaId??id,plan.sectorId])).rows[0].scope
        if(b)proof.accessScope.passageSource=verifiedPassageSource((await db.query(passageSourceSQL,[b.sectorId,b.areaId])).rows[0])
        const web=p.edits[0].value.webPassage
        if(web)bindWebPassage(proof.accessScope,(await db.query(webPassageSQL,[id])).rows[0],web,p.original)
        proof[id]=(await db.query(accessSQL,[[id]])).rows
      }
      const v=p.edits[0].value
      if(v.regionalParking){
        const {regionalParkingSQL}=await import('./guide-revision.mjs')
        proof.accessScope=(await db.query(regionalParkingSQL,[id,plan.sectorId,v.regionalParking.targetId])).rows[0].scope
        proof.arrivalDocuments=(await db.query(mapDocumentSQL,[p.sourceId])).rows
      }
      if(v.independentArea){
        proof.accessScope=(await db.query(accessScopeSQL,[v.independentArea.id,plan.sectorId])).rows[0].scope
        for(const {value} of p.edits)if(value.proofSha256)proof[value.proofSha256]=(await db.query(
          'SELECT * FROM climbing.approach_evidence_receipts WHERE proof_sha256=$1',[value.proofSha256])).rows[0]
      }
      if(v.withdraw?.sectorPage){
        proof.retainedRock=(await db.query(retainedRockSQL,[id])).rows
        proof.rockDocuments=(await db.query(mapDocumentSQL,[p.sourceId])).rows
        assert.equal(proof.retainedRock.length,1)
      }
      if(v.anchor==='AREA'){
        if(!v.witness.webCapture)proof.arrivalDocuments=(await db.query(mapDocumentSQL,[p.sourceId])).rows
        proof.arrivalInUse=(await db.query(arrivalUseSQL,[plan.actions.map(a=>a.recordId)])).rows[0].exists
      }
      if(v.edition)proof.mapEdition=(await db.query(mapEditionSQL,[p.sourceId,p.original])).rows
      const chapter=v.chapter??v.witness?.chapter
      if(chapter)proof.mapChapter=(await db.query(mapChapterSQL,[chapter.binding.witnessId])).rows
      if(v.initialPurpose||v.artwork||v.assembly||v.replacePage||v.sharePages||v.webMap||v.edition||v.chapter||v.mapPresentation)proof.mapRepair=(await db.query(mapRepairSQL,[id])).rows
      if(plan.subject==='placeTree'){
        if(v.geometry?.withdraw?.retired){
          const child=v.geometry.withdraw.retired.child.id
          proof.retiredPositions=(await db.query(retiredPositionSQL,[[id],[child]])).rows
        }
        const ids=before.map(s=>s.record.id)
        for(const sql of [treeSQL,treePhotoSQL])for(const event of (await db.query(sql,[ids])).rows)
          (proof[event.record_id]??=[]).push(event)
      }
      if(v.placement)for(const source of (await db.query(gradeDeliverySQL,[p.sourceId,[id]])).rows)
        history.push({...source,field:'placementSource'})
      if(v.proofSha256)proof[v.proofSha256]=(await db.query(
        'SELECT * FROM climbing.approach_evidence_receipts WHERE proof_sha256=$1',[v.proofSha256])).rows[0]
      const named=!!v.destinations,env=named?testGate:{}
      const project=env=>JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{env,
        input:canonicalValue([[p],before,false,[],proof])}))
      if(named)assert.throws(()=>project({}),/Formation destination reader gate is off/)
      const projection=project(env)
      const [row]=projection.rows
      assert.equal(row.id,id)
      assert.equal(row.revision,revision+1)
      writeFileSync('/review/revision.json',canonicalValue(p))
      grant={contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',actor:randomUUID(),
        id:randomUUID(),sector:randomUUID(),scope,request,operation,importer,original,actions:plan.actions.length,
        expires:Math.floor(Date.now()/1000)+180,manifest:digest(p)}
      await assert.rejects(run('rehearse-machine'))
      grant.sector=plan.sectorId
      if(v.withdraw?.sectorPage){
        const wrong=structuredClone(p),[edit]=wrong.edits
        edit.value.withdraw.providerRetirement.receipt=digest('other retirement')
        wrong.plan.actions[0].finding=edit.finding=digest([edit.assessment,edit.value])
        wrong.review=digest(wrong.plan)
        writeFileSync('/review/revision.json',canonicalValue(wrong))
        grant.manifest=digest(wrong)
        await assert.rejects(run('rehearse-machine'),/Refresh spatialHistory.providerRetirement/)
        assert.deepEqual(await snapshot(),before)
        writeFileSync('/review/revision.json',canonicalValue(p))
        grant.manifest=digest(p)
      }
      if(v.passageSource){
        // A valid grant and self-consistent hashes cannot turn the overlay
        // document into the historical child chapter.
        const wrong=structuredClone(p)
        const [edit]=wrong.edits
        edit.value.passageSource.original=p.original
        edit.value.seal=digest({...proof.accessScope,passageSource:edit.value.passageSource})
        wrong.plan.actions[0].finding=edit.finding=digest([edit.assessment,edit.value])
        wrong.review=digest(wrong.plan)
        writeFileSync('/review/revision.json',canonicalValue(wrong))
        grant.manifest=digest(wrong)
        await assert.rejects(run('rehearse-machine'),/Refresh independent access inspection and seal/)
        assert.deepEqual(await snapshot(),before)
        writeFileSync('/review/revision.json',canonicalValue(p))
        grant.manifest=digest(p)
      }
      if(plan.context?.parkingScopes){
        await assert.rejects(run('rehearse-machine'),/Missing parking grants/)
        parkingGrants=plan.context.parkingScopes.map(({sectorId,scope,request})=>
          ({...grant,id:randomUUID(),sector:sectorId,scope,request}))
      }
      if(fixture){
        await assert.rejects(run('rehearse-machine'))
        fixtureManifest=grant.manifest
      }
      if(named)await assert.rejects(run('rehearse-machine'),/Formation destination reader gate is off/)
      const preview=await run('rehearse-machine','',env)
      assert.deepEqual(await snapshot(),before)
      await assert.rejects(run('publish-machine','0'.repeat(64),env))
      assert.deepEqual(await snapshot(),before)
      await run('publish-machine',preview.after,env)
      grant=undefined
      parkingGrants=undefined
      assert.deepEqual((await run('lookup')).actions,plan.actions)
      const after=await snapshot()
      if(v.regionalParking){
        assert.deepEqual(after.filter(s=>s.record.id!==id),before.filter(s=>s.record.id!==id))
        await (await import('./guide-regional-parking.mjs')).checkRegional(db,store,p,before,after,row)
        continue
      }
      if(v.independentArea){
        const parent=v.independentArea.id,ids=plan.actions.map(a=>a.recordId)
        const rest=list=>list.filter(s=>!ids.includes(s.record.id))
        assert.deepEqual(rest(before),rest(after))
        const prior=before.find(s=>s.record.id===parent),next=after.find(s=>s.record.id===parent)
        assert.deepEqual(next.pendingUpdate,prior.pendingUpdate)
        assert.deepEqual(next.contributions,prior.contributions)
        assert.deepEqual(next.record.information,prior.record.information)
        for(const result of projection.rows){
          assert.deepEqual(result.independentArea.binding,v.independentArea)
          assert.equal(result.after,digest(after.find(s=>s.record.id===result.id)))
        }
        if(plan.subject==='walkingNetwork'){
          const index=await new store.constructor(db).explorer(['PUBLIC'])
          const developer=await new store.constructor(db).explorer(['PUBLIC'],'live')
          const points=p.edits.slice(1).flatMap(({value},i)=>value.line.coordinates.slice(i?1:0))
          for(const page of [developer.item(id),index.item(id),index.snapshot({within:plan.sectorId}).items.find(s=>s.id===id),
            index.exportPage({within:plan.sectorId}).items.find(s=>s.id===id)]){
            const {scope,start,end,status,navigation}=page.details.journey
            assert.deepEqual({scope,start,end,status,navigation},
              {scope:'PARTIAL',start:'GAP',end:'GAP',status:'UNKNOWN',navigation:false})
            assert.deepEqual(page.geometry.coordinates,points)
            assert.equal(page.view.record.parkingId,null)
            assert.deepEqual(page.view.record.segmentIds,v.segments.map(ref=>ref.id))
            assert.equal(page.view.record.rockIds?.length??0,0)
          }
          console.log('PASS signed independent partial legs, no navigation and exact saved geometry')
          continue
        }
        assert.deepEqual(prior.record.spatial,v.previous)
      }
      if(v.anchor==='AREA'){
        const ids=plan.actions.map(a=>a.recordId),rest=states=>states.filter(s=>!ids.includes(s.record.id))
        assert.deepEqual(rest(before),rest(after))
        const fresh=new store.constructor(db),index=await fresh.explorer(['PUBLIC'])
        for(const target of projection.rows){
          const stored=after.find(s=>s.record.id===target.id)
          assert.equal(digest(stored),target.after)
          if(v.witness.webCapture){
            assert.deepEqual(target.arrival.witness,v.witness)
            assert.equal(target.arrival.navigation,false)
            const edit=p.edits[plan.actions.findIndex(a=>a.recordId===target.id)]
            assert.deepEqual(stored.record.line,edit.value.line)
            assert.equal(stored.record.sources[0].url,v.witness.webCapture.url)
            assert.equal(stored.record.sources[0].subjectId,v.witness.webCapture.subjectId)
          }
          if(v.previousAnchor){
            assert.deepEqual(stored.record.line,before.find(s=>s.record.id===target.id).record.line)
            assert.deepEqual(target.arrival.previousAnchor,v.previousAnchor)
            console.log('PASS signed unlinked reappraisal of exact path')
          }
          assert.deepEqual(stored.record.sectorIds,v.sector?[v.sector.id]:[])
          assert.equal(stored.record.sectorId,null)
          assert.equal(stored.record.parkingId,null)
          assert.deepEqual(stored.record.segmentIds,[])
          for(const row of [index.item(target.id),index.snapshot({within:plan.sectorId}).items.find(r=>r.id===target.id),
              index.exportPage({within:plan.sectorId}).items.find(r=>r.id===target.id)]){
            assert.deepEqual(row.geometry,target.geography.line??target.geography.spatial.point)
            assert.equal(row.details.arrivalEvidence,v.sector?undefined:true)
          }
        }
        console.log('PASS signed AREA arrival',v.association,ids.length,'public, snapshot and export')
        continue
      }
      const withdrawal=v.withdraw??v.geometry?.withdraw
      if(withdrawal){
        const prior=before.find(x=>x.record.id===id),updated=after.find(x=>x.record.id===id)
        assert.deepEqual(prior.record.spatial,withdrawal.previous)
        assert.deepEqual(updated.contributions,prior.contributions)
        assert.deepEqual(updated.record.sources,prior.record.sources)
        if(withdrawal.sectorPage){
          assert.deepEqual(updated.record.media,prior.record.media)
          assert.deepEqual(updated.record.grouping,prior.record.grouping)
          assert.deepEqual(updated.record.parentId,prior.record.parentId)
          assert.equal((await db.query(retainedRockSQL,[id])).rowCount,0)
          console.log('PASS signed retained rock with independent sector page and closed previous observation')
        }
        assert.equal(updated.record.spatial.precision,'UNKNOWN')
        const old=await db.query('SELECT state FROM climbing.changes WHERE record_id=$1 AND revision=$2',[id,revision])
        assert.deepEqual(old.rows[0].state.record.spatial,withdrawal.previous)
        const index=await store.explorer(['PUBLIC']),editor=await store.explorer(['PUBLIC'],'live')
        for(const row of [index.item(id),editor.item(id),index.snapshot({within:id}).items.find(x=>x.id===id),
            index.exportPage({within:id}).items.find(x=>x.id===id)]){
          assert.equal(row.geometry,null)
          assert.equal(row.extent,null)
          assert.equal(row.view.record.spatial.point,null)
          assert.equal(row.view.ancestors.at(-1).id,plan.sectorId)
        }
        assert(!index.page({bounds:'9.9,19.9,10.1,20.1'}).items.some(x=>x.id===id))
        console.log('PASS signed withdrawal',v.kind,plan.subject,'prior retained, public, editor, saved and bounded views')
      }
      if(plan.subject==='placeTree'){
        const effects=new Map(projection.tree.effects.map(e=>[e.id,e]))
        for(const state of after){
          const effect=effects.get(state.record.id)
          if(effect)assert.equal(digest(state.record),effect.afterRecord)
          else assert.deepEqual(state,before.find(s=>s.record.id===state.record.id))
        }
        assert.equal((await db.query('SELECT record_id FROM climbing.changes WHERE mutation_id=$1',[request])).rowCount,effects.size)
        continue
      }
      if(fixture){
        const ids=plan.actions.map(a=>a.recordId)
        const rest=states=>states.filter(s=>!ids.includes(s.record.id))
        assert.deepEqual(rest(after),rest(before))
        for(const target of projection.rows){
          const stored=after.find(s=>s.record.id===target.id)
          assert.equal(digest(stored),target.after)
          assert.equal(stored.record.stage,'ARCHIVED')
          assert.equal(stored.beforeArchiveStage,'DEVELOPMENT_STARTED')
          assert.equal(target.retirement.origin,p.original)
        }
        assert.equal((await db.query('SELECT count(*)::int n FROM climbing.changes WHERE record_id=ANY($1) AND mutation_id=$2',[ids,p.request])).rows[0].n,ids.length)
        console.log('PASS isolated signed fixture retirement, protected sibling and rollback')
        continue
      }
      const rest=states=>states.filter(s=>s.record.id!==id)
      assert.deepEqual(rest(after),rest(before))
      const stored=after.find(s=>s.record.id===id)
      assert.equal(digest(stored),row.after)
      if(plan.subject==='placeAccess'){
        const old=before.find(s=>s.record.id===id)
        assert.deepEqual(stored.pendingUpdate,old.pendingUpdate)
        if(plan.context?.parkingScopes){
          const source=old.contributions[0].fields.spatial
          assert.deepEqual(stored.record.spatial,{...source,evidenceIds:[
            ...source.evidenceIds,'rockingest:parking:v1',original,p.edits[0].assessment,'access:'+v.status]})
          assert.deepEqual(row.access.spatial,stored.record.spatial)
          assert.deepEqual(row.access.members,v.members)
          assert.deepEqual(stored.contributions,old.contributions)
          assert.deepEqual(stored.derivations,old.derivations)
          assert.deepEqual(after.filter(s=>s.record.id!==id),before.filter(s=>s.record.id!==id))
          const prior=await db.query('SELECT state FROM climbing.changes WHERE record_id=$1 AND revision=$2',[id,revision])
          assert.deepEqual(prior.rows[0].state,old)
          const audit=await db.query('SELECT request FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',['service:rockingest',request])
          assert.deepEqual(audit.rows[0].request.grant.parkingGrants.map(g=>g.sector),v.members.slice(1).map(m=>m.id))
          console.log('PASS signed shared parking, four grants, exact history and rollback')
        }else assert.deepEqual(stored.record.spatial,old.record.spatial)
        assert.deepEqual(stored.record.sectorIds,old.record.sectorIds)
        assert.equal(row.access.seal,v.seal)
        // Normal service writes can retain a previous audience snapshot for
        // the bounded cache interval. Verify the fresh public projection.
        const {ClimbingStore}=await import('../../services/climbing-api/dist/store.js')
        const reader=await new ClimbingStore(db).explorer(['PUBLIC'])
        const view=reader.item(id).view.record
        if(v.repairSource){
          assert.deepEqual(stored.record,{...old.record,revision:old.record.revision+1,sources:row.access.sources})
          assert.equal(view.sources[0].subjectId,v.passageSource.subjectId)
          assert.deepEqual(stored.contributions.slice(0,-1),old.contributions)
          assert.deepEqual(stored.corrections,old.corrections)
        }else if(v.withholdPassages){
          const target=v.withholdPassages.areaId??v.withholdPassages.sectorId
          const rules=view.information.accessRules
          assert.deepEqual(rules.slice(0,-1),old.record.information.accessRules)
          assert.equal(rules.at(-1).text,v.withholdPassages.text)
          if(v.passageSource){
            assert.equal(rules.at(-1).sourceId,v.passageSource.sourceId)
            assert.equal(rules.at(-1).evidenceIds[1],v.passageSource.original)
            assert.equal(reader.item(target).description,before.find(s=>s.record.id===target).record.description)
            for(const sibling of before.filter(s=>s.record.kind==='SECTOR'&&s.record.parentId===id&&s.record.id!==target)){
              assert(!reader.item(sibling.record.id).details.accessNotices.some(n=>n.rule?.id===rules.at(-1).id))
            }
          }
          if(target===id){
            assert.equal(rules.length,v.webPassage?2:3)
            assert.equal(row.access.pendingPreserved,!v.webPassage)
            if(v.webPassage){
              assert.deepEqual(row.access.scope.webPassage,v.webPassage)
              assert.deepEqual(stored.contributions,old.contributions)
              assert.equal((await db.query(webPassageSQL,[id])).rows[0].origin.revision,revision+1)
            }
            assert.equal(row.access.scope.legacy.descriptionSha256,v.withholdPassages.descriptionSha256)
            assert(!reader.item(plan.sectorId).details.accessNotices.some(n=>n.rule?.id===rules.at(-1).id||n.text==='Earlier restrictions'))
          }
          for(const row of [reader.item(target),reader.snapshot({within:target}).items.find(x=>x.id===target),
              reader.exportPage({within:target}).items.find(x=>x.id===target)]){
            assert.equal(row.description,before.find(s=>s.record.id===target).record.description)
            assert(row.details.accessNotices.some(n=>n.placeId===id&&n.rule?.id===rules.at(-1).id))
          }
        }else if(v.notice)assert.deepEqual(view.information.accessRules,[v.notice])
        else assert.equal(view.name,v.name)
        console.log('PASS signed independent access',stored.record.kind,'unchanged drafts, links, rollback and public read')
        continue
      }
      if(plan.subject==='administrative'){
        assert.deepEqual(stored.administrative,row.administrative)
        assert.deepEqual(stored.record,{...before.find(s=>s.record.id===id).record,revision:revision+1})
        const index=await store.explorer(['PUBLIC'],'live')
        for(const view of [index.item(id),index.page({kind:v.kind}).items.find(s=>s.id===id),
          index.snapshot({within:id}).items.find(s=>s.id===id),index.exportPage({within:id}).items.find(s=>s.id===id)]){
          assert.deepEqual(view.details.administrative,row.administrative)
          assert.equal(view.geometry,null)
          assert.equal(view.extent,null)
        }
        console.log('PASS signed administrative assignment, unchanged geometry, receipt and saved projection')
        continue
      }
      if(plan.subject==='sourceMapSpread'){
        if(v.mapPresentation){
          const old=before.find(s=>s.record.id===id)
          assert.deepEqual(stored.record,{...old.record,revision:revision+1})
          assert.deepEqual(stored.providerMedia,old.providerMedia)
          assert.deepEqual(row.previousMapPresentations,old.mapPresentations??[])
          assert.deepEqual(row.mapPresentations,stored.mapPresentations??[])
          assert.equal(row.mapPresentations.length,v.mapPresentation.display?1:0)
          const fresh=new store.constructor(db)
          for(const reader of [await fresh.explorer(['PUBLIC']),await fresh.explorer(['PUBLIC'],'live')]){
            for(const view of [reader.item(id),reader.exportPage({within:id}).items.find(s=>s.id===id)]){
              assert.deepEqual(view.details.mapPresentations??[],
                row.mapPresentations.map(({original,assessment,...shown})=>shown))
              assert.deepEqual(view.view.record.media,stored.record.media)
            }
          }
          console.log('PASS signed map presentation, unchanged originals, saved and live readback')
          continue
        }
        if(v.artwork||v.initialPurpose){
          const old=before.find(s=>s.record.id===id)
          if(v.initialPurpose){
            assert.deepEqual(stored.record.sources,old.record.sources)
            assert.deepEqual(stored.record.media.filter(m=>m.source?.mapId!==v.mapId),old.record.media)
            assert.deepEqual(row.mapViews,v.views.map(({assetId,hash,source})=>({assetId,hash,source})))
          }else assert.deepEqual(stored.record,{...old.record,revision:revision+1})
          assert.deepEqual(stored.providerMedia,old.providerMedia)
          assert.deepEqual(stored.mapPresentations,old.mapPresentations)
          assert.deepEqual(row.previousArtwork,old.artworkPurposes?.find(a=>a.mapId===v.mapId)??null)
          assert.deepEqual(stored.artworkPurposes.at(-1),row.artwork)
          assert.equal(row.artwork.finding,p.edits[0].finding)
          const fresh=new store.constructor(db)
          for(const index of [await fresh.explorer(['PUBLIC']),await fresh.explorer(['PUBLIC'],'live')]){
            for(const item of [index.item(id),index.exportPage({within:id}).items.find(s=>s.id===id)]){
              const purpose=v.initialPurpose??v.artwork.purpose
              const actual=(item.details.artworkPurposes??[]).filter(a=>a.mapId===v.mapId)
              assert.deepEqual(actual,purpose==='UNCLASSIFIED'?[]:row.artwork.references.map(({id,hash})=>
                ({id,hash,purpose,mapId:v.mapId})))
            }
          }
          assert.deepEqual((await run('publish-machine',preview.after,env)).actions,plan.actions)
          assert.deepEqual(await snapshot(),after)
          console.log('PASS signed artwork, preserved record and exact offline references')
          continue
        }
        const views=v.webMap?row.mapViews.map(m=>({...m,byteSize:v.webMap.asset.byteSize})):v.views
        if(v.webMap){
          const {asset,subjectId,purpose,order,caption}=v.webMap
          assert.deepEqual(row.mapViews,[{assetId:asset.assetId,hash:asset.sha256,source:{role:'WEB',sourceId:p.sourceId,
            subjectId,purpose,order,caption,mapId:v.mapId,receipt:asset.receipt,web:asset.web}}])
        }
        if(v.chapter){
          const old=before.find(s=>s.record.id===id)
          assert.deepEqual(row.chapter,v.chapter.binding)
          assert.equal(row.citation.subjectId,row.chapter.subjectId)
          assert.deepEqual(stored.contributions.slice(0,-1),old.contributions)
          assert.deepEqual(stored.record.spatial,old.record.spatial)
          assert.deepEqual(stored.record.sources.filter(s=>s.sourceId!==p.sourceId),old.record.sources)
          assert.deepEqual(stored.record.media.filter(m=>m.source.mapId!==v.mapId),old.record.media)
          const fresh=new store.constructor(db)
          for(const reader of [await fresh.explorer(['PUBLIC']),await fresh.explorer(['PUBLIC'],'live')]){
            for(const page of [reader.item(id),reader.exportPage({within:id}).items.find(s=>s.id===id)]){
              assert.deepEqual(page.provenance.sources.find(s=>s.sourceId===p.sourceId),row.citation)
              assert.deepEqual(page.media.map(m=>m.source),stored.record.media.map(m=>m.source))
            }
          }
          assert.deepEqual((await run('publish-machine',preview.after,env)).actions,plan.actions)
          assert.deepEqual(await snapshot(),after)
          console.log('PASS signed chapter citation and exact pages, saved export, rollback and replay')
          continue
        }
        if(v.edition){
          const old=before.find(s=>s.record.id===id)
          const {citation,...binding}=row.edition
          assert.deepEqual(binding,{...v.edition,assessment:p.edits[0].assessment,original})
          assert.equal(citation.sourceId,p.sourceId)
          assert.deepEqual(stored.contributions.slice(0,-1),old.contributions)
          assert.deepEqual(stored.record.spatial,old.record.spatial)
          assert.deepEqual(stored.record.media.filter(m=>m.source.mapId!==v.mapId),old.record.media)
          assert.deepEqual(row.mapViews,views.map(({assetId,hash,source})=>({assetId,hash,source})))
          await new Promise(resolve=>setTimeout(resolve,store.constructor.WARM.quietMs+100))
          await store.refreshExplorer()
          for(const reader of [await store.explorer(['PUBLIC']),await store.explorer(['PUBLIC'],'live')]){
            for(const page of [reader.item(id),reader.exportPage({within:id}).items.find(s=>s.id===id)]){
              assert.equal(page.revision,revision+1)
              assert.deepEqual(page.provenance.sources.find(s=>s.sourceId===p.sourceId),citation)
              assert.deepEqual(page.media.map(m=>m.source),stored.record.media.map(m=>m.source))
              assert(page.media.filter(m=>m.source.mapId===v.mapId).every(m=>m.attribution.includes(v.edition.purpose)))
            }
          }
          assert.deepEqual((await run('publish-machine',preview.after,env)).actions,plan.actions)
          assert.deepEqual(await snapshot(),after)
          console.log('PASS signed edition, retained originals, both audiences, saved export and replay')
          continue
        }
        if(v.documentPage){
          const old=before.find(s=>s.record.id===id)
          assert.deepEqual(stored.providerMedia,old.providerMedia)
          assert.deepEqual(stored.contributions,old.contributions)
          assert.deepEqual(row.mapViews,views.map(({assetId,hash,source})=>({assetId,hash,source})))
          const audiences=()=>Promise.all([store.explorer(['PUBLIC']),store.explorer(['PUBLIC'],'live')])
          // A preference and its withdrawal can both land between refreshes.
          const pending=(await audiences()).filter(reader=>reader.item(id)?.revision<=old.record.revision)
          if(pending.length){
            await new Promise(resolve=>setTimeout(resolve,store.constructor.WARM.quietMs+100))
            for(const reader of pending)assert.equal(await store.refreshExplorer(),true)
          }
          for(const reader of await audiences()){
            for(const page of [reader.item(id),reader.exportPage({within:id}).items.find(s=>s.id===id)]){
              assert.equal(page.revision,revision+1)
              assert.deepEqual(page.media.find(m=>m.id===v.documentPage.id).source,v.documentPage.source)
              assert.deepEqual(page.media.filter(m=>m.source.mapId===v.mapId).map(m=>m.source),views.map(m=>m.source))
            }
          }
          assert.deepEqual((await run('publish-machine',preview.after,env)).actions,plan.actions)
          assert.deepEqual(await snapshot(),after)
          console.log('PASS signed independent document PAGE, separate groups, both audiences, saved export and replay')
          continue
        }
        if(v.assembly||v.sharePages||v.retainAsFigure){
          const old=before.find(s=>s.record.id===id)
          const assembly=stored.record.media.filter(m=>m.source.mapId===v.mapId)
          assert.deepEqual(row.mapViews,assembly.map(m=>({assetId:m.assetId,hash:m.sha256,source:m.source})))
          assert.equal(assembly.length,3)
          assert.deepEqual(stored.providerMedia,old.providerMedia)
          assert.deepEqual(stored.contributions,old.contributions)
          if(v.assembly){
            const {leaves,reuseFigure}=v.assembly
            assert.deepEqual(row.assembly,v.assembly)
            const suppressed=leaves.flatMap(l=>[l.retireFigure.id,(l.retireDisplay??l.page).id])
            assert.deepEqual(new Set(stored.suppressedMediaIds),new Set(suppressed))
            assert.deepEqual(stored.record.media.filter(m=>m.source.mapId!==v.mapId),
              old.record.media.filter(m=>m.source.mapId!==v.mapId&&!suppressed.includes(m.id)))
            if(reuseFigure)assert.deepEqual(assembly,old.record.media.filter(m=>m.source.mapId===v.mapId))
            assert.deepEqual(assembly.filter(m=>m.source.role==='PAGE').map(m=>m.assetId),leaves.map(l=>l.page.assetId))
          }else if(v.sharePages){
            assert.deepEqual(stored.record.media.filter(m=>m.source.mapId!==v.mapId),old.record.media)
            assert.equal(assembly.filter(m=>m.id.startsWith('guide-leaf:')).length,2)
          }else{
            assert.equal(stored.record.media.length,3)
            assert.equal(assembly.find(m=>m.source.role==='FIGURE').sha256,v.replacePage.hash)
            assert.deepEqual(row.replacedPage,v.replacePage)
          }
          await new Promise(resolve=>setTimeout(resolve,store.constructor.WARM.quietMs+100))
          for(let i=0;i<2;i++)await store.refreshExplorer()
          for(const index of [await store.explorer(['PUBLIC']),await store.explorer(['PUBLIC'],'live')]){
            for(const view of [index.item(id),index.snapshot({within:id}).items.find(s=>s.id===id),
              index.exportPage({within:id}).items.find(s=>s.id===id)]){
              assert.deepEqual(view.media.map(m=>[m.id,m.sha256,m.source]),stored.record.media.map(m=>[m.id,m.sha256,m.source]))
            }
            for(const m of assembly)assert.equal(index.media(m.sha256).assetId,m.assetId)
          }
          assert.deepEqual((await run('publish-machine',preview.after,env)).actions,plan.actions)
          assert.deepEqual(await snapshot(),after)
          const records=(await db.query('SELECT state FROM climbing.changes WHERE record_id=$1 ORDER BY revision',[id])).rows
          assert.equal(records.length,revision+1)
          assert.deepEqual(records.slice(-2).map(r=>r.state),[old,stored])
          console.log('PASS signed map replay',v.assembly?(v.assembly.reuseFigure?'reuse group':'assemble group'):
            v.sharePages?'shared leaves':'retained figure')
          continue
        }
        if(v.replacePage){
          const old=before.find(s=>s.record.id===id)
          assert.deepEqual(row.replacedPage,v.replacePage)
          assert.deepEqual(stored.providerMedia,old.providerMedia)
          assert.deepEqual(stored.contributions,old.contributions)
          assert.deepEqual(stored.suppressedMediaIds,v.webMap?undefined:[v.replacePage.id])
          assert.deepEqual(stored.record.container.guideMaps.mapIds,[v.mapId])
          // Service epochs may reuse the last complete audience snapshot
          // until normal warming. Never accept a partially updated card.
          const audiences=()=>Promise.all([store.explorer(['PUBLIC']),store.explorer(['PUBLIC'],'live')])
          const pending=(await audiences()).filter(reader=>reader.item(id).revision===old.record.revision)
          for(const reader of pending){
            assert.deepEqual(reader.item(id).media.map(m=>m.sha256),[v.replacePage.hash])
            assert.equal(reader.media(v.replacePage.hash).assetId,v.replacePage.assetId)
            for(const view of views)assert.equal(reader.media(view.hash),null)
          }
          if(pending.length){
            await new Promise(resolve=>setTimeout(resolve,store.constructor.WARM.quietMs+100))
            // Each background refresh builds at most one audience.
            for(const reader of pending)assert.equal(await store.refreshExplorer(),true)
          }
          const [index,developer]=await audiences()
          for(const reader of [index,developer]){
            assert.equal(reader.item(id).revision,stored.record.revision)
            assert.equal(reader.media(v.replacePage.hash),null)
            for(const view of views)assert.deepEqual(reader.media(view.hash),{
              provider:'CATALOG',assetId:view.assetId,versionId:null,sha256:view.hash,
              byteSize:view.byteSize,mimeType:'image/jpeg'})
          }
          for(const page of [developer.item(id),index.item(id),index.snapshot({within:id}).items.find(s=>s.id===id),
            index.exportPage({within:id}).items.find(s=>s.id===id)]){
            assert.deepEqual(page.media.map(m=>[m.sha256,m.source]),views.map(m=>[m.hash,m.source]))
            assert(!JSON.stringify(page).includes(v.replacePage.hash))
          }
          const result=await run('publish-machine',preview.after,env)
          assert.deepEqual(result.actions,plan.actions)
          assert.deepEqual(await snapshot(),after)
          const history=await db.query('SELECT state FROM climbing.changes WHERE record_id=$1 ORDER BY revision',[id])
          assert.deepEqual(history.rows.map(r=>r.state),[old,stored])
          if(v.webMap)console.log('PASS signed indexed web map and exact archived asset replay')
          console.log('PASS signed provider map replacement, replay, independent journal, online and saved projections')
        }
        assert.deepEqual(row.mapViews,views.map(({assetId,hash,source})=>({assetId,hash,source})))
        const item=(await store.explorer(['PUBLIC'])).item(id)
        assert.deepEqual(item.media.map(m=>m.source),views.map(m=>m.source))
        assert.deepEqual(stored.record.spatial,before.find(s=>s.record.id===id).record.spatial)
        console.log('PASS signed first map, failed seal, commit, receipt, public page and figure readback')
        continue
      }
      assert.deepEqual(stored.record.spatial,row.geography.spatial)
      if(plan.subject==='walkingNetwork'){
        const index=await new store.constructor(db).explorer(['PUBLIC']),item=index.item(id)
        assert.deepEqual(stored.record.segmentIds,row.geography.segmentIds)
        assert.equal(stored.record.parkingId,row.geography.parkingId)
        if(v.kind==='PATH_SEGMENT'){
          assert.equal(item.details.journey,undefined)
          assert.deepEqual(stored.record.line,v.line)
          assert.deepEqual(item.geometry,v.line)
          assert.equal(stored.record.parkingId,null)
          assert.deepEqual(stored.record.segmentIds,[])
          assert(stored.record.spatial.evidenceIds.includes('access:UNKNOWN'))
          assert.deepEqual(index.snapshot({kind:v.kind}).items.find(x=>x.id===id).geometry,v.line)
          if(v.splitFrom){
            const {id:source,revision,first,last}=v.splitFrom
            assert(stored.record.spatial.evidenceIds.includes(['split',source,revision,first,last].join(':')))
            assert.deepEqual(after.find(s=>s.record.id===source),before.find(s=>s.record.id===source))
            console.log('PASS signed split and unchanged source')
          }
          console.log('PASS signed standalone leg without parking or invented journey')
          continue
        }
        if(v.journey?.endJunction){
          const {segment}=v.journey.endJunction
          assert.deepEqual(after.find(s=>s.record.id===segment.id),before.find(s=>s.record.id===segment.id))
          const developer=await new store.constructor(db).explorer(['PUBLIC'],'live')
          for(const result of [item,developer.item(id),index.snapshot({within:plan.sectorId}).items.find(x=>x.id===id),
            index.exportPage({within:plan.sectorId}).items.find(x=>x.id===id)]){
            const j=result.details.journey
            assert.deepEqual(j.startJunction,v.journey.startJunction)
            assert.equal(j.endJunction.segment.current,true)
            assert.equal(j.endJunction.segment.vertex,segment.vertex)
            assert.equal(j.blocked,true)
            assert.equal(j.navigation,false)
            assert.equal(result.view.record.parkingId,null)
            assert(!result.view.record.rockIds?.length)
            assert(result.view.walks[id].legs.every(l=>l.instruction==='UNVERIFIED'))
          }
          console.log('PASS signed junction, unchanged path and no directions')
        }
        if(v.toward){
          for(const ref of v.toward)assert(stored.record.spatial.evidenceIds.includes('toward:'+ref.id+':'+ref.revision))
          assert(!stored.record.rockIds?.length)
          assert.equal(item.details.journey.navigation,false)
          console.log('PASS signed gap targets retained without arrival')
        }
        if(p.edits[0].value.destinations){
          assert.deepEqual(row.geography.rockIds,p.edits[0].value.destinations.map(d=>d.id))
          assert.deepEqual(stored.record.rockIds,row.geography.rockIds)
        }
        assert.equal(item.details.journey.scope,'PARTIAL')
        assert.equal(item.view.walks[id].legs[0].instruction,'UNVERIFIED')
        assert.deepEqual(index.snapshot({within:plan.sectorId}).items.find(v=>v.id===id).geometry,item.geometry)
        console.log('PASS signed walking preview, failed seal, commit, receipt, public and offline readback')
        continue
      }
      assert.deepEqual(stored.record.spatial.evidenceIds,
        ['rockingest:cartography:v1','basis:'+p.edits[0].value.basis,p.edits[0].assessment,original])
      const index=await new store.constructor(db).explorer(['PUBLIC']),item=index.item(id)
      const {point,footprint,horizontalUncertaintyMetres}=stored.record.spatial
      if(v.placement){
        const prior=before.find(s=>s.record.id===id)
        assert.deepEqual(stored.contributions,prior.contributions)
        assert.deepEqual(prior.record.spatial,v.previous)
        assert.deepEqual(stored.record.climb,prior.record.climb)
        assert.equal(item.geometry,null)
        assert.equal(item.view.ancestors.at(-1).id,v.rock.id)
        assert.deepEqual(item.view.record.spatial,stored.record.spatial)
        const saved=index.snapshot({kind:item.kind}).items.find(x=>x.id===id)
        assert.deepEqual(saved.view.record.spatial,stored.record.spatial)
        assert.equal(saved.view.ancestors.at(-1).id,v.rock.id)
        console.log('PASS signed climb placement, original retained, public and offline readback')
        continue
      }
      const origin=(await db.query(inspectSpatialSQL,[[id]])).rows[0].result
      assert.equal(origin.head,stored.record.revision)
      assert.equal(origin.residentMarker,true)
      assert.equal(origin.events.at(-1).origin,'SIGNED_RESIDENT')
      assert.equal(origin.historyCheck,'MACHINE_CHAIN')
      const replica=await store.replica('rockdev-cache','0',250)
      assert.deepEqual(replica.entries.find(x=>x.id===id).record.spatial,stored.record.spatial)
      const editor=await store.explorer(['PUBLIC'],'live')
      for(const view of [editor.item(id),index.exportPage({within:id}).items.find(x=>x.id===id)]){
        assert.deepEqual(view.geometry,point)
        assert.deepEqual(view.extent,footprint)
        assert.deepEqual(view.view.record.spatial,stored.record.spatial)
      }
      console.log('PASS signed geometry origin, public and developer detail, saved guide and developer replica')
      assert.deepEqual(item.extent,footprint)
      assert.deepEqual(item.geometry,point)
      assert.equal(item.details.horizontalUncertaintyMetres,horizontalUncertaintyMetres)
      assert.equal(item.details.parkingBounds,undefined)
      assert(index.page({q:item.name,kind:item.kind}).items.some(r=>r.id===id))
      assert(index.page({mode:'TREE',parent:item.parentId}).items.some(r=>r.id===id))
      const offline=index.snapshot({kind:item.kind}).items.find(r=>r.id===id)
      assert.deepEqual(offline.geometry,item.geometry)
      assert.deepEqual(offline.extent,item.extent)
      if(footprint?.type==='MultiPolygon'){
        const hits=bounds=>index.page({bounds}).items.some(r=>r.id===id)
        assert(hits('1.7,1.1,1.8,1.2'))
        assert(hits('10.5,19.1,10.6,19.2'))
        assert(!hits('4,5,5,6'))
      }
    }
  }finally{server.close()}
}
