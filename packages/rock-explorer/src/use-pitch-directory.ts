import type { Context } from '@rock/contract'
import { useRead, type Item, type PageData } from './records'
import { browsePath } from './visibility'
import { readSector } from './guide'
import { pitchDirectory, type PitchLink } from './pitch-directory'

// A filtered search page may omit all the routes. Ask the same scoped
// inventory used by the sector guide, once per physical parent, never per pitch.
// The saved catalogue implements the same query. Never use a global name cache.
async function directories(key:string,read:(url:string)=>Promise<PageData>){
  const jobs:[string,string][]=JSON.parse(key)
  const links=new Map<string,PitchLink>()
  async function next(){
    while(jobs.length){
      const [rock,path]=jobs.shift()!
      try{
        const page=await readSector(path,read)
        for(const [id,link] of pitchDirectory(rock,page.items))links.set(id,link)
      }catch(error){
        if(error instanceof Error && error.name==='AbortError')throw error
        // A missing saved branch cannot identify its routes.
      }
    }
  }
  await Promise.all([next(),next()])
  return links
}

export function usePitchDirectory(ctx:Context,rows:readonly Item[],formation?:string){
  const parents=new Set<string>()
  if(formation)parents.add(formation)
  for(const row of rows)if(row.kind==='PITCH'&&row.parentId&&row.details.climb?.routeId)parents.add(row.parentId)
  const paths=Array.from(parents).sort().map(id=>[id,browsePath('items',
    new URLSearchParams({related:id,mode:'FLAT',limit:'5000'}),ctx.access)])
  return useRead<Map<string,PitchLink>,PageData>(ctx,paths.length?JSON.stringify(paths):null,{load:directories})
}

export function matchingPitch(row:Item,links?:Map<string,PitchLink>){
  if(row.kind!=='PITCH')return
  const link=links?.get(row.id)
  if(link && link.owner.id===row.details.climb?.routeId && link.owner.parentId===row.parentId)return link
}
