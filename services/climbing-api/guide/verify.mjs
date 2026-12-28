/** RockExplorer's offline verifier runs on bounded owner readbacks and authenticated member probes.
 * It cannot grant an import, accept a source claim, modify a record or promote a tracing. */
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const digest=/^[a-f0-9]{64}$/
const point=p=>p?.type==='Point'&&p.coordinates?.length===2 &&
  p.coordinates.every((x,i)=>Number.isFinite(x)&&Math.abs(x)<=(i?90:180))
const exact=(xs,ys)=>xs.length===ys.length && new Set(xs).size===xs.length && new Set(ys).size===ys.length && xs.every(x=>ys.includes(x))
function require(ok,msg){if(!ok)throw new Error(msg)}
export function accessStatus(a){
  if(!Array.isArray(a?.evidenceIds)||!a.evidenceIds.length||!a.evidenceIds.every(x=>typeof x==='string'&&x.trim()))return 'unresolved'
  if(a.status==='withheld')return a.reason?.trim()&&a.restrictionsChecked===true&&
    !['directions','segments','coordinates','nodes','route','geometry'].some(k=>Object.hasOwn(a,k))?'withheld':'unresolved'
  if(a.status==='not_applicable'||a.status==='undocumented')return a.reason?.trim()?a.status:'unresolved'
  if(!a.start?.trim()||!a.destination?.trim()||!a.directions?.trim()||a.restrictionsChecked!==true)
    return 'unresolved'
  if(a.status==='directions')return 'directions'
  if(a.status!=='mapped'||a.networkChecked!==true||!digest.test(a.ownerProof)||a.boundaryVerified!==true||
      a.parkingVerified!==true||a.memberVisible!==true||!Array.isArray(a.segments)||!a.segments.length)return 'unresolved'
  let node=a.startId
  const seen=new Set([node]),visited=new Set()
  for(const s of a.segments){
    if(!node||s.from!==node||!s.to||seen.has(s.to)||s.verified!==true||s.restricted!==false||
      !Array.isArray(s.points)||s.points.length<2||!s.points.every(point))return 'unresolved'
    if(JSON.stringify(s.points[0])!==JSON.stringify(a.nodes?.[s.from])||
       JSON.stringify(s.points.at(-1))!==JSON.stringify(a.nodes?.[s.to]))return 'unresolved'
    for(const pt of s.points.slice(visited.size?1:0)){
      const key=JSON.stringify(pt.coordinates)
      if(visited.has(key))return 'unresolved'
      visited.add(key)
    }
    node=s.to
    seen.add(node)
  }
  return node===a.entranceId?'mapped':'unresolved'
}

function onBoundary(pt,polygon){
  if(polygon?.type!=='Polygon'||!Array.isArray(polygon.coordinates?.[0]))return false
  const ring=polygon.coordinates[0]
  if(ring.length<4||JSON.stringify(ring[0])!==JSON.stringify(ring.at(-1)))return false
  const [x,y]=pt
  return ring.slice(1).some(([a,b],i)=>{
    const [u,v]=ring[i]
    const dx=u-a,dy=v-b,len=dx*dx+dy*dy
    if(!len)return false
    const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/len))
    return Math.hypot(x-a-t*dx,y-b-t*dy)<=1e-8
  })
}

function matchesOwner(a,byId,sector){
  const approach=byId.get(a.id),parking=byId.get(a.parkingId)
  if(approach?.kind!=='APPROACH'||approach.sectorId!==sector.id||approach.parkingId!==parking?.id||
    parking?.kind!=='PARKING'||parking.parkingEstimate||!point(parking.spatial?.point)||
    approach.segmentIds?.length!==a.segments.length)return false
  if(JSON.stringify(parking.spatial.point.coordinates)!==JSON.stringify(a.nodes[a.startId].coordinates)||
    !onBoundary(a.nodes[a.entranceId].coordinates,sector.spatial?.footprint))return false
  return a.segments.every((s,i)=>{
    const r=byId.get(s.id)
    return r?.kind==='PATH_SEGMENT'&&r.line?.type==='LineString'&&approach.segmentIds[i]===s.id&&
      JSON.stringify(r.line.coordinates)===JSON.stringify(s.points.map(p=>p.coordinates))
  })
}

