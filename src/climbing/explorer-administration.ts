import {siteFrame} from '../map/container-zoom.js'

type Decision={recordId:string;request:string;members:{country:string;region:string|null}[]}
type Row={id:string;kind:string;details?:Record<string,unknown>;lifecycle?:string;geometry?:unknown;extent?:unknown}
export type AdministrativeScope={
  recordId:string|null
  request:string|null
  members:Decision['members']|null
  matches:number
  descendants:boolean
  mix:{BOULDERING:number;SPORT:number;TRAD:number;UNKNOWN:number}
  bounds:[number,number,number,number]|null
}

// Only owner-projected rows (including saved snapshots) enter this reader.
// null = no review, [] = a reviewed unknown. Keep these distinct throughout.
const decision=(row:Row)=>row.details?.administrative as Decision|undefined
export function reviewedDistrict(row:Row,area:string){
  return decision(row)?.members.some(m=>m.country===area||m.region===area)
}

// Scope summaries belong to the result set, never to the canonical record.
// A folded ancestor can lead to several different signed decisions. Keep a
// separate count and camera frame for each, without assigning it to the root.
export function addScope(scopes:Map<string|null,AdministrativeScope>,row:Row,count:boolean,descendant:boolean){
  const review=decision(row),key=review?.recordId??null
  let scope=scopes.get(key)
  if(!scope){
    scope={recordId:key,request:review?.request??null,members:review?.members??null,
      matches:0,descendants:false,mix:{BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0},bounds:null}
    scopes.set(key,scope)
  }
  if(count)scope.matches++
  if(descendant)scope.descendants=true
  if(row.lifecycle==='ARCHIVED'||row.lifecycle==='BUSTED')return
  if(row.kind==='PROBLEM')scope.mix.BOULDERING++
  if(row.kind==='ROUTE'){
    const style=row.details?.protectionStyle
    if(style==='SPORT'||style==='MIXED')scope.mix.SPORT++
    if(style==='TRAD'||style==='MIXED')scope.mix.TRAD++
    if(style!=='SPORT'&&style!=='TRAD'&&style!=='MIXED')scope.mix.UNKNOWN++
  }
  if(!['REGION','AREA','SECTOR','BOULDER','CLIFF'].includes(row.kind))return
  const shape=row.geometry as {type:string;coordinates:[number,number]}|null
  const radius=row.details?.horizontalUncertaintyMetres
  const frame=siteFrame(row.kind,shape?.type==='Point'?shape.coordinates:undefined,row.extent,
    row.details?.approximate&&typeof radius==='number'?radius:null)
  if(!frame)return
  const [[w,s],[e,n]]=frame,b=scope.bounds
  scope.bounds=b?[Math.min(w,b[0]),Math.min(s,b[1]),Math.max(e,b[2]),Math.max(n,b[3])]:[w,s,e,n]
}

export function foldedScopes(root:Row,scopes?:Map<string|null,AdministrativeScope>){
  if(!scopes?.size||scopes.size===1&&scopes.has(decision(root)?.recordId??null))return {}
  return {administrativeScopes:[...scopes.values()]}
}
