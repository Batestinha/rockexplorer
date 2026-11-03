import type {GeographicGroup} from './GeographicResults.js';
import {parseCoordinateQuery} from './map/coordinate-search.js';
import {searchOfflineGeography,type GeographicRegion} from './map/offline-geography.js';

export type GeographicSearchQuery={q:string;limit:number;geographicCursor?:string|undefined;longitude?:number|undefined;latitude?:number|undefined};
export type GeographicProximity={longitude:number;latitude:number};
/** What an application contributes: its authenticated live search and its downloaded regions. */
export interface GeographicSearchSource {
  search(query:GeographicSearchQuery,signal:AbortSignal):Promise<GeographicGroup>;
  regions?:(()=>Promise<readonly GeographicRegion[]>|readonly GeographicRegion[])|undefined;
}
export type GeographicSearchInput={q:string;offline:boolean;refresh?:number|undefined;proximity?:GeographicProximity|undefined;limit?:number|undefined};
export type GeographicSearchState={group:GeographicGroup|undefined;loading:boolean;canPrevious:boolean;canNext:boolean};
export const GEOGRAPHIC_SEARCH_DELAY_MS=180;
export const GEOGRAPHIC_SEARCH_LIMIT=25;
const EMPTY:GeographicGroup={state:'READY',entries:[],message:null,nextCursor:null,snapshot:null};

/** Shared search behaviour for both applications. A typed coordinate is answered
 * locally and never spends the provider's quota. Live searches are debounced and
 * cancelled by the next keystroke; downloaded regions answer while offline. Paging
 * keeps the ranking origin that was current when the query changed, so moving the
 * map neither reorders open results nor invalidates their cursor. */
export class GeographicSearchSession {
  private state:GeographicSearchState={group:undefined,loading:false,canPrevious:false,canNext:false};
  private listeners=new Set<()=>void>();
  private cursors:(string|undefined)[]=[undefined];
  private input:GeographicSearchInput|undefined;private ranking:{key:string;proximity?:GeographicProximity}|undefined;
  private timer:ReturnType<typeof setTimeout>|undefined;private abort:AbortController|undefined;private generation=0;
  constructor(private readonly source:GeographicSearchSource,private readonly delay=GEOGRAPHIC_SEARCH_DELAY_MS){}
  getSnapshot=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private publish(change:Partial<GeographicSearchState>){this.state={...this.state,...change};for(const listener of this.listeners)listener();}
  /** A changed query, connectivity or refresh starts at the first page with the proximity current at that moment. */
  update=(input:GeographicSearchInput)=>{
    const key=JSON.stringify([input.q,input.offline,input.refresh??0,input.limit??GEOGRAPHIC_SEARCH_LIMIT]);
    this.input=input;
    if(this.ranking?.key===key)return;
    this.ranking={key,...(input.proximity?{proximity:input.proximity}:{})};this.cursors=[undefined];this.run();
  };
  next=()=>{const cursor=this.state.group?.nextCursor;if(cursor&&!this.state.loading){this.cursors.push(cursor);this.run();}};
  previous=()=>{if(this.cursors.length>1&&!this.state.loading){this.cursors.pop();this.run();}};
  /** Repeat the same query from its first page, for example after an unavailable provider. */
  retry=()=>{this.cursors=[undefined];this.run();};
  dispose(){this.cancel();this.listeners.clear();}
  private cancel(){clearTimeout(this.timer);this.timer=undefined;this.abort?.abort();this.abort=undefined;this.generation++;}
  private run(){
    this.cancel();const input=this.input;if(!input)return;
    const q=input.q,limit=input.limit??GEOGRAPHIC_SEARCH_LIMIT,cursor=this.cursors.at(-1),generation=this.generation;
    if(!q.trim()){this.publish({group:undefined,loading:false,canPrevious:false,canNext:false});return;}
    // GeographicResults lists the typed coordinate itself, with no provider, quota or downloaded region.
    if(parseCoordinateQuery(q)){this.publish({group:EMPTY,loading:false,canPrevious:false,canNext:false});return;}
    const query:GeographicSearchQuery={q,limit,...(cursor?{geographicCursor:cursor}:{}),...(this.ranking?.proximity??{})};
    this.publish({loading:true});
    if(input.offline){
      void Promise.resolve().then(()=>this.source.regions?.()??[]).then(regions=>searchOfflineGeography(query,[...regions]))
        .then(group=>{if(generation===this.generation)this.settle(group);},
          error=>{if(generation===this.generation)this.settle({state:'UNAVAILABLE',entries:[],message:error instanceof Error?error.message:'Downloaded search unavailable',nextCursor:null,snapshot:null});});
      return;
    }
    const controller=new AbortController();this.abort=controller;
    this.timer=setTimeout(()=>{this.timer=undefined;
      this.source.search(query,controller.signal).then(group=>{if(!controller.signal.aborted)this.settle(group);},
        ()=>{if(!controller.signal.aborted)this.settle({state:'UNAVAILABLE',entries:[],message:'Geographic search is temporarily unavailable.',nextCursor:null,snapshot:null});});
    },this.delay);
  }
  private settle(group:GeographicGroup){this.publish({group,loading:false,canPrevious:this.cursors.length>1,canNext:Boolean(group.nextCursor)});}
}