function mapCheck(c,id){
  try{
    const list=new URL(c.url,'https://local/').searchParams
    const map=new URL(c.urlMap,'https://local/').searchParams
    return list.get('selected')===id&&map.get('view')==='map'&&
      (map.get('selected')===id||map.get('guideMap')?.split('/')[0]===id)
  }catch{return false}
}

export function verify(input){
  const {records,sectorId,member,receipt,expected,access=[]}=input
  require(receipt?.committed===true && receipt.ownerMutation && digest.test(receipt.hash) &&
    receipt.verified===records.length && input.mutation===receipt.ownerMutation,'unbound owner readback')
  require(records.every(x=>Number.isSafeInteger(x.record?.revision)&&x.record.revision>0),'missing record revision')
  const rows=records.map(x=>x.record).filter(r=>r.stage!=='ARCHIVED')
  const byId=new Map(rows.map(r=>[r.id,r]))
  const sector=byId.get(sectorId)
  require(byId.size===rows.length && sector?.kind==='SECTOR','ambiguous owner')
  const rocks=rows.filter(r=>r.parentId===sectorId&&['BOULDER','CLIFF'].includes(r.kind))
  const climbs=rows.filter(r=>['PROBLEM','ROUTE'].includes(r.kind)&&r.climb?.sectorId===sectorId)
  const ids=new Set(climbs.map(r=>r.id))
  const tasks=[],linked=new Set(),findings=[]
  function issue(subject,code,r=sector,owner='Rockingest',severity='gap'){
    findings.push({subject,code,owner,severity,recordId:r.id,revision:r.revision})
  }
  const catalog=member?.catalog?.filter(x=>x.sector===sector.name)
  const summary=catalog?.length===1?catalog[0]:null
  const positioned=rocks.filter(r=>point(r.spatial?.point))
  if(!member?.ok||!member.mobile||member.issues?.length||member.status?.length||!summary||
    !member.marked?.some(x=>x.width>=900)||!member.marked?.some(x=>x.width<=600))
    issue('context','member-probe-incomplete',sector,'RockExplorer','error')
  if(!point(summary?.geometry)||!member?.checks?.some(c=>mapCheck(c,sectorId)))
    issue('geography','sector-not-confirmed-on-map',sector,'RockExplorer')
  if(!member?.drilldown?.some(d=>d.id===sectorId&&d.desktop&&d.mobile))
    issue('geography','cluster-expansion-unchecked',sector,'RockExplorer')
  if(!summary||summary.located!==positioned.length||summary.geometryCompared!==positioned.length||
    summary.rocks!==rocks.length||summary.problems!==climbs.filter(r=>r.kind==='PROBLEM').length||
    (summary.routes??0)!==climbs.filter(r=>r.kind==='ROUTE').length)
    issue('climbing','projected-count-mismatch',sector,'RockExplorer','error')
  if(!Array.isArray(expected?.climbIds)||!exact(expected.climbIds,[...ids]))
    issue('climbing','source-coverage-pending')
  for(const r of climbs){
    const rock=r.climb.rockId&&byId.get(r.climb.rockId)
    if(!rock||rock.parentId!==sectorId||r.parentId!==rock.id)issue('climbing','physical-parent-unconfirmed',r)
  }
  const revisions=Object.fromEntries([sector,...rocks,...climbs].map(r=>[r.id,r.revision]))
  // Count guide views, not catalog assets. A figure and its full page share a map ID.
  const media=(sector.media??[]).filter(m=>m.status==='READY')
  const sources=media.filter(m=>m.kind==='SOURCE_MAP')
  const mapIds=[...new Set(sources.map(m=>m.source?.mapId??m.id))]
  const views=expected?.mapViews??[]
  const maps=views.length
  if(!Number.isInteger(expected?.maps)||maps!==expected.maps||
      !exact(views.flatMap(v=>v.mapIds??[]),mapIds)||new Set(views.map(v=>v.sha)).size!==maps)
    issue('topography','check-guide-maps')
  for(const view of views){
    const inputs=sources.filter(m=>view.mapIds?.includes(m.source?.mapId??m.id))
    const pages=view.pages??[]
    const marked=media.some(m=>m.sha256===view.sha&&m.provider==='CATALOG')
    if(!marked||!digest.test(view.sha)||!inputs.length||!pages.length||!exact(pages,pages)||
      !pages.every(n=>Number.isSafeInteger(n)&&n>0&&inputs.some(m=>m.source?.page===n))||
      !inputs.every(m=>pages.includes(m.source?.page))||
      (pages.length===1&&!inputs.some(m=>m.sha256===view.sha))||
      (pages.length>1&&(!digest.test(view.joinProof)||!Array.isArray(view.inputs)||
        !exact(view.inputs,inputs.filter(m=>m.source?.role==='PAGE').map(m=>m.sha256))||
        view.inputs.length!==pages.length||view.inputs.some((h,i)=>!inputs.some(m=>m.sha256===h&&m.source?.page===pages[i])))))
      issue('topography','guide-map-binding-unconfirmed')
    const keys=view.keys??[]
    if(typeof view.numbered!=='boolean'||view.numbered!==Boolean(keys.length)||
      new Set(keys.map(k=>k.label)).size!==keys.length||
      keys.some(k=>!k.label?.trim()||!rocks.some(r=>r.id===k.id&&r.revision===k.revision&&point(r.spatial?.point))))
      issue('geography','map-key-unconfirmed')
    const seen=member?.maps?.filter(x=>x.id===sector.id&&x.sha===view.sha)??[]
    if(!seen.some(x=>x.width>=900)||!seen.some(x=>x.width<=600))
      issue('topography','guide-map-unconfirmed',sector,'RockExplorer')
  }
  const eligible=new Set()
  for(const r of [sector,...rocks]){
    if(r!==sector){
      if(!point(r.spatial?.point))issue('geography','no-supported-position',r)
      else if(r.spatial.precision!=='PRECISE'&&!(r.spatial.horizontalUncertaintyMetres>0))
        issue('geography','estimate-without-radius',r)
      if(!member?.allRocks?.some(t=>t[0]===r.id))issue('climbing','not-in-member-view',r,'RockExplorer')
    }
    for(const m of r.media??[]){
      if(m.kind!=='PHOTO'||m.status!=='READY'||m.provider!=='CATALOG'||m.documentaryPhoto||
         m.imageView?.role==='CLEANED'||m.preparation?.outcome==='CLEANED'||m.publication)continue
      const assigned=m.problemIds??[]
      if(!assigned.length||!digest.test(m.sha256)||!exact(assigned,assigned)||
         assigned.some(id=>!ids.has(id)||(r!==sector&&byId.get(id).climb.rockId!==r.id))){
        issue('topography','photo-association-uncertain',r)
        continue
      }
      if(!m.id?.startsWith('guide-photo:')&&!expected?.marked?.includes(m.sha256)){
        issue('topography','markings-unconfirmed',r)
        continue
      }
      for(const id of assigned)linked.add(id)
      const views=member?.marked?.filter(x=>x.sha===m.sha256&&x.id===r.id)??[]
      const expectedRows=assigned.map(id=>{
        const climb=byId.get(id)
        return JSON.stringify([climb.printedLabel??'',climb.name])
      })
      const hasRows=x=>Array.isArray(x.rows)&&exact(expectedRows,x.rows.map(row=>JSON.stringify(row)))
      if(!views.some(x=>x.width>=900&&hasRows(x))||!views.some(x=>x.width<=600&&hasRows(x)))
        issue('topography','photo-render-unconfirmed',r,'RockExplorer')
      const key=hash([sectorId,r.id,r.revision,m.sha256,m.assetId,[...assigned].sort().map(id=>[id,revisions[id]])])
      if(eligible.has(key))continue
      eligible.add(key)
      const paired=(r.media??[]).some(t=>t.status==='READY'&&t.publication?.originalSha256===m.sha256&&
        exact(t.publication.routes.map(l=>l.climbId),assigned)&&t.publication.routes.every(l=>l.inkPixels>0&&l.labelDrawn))
      if(!paired)tasks.push({key,photo:m.sha256,rock:r.id,revision:r.revision,climbIds:assigned,assetId:m.assetId})
    }
  }
  for(const c of climbs)if(!linked.has(c.id)&&!expected?.unillustrated?.includes(c.id))
    issue('topography','no-confirmed-marked-photo',c)
  const approaches=access.length?access.map(a=>{
    const status=accessStatus(a)
    if(status==='withheld'&&(!member?.withheld?.some(x=>x.sectorId===sectorId&&x.desktop===true&&x.mobile===true&&
      x.reason===a.reason)||rows.some(r=>r.kind==='APPROACH'&&r.sectorId===sectorId)))return 'unresolved'
    if(status==='mapped'&&!matchesOwner(a,byId,sector))return 'unresolved'
    if(status==='mapped'){
      for(const id of [a.id,a.parkingId,...a.segments.map(s=>s.id)])revisions[id]=byId.get(id).revision
    }
    if(status==='mapped'&&!member?.approaches?.some(probe=>probe.id===a.id&&probe.sectorId===sectorId&&
      probe.proofSha256===a.ownerProof&&probe.desktop===true&&probe.mobile===true&&
      probe.geometrySha256===hash(a.segments.map(s=>s.points.map(p=>p.coordinates)))))return 'unresolved'
    if(status==='directions'&&!member?.directions?.some(probe=>probe.sectorId===sectorId&&
      probe.text===a.directions&&probe.desktop===true&&probe.mobile===true))return 'unresolved'
    return status
  }):['unresolved']
  if(approaches.some(x=>x==='unresolved'||x==='undocumented'))issue('access','verify-access')
  const counts={climbs:climbs.length,rocks:rocks.length,positioned:positioned.length,maps,paired:linked.size,
    eligible:eligible.size,queued:tasks.length}
  return {contract:'rockexplorer.guide-verification.v1',sectorId,mutation:receipt.ownerMutation,
    revisions,evidence:hash(input),counts,approaches,findings,tasks,verified:findings.length===0}
}

