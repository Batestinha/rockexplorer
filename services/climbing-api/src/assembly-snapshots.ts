import {createHash} from 'node:crypto';
import type {ClimbingStore} from './store.js';

/** Bumped whenever the assembly logic changes what the same data produces, alongside the running build's commit. */
export const ASSEMBLY_SNAPSHOT_LOGIC='assembly-snapshot.v1';
export const SNAPSHOT_MEMO_ENTRIES=4,SNAPSHOT_MEMO_BYTES=64*1024*1024;

type Store=Pick<ClimbingStore,'snapshotEpoch'|'assemblySnapshotWithEpoch'>;
export type ConditionalSnapshot={status:200;etag:string;body:string}|{status:304;etag:string};

/** Conditional Rockingest assembly snapshots (2.7.0). A snapshot is a pure function of the owner's records, aliases
 * and climb heads (no clock), and migration 027's epoch moves on every write to them by any path. So the tag is
 * (logic version, running commit, source, epoch). A request that names the current tag gets a 304 without loading
 * the graph; a repeat without one is served from a small process-local memo; anything else assembles once and
 * returns the body with the epoch read in that body's own snapshot. */
export class AssemblySnapshots{
  private readonly memo=new Map<string,{etag:string;body:string;bytes:number}>();
  private memoBytes=0;
  readonly counters={notModified:0,memoHits:0,assembled:0};
  constructor(private readonly store:Store,private readonly code:string,
    private readonly limits={entries:SNAPSHOT_MEMO_ENTRIES,bytes:SNAPSHOT_MEMO_BYTES}){}
  tag(sourceId:string,epoch:string){
    return '"as1-'+createHash('sha256').update(JSON.stringify([ASSEMBLY_SNAPSHOT_LOGIC,this.code,sourceId,epoch])).digest('hex').slice(0,32)+'"';
  }
  async get(sourceId:string,ifNoneMatch?:string|string[]):Promise<ConditionalSnapshot>{
    const current=this.tag(sourceId,await this.store.snapshotEpoch());
    const offered=(Array.isArray(ifNoneMatch)?ifNoneMatch.join(','):ifNoneMatch??'').split(',').map(value=>value.trim().replace(/^W\//u,''));
    if(offered.includes(current)){this.counters.notModified++;return {status:304,etag:current};}
    const kept=this.memo.get(sourceId);
    if(kept?.etag===current){this.counters.memoHits++;this.touch(sourceId,kept);return {status:200,etag:kept.etag,body:kept.body};}
    // The body's own epoch names it: a write that lands between the check above and this read moves the tag.
    const {epoch,snapshot}=await this.store.assemblySnapshotWithEpoch(sourceId);
    const etag=this.tag(sourceId,epoch),body=JSON.stringify(snapshot);
    this.counters.assembled++;this.keep(sourceId,{etag,body,bytes:Buffer.byteLength(body)});
    return {status:200,etag,body};
  }
  metrics(){return {...this.counters,memoEntries:this.memo.size,memoBytes:this.memoBytes,limits:this.limits};}
  private touch(sourceId:string,entry:{etag:string;body:string;bytes:number}){this.memo.delete(sourceId);this.memo.set(sourceId,entry);}
  private keep(sourceId:string,entry:{etag:string;body:string;bytes:number}){
    const previous=this.memo.get(sourceId);if(previous){this.memo.delete(sourceId);this.memoBytes-=previous.bytes;}
    if(entry.bytes>this.limits.bytes)return;
    this.memo.set(sourceId,entry);this.memoBytes+=entry.bytes;
    for(const [id,old] of this.memo){
      if(this.memo.size<=this.limits.entries&&this.memoBytes<=this.limits.bytes)break;
      this.memo.delete(id);this.memoBytes-=old.bytes;
    }
  }
}
