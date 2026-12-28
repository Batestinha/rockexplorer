/** Compare a private reader chapter with observed member views. No write or approval path. */
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

function single(rows,key){
  const found=rows.filter(key)
  if(found.length!==1)throw Error('Missing or duplicate member observation')
  return found[0]
}
const clean=s=>String(s??'').normalize('NFKC').replace(/[’′]/g,"'").trim().toLowerCase()
const hash=s=>/^[0-9a-f]{64}$/.test(s)
export function compareChapter(review,member,owners){
  if(review.contract!=='rockingest.chapter-review.v1'||!review.reviewOnly||
     review.stage!=='DEVELOPMENT_ADVANCED'||member.fail||member.chapter.errors.length)
    throw Error('Incomplete input')
  const {views,placement}=member.chapter
  const records=new Map(owners.map(r=>[r.id,r]))
  if(records.size!==owners.length)throw Error("Duplicate owner")
  const sectors=review.sectors.map(s=>{
    if(!s.id)return {name:s.name,unresolved:true}
    const checks=single(placement,p=>p.sectorId===s.id).checks
    const screens=[1440,412].map(width=>{
      const v=single(views,x=>x.id===s.id&&x.width===width)
      const map=single(checks,x=>x.width===width)
      const markers=new Set(map.views.filter(x=>x.stable).flatMap(x=>x.rendered))
      const rocks=new Map(v.rocks.map(x=>[x.id,x]))
      if(rocks.size!==v.rocks.length||rocks.has(null))throw Error('Duplicate or absent boulder ID')
      const matches=[]
      for(const row of s.entries){
        if(!row.ownerRock||!row.name||!row.label||!row.photoCandidates?.length)continue
        const rock=rocks.get(row.ownerRock)
        if(!rock||rock.failed)continue
        const parent=records.get(row.ownerRock)
        const owner=records.get(row.owner)
        if(!owner||owner.revision!==row.revision||owner.parent!==row.ownerRock||parent?.parent!==s.id)
          throw Error('Stale owner')
        const observed=[]
        for(const m of parent.media??[]){
          if(!hash(m.sha256)||!row.photoCandidates.includes(m.sha256)||m.kind!=='TOPO'||m.status!=='READY')continue
          const routes=m.publication?.routes??[]
          const linked=routes.filter(r=>r.climbId===row.owner)
          if(linked.length!==1||!linked[0].labelDrawn||!linked[0].inkPixels)continue
          const number=clean(linked[0].number)
          if(!number||routes.filter(r=>clean(r.number)===number).length!==1)continue
          for(const pic of rock.images){
            if(!pic.media.some(x=>x.sha===m.sha256))continue
            const labels=pic.legend.filter(([n])=>clean(n)===number)
            if(labels.length===1&&clean(labels[0][1])===clean(row.name))
              observed.push({sha:m.sha256,number,printed:number===clean(row.label)})
          }
        }
        if(observed.length)matches.push({source:row.source,marker:markers.has(row.ownerRock),observed})
      }
      return {width,matches,rocks:rocks.size,failed:v.rocks.filter(r=>r.failed).map(r=>r.id),
        galleries:v.rocks.reduce((n,r)=>n+(r.images?.length??0),0),
        maps:v.maps.flatMap(m=>m.media.map(x=>x.sha??null)),mapButtons:v.maps.reduce((n,m)=>n+m.links,0),
        opening:map.openingVisible,unplaced:map.unplaced,notSeen:map.missing,
        accessText:v.written&&!v.empty,steps:v.steps}
    })
    const both=screens[0].matches.flatMap(r=>{
      const other=screens[1].matches.find(t=>t.source===r.source)
      const shared=r.observed.filter(o=>other?.observed.some(v=>v.sha===o.sha&&v.number===o.number))
      return shared.length?[{...r,observed:shared}]:[]
    })
    const bothPlaced=both.filter(r=>r.marker&&screens[1].matches.some(t=>t.source===r.source&&t.marker))
    const maps=screens[0].maps
    return {name:s.name,id:s.id,screens,matchingLegends:both.map(r=>r.source),
      renumbered:both.filter(r=>!r.observed.some(v=>v.printed)).map(r=>r.source),
      alsoRendered:bothPlaced.map(r=>r.source),sameMapBytes:maps.length>0&&maps.every(hash)&&
        JSON.stringify(maps)===JSON.stringify(screens[1].maps)}
  })
  return {contract:'rockexplorer.chapter-observation.v1',edition:review.edition,chapter:review.chapter,
    ownerDigest:review.ownerDigest,sectors,complete:false}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const load=i=>JSON.parse(readFileSync(process.argv[i],'utf8'))
  console.log(JSON.stringify(compareChapter(load(2),load(3),load(4)),null,2))
}
