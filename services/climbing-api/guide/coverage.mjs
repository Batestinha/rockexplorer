/** Attach only summary counts to the authorized guide snapshot. Never send private investigation text. */
export function projectCoverage(snapshot, reports, scope){
  const editions=new Set(snapshot.books.map(b=>b.id))
  const bySector=new Map()
  for(const report of reports){
    if(report.contract!=='rockexplorer.guide-verification.v1'||bySector.has(report.sectorId))
      throw Error('Expected one current owner verification per sector')
    bySector.set(report.sectorId,report)
  }
  for(const id of Object.keys(scope))if(!editions.has(id))throw Error('Unknown guide')
  return {...snapshot,books:snapshot.books.map(book=>{
    const sectors=scope[book.id]
    if(!sectors)return book
    if(new Set(sectors).size!==sectors.length||!sectors.length)throw Error('Invalid coverage scope')
    const checks={...book.checks}
    const keys=['sectors','checked','verified','mapped','directions','withheld','undocumented','unresolved',
      'not_applicable','rocks','positioned','eligible','queued','paired']
    for(const k of keys)checks['guide_'+k]=0
    checks.guide_sectors=sectors.length
    for(const id of sectors){
      const report=bySector.get(id)
      if(!report)continue
      checks.guide_checked++
      if(report.verified)checks.guide_verified++
      for(const k of ['rocks','positioned','eligible','queued','paired'])checks['guide_'+k]+=report.counts[k]
      for(const a of report.approaches){
        if(!['mapped','directions','withheld','undocumented','unresolved','not_applicable'].includes(a))
          throw Error('Unexpected access status')
        checks['guide_'+a]++
      }
    }
    return {...book,checks}
  })}
}

// Run during private manifest assembly before the existing signing step.
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {pathToFileURL} from 'node:url'

export function projectCurrent(db,manifest,scope,ownerRevisions){
  if(manifest.contract!=='rockdb.private-topos.v1'||!manifest.coverage)throw Error('Missing private coverage')
  const latest=db.prepare('SELECT report FROM verification WHERE sector=? ORDER BY rowid DESC LIMIT 1')
  const reports=[]
  for(const sector of new Set(Object.values(scope).flat())){
    const row=latest.get(sector)
    if(!row)continue
    const report=JSON.parse(row.report)
    if(!report.revisions||!Object.hasOwn(report.revisions,sector)||
      Object.entries(report.revisions).some(([id,n])=>ownerRevisions[id]!==n))continue
    reports.push(report)
  }
  return {...manifest,coverage:projectCoverage(manifest.coverage,reports,scope)}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {manifest,scope,ownerRevisions}=JSON.parse(readFileSync(0,'utf8'))
  const db=new DatabaseSync(process.argv[2],{readOnly:true})
  try{process.stdout.write(JSON.stringify(projectCurrent(db,manifest,scope,ownerRevisions)))}finally{db.close()}
}
