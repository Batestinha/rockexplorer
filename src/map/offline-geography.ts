import {canonicalJson} from './canonical-json.js';
import {IncrementalSha256} from './sha256-incremental.js';
import {geographicTextScore,normalizeSearchQuery} from './search-text.js';
import type {GeographicEntry,GeographicGroup} from '../GeographicResults.js';
type OfflineEntry=GeographicEntry&{aliases:string[];importance:number};
export type GeographicRegion<T extends OfflineEntry=OfflineEntry>={snapshot:{snapshotId:string;snapshotAt:string};bounds:{west:number;south:number;east:number;north:number};entries:T[]};
export type GeographicQuery={q:string;limit:number;longitude?:number|undefined;latitude?:number|undefined;geographicCursor?:string|undefined};
/** Same ordering and cursor scope for every application's downloaded geographic index. */
export function searchOfflineGeography<T extends OfflineEntry>(query:GeographicQuery,regions:GeographicRegion<T>[]):Omit<GeographicGroup,'entries'|'snapshot'>&{snapshot:null;entries:T[];coverage:'DOWNLOADED'|'UNAVAILABLE'}{
 if(!regions.length)return {state:'UNAVAILABLE',entries:[],nextCursor:null,snapshot:null,coverage:'UNAVAILABLE',message:'Download a map region to search its places and POIs offline.'};
 const byId=new Map<string,T>();
 for(const region of [...regions].sort((a,b)=>a.snapshot.snapshotAt.localeCompare(b.snapshot.snapshotAt)))for(const entry of region.entries)byId.set(entry.featureId,entry);
 const distance=(entry:GeographicEntry)=>query.longitude===undefined||query.latitude===undefined?0:Math.hypot((entry.location.coordinates[0]-query.longitude)*Math.cos(query.latitude*Math.PI/180),entry.location.coordinates[1]-query.latitude);
 const matches=[...byId.values()].map(entry=>({entry,score:geographicTextScore(query.q,entry.name,entry.aliases)})).filter(m=>m.score>0)
  .sort((a,b)=>b.score-a.score||b.entry.importance-a.entry.importance||distance(a.entry)-distance(b.entry)||a.entry.featureId.localeCompare(b.entry.featureId));
 const scope=canonicalJson({q:normalizeSearchQuery(query.q),longitude:query.longitude??null,latitude:query.latitude??null,regions:regions.map(r=>canonicalJson({snapshotId:r.snapshot.snapshotId,bounds:r.bounds})).sort()});
 const prefix='offline:'+new IncrementalSha256().update(new TextEncoder().encode(scope)).digestHex()+':';
 const prior=query.geographicCursor?.startsWith(prefix)?query.geographicCursor.slice(prefix.length):undefined,start=prior?matches.findIndex(m=>m.entry.featureId===prior)+1:0;
 if(query.geographicCursor&&(!prior||start===0))throw Error('Downloaded search changed. Refresh the results.');
 const entries=matches.slice(start,start+query.limit).map(m=>m.entry);
 return {state:'READY',entries,nextCursor:start+query.limit<matches.length?prefix+entries.at(-1)!.featureId:null,snapshot:null,coverage:'DOWNLOADED',message:regions.length===1?'Searching 1 downloaded map region.':`Searching ${regions.length} downloaded map regions.`};
}
