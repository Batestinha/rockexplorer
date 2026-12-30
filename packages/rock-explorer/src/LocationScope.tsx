import {createContext,useContext,useMemo,type ReactNode} from 'react'
import type {Context} from '@rock/contract'
import {useRead,type PageData,type ReadOptions} from './records'
import {readRoots} from './geography'
import {browsePath} from './visibility'
import {levels} from './location-filter'
import {loadLocations,locationPage,type LocationData} from './location-pages'

const Scope=createContext<ReturnType<typeof useRead<LocationData,PageData>>|null>(null)

// Share one revision across map, list, pagination and every expanded branch.
export function LocationScope({ctx,query,children}:{ctx:Context;query:URLSearchParams;children:ReactNode}){
  const path=levels.some(key=>query.has(key))?browsePath('items',query,ctx.access):null
  const result=useRead<LocationData,PageData>(ctx,path,{load:loadLocations})
  return <Scope.Provider value={path?result:null}>{children}</Scope.Provider>
}

export function useBrowsePage(ctx:Context,path:string|null,options?:ReadOptions<PageData>){
  const scope=useContext(Scope)
  const original=useRead<PageData>(ctx,scope?null:path,options)
  const all=options?.load===readRoots
  const data=useMemo(()=>scope?.data&&path?locationPage(scope.data,path,all):undefined,[scope?.data,path,all])
  return scope&&path?{...scope,data}:original
}

// The separate warning about routes with unknown protection uses a different filter.
export async function readUnrecorded(path:string,read:(url:string)=>Promise<PageData>){
  return locationPage(await loadLocations(path,read),path)
}
export function useLocationScope(){return useContext(Scope)}
