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
const exact=(xs,ys)=>xs.length===ys.length && new Set(xs).size===xs.length && xs.every(x=>ys.includes(x))
function require(ok,msg){if(!ok)throw new Error(msg)}
export function accessStatus(a){
  if(!a?.evidenceIds?.length)return 'unresolved'
  if(a.status==='not_applicable'||a.status==='undocumented')return a.reason?.trim()?a.status:'unresolved'
  if(!a.start?.trim()||!a.destination?.trim()||!a.directions?.trim()||a.restrictionsChecked!==true)
    return 'unresolved'
  if(a.status==='directions')return 'directions'
  if(a.status!=='mapped'||!a.networkChecked||!a.ownerProof||!a.boundaryVerified||
      !a.parkingVerified||!a.memberVisible||!Array.isArray(a.segments)||!a.segments.length)return 'unresolved'
  let node=a.startId
  const seen=new Set([node])
  for(const s of a.segments){
    if(!node||s.from!==node||!s.to||seen.has(s.to)||!s.verified||s.restricted||
      !Array.isArray(s.points)||s.points.length<2||!s.points.every(point))return 'unresolved'
    if(JSON.stringify(s.points[0])!==JSON.stringify(a.nodes?.[s.from])||
       JSON.stringify(s.points.at(-1))!==JSON.stringify(a.nodes?.[s.to]))return 'unresolved'
    node=s.to
    seen.add(node)
  }
  return node===a.entranceId?'mapped':'unresolved'
}

export function verify(input){
  const {records,sectorId,member,receipt,expected,access=[]}=input
  require(receipt?.committed===true && receipt.ownerMutation && digest.test(receipt.hash) &&
    receipt.verified===records.length && input.mutation===receipt.ownerMutation,'unbound owner readback')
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
  if(!point(summary?.geometry)||!member?.checks?.some(c=>c.url?.includes(sectorId)&&c.urlMap?.includes('view=map')))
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
  let maps=0
  for(const m of sector.media??[]){
    if(m.kind!=='SOURCE_MAP'||m.status!=='READY')continue
    maps++
    if(!member?.sheets?.some(s=>s[1]===m.sha256))issue('topography','guide-map-unconfirmed',sector,'RockExplorer')
  }
  if(!maps&&expected?.maps!==0)issue('topography','check-guide-maps')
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
      for(const id of assigned)linked.add(id)
      if(!member?.marked?.some(x=>x.sha===m.sha256&&x.id===r.id))
        issue('topography','photo-render-unconfirmed',r,'RockExplorer')
      if(!m.id.startsWith('guide-photo:')&&!expected?.marked?.includes(m.sha256))continue
      const key=hash([r.id,m.sha256,[...assigned].sort()])
      eligible.add(key)
      const paired=(r.media??[]).some(t=>t.status==='READY'&&t.publication?.originalSha256===m.sha256&&
        exact(t.publication.routes.map(l=>l.climbId),assigned)&&t.publication.routes.every(l=>l.inkPixels>0&&l.labelDrawn))
      if(!paired)tasks.push({key,photo:m.sha256,rock:r.id,revision:r.revision,climbIds:assigned,assetId:m.assetId})
    }
  }
  for(const c of climbs)if(!linked.has(c.id)&&!expected?.unillustrated?.includes(c.id))
    issue('topography','no-confirmed-marked-photo',c)
  const approaches=access.length?access.map(accessStatus):['unresolved']
  if(approaches.some(x=>x==='unresolved'||x==='undocumented'))issue('access','verify-access')
  const counts={climbs:climbs.length,rocks:rocks.length,positioned:positioned.length,maps,paired:linked.size,
    eligible:eligible.size,queued:tasks.length}
  return {contract:'rockexplorer.guide-verification.v1',sectorId,mutation:receipt.ownerMutation,
    evidence:hash(input),counts,approaches,findings,tasks,verified:findings.length===0}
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
    db.prepare('INSERT INTO verification VALUES(?,?,?,?,?)').run(report.evidence,report.sectorId,
      report.mutation,JSON.stringify(report),Date.now())
    const queue=db.prepare("INSERT OR IGNORE INTO trace VALUES(?,?,?,'pending',?,NULL)")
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