export function record(db,report){
  db.exec(`CREATE TABLE IF NOT EXISTS verification(
    evidence TEXT PRIMARY KEY,sector TEXT,mutation TEXT,report TEXT,created INTEGER);
    CREATE TABLE IF NOT EXISTS trace(
    id TEXT PRIMARY KEY,sector TEXT,photo TEXT,state TEXT,request TEXT,result TEXT);
    CREATE TABLE IF NOT EXISTS feedback(
    id TEXT PRIMARY KEY,evidence TEXT,owner TEXT,finding TEXT);
    BEGIN IMMEDIATE;`)
  try{
    if(db.prepare('SELECT 1 FROM verification WHERE evidence=?').get(report.evidence)){
      db.exec('ROLLBACK')
      return false
    }
    const prior=db.prepare('SELECT report FROM verification WHERE sector=? ORDER BY rowid DESC LIMIT 1').get(report.sectorId)
    if(prior){
      const previous=JSON.parse(prior.report)
      for(const [id,n] of Object.entries(previous.revisions??{})){
        require(!Object.hasOwn(report.revisions,id)||report.revisions[id]>=n,'stale readback')
        if(!Object.hasOwn(report.revisions,id))
          require(report.revisions[report.sectorId]>previous.revisions[report.sectorId],'missing child without new sector review')
      }
    }
    db.prepare('INSERT INTO verification VALUES(?,?,?,?,?)').run(report.evidence,report.sectorId,
      report.mutation,JSON.stringify(report),Date.now())
    const current=new Set(report.tasks.map(t=>t.key))
    const supersede=db.prepare("UPDATE trace SET state='superseded' WHERE id=? AND state IN ('pending','review')")
    for(const row of db.prepare("SELECT id FROM trace WHERE sector=? AND state IN ('pending','review')").all(report.sectorId))
      if(!current.has(row.id))supersede.run(row.id)
    const queue=db.prepare("INSERT INTO trace VALUES(?,?,?,'pending',?,NULL) ON CONFLICT(id) DO UPDATE SET state='pending',result=NULL,request=excluded.request WHERE trace.state='superseded'")
    for(const task of report.tasks)queue.run(task.key,report.sectorId,task.photo,JSON.stringify(task))
    const feedback=db.prepare('INSERT OR IGNORE INTO feedback VALUES(?,?,?,?)')
    for(const finding of report.findings)
      feedback.run(hash([report.evidence,finding]),report.evidence,finding.owner,JSON.stringify(finding))
    db.exec('COMMIT')
    return true
  }catch(error){db.exec('ROLLBACK');throw error}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  process.umask(0o077)
  const report=verify(JSON.parse(readFileSync(0,'utf8')))
  const db=new DatabaseSync(process.argv[2])
  try{record(db,report)}finally{db.close()}
  console.log(JSON.stringify({sector:report.sectorId,coverage:report.counts,findings:report.findings.length,
    access:report.approaches,verified:report.verified}))
}
